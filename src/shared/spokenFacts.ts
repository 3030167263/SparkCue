import { resolveAnswerQuestion } from './answerPolicy'
import { sourceQuoteUnits, type SourceQuoteUnit } from './sourceQuote'
import type { GenerateAnswerRequest } from './types'
import { spokenFactForm } from './spokenGrammar'
import { selectSpokenFactScope } from './spokenFactScope'
import { contextualSpokenFact, namesSpokenEvent, spokenEventScopes, spokenSourceText, type SpokenEventScope } from './spokenEvents'
import { EXPLICIT_CORRECTION, preferExplicitNumericCorrections } from './spokenCorrections'
import { hasOwnActionHead, spokenFactSurfaceForms } from './spokenFactSyntax'

type Context = Pick<GenerateAnswerRequest, 'question' | 'candidateContext' | 'evidence' | 'actualDialogue'>
const CONTACT = /(?:电子)?邮箱|手机(?:号码)?|联系(?:方式|电话)|电话号码|https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]+/iu
const LABELS = /^(?:个人信息|个人概况|工作经历|项目经历|教育背景|实习经历|技能专长|项目经验|工作经验|职业经历)[：:\s]*/u
const ACTION = /^(?:调研|访谈|维护|协助|参与|负责|整理|搭建|建立|设计|输出|提供|累计|推动|通过|定期|熟悉|具备|完成|检验|验证|基于|围绕)/u

/** In an actual answer, an omitted actor may continue only the same explicit
 * first-person sentence. A new sentence or another actor ends that ownership. */
function continuesCandidateAction(source: string, start: number, text: string): boolean {
  if (!hasOwnActionHead(`我${text}`)) return false
  const before = source.slice(0, start)
  const sentence = before.slice(Math.max(...['。', '！', '!', '？', '?', '；', ';', '\n'].map(mark => before.lastIndexOf(mark))) + 1)
  const clauses = sentence.split(/[，,]/u).map(clause => clause.trim()).filter(Boolean)
  if (!clauses.length || !hasOwnActionHead(clauses[0])) return false
  return clauses.every((clause, index) => index === 0 || hasOwnActionHead(clause) || hasOwnActionHead(`我${clause}`))
}

/** Deterministic oral views, with unchanged quotes and offsets for audit.
 * This compiler adds grammar only. It never derives a role, result or preference. */
export function spokenFactUnits(context: Context): { units: SourceQuoteUnit[]; omitted: number; scopeReason?: string; outsideScope?: number } {
  // Reuse the evidence allow-list, correction order, limits and fact facets.
  const original = sourceQuoteUnits({ ...context, question: resolveAnswerQuestion(context).question }, { preserveOccurrences: true }), units: SourceQuoteUnit[] = [], seen = new Set<string>()
  const sourceScopes = new Map<string, SpokenEventScope[]>()
  let omitted = original.omitted
  const add = (unit: SourceQuoteUnit, quote: string, text: string, offset: number, roleHeader = false) => {
    if (!text || CONTACT.test(text) || text.length > 600) return
    if (!sourceScopes.has(unit.sourceId)) sourceScopes.set(unit.sourceId, spokenEventScopes(unit.sourceId, spokenSourceText(context, unit.sourceId)))
    const start = unit.start + offset, end = start + quote.length
    const eventScope = sourceScopes.get(unit.sourceId)!.find(scope => start >= scope.start && start < scope.end)
    if (!roleHeader && eventScope && start >= eventScope.anchorStart && end <= eventScope.anchorEnd) return
    const baseText = text
    if (eventScope && !namesSpokenEvent(text, eventScope)) text = contextualSpokenFact(text, eventScope)
    const occurrence = `${eventScope?.id ?? `${unit.sourceId}:${unit.start}`}:${text}`
    if (seen.has(occurrence)) return
    if (units.length >= 64) { omitted++; return }
    seen.add(occurrence); units.push({ ...unit, id: `S${units.length + 1}`, quote, text, start, end, ...(eventScope ? { eventScope, baseText } : {}) })
  }
  for (const unit of original.units) {
    if (unit.sourceId === 'candidate-name') { add(unit, unit.quote, unit.text, 0); continue }
    // A PDF header can share one line with the first real sentence. Split at
    // explicit field/bullet boundaries before filtering; never drop arbitrary
    // characters from the middle of a personal assertion.
    if (!sourceScopes.has(unit.sourceId)) sourceScopes.set(unit.sourceId, spokenEventScopes(unit.sourceId, spokenSourceText(context, unit.sourceId)))
    const cuts = sourceScopes.get(unit.sourceId)!.flatMap(scope => [scope.anchorStart, scope.anchorEnd, scope.end]).map(position => position - unit.start)
    const pieces = [...unit.quote.matchAll(/[^•●\n]+/gu)].flatMap(piece => {
      const start = piece.index!, end = start + piece[0].length
      const positions = [...new Set([start, ...cuts.filter(position => position > start && position < end), end])].sort((a, b) => a - b)
      return positions.slice(0, -1).map((position, index) => ({ 0: unit.quote.slice(position, positions[index + 1]), index: position }))
    })
    for (const piece of pieces) {
      let quote = piece[0].trim(), offset = piece.index! + piece[0].indexOf(quote)
      const page = quote.match(/^\[第\s*\d+\s*页\]\s*/u)?.[0] ?? ''
      quote = quote.slice(page.length); offset += page.length
      if (CONTACT.test(quote)) { omitted++; continue }
      const labels = quote.match(LABELS)?.[0] ?? ''
      quote = quote.slice(labels.length); offset += labels.length
      if (/^(?:项目名称|项目|经历名称|活动名称)[：:]/u.test(quote)) continue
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
      } else if (unit.sourceId.startsWith('turn:')) {
        const source = spokenSourceText(context, unit.sourceId)
        if (!EXPLICIT_CORRECTION.test(source) && continuesCandidateAction(source, unit.start + offset, text)) text = `我${text}`
      } else if (ACTION.test(text)) text = `我${text}`
      // Unknown document titles, page furniture and contact blobs are never oral facts.
      if (/个人信息|\[第\s*\d+\s*页\]/u.test(text)) continue
      add(unit, quote, text, offset, Boolean(header))
    }
  }
  const scope = selectSpokenFactScope(context, preferExplicitNumericCorrections(units, context))
  return { units: scope.units, omitted, ...(scope.reason ? { scopeReason: scope.reason, outsideScope: scope.excluded } : {}) }
}

