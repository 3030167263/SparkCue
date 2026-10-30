import type { GenerateAnswerRequest } from './types'
import { redactCredentialText } from './sourceQuality'
import { explicitAnswerParts, requestsPersonalPreference } from './answerPolicy'
import type { SpokenEventScope } from './spokenEvents'

export interface SourceQuoteUnit {
  id: string
  sourceId: string
  quote: string
  text: string
  start: number
  end: number
  eventScope?: SpokenEventScope
  baseText?: string
  correction?: { sourceId: string; supersededSourceId: string; supersededQuote: string }
}
type Context = Pick<GenerateAnswerRequest, 'question' | 'candidateContext' | 'evidence' | 'actualDialogue'>

/** These are selectable statements, not inferred triples or generated personal facts. */
export function sourceQuoteUnits(context: Context, options?: { preserveOccurrences: boolean }): { units: SourceQuoteUnit[]; omitted: number } {
  const sources = [
    ...(context.actualDialogue?.turns ?? []).filter((item) => item.speaker === 'candidate').slice(-12).reverse().map((item) => ({ id: `turn:${item.id}`, text: item.text })),
    ...(context.candidateContext?.facts ?? []).slice(0, 16).map((text, index) => ({ id: `fact:${index + 1}`, text })),
    ...context.evidence.flatMap((item, index) => item.documentType === 'resume' && context.candidateContext?.sourceDocumentIds.includes(item.documentId) ? [{ id: `evidence:${index + 1}`, text: item.quote }] : [])
  ]
  // A question's presupposition is not evidence. Only an explicit correction is eligible.
  if (/^(?:纠正一下|更正一下|我更正|刚才说错了)[，,:：\s]/u.test(context.question)) {
    sources.unshift({ id: 'current-explicit-correction', text: context.question.split(/(?:请|再)(?:确认|回答)|[？?]/u)[0] })
  }
  const units: SourceQuoteUnit[] = [], seen = new Set<string>()
  let omitted = 0, characters = 0
  for (const source of sources) {
    if (redactCredentialText(source.id) !== source.id) { omitted++; continue }
    let prefix = source.text.match(/^本场用户于\S+书面确认（并非语音转写）：/u)?.[0].length ?? 0
    if (!prefix && source.id.startsWith('fact:')) prefix = source.text.match(/^[^·\n]{1,120} · [^：:\n]{1,80}[：:]\s*/u)?.[0].length ?? 0
    prefix += source.text.slice(prefix).match(/^(?:个人信息|个人概况|工作经历|项目经历|教育背景|实习经历|技能专长|项目经验|工作经验|职业经历)[：:\s]+/u)?.[0].length ?? 0
    const content = source.text.slice(prefix)
    if (source.id.startsWith('turn:') && /[？?]/u.test(content)) continue
    for (const sentence of content.matchAll(/[^。！？!?；;\n]+/gu)) {
      const whole = sentence[0]
      const candidateName = context.candidateContext?.name?.trim()
      const subjectNormalized = candidateName && whole.trim().startsWith(candidateName) ? `我${whole.trim().slice(candidateName.length)}` : whole.trim()
      const qualified = /^(?:如果|假设|假如|除非|尽管|虽然|只有|在.+(?:之前|之后|时候)|为了|由于|因为)|(?:我|本人|候选人)(?:会|计划|准备|打算)/u.test(subjectNormalized)
      const pieces = qualified ? [{ 0: whole, index: 0 }] : [...whole.matchAll(/[^，,]+/gu)]
      for (const piece of pieces) {
        const raw = piece[0], quote = raw.trim()
        if (redactCredentialText(quote) !== quote) { omitted++; continue }
        if (quote.length < 2 || /^(?:姓名|电话|邮箱|手机号|联系方式)[：:]/u.test(quote) || /^(?:纠正一下|更正一下|我更正|刚才说错了)$/u.test(quote) || /^(?:但|不过|而)?(?:(?:资料|简历|材料|记录|候选人).{0,12})?(?:未|没有|没)(?:提供|记录|说明|给出|确认)|^(?:没有|无).{0,10}数据$/u.test(quote)) continue
        const start = prefix + sentence.index! + piece.index! + raw.indexOf(quote)
        let text = quote
        const name = context.candidateContext?.name?.trim()
        if (name && text.startsWith(name)) text = `我${text.slice(name.length)}`
        const occurrence = options?.preserveOccurrences ? `${source.id}:${start}:${text}` : text
        if (seen.has(occurrence)) continue
        if (units.length >= 64 || characters + text.length > 6000 || text.length > 600) { omitted++; continue }
        seen.add(occurrence); characters += text.length
        units.push({ id: `S${units.length + 1}`, sourceId: source.id, quote, text, start, end: start + quote.length })
      }
    }
  }
  const name = context.candidateContext?.name?.trim()
  if (name && redactCredentialText(name) === name && units.length < 64) units.push({ id: `S${units.length + 1}`, sourceId: 'candidate-name', quote: name, text: `我叫${name}`, start: 0, end: name.length })
  const facets: Array<[RegExp, RegExp]> = [
    [/(?:薪资|月薪|工资|年薪|收入|涨幅).*(?:多少|几|目前|期望|预期|现在|税前|区间|范围)|(?:目前|现在|当前|期望|税前).{0,6}(?:薪资|月薪|工资|收入)/u, /薪|工资|收入|涨幅|到手|税前|税后|每月|元|万|\bk\b/iu],
    [/家庭住址|住在哪|住哪里|家住|居住地|哪一片/u, /居住|住在|家住|家庭住址|小区|街道/u],
    [/绩效.*(?:等级|评级|分|多少)/u, /绩效|评级|等级|评分/u],
    [/(?:为什么|原因).{0,4}(?:离职|离开)|离职原因/u, /离职|离开|不续约|合同到期|终止劳动|转岗原因/u]
  ]
  const facet = facets.find(([question]) => question.test(context.question))
  const single = explicitAnswerParts(context.question).length === 1
  const selected = single && requestsPersonalPreference(context.question) ? units.filter(unit => /^(?:我(?:的)?(?:兴趣|爱好)|我(?:(?:最|平时)?喜欢)|(?:个人)?(?:兴趣|爱好)[：:])/u.test(unit.text)) : units
  return { units: facet && single ? selected.filter((unit) => facet[1].test(unit.text)) : selected, omitted }
}

