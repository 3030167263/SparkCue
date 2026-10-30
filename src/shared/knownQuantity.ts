import type { SourceQuoteUnit } from './sourceQuote'
import { spokenFactForm } from './spokenGrammar'
import { namesSpokenEvent } from './spokenEvents'
/** A bounded scalar projection. No synonyms, unit conversion or inferred totals. */
export function knownQuantityFact(question: string, units: SourceQuoteUnit[]): { unit: SourceQuoteUnit; text: string } | undefined {
  const asked = question.match(/(?:多少|几)\s*(人次|条|份|个|位|人|项|次)([^，,。！？?；;\s]*)/u)
  if (!asked || /如果|假设|假如|可能|预计|期望|计划|至少|最多|不超过|超过|增加|减少|分别|各自|团队|同事|主管|别人|我们|两人|合计|加起来/u.test(question)) return
  const object = asked[2].replace(/(?:呢|吗|呀|啊)$/u, '')
  const matches: Array<{ unit: SourceQuoteUnit; text: string }> = []
  for (const unit of units) {
    const base = unit.baseText ?? unit.text
    if (!/^我(?!们)/u.test(base) || /可能|大概|大约|不确定|假设|计划|至少|最多/u.test(base)) continue
    const field = spokenFactForm(base).replace(/^实际/u, '').match(/^(整理|维护|核对|校验|复核|记录|访谈|统计|提交|处理|完成)(\d+)(人次|条|份|个|位|人|项|次)(.*)$/u)
    if (!field || !question.includes(field[1]) || field[3] !== asked[1] || object && !field[4].endsWith(object)) continue
    if (unit.eventScope ? !namesSpokenEvent(question, unit.eventScope) : /项目/u.test(question)) continue
    matches.push({ unit, text: `${field[2]}${field[3]}` })
  }
  // Multiple occurrences or events remain ambiguous; do not pick a number.
  return matches.length === 1 ? matches[0] : undefined
}