export function spokenFactRegistry(context: Context): string {
  const { units, omitted, scopeReason, outsideScope } = spokenFactUnits(context)
  const events = new Map(units.flatMap(unit => unit.eventScope ? [[unit.eventScope.id, unit.eventScope] as const] : []))
  const eventText = [...events.values()].map(scope => `${units.filter(unit => unit.eventScope?.id === scope.id).map(unit => unit.id).join('、')} 对应原文事件“${scope.title}”${scope.aliases.length ? `（原文简称：${scope.aliases.join('、')}）` : ''}。`).join('\n')
  const corrections = units.filter(unit => unit.correction).map(unit => `${unit.id}：${unit.text}（来自本人明确更正，本轮采用该数字，不要求再次确认；原资料保留不改写）。`).join('\n')
  return `本轮已核验的口述事实（编号仅本次有效；口述句只调整语法，原文单独留存）：\n${units.map(item => `${item.id} [${item.sourceId}] ${item.text}`).join('\n') || '无可用个人事实。'}${eventText ? `\n原文明确的事件范围（不是新增个人事实）：\n${eventText}` : ''}${corrections ? `\n本场最新明确数字更正：\n${corrections}` : ''}${scopeReason ? `\n${scopeReason} 本轮排除${outsideScope}条范围外片段。` : ''}${omitted ? `\n${omitted}项联系字段、文档装饰或容量外内容未作为口述事实。` : ''}`
}

/** Allow surface phrasing only; preserve content order, numbers, qualifiers,
 * negation and actor. This is deliberately not semantic similarity. */
export function matchesSpokenFact(text: string, unit: SourceQuoteUnit): boolean {
  // A role sentence may prepend its verified first-person actor before this
  // check. An unowned continuation must not establish that actor by itself.
  if (/^(?:具体)?做的是/u.test(text)) return false
  const variants = [unit.text, ...(unit.baseText ? [unit.baseText] : []), ...spokenFactSurfaceForms(unit), ...(unit.eventScope && unit.baseText ? unit.eventScope.aliases.map(alias => contextualSpokenFact(unit.baseText!, unit.eventScope!, alias)) : [])]
  // Move only the explicit first-person subject around its source heading.
  // Keep the complete action unchanged. Team/manager statements cannot gain I.
  if (unit.eventScope && unit.baseText?.startsWith('我') && !unit.baseText.startsWith('我们')) {
    for (const title of [unit.eventScope.title, ...unit.eventScope.aliases]) {
      const names = unit.eventScope.kind === 'project'
        ? [title.endsWith('项目') ? title : `${title}项目`, title.replace(/项目$/u, '')] : [title]
      for (const name of new Set(names)) for (const location of ['', '中', '里']) {
        variants.push(`我在${name}${location}${unit.baseText.slice(1)}`)
      }
    }
  }
  const role = unit.text.match(/^我在(.+?)担任(.+)$/u)
  if (role && /\d{4}/u.test(unit.quote)) {
    variants.push(`在${role[1]}做过${role[2]}`, `我之前在${role[1]}担任${role[2]}`, `我在${role[1]}做${role[2]}`)
  }
  // Subject stripping is only safe if the source itself is explicitly personal.
  if (!/^我(?!们)/u.test(unit.baseText ?? unit.text) && /^我(?!们)/u.test(text)) return false
  return variants.some(value => spokenFactForm(text) === spokenFactForm(value))
}
