import type { EvidenceItem, GenerateAnswerRequest, NaturalAnswerConfiguration, SpeechAnswerSupport, SpeechSupplement } from './types'
import { SPEECH_SUPPORT_DELIMITER } from './prompts/naturalAnswerPrompts'
import { redactCredentialText } from './sourceQuality'
import type { DialogueAct } from './types'
import { spokenFactUnits } from './spokenFacts'
import { SpokenAnswerStream } from './spokenAnswerStream'
import { effectiveAnswerPolicy, requestsPersonalPreference } from './answerPolicy'
import { sourceQuoteUnits } from './sourceQuote'
import { sourceQuotePolicy } from './sourceQuoteProtocol'
import { SourceQuoteStream, type SourceQuotePolicy } from './sourceQuoteStream'
import { speechGaps } from './speechGaps'
import { buildSpokenTaskContract, incompleteSpokenTask } from './spokenTask'
import { hasSpokenPlanGaps, PLAN_GAP_MESSAGE } from './spokenPlanCoverage'

const TOKEN = SPEECH_SUPPORT_DELIMITER.trim()
export const NEEDS_INPUT_TOKEN = '<<<SPARKCUE_NEEDS_INPUT_V1>>>'
function needsPrompt(raw: string, protocol: number): string {
  const index = raw.indexOf(NEEDS_INPUT_TOKEN)
  if (index < 0) return ''
  const start = index + NEEDS_INPUT_TOKEN.length
  const end = raw.indexOf(protocol === 4 ? '<<<' : TOKEN, start)
  const text = raw.slice(start, end < 0 ? undefined : end)
  // A later body/unknown marker does not belong in the visible gap prompt.
  // Hold a split marker prefix until its next chunk arrives as well.
  return (protocol === 4 ? text.replace(/<{1,2}$/u, '') : text).trim()
}
const normalized = (text: string) => text.replace(/\s+/gu, '').toLowerCase()
const safeText = (value: unknown, limit: number) => typeof value === 'string' ? redactCredentialText(value).trim().slice(0, limit) : ''
export function pendingSpeechSupport(): SpeechAnswerSupport {
  return { version: 1, status: 'pending', citations: [], supplements: [], warnings: ['候选稿可能包含待核实补充；辅助说明尚未完成。'] }
}

export type SupportContext = Pick<GenerateAnswerRequest, 'evidence' | 'candidateContext'> & Partial<Pick<GenerateAnswerRequest, 'question' | 'actualDialogue' | 'groundingLevel' | 'interactionMode'>> & { answer?: string }
const INTENT_ACTS: DialogueAct[] = ['question', 'directive', 'follow-up', 'challenge', 'clarification', 'chat', 'feedback']

export function personalSupportSources(context: SupportContext): Array<{ id: string; text: string }> {
  return [
    ...(context.candidateContext?.facts ?? []).slice(0, 16).map((text, index) => ({ id: `fact:${index + 1}`, text })),
    ...context.evidence.flatMap((item, index) => item.documentType && ['resume', 'project', 'portfolio'].includes(item.documentType) ? [{ id: `evidence:${index + 1}`, text: item.quote }] : []),
    ...(context.actualDialogue?.turns ?? []).filter((item) => item.speaker === 'candidate').slice(-12).map((item) => ({ id: `turn:${item.id}`, text: item.text }))
  ]
}