export function sourceQuoteRegistry(context: Context): string {
  const { units, omitted } = sourceQuoteUnits(context)
  return `本轮可核验的原文片段（S编号只在本次请求有效）：\n${units.map((item) => `${item.id} [${item.sourceId}] ${item.text}`).join('\n') || '无可用个人事实片段。'}${omitted ? `\n有${omitted}条过长或超出本轮容量的片段未发送；不得声称已覆盖它们。` : ''}`
}

/** A method channel cannot be used to evade the sourced personal-fact channel. */
export function hasUnsourcedPersonalClaim(text: string): boolean {
  // Only stance and forward-looking first-person forms belong in a method or
  // chat segment. In particular, “我在项目里…” must not bypass F verification.
  const undeclaredFirstPerson = /(?:我们|本人|我(?!们))(?!(?:会|也会|可以|愿意|(?:也|挺|很|比较)?(?:认同|赞同|理解|认为|觉得|建议|倾向|希望)|打算|计划|准备先|想先|看来|的(?:理解|判断|建议|思路|想法|考虑)))|\bI\s+(?!(?:would|will|could|can|think|believe|suggest|recommend|understand|prefer|hope)\b)/iu
  const pastClaim = /(?:以前|当时|曾经|过去|早先).{0,24}(?:负责|参与|主导|带领|推动|整理|提交|提供|协调|管理|访谈|调查|制作|分析|建立|做过|做了)|不是我|不由我|(?:没|没有)(?:做过|参与|负责|接触过|经验|经历)/u
  return undeclaredFirstPerson.test(text) || pastClaim.test(text)
}
