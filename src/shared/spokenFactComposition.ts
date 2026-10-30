import type { SourceQuoteUnit } from './sourceQuote'
import { contextualSpokenFact } from './spokenEvents'

// Bounded subject/action syntax, not a similarity score. Unrecognized clauses
// remain separate; 我爸/我负责的团队 must not become the subject 我 when joined.
const OWN_ACTION = /^我(?:(?:没有|从未|未|不曾|曾经|主要|实际|独立|亲自))*(?:协助|参与|负责|整理|校验|核对|记录|维护|复核|提交|访谈|完成|调研|统计|处理|累计|设计|开发|测试|汇总|梳理|收集|跟进|对接|编写|推动)(?![了过]?的)/u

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
    const scope = unit.eventScope, base = unit.baseText
    const ownAction = scope && base && OWN_ACTION.test(base) && !base.includes('的')
      && unit.text === contextualSpokenFact(base, scope)
    if (!ownAction) return this.close() + prefix + unit.text + (/[。！？!?]$/u.test(unit.text) ? '' : '。') + '\n'
    const predicate = base.slice(1)
    if (!prefix && this.open?.eventId === scope.id && this.open.partId === partId
      && this.open.factIds.length < 3 && this.open.text.length + predicate.length < 160) {
      const text = `，${predicate}`
      this.open.factIds.push(unit.id); this.open.text += text
      return text
    }
    const ending = this.close()
    this.open = { eventId: scope.id, partId, actor: '我', factIds: [unit.id], text: prefix + unit.text }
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
  const location = core.match(/^(?:我|本人)?在(.+?)(?:里面|当中|中|里|上|内)$/u)
  if (!location) return
  const name = (value: string) => value.replace(/项目$/u, '').trim().toLocaleLowerCase('en-US')
  const eventIds = [...new Set(units.flatMap(unit => unit.eventScope && [unit.eventScope.title, ...unit.eventScope.aliases].some(title => name(title) === name(location[1])) ? [unit.eventScope.id] : []))]
  return { text, eventIds }
}