function parseV2(object: Record<string, unknown>, context: SupportContext, policy: NaturalAnswerConfiguration['supplementPolicy']): SpeechAnswerSupport {
  const parts: NonNullable<SpeechAnswerSupport['parts']> = { citations: 'missing', supplements: 'missing', intent: 'missing', needsInput: 'missing' }
  const warnings: string[] = []
  const citations: number[] = [], supplements: SpeechSupplement[] = [], needsInput: string[] = []
  if (Array.isArray(object.citations)) {
    parts.citations = 'valid'
    for (const value of object.citations) {
      if (Number.isInteger(value) && Number(value) >= 1 && Number(value) <= context.evidence.length) { if (!citations.includes(Number(value))) citations.push(Number(value)) }
      else parts.citations = 'invalid'
    }
  }
  if (Array.isArray(object.needsInput)) {
    parts.needsInput = object.needsInput.length <= 4 ? 'valid' : 'invalid'
    for (const value of object.needsInput) {
      if (typeof value === 'string' && value.trim() && value.length <= 500) needsInput.push(redactCredentialText(value.trim()))
      else parts.needsInput = 'invalid'
    }
  }
  const sources = personalSupportSources(context)
  if (Array.isArray(object.supplements)) {
    parts.supplements = object.supplements.length <= 3 ? 'valid' : 'invalid'
    for (const value of object.supplements) {
      const item = value as Record<string, unknown> | null
      const text = safeText(item?.text, 600), reason = safeText(item?.reason, 400), anchor = safeText(item?.anchor, 600)
      const source = sources.find((entry) => entry.id === item?.sourceId)
      const start = Number(item?.start), end = Number(item?.end)
      const personal = item?.basis === 'personal' && source && anchor && Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start && end <= source.text.length && source.text.slice(start, end) === anchor
      const general = item?.basis === 'general' && !anchor && (item?.sourceId == null || item.sourceId === '')
      if (policy !== 'facts-first-inference' || !text || !reason || item?.kind !== 'method' || (!personal && !general) || (context.answer !== undefined && !normalized(context.answer).includes(normalized(text)))) {
        parts.supplements = 'invalid'; continue
      }
      supplements.push({ text, reason, anchor, kind: 'method', status: 'pending-confirmation', basis: personal ? 'personal' : 'general', ...(personal ? { sourceId: source!.id, start, end } : {}) })
    }
    if (parts.supplements === 'valid' && !supplements.length && /我会(?:先|把|从|根据|用|按)|\bI would (?:start|first|use|check)\b/iu.test(context.answer ?? '')) parts.supplements = 'missing'
  }
  let intent: SpeechAnswerSupport['intent']
  if (object.intent !== undefined) {
    const item = object.intent as Record<string, unknown> | null
    const focus = safeText(item?.focus, 180), questionQuote = safeText(item?.questionQuote, 180)
    if (focus && questionQuote && context.question?.includes(questionQuote) && INTENT_ACTS.includes(item?.act as DialogueAct)) {
      intent = { act: item!.act as DialogueAct, focus, questionQuote }; parts.intent = 'valid'
    } else parts.intent = 'invalid'
  }
  const labels = { citations: '资料引用', supplements: '方法建议', intent: '意图说明', needsInput: '需要补充' }
  for (const key of Object.keys(parts) as Array<keyof typeof parts>) if (parts[key] !== 'valid') warnings.push(`${labels[key]}${parts[key] === 'missing' ? '未返回' : '校验未通过'}。`)
  const valid = Object.values(parts).filter((part) => part === 'valid').length
  return { version: 2, status: valid === 4 ? 'complete' : valid ? 'partial' : 'invalid', citations, supplements, needsInput, parts, warnings, ...(intent ? { intent } : {}) }
}

