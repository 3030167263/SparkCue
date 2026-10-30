import type { GenerateAnswerRequest } from './types'
import type { SourceQuoteUnit } from './sourceQuote'
import { spokenFactForm } from './spokenGrammar'
import { contextualSpokenFact } from './spokenEvents'
import type { SpokenEventScope } from './spokenEvents'
export const EXPLICIT_CORRECTION = /^(?:纠正一下|更正一下|我更正|刚才说错了)[，,:：\s]/u
const number = /(?<![\d.])-?\d+(?:\.\d+)?[%％]?/gu
function sameEvent(current: SpokenEventScope, previous?: SpokenEventScope): boolean {
  const name = (text: string) => text.replace(/项目$/u, '').trim()
  return Boolean(previous && [previous.title, ...previous.aliases].some(title => name(title) === name(current.title)))
}
function numericKey(unit: SourceQuoteUnit): string | undefined {
  const text = unit.baseText ?? unit.text
  if (!/^我(?!们)/u.test(text) || /可能|大概|也许|似乎|如果|假设|记不清|不确定/u.test(text) || [...text.matchAll(number)].length !== 1) return
  const form = spokenFactForm(text).replace(/^实际/u, '')
  if (!/^(?:调研|访谈|维护|协助|参与|负责|整理|核对|校验|复核|记录|提交|处理|完成|统计|累计|(?:目前|当前|现在)?(?:税前)?(?:月薪|年薪|工资|薪资|收入))/u.test(form)) return
  return form.replace(number, '#')
}
/** Update only an unambiguous identical personal assertion's numeric field.
 * The original candidate turn remains the quote. Never rewrite saved resumes. */
export function preferExplicitNumericCorrections(units: SourceQuoteUnit[], context: Pick<GenerateAnswerRequest, 'actualDialogue'>): SourceQuoteUnit[] {
  const turns = [...(context.actualDialogue?.turns ?? [])].filter(turn => turn.speaker === 'candidate' && EXPLICIT_CORRECTION.test(turn.text)).sort((a, b) => b.timestamp - a.timestamp)
  const result = [...units], handled = new Set<string>()
  for (const turn of turns) {
    for (const candidate of units.filter(unit => unit.sourceId === `turn:${turn.id}`)) {
      const key = numericKey(candidate)
      if (!key || handled.has(key)) continue
      handled.add(key)
      const old = result.filter(unit => !unit.sourceId.startsWith('turn:') && !unit.correction && numericKey(unit) === key && (!candidate.eventScope || sameEvent(candidate.eventScope, unit.eventScope)))
      const events = new Set(old.map(unit => unit.eventScope?.id ?? unit.sourceId))
      const values = new Set(old.map(unit => (unit.baseText ?? unit.text).match(number)?.[0]))
      if (!old.length || events.size !== 1 || values.size !== 1) continue
      const previous = old[0], scope = previous.eventScope
      const baseText = candidate.baseText ?? candidate.text
      const next = { ...candidate, baseText, ...(scope ? { eventScope: scope, text: contextualSpokenFact(baseText, scope) } : {}), correction: { sourceId: candidate.sourceId, supersededSourceId: previous.sourceId, supersededQuote: previous.quote } }
      const position = result.indexOf(candidate)
      if (position >= 0) result[position] = next
      for (const item of old) { const index = result.indexOf(item); if (index >= 0) result.splice(index, 1) }
      for (const older of result.filter(unit => unit.sourceId.startsWith('turn:') && unit.sourceId !== candidate.sourceId && numericKey(unit) === key && (!candidate.eventScope || unit.eventScope && sameEvent(candidate.eventScope, unit.eventScope)) && turns.some(item => `turn:${item.id}` === unit.sourceId && item.timestamp < turn.timestamp))) {
        result.splice(result.indexOf(older), 1)
      }
    }
  }
  return result.map((unit, index) => ({ ...unit, id: `S${index + 1}` }))
}
