import type { GenerateAnswerRequest } from './types'
import type { SourceQuoteUnit } from './sourceQuote'
import { spokenFactForm } from './spokenGrammar'
import { contextualSpokenFact } from './spokenEvents'
import type { SpokenEventScope } from './spokenEvents'
import { CORRECTION_INTRO_ONLY, EXPLICIT_CORRECTION } from './spokenCorrectionGrammar'
import { hasOwnActionHead } from './spokenFactSyntax'
export { EXPLICIT_CORRECTION } from './spokenCorrectionGrammar'
const number = /(?<![\d.])-?\d+(?:\.\d+)?[%％]?/gu
function sameEvent(current: SpokenEventScope, previous?: SpokenEventScope): boolean {
  const name = (text: string) => text.replace(/项目$/u, '').trim()
  return Boolean(previous && [previous.title, ...previous.aliases].some(title => name(title) === name(current.title)))
}
function numericKey(unit: SourceQuoteUnit): string | undefined {
  const text = unit.baseText ?? unit.text
  if (!/^我(?!们)/u.test(text) || /可能|大概|也许|似乎|如果|假设|记不清|不确定/u.test(text) || [...text.matchAll(number)].length !== 1) return
  const form = spokenFactForm(text).replace(/^实际/u, '')
  if (/^(?:没有|从未|未|不曾|不是)/u.test(form)) return
  if (!hasOwnActionHead(`我${form}`) && !/^(?:目前|当前|现在)?(?:税前)?(?:月薪|年薪|工资|薪资|收入)/u.test(form)) return
  return form.replace(number, '#')
}
/** Update only an unambiguous identical personal assertion's numeric field.
 * The original candidate turn remains the quote. Never rewrite saved resumes. */
export function preferExplicitNumericCorrections(units: SourceQuoteUnit[], context: Pick<GenerateAnswerRequest, 'actualDialogue'>): SourceQuoteUnit[] {
  const turns = [...(context.actualDialogue?.turns ?? [])].filter(turn => turn.speaker === 'candidate' && EXPLICIT_CORRECTION.test(turn.text)).sort((a, b) => b.timestamp - a.timestamp)
  const result = [...units], handled = new Set<string>(), provisional = new Set<SourceQuoteUnit>()
  for (const turn of turns) {
    for (const original of units.filter(unit => unit.sourceId === `turn:${turn.id}`)) {
      let candidate = original
      const base = original.baseText ?? original.text
      const prefix = turn.text.slice(0, original.start).trim().replace(/[，,:：\s]+$/u, '')
      if (!/^我/u.test(base) && CORRECTION_INTRO_ONLY.test(prefix)) {
        const inferred = { ...original, baseText: `我${base}`, text: `我${base}` }
        // An omitted subject can bind only to one unchanged known personal
        // field below. Never publish this tentative actor assignment by itself.
        if (numericKey(inferred)) { candidate = inferred; provisional.add(original) }
      }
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
      const position = result.indexOf(original)
      if (position >= 0) result[position] = next
      for (const item of old) { const index = result.indexOf(item); if (index >= 0) result.splice(index, 1) }
      for (const older of result.filter(unit => unit.sourceId.startsWith('turn:') && unit.sourceId !== candidate.sourceId && numericKey(unit) === key && (!candidate.eventScope || unit.eventScope && sameEvent(candidate.eventScope, unit.eventScope)) && turns.some(item => `turn:${item.id}` === unit.sourceId && item.timestamp < turn.timestamp))) {
        result.splice(result.indexOf(older), 1)
      }
    }
  }
  return result.filter(unit => !provisional.has(unit)).map((unit, index) => ({ ...unit, id: `S${index + 1}` }))
}
