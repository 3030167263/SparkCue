import type { SourceQuoteUnit } from './sourceQuote'
import { spokenFactSyntax } from './spokenFactSyntax'

export interface SpokenFactComposition {
  eventId: string
  partId: string
  actor: '我'
  factIds: string[]
  text: string
}

/** Compose selected source atoms, never model-written assertions. The first
 * atom is emitted immediately. Only its terminal punctuation is deferred so
 * another action of the same person/event/part can continue the sentence. */
export class SpokenFactComposer {
  private groups: SpokenFactComposition[] = []
  private open?: SpokenFactComposition

  write(unit: SourceQuoteUnit, partId: string, prefix = ''): string {
    const syntax = spokenFactSyntax(unit)
    if (!syntax || syntax.kind === 'decision') return this.close() + prefix + unit.text + (/[。！？!?]$/u.test(unit.text) ? '' : '。') + '\n'
    const predicate = syntax.kind === 'own-action' ? syntax.predicate : undefined
    if (predicate && !prefix && this.open?.eventId === syntax.eventId && this.open.partId === partId
      && this.open.factIds.length < 3 && this.open.text.length + predicate.length < 160) {
      const text = `，${predicate}`
      this.open.factIds.push(unit.id); this.open.text += text
      return text
    }
    const ending = this.close()
    this.open = { eventId: syntax.eventId, partId, actor: '我', factIds: [unit.id], text: prefix + unit.text }
    this.groups.push(this.open)
    return ending + this.open.text
  }

  close(): string {
    if (!this.open) return ''
    const ending = /[。！？!?]$/u.test(this.open.text) ? '\n' : '。\n'
    this.open.text += ending
    this.open = undefined
    return ending
  }

  composed(): SpokenFactComposition[] {
    return this.groups.filter(group => group.factIds.length > 1).map(group => ({ ...group, factIds: [...group.factIds], text: group.text.trim() }))
  }
}

export type SpokenPresentationLead = { text: string; eventIds?: string[] }

/** A location/ordinal without an action is presentation, not a fact. Do not
 * turn it into a sentence. Event names must be literal source titles/aliases. */
export function spokenPresentationLead(text: string, units: SourceQuoteUnit[]): SpokenPresentationLead | undefined {
  const core = text.replace(/[，,。！？!?：:\s]+$/gu, '')
  if (/^(?:[一二三四五六七八九十]是|第[一二三四五六七八九十\d]+(?:点|项|部分))$/u.test(core)) return { text }
  // A topic label is never a standalone spoken sentence. Suppressing it does
  // not assign its topic or event to the next fact; source scope still applies.
  if (/^[^，,。！？!?；;：:]{1,24}(?:这边|那边)$/u.test(core)) return { text }
  const location = core.match(/^(?:我|本人)?在(.+?)(?:里面|当中|中|里|上|内)$/u)
  if (!location) return
  const name = (value: string) => value.replace(/项目$/u, '').trim().toLocaleLowerCase('en-US')
  const eventIds = [...new Set(units.flatMap(unit => unit.eventScope && [unit.eventScope.title, ...unit.eventScope.aliases].some(title => name(title) === name(location[1])) ? [unit.eventScope.id] : []))]
  return { text, eventIds }
}