export function parseSpeechSupport(raw: string, context: SupportContext, policy: NaturalAnswerConfiguration['supplementPolicy'] = 'anchored-actions-qualitative', protocol: 1 | 2 = 1): SpeechAnswerSupport {
  try {
    if (raw.length > 20000) throw new Error('辅助区过长')
    // Some real models close the auxiliary section with this explicit marker.
    // Accept only that exact trailing protocol token, never trim arbitrary prose
    // or extract one object from a malformed/multi-object response.
    const json = raw.trim().replace(/\s*<<<SPARKCUE_END>>>$/u, '').trim().replace(/^```(?:json)?\s*/u, '').replace(/\s*```$/u, '')
    const object = JSON.parse(json) as Record<string, unknown>
    if (protocol === 2) {
      if (!object || typeof object !== 'object' || Array.isArray(object)) throw new Error('辅助区结构无效')
      return parseV2(object, context, policy)
    }
    if (!object || !Array.isArray(object.citations) || !Array.isArray(object.supplements) || object.supplements.length > 20) throw new Error('辅助区结构无效')
    const warnings: string[] = []
    if (policy === 'facts-only' && object.supplements.length) warnings.push('本轮仅允许已确认事实，但模型声明了新增补充；候选稿需要重新核实。')
    const citations = [...new Set(object.citations.filter((index): index is number => Number.isInteger(index) && Number(index) >= 1 && Number(index) <= context.evidence.length))]
    if (citations.length !== new Set(object.citations).size) warnings.push('存在无效引用编号，未采用。')
    const sources = [...context.evidence.filter((item) => item.documentType && ['resume', 'project', 'portfolio'].includes(item.documentType)).map((item) => normalized(item.quote)), ...(context.candidateContext?.facts ?? []).slice(0, 16).map(normalized), ...(context.actualDialogue?.turns ?? []).filter((item) => item.speaker === 'candidate').map((item) => normalized(item.text))]
    const supplements: SpeechSupplement[] = []
    for (const candidate of policy === 'facts-only' ? [] : object.supplements) {
      const item = candidate as Record<string, unknown> | null
      const text = safeText(item?.text, 600), anchor = safeText(item?.anchor, 600), reason = safeText(item?.reason, 400)
      const allowedKinds = policy === 'facts-first-inference' ? ['method'] : ['action', 'qualitative-result']
      if (!text || !reason || normalized(anchor).length < 6 || !sources.some((source) => source.includes(normalized(anchor))) || !allowedKinds.includes(String(item?.kind))) {
        warnings.push('有补充项的逐字锚点或类型无法核验，不能标为有依据。'); continue
      }
      const numbers = text.match(/\d+(?:\.\d+)?[%％]?|百分之[零〇一二两三四五六七八九十百点]+/gu) ?? []
      if (numbers.some((number) => !sources.some((source) => source.includes(normalized(number))))) { warnings.push('补充项包含资料未支持的具体数字，未采用为有锚点补充。'); continue }
      supplements.push({ text, anchor, reason, kind: item!.kind as SpeechSupplement['kind'], status: 'pending-confirmation' })
    }
    let intent: SpeechAnswerSupport['intent']
    if (object.intent !== undefined) {
      const item = object.intent as Record<string, unknown> | null
      const focus = safeText(item?.focus, 180), questionQuote = safeText(item?.questionQuote, 180)
      if (focus && questionQuote && context.question?.includes(questionQuote) && INTENT_ACTS.includes(item?.act as DialogueAct)) {
        intent = { act: item!.act as DialogueAct, focus, questionQuote }
      } else warnings.push('意图说明缺少当前问题的有效原文或类别，未采用；不影响已显示正文。')
    }
    return { version: 1, status: warnings.length ? 'invalid' : 'complete', citations, supplements, warnings, ...(intent ? { intent } : {}) }
  } catch {
    return { ...pendingSpeechSupport(), ...(protocol === 2 ? { version: 2 as const } : {}), status: 'invalid', warnings: ['辅助信息格式不完整，请重试补齐。'] }
  }
}

