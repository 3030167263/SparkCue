import type { SourceQuoteUnit } from './sourceQuote'
import { namesSpokenEvent } from './spokenEvents'
import { askedLiteralCount, personalLiteralCount } from './literalCount'

export function quantityOnlyDirective(question: string): boolean | undefined {
  let selected: boolean | undefined
  for (const match of question.matchAll(/(?:只|仅)(?:报|说|回答|给出|需要|要)(?:出)?(?:数量|数字|个数|数值)/gu)) {
    selected = !/(?:不要|别|无需|不必|不能|不应该|不是|不)$/u.test(question.slice(0, match.index))
  }
  return selected
}
export function requestsQuantityOnly(question: string): boolean { return quantityOnlyDirective(question) === true }
function explicitlyNamesQuantityEvent(question: string, unit: SourceQuoteUnit): boolean {
  const scope = unit.eventScope
  if (!scope) return !/项目/u.test(question)
  if (!namesSpokenEvent(question, scope)) return false
  // Scalar recovery must not treat 新星岚 as 星岚 merely because the title is
  // a substring. Require a literal title at a question/preposition boundary.
  return [scope.title, ...scope.aliases].some(name => {
    const word = name.replace(/项目$/u, '').trim().replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    return word && new RegExp(`(?:^|[^\\p{L}\\p{N}_-]|在|关于|针对|说的是|问的是)${word}(?:项目|(?=$|[^\\p{L}\\p{N}_-]))`, 'iu').test(question)
  })
}
/** A bounded scalar projection. No synonyms, unit conversion or inferred totals. */
export function knownQuantityFact(question: string, units: SourceQuoteUnit[]): { unit: SourceQuoteUnit; text: string } | undefined {
  const asked = askedLiteralCount(question)
  if (!asked || /如果|假设|假如|可能|预计|期望|计划|至少|最多|不超过|超过|增加|减少|分别|各自|团队|同事|主管|别人|我们|两人|合计|加起来|以及|并且|同时|如何|怎么|怎样|为什么/u.test(question)) return
  const matches: Array<{ unit: SourceQuoteUnit; text: string }> = []
  for (const unit of units) {
    const base = unit.baseText ?? unit.text
    const field = personalLiteralCount(base)
    if (!field || !question.includes(field.predicate) || field.unit !== asked.unit || asked.object && !field.object.endsWith(asked.object)) continue
    if (/(?:没有|没|从未|不曾|未曾|未能|不|未)$/u.test(question.slice(0, question.indexOf(field.predicate)))) continue
    if (!explicitlyNamesQuantityEvent(question, unit)) continue
    matches.push({ unit, text: `${field.value}${field.unit}` })
  }
  // Multiple occurrences or events remain ambiguous; do not pick a number.
  return matches.length === 1 ? matches[0] : undefined
}
