import { hasUnsourcedPersonalClaim, type SourceQuoteUnit } from './sourceQuote'

const NEEDS = '<<<SPARKCUE_NEEDS_INPUT_V1>>>'
const SUPPORT = '<<<SPARKCUE_SUPPORT_V1>>>'
export interface SourceQuotePolicy { slots: string[]; allowGeneral: boolean; maxFacts?: number }
export interface SourceQuoteCheck {
  used: SourceQuoteUnit[]
  rejected: Array<{ text: string; reason: string }>
  missingSlots: string[]
  suppressed?: SourceQuoteUnit[]
  methods?: Array<{ slot: string; text: string }>
}

/** Converts model-selected source IDs into exact local text. Untagged personal prose is never emitted. */
export class SourceQuoteStream {
  private buffer = ''
  private passthrough = false
  private used = new Map<string, SourceQuoteUnit>()
  private slots = new Set<string>()
  private clarified = false
  private rejected: SourceQuoteCheck['rejected'] = []
  private suppressed: SourceQuoteUnit[] = []
  private methods: Array<{ slot: string; text: string }> = []
  constructor(private units: SourceQuoteUnit[], private policy: SourceQuotePolicy) {}

  push(text: string): string { this.buffer += text; return this.drain(false) }
  finish(): string { return this.drain(true) }
  check(): SourceQuoteCheck {
    return { used: [...this.used.values()], rejected: this.rejected, suppressed: this.suppressed, methods: this.methods,
      missingSlots: this.clarified ? [] : this.policy.slots.filter((slot) => !this.slots.has(slot)) }
  }
  private reject(text: string, reason: string): void {
    if (this.rejected.length < 12) this.rejected.push({ text: text.slice(0, 240), reason })
  }
  private drain(final: boolean): string {
    let output = ''
    while (this.buffer) {
      if (this.passthrough) { output += this.buffer; this.buffer = ''; break }
      this.buffer = this.buffer.replace(/^[\s，,。；;：:]+/u, '')
      if (!this.buffer) break
      if ([NEEDS, SUPPORT].some((token) => this.buffer.startsWith(token))) {
        this.passthrough = true; continue
      }
      if (!final && [NEEDS, SUPPORT, '<<<F:', '<<<P:', '<<<G>>>', '<<<C>>>'].some((token) => token.startsWith(this.buffer))) break
      const fact = this.buffer.match(/^<<<F:(S\d+)>>>/u)
      if (fact) {
        this.buffer = this.buffer.slice(fact[0].length)
        const unit = this.units.find((item) => item.id === fact[1])
        if (!unit) this.reject(fact[0], '片段编号不在本次已发送资料中。')
        else if (!this.used.has(unit.id)) {
          if (this.used.size >= (this.policy.maxFacts ?? 64)) this.suppressed.push(unit)
          else { this.used.set(unit.id, unit); output += `${unit.text}${/[。！？!?]$/u.test(unit.text) ? '' : '。'}\n` }
        }
        continue
      }
      const segment = this.buffer.match(/^<<<([PGC])(?::([a-z-]+))?>>>/u)
      const newline = this.buffer.indexOf('\n')
      if (segment) {
        let start = segment[0].length
        while (start < this.buffer.length && /\s/u.test(this.buffer[start])) start++
        if (start === this.buffer.length && !final) break
        if (this.buffer.slice(start).startsWith('<<<')) { this.reject('', '段落没有返回正文。'); this.buffer = this.buffer.slice(start); continue }
        const boundaries = [this.buffer.indexOf('\n', start), this.buffer.indexOf(NEEDS, start), this.buffer.indexOf(SUPPORT, start)].filter((index) => index >= start)
        if (!boundaries.length && !final && this.buffer.length <= 2000) break
        const end = boundaries.length ? Math.min(...boundaries) : this.buffer.length
        const text = this.buffer.slice(start, end).trim()
        this.buffer = this.buffer.slice(end)
        if (!text || text.length > 600 || text.includes('<<<') || hasUnsourcedPersonalClaim(text)) { this.reject(text, '非事实通道含个人经历断言或格式无效。'); continue }
        if (segment[1] === 'P' && !this.policy.slots.includes(segment[2] ?? '')) { this.reject(text, '本轮没有启用这个方案段落。'); continue }
        if (segment[1] === 'G' && !this.policy.allowGeneral) { this.reject(text, '本轮只允许已确认事实或具体缺口。'); continue }
        if (segment[1] === 'C' && (text.length > 80 || !/[？?]$/u.test(text))) { this.reject(text, '澄清应为一个简短问题。'); continue }
        if (segment[1] === 'P') { this.slots.add(segment[2]!); this.methods.push({ slot: segment[2]!, text }) }
        if (segment[1] === 'G' && /我会|如果|假设|\bI would\b/iu.test(text)) this.methods.push({ slot: 'general', text })
        if (segment[1] === 'C') this.clarified = true
        output += text + '\n'
        continue
      }
      if (newline < 0 && !final && this.buffer.length <= 2000) break
      const end = newline < 0 ? this.buffer.length : newline + 1
      this.reject(this.buffer.slice(0, end).trim(), '正文没有来源片段或允许的表达标记。')
      this.buffer = this.buffer.slice(end)
    }
    return output
  }
}
