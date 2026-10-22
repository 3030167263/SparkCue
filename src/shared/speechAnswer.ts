import type { EvidenceItem, GenerateAnswerRequest, NaturalAnswerConfiguration, SpeechAnswerSupport, SpeechSupplement } from './types'
import { SPEECH_SUPPORT_DELIMITER } from './prompts/naturalAnswerPrompts'
import { redactCredentialText } from './sourceQuality'
import type { DialogueAct } from './types'

const TOKEN = SPEECH_SUPPORT_DELIMITER.trim()
const normalized = (text: string) => text.replace(/\s+/gu, '').toLowerCase()
const safeText = (value: unknown, limit: number) => typeof value === 'string' ? redactCredentialText(value).trim().slice(0, limit) : ''
export function pendingSpeechSupport(): SpeechAnswerSupport {
  return { version: 1, status: 'pending', citations: [], supplements: [], warnings: ['候选稿可能包含待核实补充；辅助说明尚未完成。'] }
}

type SupportContext = Pick<GenerateAnswerRequest, 'evidence' | 'candidateContext'> & Partial<Pick<GenerateAnswerRequest, 'question' | 'actualDialogue'>>
const INTENT_ACTS: DialogueAct[] = ['question', 'directive', 'follow-up', 'challenge', 'clarification', 'chat', 'feedback']

export function parseSpeechSupport(raw: string, context: SupportContext, policy: NaturalAnswerConfiguration['supplementPolicy'] = 'anchored-actions-qualitative'): SpeechAnswerSupport {
  try {
    if (raw.length > 20000) throw new Error('辅助区过长')
    // Some real models close the auxiliary section with this explicit marker.
    // Accept only that exact trailing protocol token, never trim arbitrary prose
    // or extract one object from a malformed/multi-object response.
    const json = raw.trim().replace(/\s*<<<SPARKCUE_END>>>$/u, '').trim().replace(/^```(?:json)?\s*/u, '').replace(/\s*```$/u, '')
    const object = JSON.parse(json) as Record<string, unknown>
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
    return { ...pendingSpeechSupport(), status: 'invalid', warnings: ['未能完整解析依据与补充清单；保留候选稿，不宣称事实均已核实。'] }
  }
}

/** Emit prose immediately; hold only a potential delimiter suffix, never wait for JSON. */
export class SpeechStreamDecoder {
  private raw = ''
  private emitted = 0
  private prose = ''
  constructor(private context: SupportContext, private policy: NaturalAnswerConfiguration['supplementPolicy'] = 'anchored-actions-qualitative') {}
  currentAnswer(): string { return this.prose }
  push(text: string): string {
    this.raw += text
    const index = this.raw.indexOf(TOKEN)
    let end = index >= 0 ? index : this.raw.length
    if (index < 0) {
      for (let length = Math.min(TOKEN.length - 1, this.raw.length); length > 0; length -= 1) {
        if (this.raw.endsWith(TOKEN.slice(0, length))) { end -= length; break }
      }
    }
    this.prose = this.raw.slice(0, end)
    const delta = this.prose.slice(this.emitted)
    this.emitted = this.prose.length
    return delta
  }
  finish(): { text: string; answer: string; support: SpeechAnswerSupport } {
    const index = this.raw.indexOf(TOKEN)
    const suffix = index < 0 ? this.prose.slice(this.emitted) : ''
    return { text: suffix, answer: this.prose.trim(), support: index >= 0
      ? parseSpeechSupport(this.raw.slice(index + TOKEN.length), this.context, this.policy)
      : { ...pendingSpeechSupport(), status: 'invalid', warnings: ['本次缺少完整辅助说明，候选稿仍需核实。'] } }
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
