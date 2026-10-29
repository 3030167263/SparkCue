import { resolveAnswerQuestion } from './answerPolicy'
import { sourceQuoteUnits, type SourceQuoteUnit } from './sourceQuote'
import type { GenerateAnswerRequest } from './types'

type Context = Pick<GenerateAnswerRequest, 'question' | 'candidateContext' | 'evidence' | 'actualDialogue'>
const CONTACT = /(?:电子)?邮箱|手机(?:号码)?|联系(?:方式|电话)|电话号码|https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]+/iu
const LABELS = /^(?:个人信息|个人概况|工作经历|项目经历|教育背景|实习经历|技能专长|项目经验|工作经验|职业经历)[：:\s]*/u
const ACTION = /^(?:调研|协助|参与|负责|整理|搭建|建立|设计|输出|提供|累计|推动|通过|定期|熟悉|具备|完成|检验|验证|基于|围绕)/u

/** Deterministic oral views, with unchanged quotes and offsets for audit.
 * This compiler adds grammar only. It never derives a role, result or preference. */
export function spokenFactUnits(context: Context): { units: SourceQuoteUnit[]; omitted: number } {
  // Reuse the evidence allow-list, correction order, limits and fact facets.
  const original = sourceQuoteUnits({ ...context, question: resolveAnswerQuestion(context).question }), units: SourceQuoteUnit[] = [], seen = new Set<string>()
  let omitted = original.omitted
  const add = (unit: SourceQuoteUnit, quote: string, text: string, offset: number) => {
    if (!text || CONTACT.test(text) || text.length > 600 || seen.has(text)) return
    if (units.length >= 64) { omitted++; return }
    seen.add(text); units.push({ ...unit, id: `S${units.length + 1}`, quote, text, start: unit.start + offset, end: unit.start + offset + quote.length })
  }
  for (const unit of original.units) {
    if (unit.sourceId === 'candidate-name') { add(unit, unit.quote, unit.text, 0); continue }
    // A PDF header can share one line with the first real sentence. Split at
    // explicit field/bullet boundaries before filtering; never drop arbitrary
    // characters from the middle of a personal assertion.
    const pieces = [...unit.quote.matchAll(/[^•●\n]+/gu)]
    for (const piece of pieces) {
      let quote = piece[0].trim(), offset = piece.index! + piece[0].indexOf(quote)
      const page = quote.match(/^\[第\s*\d+\s*页\]\s*/u)?.[0] ?? ''
      quote = quote.slice(page.length); offset += page.length
      if (CONTACT.test(quote)) { omitted++; continue }
      const labels = quote.match(LABELS)?.[0] ?? ''
      quote = quote.slice(labels.length); offset += labels.length
      if (!quote || /^(?:姓名|年龄|求职意向|到岗时间|个人定位|演示|CV-|JD-)[：:\s]/u.test(quote)) continue
      let text = quote.replace(/^[\s·\-]+/u, '')
      if (!text || /^\d{4}[.年/-]/u.test(text)) continue
      const name = context.candidateContext?.name?.trim()
      if (name && text.startsWith(name) && !text.includes('个人信息')) text = `我${text.slice(name.length)}`
      // Employer/education headers are often joined to the first bullet.
      const header = text.match(/^(.{2,80}?)\s*·\s*(.{2,40}?)\s+\d{4}[.年/-]\d{1,2}(?:\s*[–—-]\s*(?:\d{4}[.年/-]\d{1,2}|至今))?\s*$/u)
      if (header) {
        const [, organization, position] = header
        text = /大学|学院|学校/u.test(organization) && !/实习|助理|经理|工程师/u.test(position)
          ? `我在${organization.trim()}学习${position.trim()}` : `我在${organization.trim()}担任${position.trim()}`
      } else if (ACTION.test(text)) text = `我${text}`
      // Unknown document titles, page furniture and contact blobs are never oral facts.
      if (/个人信息|\[第\s*\d+\s*页\]/u.test(text)) continue
      add(unit, quote, text, offset)
    }
  }
  return { units, omitted }
}

export function spokenFactRegistry(context: Context): string {
  const { units, omitted } = spokenFactUnits(context)
  return `本轮已核验的口述事实（编号仅本次有效；口述句只调整语法，原文单独留存）：\n${units.map(item => `${item.id} [${item.sourceId}] ${item.text}`).join('\n') || '无可用个人事实。'}${omitted ? `\n${omitted}项联系字段、文档装饰或容量外内容未作为口述事实。` : ''}`
}

/** Allow surface phrasing only; preserve content order, numbers, qualifiers,
 * negation and actor. This is deliberately not semantic similarity. */
export function matchesSpokenFact(text: string, unit: SourceQuoteUnit): boolean {
  const canonical = (value: string) => value.replace(/[。！？!?，,；;：:\s]/gu, '')
    .replace(/^(?:具体来说|这部分|其中|另外|并且|同时|并|也)/u, '')
    .replace(/^(?:我主要是|我主要|我是|我)/u, '').replace(/的(?:工作|任务)(?:是)?/u, '')
    .replace(/^(?:也|并|另外)/u, '')
    .replace(/(调研|协助|参与|负责|整理|提供|提交|通知)了/gu, '$1')
  const variants = [unit.text]
  const role = unit.text.match(/^我在(.+?)担任(.+)$/u)
  if (role && /\d{4}/u.test(unit.quote)) {
    variants.push(`在${role[1]}做过${role[2]}`, `我之前在${role[1]}担任${role[2]}`, `我在${role[1]}做${role[2]}`)
    for (const title of new Set([role[2], role[2].replace(/实习生$/u, '实习')])) for (const ending of ['时', '期间']) variants.push(`我在${role[1]}做${title}${ending}`)
  }
  const decision = unit.text.match(/^(.{2,24})决定(.+)$/u)
  if (decision) variants.push(`${decision[2]}由${decision[1]}决定`, `${decision[2]}是${decision[1]}定的`)
  // Subject stripping is only safe if the source itself is explicitly personal.
  if (!/^我(?!们)/u.test(unit.text) && /^我(?!们)/u.test(text)) return false
  return variants.some(value => canonical(text) === canonical(value))
}
