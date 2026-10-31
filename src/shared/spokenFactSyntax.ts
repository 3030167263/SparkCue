import type { SourceQuoteUnit } from './sourceQuote'
import { contextualSpokenFact } from './spokenEvents'

const OWN_ACTION = /^我(?:(?:没有|从未|未|不曾|曾经|主要|实际|独立|亲自))*(?:协助|参与|负责|整理|校验|核验|核对|对照|检查|记录|维护|复核|提交|访谈|完成|调研|统计|处理|累计|设计|开发|测试|汇总|梳理|收集|跟进|对接|编写|推动)(?![了过]?的)/u
export function hasSimpleOwnAction(unit: SourceQuoteUnit): boolean {
  const base = unit.baseText ?? unit.text
  return hasOwnActionHead(base) && !base.includes('的')
}
/** The source actor and action head, without treating a relative clause as an action. */
export function hasOwnActionHead(text: string): boolean { return OWN_ACTION.test(text) }

/** Check a literal source actor, without transferring its action to 我. */
export function hasSimpleActorAction(unit: SourceQuoteUnit, actor: string): boolean {
  const base = unit.baseText ?? unit.text
  return Boolean(actor && base.startsWith(actor) && hasSimpleOwnAction({ ...unit, baseText: `我${base.slice(actor.length)}` }))
}

/** Syntax derived from a source atom, never from a model assertion. Unknown
 * syntax has no representation here and continues through exact matching. */
export type SpokenFactSyntax =
  | { kind: 'own-action'; actor: '我'; predicate: string; eventId: string }
  | { kind: 'candidate-role'; actor: '我'; role: string; location: string; eventId: string }
  | { kind: 'decision'; actor: string; object: string }

export function spokenFactSyntax(unit: SourceQuoteUnit): SpokenFactSyntax | undefined {
  const base = unit.baseText ?? unit.text, scope = unit.eventScope
  if (scope) {
    const role = base.match(/^我在([^，,。；;]+)担任([^，,。；;]+)$/u)
    const names = [scope.title, ...scope.aliases].flatMap(name => scope.kind === 'project' && !name.endsWith('项目') ? [name, `${name}项目`] : [name])
    const location = role?.[1].replace(/\s*[（(](?:简称|又称|英文名).*$/u, '').trim()
    const declaredLocation = role && location && names.includes(location) && (names.includes(role[1]) || scope.aliases.length > 0 && scope.anchorQuote.includes(role[1]))
    if (role && declaredLocation && !/没有|并非|不是|不曾|未曾|假设|如果/u.test(role[2])) return { kind: 'candidate-role', actor: '我', role: role[2], location, eventId: scope.id }
    // Relative/possessive clauses can change the subject. Preserve them whole.
    if (hasSimpleOwnAction(unit) && unit.text === contextualSpokenFact(base, scope)) return { kind: 'own-action', actor: '我', predicate: base.slice(1), eventId: scope.id }
  }
  const decision = base.match(/^([^，,。；;]{1,24})决定([^，,。；;]+)$/u)
  if (decision && !/没有|并非|不是|不曾|未曾|从未|不|未|没|可能|计划|准备|打算|如果|假设|会|曾经|已经/u.test(decision[1])) return { kind: 'decision', actor: decision[1], object: decision[2] }
}

/** Reorder a complete source relation. Keep its actor, object and event;
 * never approve a new role, action or result by overlapping words. */
export function spokenFactSurfaceForms(unit: SourceQuoteUnit): string[] {
  const syntax = spokenFactSyntax(unit), scope = unit.eventScope
  if (!syntax) return []
  if (syntax.kind === 'candidate-role' && scope) {
    return [scope.title, ...scope.aliases].flatMap(title => {
      const names = scope.kind === 'project' && !title.endsWith('项目') ? [title, `${title}项目`] : [title]
      return names.flatMap(name => ['', '中', '里'].flatMap(location => [
        `我在${name}${location}担任${syntax.role}`, `我在${name}${location}是${syntax.role}`,
        `在${name}${location}，我担任${syntax.role}`, `在${name}${location}，我是${syntax.role}`
      ]))
    })
  }
  if (syntax.kind === 'own-action' && scope) {
    // These are presentations of this exact predicate, not inferred work.
    // A bare continuation is accepted separately only after a verified role.
    const forms = ['我具体做的是', '我主要做的是', '我实际做的是', '我亲手做的是', '我亲自做的是', '我做的是'].map(prefix => prefix + syntax.predicate)
    const counted = syntax.predicate.match(/^([^\d]+)(\d+(?:\.\d+)?(?:条|个|份|项|位|名|次|人))(.+)$/u)
    if (counted && !/没有|从未|不曾|未|不/u.test(counted[1])) {
      const [, action, quantity, object] = counted
      forms.push(`我${action}的是${quantity}${object}`, `${object}这块我${action}的是${quantity}${object}`)
    }
    return [...forms, ...[scope.title, ...scope.aliases].flatMap(title => forms.map(form => contextualSpokenFact(form, scope, title)))]
  }
  if (syntax.kind !== 'decision') return []
  const forms = [`${syntax.object}由${syntax.actor}决定`, `${syntax.object}是${syntax.actor}决定的`, `${syntax.object}是由${syntax.actor}决定的`, `${syntax.object}是${syntax.actor}定的`]
  return scope ? [...forms, ...[scope.title, ...scope.aliases].flatMap(title => forms.map(form => contextualSpokenFact(form, scope, title)))] : forms
}
