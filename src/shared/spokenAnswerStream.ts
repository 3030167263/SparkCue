import { hasUnsourcedPersonalClaim, type SourceQuoteUnit } from './sourceQuote'
import { matchesSpokenFact } from './spokenFacts'
import type { EffectiveAnswerPolicy } from './answerPolicy'
import type { SourceQuoteCheck, SourceQuotePolicy } from './sourceQuoteStream'
import { implicitPersonalContinuation, incompleteSpokenClause } from './spokenGrammar'

const NEEDS = '<<<SPARKCUE_NEEDS_INPUT_V1>>>'
const SUPPORT = '<<<SPARKCUE_SUPPORT_V1>>>'
const META = /根据你的|建议你|你可以(?:这样|先|从)|候选人(?:应|可|需要)|资料(?:不足|没有|未)|(?:你的|用户的)简历|简历(?:里|中|原文)(?:没有|未|包含|显示|写)|需要(?:你|用户)补充|以下是.*(?:回答|建议)|满分参考|口述正文|来源校验|\[第\s*\d+\s*页\]|https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]+/iu
const STRUCTURE = /^(?:#{1,6}\s|```|\{\s*"|(?:答题思路|参考回答|正文|结论|分析|依据)[：:])/u
const IMPLICIT_PERSONAL = /^(?:(?:当时|以前|此前|过去|曾经|去年|前年|最终|随后)[，,\s]*)?(?:负责|参与|主导|带领|累计提交|调研|访谈)(?:了|过|用户|项目|团队)|^(?:(?:因此|最终|随后|后来)[，,\s]*)?(?:完成|提升|实现|增长|减少|降低|优化)(?:了|过)|^(?:未|没|没有)(?:做过|负责|参与|经验|经历)/u
const ABILITY_CLAIM = /我会(?:说)?(?:Python|JavaScript|Java|SQL|C\+\+|英语|日语|法语|德语)(?:[，,。.!？?；;\s]|和|及|与|$)|我会(?:\d+|[一二三四五六七八九十两几]+)(?:种|门|项)/iu

/** Checked speech is emitted per sentence, independent of auxiliary JSON and
 * model marker compliance. Personal assertions still need a local source. */
export class SpokenAnswerStream {
  private buffer = ''
  private passthrough = false
  private mode = 'plain'
  private used = new Map<string, SourceQuoteUnit>()
  private rejected: SourceQuoteCheck['rejected'] = []
  private methods: NonNullable<SourceQuoteCheck['methods']> = []
  private suppressed: SourceQuoteUnit[] = []
  private transition = ''
  private afterFact = false
  constructor(private units: SourceQuoteUnit[], private policy: SourceQuotePolicy, private effective: EffectiveAnswerPolicy) {}
  push(text: string): string { this.buffer += text; return this.drain(false) }
  finish(): string { return this.drain(true) }
  check(): SourceQuoteCheck { return { used: [...this.used.values()], rejected: this.rejected, methods: this.methods, suppressed: this.suppressed, missingSlots: [] } }
  private reject(text: string, reason: string): void { if (this.rejected.length < 12) this.rejected.push({ text: text.slice(0, 240), reason }) }
  private fact(unit: SourceQuoteUnit): string {
    if (this.used.has(unit.id)) return ''
    if (this.used.size >= (this.policy.maxFacts ?? 64)) { this.suppressed.push(unit); return '' }
    this.used.set(unit.id, unit)
    this.afterFact = true
    return this.deliver(unit.text)
  }
  private deliver(text: string): string {
    const prefix = this.transition; this.transition = ''
    return (prefix ? prefix.replace(/[。！？!?，,]+$/u, '') + '，' : '') + text + (/[。！？!?]$/u.test(text) ? '' : '。') + '\n'
  }
  private speech(raw: string): string {
    const text = raw.trim().replace(/^[，,；;：:]+/u, '')
      .replace(/\*\*([^*\n]+)\*\*/gu, '$1')
      .replace(/^(?:#{1,6}\s+|[-*•]\s+|\d+[.)]\s+)/u, '')
      .replace(/^(?:核心判断|观点|结论|参考回答|回答|正文)[：:]\s*/u, '')
    if (!text || /^[。！？!?，,；;：:\s]+$/u.test(text)) return ''
    if (META.test(text) || STRUCTURE.test(text)) { this.reject(text, '这是资料说明或操作提示，已移到辅助区，不作为口述正文。'); return '' }
    const exact = this.units.find(unit => matchesSpokenFact(text, unit))
    if (exact) return this.fact(exact)
    if (incompleteSpokenClause(text, this.effective.question)) { this.reject(text, '这段文字没有完整主句，未把残片补成口述句。'); return '' }
    // A natural sentence may combine several independently sourced clauses.
    // Verify each clause using bounded grammar equivalences. Never approve a
    // whole sentence by overlap, similarity or a shared number.
    const clauses = text.split(/[，,；;]/u).map(part => part.trim()).filter(Boolean)
    if (clauses.length > 1 && clauses.some(part => this.units.some(unit => matchesSpokenFact(part, unit)))) {
      return clauses.map(part => this.speech(part)).join('')
    }
    const stance = text.replace(/我(?:自己)?的(?:结论|观点|看法|理解|判断|建议|思路|体会|感受)(?:是|在于)?/gu, '结论')
      // Remove only the viewpoint subject. Keep its object and the rest of
      // the sentence so an embedded past action is still checked below.
      .replace(/我(?=对[^，,。！？!?；;\n]{1,60}的(?:理解|看法|判断|认识|建议))/gu, '')
      .replace(/我(?=把[^，,。！？!?；;\n]{1,60}(?:理解为|看作|视为))/gu, '')
      .replace(/我(?=是(?:这样|这么)(?:理解|考虑|看待))/gu, '')
      .replace(/(?:如果|假如|假设)(?:让|换(?:成)?|交给)?我(?:来)?(?:处理|负责|设计|做|解决|推荐|选择|判断)/gu, '如果采用这种方案')
      .replace(/我(?:更|比较)?(?:关注|关心|看重|在意|倾向于)/gu, '当前关注')
    const candidate = this.units.find(unit => unit.sourceId === 'candidate-name')?.quote
    const embeddedPersonal = /我(?:对|把)(?:自己|本人).{0,50}(?:负责|参与|主导|带领|完成|做过|管理|提供)/u.test(text)
    if (hasUnsourcedPersonalClaim(stance) || embeddedPersonal || IMPLICIT_PERSONAL.test(text) || implicitPersonalContinuation(text, this.afterFact) || ABILITY_CLAIM.test(text) || Boolean(candidate && text.includes(candidate))) { this.reject(text, '个人断言无法对应本次口述事实；保留其他有效内容。'); return '' }
    const clarification = this.mode === 'C'
    if (clarification && (text.length > 80 || !/[？?]$/u.test(text))) { this.reject(text, '澄清应为一个简短问题。'); return '' }
    const transition = /^(?:您好|你好|谢谢|具体来说|另外|同时|接下来|这部分|再说|我的理解是)[。！!]?$/u.test(text)
    if (transition) { this.transition = text; return '' }
    if (!clarification && !transition && !this.effective.allowKnowledge && !this.effective.allowMethods) { this.reject(text, '本轮未开启通用知识或方法推演。'); return '' }
    if (!transition && !clarification) this.methods.push({ slot: 'general', text })
    this.afterFact = false
    return this.deliver(text)
  }
  private drain(final: boolean): string {
    let output = ''
    while (this.buffer) {
      if (this.passthrough) { output += this.buffer; this.buffer = ''; break }
      this.buffer = this.buffer.replace(/^\s+/u, '')
      if (!this.buffer) break
      if (this.buffer.startsWith(NEEDS) || this.buffer.startsWith(SUPPORT)) { this.passthrough = true; continue }
      if (this.buffer.startsWith('<<<')) {
        const end = this.buffer.indexOf('>>>')
        if (end < 0 && !final && this.buffer.length < 100) break
        const token = end < 0 ? this.buffer : this.buffer.slice(0, end + 3)
        this.buffer = this.buffer.slice(token.length)
        const fact = token.match(/^<<<F:(S\d+)>>>$/u)
        if (fact) {
          const unit = this.units.find(item => item.id === fact[1])
          if (unit) output += this.fact(unit)
          else this.reject(token, '片段编号不在本次发送的资料中。')
          this.mode = 'plain'; continue
        }
        const mode = token.match(/^<<<([GPC])(?::[a-z-]+)?>>>$/u)
        if (mode) this.mode = mode[1]
        else this.reject(token, '未识别的格式标记；没有把标记显示成答案。')
        continue
      }
      // A single '<' may be the first byte of a marker in the next packet.
      if (!final && /^(?:<|<<)$/u.test(this.buffer)) break
      const marker = this.buffer.indexOf('<<<')
      const sentence = this.buffer.search(/[。！？!?\n]|\.(?=[\sA-Za-z\u4e00-\u9fff])/u)
      const comma = this.buffer.search(/[，,；;]/u)
      // A complete, already-sourced clause need not wait for the rest of a
      // long sentence. Unverified knowledge/conditions still wait for a full
      // sentence, so this optimization does not release partial assertions.
      const sourcedClause = comma >= 0 && this.units.some(unit => matchesSpokenFact(this.buffer.slice(0, comma), unit)) ? comma + 1 : -1
      const boundaries = [marker, sentence < 0 ? -1 : sentence + 1, sourcedClause].filter(index => index >= 0)
      if (!boundaries.length && !final && this.buffer.length < 1200) break
      const end = boundaries.length ? Math.min(...boundaries) : this.buffer.length
      if (!end) break
      output += this.speech(this.buffer.slice(0, end))
      this.buffer = this.buffer.slice(end)
    }
    return output
  }
}