/** Emit prose immediately; hold only a potential delimiter suffix, never wait for JSON. */
export class SpeechStreamDecoder {
  private raw = ''
  private emitted = 0
  private prose = ''
  private sourceStream?: SourceQuoteStream | SpokenAnswerStream
  private verifiedBody?: SpeechAnswerSupport['verifiedBody']
  private missingPreference = false
  constructor(private context: SupportContext, private policy: NaturalAnswerConfiguration['supplementPolicy'] = 'anchored-actions-qualitative', private protocol: 1 | 2 | 3 | 4 = 1, sourceIds?: string[], sourcePolicy?: SourceQuotePolicy) {
    if (protocol === 3 || protocol === 4) {
      const request = { ...context, question: context.question ?? '', groundingLevel: context.groundingLevel ?? 5 }
      const units = (protocol === 4 ? spokenFactUnits(request) : sourceQuoteUnits(request)).units.filter((unit) => sourceIds === undefined || sourceIds.includes(unit.id))
      const task = effectiveAnswerPolicy(request, policy)
      this.missingPreference = protocol === 4 && task.kind === 'personal-fact' && !task.mixed && requestsPersonalPreference(request.question) && !units.length
      this.sourceStream = protocol === 4 ? new SpokenAnswerStream(units, sourcePolicy ?? sourceQuotePolicy(request, policy), effectiveAnswerPolicy(request, policy), buildSpokenTaskContract(request, policy, units)) : new SourceQuoteStream(units, sourcePolicy ?? sourceQuotePolicy(request, policy))
    }
  }
  currentAnswer(): string { return this.prose }
  /** Called only after a successful transport completion, never on API errors. */
  completeVerifiedBody(): string {
    if (this.protocol !== 4 || !(this.sourceStream instanceof SpokenAnswerStream)) return ''
    const tail = this.consume(this.sourceStream.finish())
    if (this.prose.trim() || !this.raw.trim()) return tail
    const known = this.sourceStream.recoverKnownQuantity()
    if (!known) return tail
    this.verifiedBody = { kind: 'known-quantity', factId: known.factId, sourceId: known.sourceId, modelNeedsInput: needsPrompt(this.raw, this.protocol) ? [needsPrompt(this.raw, this.protocol)] : [] }
    this.raw = known.text + this.raw
    this.prose = known.text
    this.emitted = known.text.length
    return tail + known.text
  }
  failureReason(): string | undefined {
    if (!this.prose.trim() && this.sourceStream?.check().rejected.length) return '模型返回了内容，但没有通过本轮口述校验。请按当前设置重写；若仍失败，可在辅助区查看被拦截的句子和原因。原资料保留。'
    return undefined
  }
  currentNeedsInput(): string {
    if (this.verifiedBody) return ''
    if (this.missingPreference && !this.prose.trim()) return '本题所问的个人偏好尚无明确来源。请补充真实信息，或跳过这一题。'
    if (this.protocol === 1) return ''
    const index = this.raw.indexOf(NEEDS_INPUT_TOKEN)
    if (index < 0) return this.protocol === 4
      ? speechGaps('', effectiveAnswerPolicy({ ...this.context, question: this.context.question ?? '' }, this.policy), this.sourceStream?.check().used.length ?? 0).needsInput.join('\n')
      : this.sourceStream?.check().rejected.length ? '本轮部分个人信息未能通过来源校验。请补充真实信息，或按当前资料重写。' : ''
    const prompt = needsPrompt(this.raw, this.protocol)
    return this.protocol === 4 ? speechGaps(prompt, effectiveAnswerPolicy({ ...this.context, question: this.context.question ?? '' }, this.policy), this.sourceStream?.check().used.length ?? 0).needsInput.join('\n') : prompt
  }
  push(text: string): string {
    return this.consume(this.sourceStream ? this.sourceStream.push(text) : text)
  }
  private consume(text: string): string {
    this.raw += text
    const indices = [this.raw.indexOf(TOKEN), ...(this.protocol !== 1 ? [this.raw.indexOf(NEEDS_INPUT_TOKEN)] : [])].filter((index) => index >= 0)
    const index = indices.length ? Math.min(...indices) : -1
    let end = index >= 0 ? index : this.raw.length
    if (index < 0) {
      for (const token of this.protocol !== 1 ? [TOKEN, NEEDS_INPUT_TOKEN] : [TOKEN]) {
        for (let length = Math.min(token.length - 1, this.raw.length); length > 0; length -= 1) {
          if (this.raw.endsWith(token.slice(0, length))) { end = Math.min(end, this.raw.length - length); break }
        }
      }
    }
    this.prose = this.raw.slice(0, end)
    const delta = this.prose.slice(this.emitted)
    this.emitted = this.prose.length
    return delta
  }
  finish(): { text: string; answer: string; support: SpeechAnswerSupport } {
    const verifiedTail = this.sourceStream ? this.consume(this.sourceStream.finish()) : ''
    const index = this.raw.indexOf(TOKEN)
    const suffix = index < 0 ? this.prose.slice(this.emitted) : ''
    const support: SpeechAnswerSupport = index >= 0
      ? parseSpeechSupport(this.raw.slice(index + TOKEN.length), { ...this.context, answer: this.prose.trim() }, this.policy, this.protocol === 1 ? 1 : 2)
      : { ...pendingSpeechSupport(), ...(this.protocol !== 1 ? { version: 2 as const } : {}), status: 'invalid', warnings: ['本次未返回辅助信息。'] }
    const prompt = needsPrompt(this.raw, this.protocol)
    if (prompt && !this.sourceStream) {
      const lines = (text: string) => normalized(text.replace(/(?:^|\n)\s*(?:[-*•]|\d+[.、])\s*/gu, ''))
      const matches = lines((support.needsInput ?? []).join('\n')) === lines(prompt)
      if (support.parts && !matches) {
        support.parts.needsInput = 'invalid'; support.status = 'partial'; support.warnings.push('需要补充与独立提示不一致，已保留独立提示。')
      }
      if (!matches) support.needsInput = [prompt]
    }
    if (this.sourceStream) {
      support.version = 3
      if (this.protocol === 4) support.effectiveAnswerPolicy = effectiveAnswerPolicy({ ...this.context, question: this.context.question ?? '', groundingLevel: this.context.groundingLevel ?? 5 }, this.policy)
      support.sourceCheck = this.sourceStream.check()
      support.derivedFields = ['citations', 'supplements', 'needsInput']
      support.parts ??= { citations: 'missing', supplements: 'missing', intent: support.intent ? 'valid' : 'missing', needsInput: 'missing' }
      support.parts.citations = 'valid'; support.parts.supplements = 'valid'; support.parts.needsInput = 'valid'
      support.citations = [...new Set(support.sourceCheck.used.flatMap((unit) => unit.sourceId.startsWith('evidence:') ? [Number(unit.sourceId.slice(9))] : this.context.evidence.flatMap((evidence, index) => evidence.documentType === 'resume' && this.context.candidateContext?.sourceDocumentIds.includes(evidence.documentId) && evidence.quote.includes(unit.quote) ? [index + 1] : [])))]
      support.supplements = (support.sourceCheck.methods ?? []).map((item) => ({ text: item.text, kind: 'method' as const, basis: 'general' as const, anchor: '', reason: this.protocol === 4 ? '正文中的通用知识、观点或未来方法；不代表本人已经实施。' : '从已显示的未来方案段落整理，不代表本人已实施。', status: 'pending-confirmation' as const }))
      support.needsInput = prompt ? [prompt] : []
      if (this.protocol === 4) Object.assign(support, speechGaps(prompt, support.effectiveAnswerPolicy!, support.sourceCheck.used.length))
      support.warnings = support.warnings.filter((warning) => !/^(?:资料引用|方法建议|需要补充)(?:未返回|校验未通过)/u.test(warning))
      support.status = support.parts.intent === 'valid' ? 'complete' : 'partial'
      if (hasSpokenPlanGaps(support.sourceCheck.planCoverage)) { support.status = 'partial'; support.warnings.push(PLAN_GAP_MESSAGE) }
      if (support.sourceCheck.deliveryIssues?.length) {
        support.status = 'partial'
        support.warnings.push(...support.sourceCheck.deliveryIssues.map(issue => issue.message))
      }
      if (support.sourceCheck.introduction?.missing.length) {
        support.status = 'partial'
        support.warnings.push('自我介绍的段落组成尚未完整，请核对是否缺少本人行动或岗位关联表达；有效正文已保留。')
      }
      if (incompleteSpokenTask(support.sourceCheck.taskCoverage)) {
        support.status = 'partial'
        support.warnings.push('本轮问题尚未逐项关联到回答，请核对是否漏答；可按当前设置重写。')
      }
      if (support.sourceCheck.rejected.length || support.sourceCheck.missingSlots.length) {
        support.status = 'partial'
        if (this.protocol !== 4 && support.sourceCheck.rejected.length && !support.needsInput?.length) support.needsInput = ['本轮部分个人信息未能通过来源校验。请补充真实信息，或按当前资料重写。']
        support.warnings.push(...(support.sourceCheck.rejected.some(item => item.category !== 'scope') ? ['部分内容未通过本地来源核验，未进入口述正文。'] : []), ...(support.sourceCheck.rejected.some(item => item.category === 'scope') ? ['部分候选内容超出本轮回答范围，未进入正文。'] : []), ...(support.sourceCheck.missingSlots.length ? ['本轮方案段落未完整生成，可按当前设置重写。'] : []))
      }
    }
    const needsStart = this.raw.indexOf(NEEDS_INPUT_TOKEN)
    const nextMarker = needsStart < 0 ? -1 : this.raw.indexOf('<<<', needsStart + NEEDS_INPUT_TOKEN.length)
    if (this.protocol === 4 && nextMarker >= 0 && !this.raw.startsWith(TOKEN, nextMarker)) {
      support.status = 'partial'
      if (support.parts) support.parts.needsInput = 'invalid'
      support.warnings.push('辅助信息后出现了不属于该区域的内容，已保留明确缺口，未采用后续段落。')
    }
    if (this.missingPreference && !this.prose.trim()) {
      support.needsInput = [this.currentNeedsInput()]
      support.gapType = 'personal-fact'
    }
    if (this.verifiedBody) {
      support.verifiedBody = this.verifiedBody
      support.needsInput = []
      delete support.gapType
      support.warnings.push('模型未给出可用正文；本题数量已从本地唯一对应的原文片段恢复，未新增模型调用。')
    }
    return { text: verifiedTail + suffix, answer: this.prose.trim(), support }
  }
}

export function speechCitations(support: SpeechAnswerSupport | undefined, evidence: EvidenceItem[]) {
  return support?.citations.flatMap((index) => {
    const item = evidence[index - 1]
    return item ? [{ marker: `[资料${index}]`, evidenceIndex: index, documentId: item.documentId, documentName: item.documentName, documentType: item.documentType, quote: item.quote }] : []
  }) ?? []
}

export function firstMeaningfulSpeechSentence(text: string): boolean {
  return (text.match(/[^。！？.!?\n]+[。！？.!?\n]/gu) ?? []).some((part) => {
    const sentence = part.slice(0, -1).trim()
    return sentence.length >= 8 && !/^(?:好的|嗯|您好|谢谢|首先让我|让我想)/u.test(sentence)
  })
}
