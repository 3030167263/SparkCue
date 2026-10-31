import { classifyAnswerTask, explicitAnswerParts, requestsPersonalContribution } from './answerPolicy'
import type { GenerateAnswerRequest } from './types'
import type { SourceQuoteUnit } from './sourceQuote'
import { spokenSourceText, namesSpokenEvent, type SpokenEventScope } from './spokenEvents'
import { analyzeActionRequest, matchesCandidateActor } from './actionRequest'
import { hasOwnActionHead } from './spokenFactSyntax'

type Context = Pick<GenerateAnswerRequest, 'question' | 'candidateContext' | 'evidence' | 'actualDialogue'>
const words = new Intl.Segmenter('zh', { granularity: 'word' })
const taskWords = new Set('当时 以前 过去 后来 之前 最近 目前 现在 本人 个人 亲手 亲自 部分 那部分 贡献 动作 团队 整个 你们 负责 承担 参与 主导 支持 工作 经历 具体 主要 说明 介绍 讲清楚 清楚 重点 数量 时间 原因 做法 方法 如何 怎样 怎么 什么 哪些 多少 为什么 分别 只有 只说 只要 说说 相关 实际 一共 最终 结果 以及 还有 其他 什么样'.split(' '))
const taskOnly = (text: string) => taskWords.has(text) || text === '自己' || /^(?:(?:亲手|亲自|个人|本人|具体|主要)?(?:做|干|负责|承担)(?:了|过)?(?:的|部分)?)$/u.test(text)
const functionWords = new Set('我你他她它的在做说讲来去是有了过吗呢啊那这和与再把从对因其哪谁怎何若为被将让给')
function namesLegacyEvent(question: string, text: string): boolean {
  const label = text.trim().match(/^(?:团队|公司|部门|我们)(?:完成|发布|上线)([^；;。\n]{2,60})[；;]/u)?.[1]?.trim()
  if (!label) return false
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  return new RegExp(`(?:^|[^\\p{L}\\p{N}]|当时|那次|关于|在)${escaped}`, 'u').test(question)
}
function terms(text: string): string[] {
  const result: string[] = []
  let single = ''
  const flush = () => { if (single.length >= 2 && !taskOnly(single)) result.push(single); single = '' }
  for (const word of words.segment(text)) {
    if (word.isWordLike && /^\p{Script=Han}$/u.test(word.segment) && !functionWords.has(word.segment)) { single += word.segment; continue }
    flush()
    if (word.isWordLike && word.segment.length >= 2 && !taskOnly(word.segment) && !functionWords.has(word.segment.replace(/[了过的]$/u, ''))) result.push(word.segment)
  }
  flush()
  return [...new Set(result)]
}
/** Do not infer a project relationship. Only retain the source sentence/block
 * which actually names the requested event. Semicolon clauses stay together.
 * A multi-part question selects the union of its explicitly requested topics. */
export function selectSpokenFactScope(context: Context, units: SourceQuoteUnit[]): { units: SourceQuoteUnit[]; reason?: string; excluded: number } {
  const task = classifyAnswerTask(context)
  // Keep the shared registry complete. Each explicit part gets its own scoped
  // allow-list in the task contract, using stable original source positions.
  if (explicitAnswerParts(task.question).length > 1) return { units, excluded: 0 }
  const personalFollowup = requestsPersonalContribution(context.question)
  const action = analyzeActionRequest(context.question)
  // Retain the actor's verified role as parsing context. Output eligibility is
  // selected separately by the task contract, not by deleting source context.
  const requestedContent = (unit: SourceQuoteUnit) => matchesCandidateActor(unit.baseText ?? unit.text, action)
  // Scalar personal fields already use sourceQuoteUnits' facet filtering.
  // Event selection must not reinterpret a salary synonym or remove a name.
  const namedEvent = ['open', 'personal-fact'].includes(task.kind) && units.some(unit => unit.eventScope && namesSpokenEvent(task.question, unit.eventScope))
  if (task.kind !== 'experience' && !personalFollowup && !namedEvent) return { units, excluded: 0 }
  const groups = new Map<string, { text: string; units: SourceQuoteUnit[]; event?: SpokenEventScope }>()
  for (const unit of units) {
    if (unit.sourceId === 'candidate-name') continue
    const source = spokenSourceText(context, unit.sourceId)
    if (unit.eventScope) {
      const eventSource = spokenSourceText(context, unit.eventScope.sourceId ?? unit.sourceId)
      const key = unit.eventScope.id, entry = groups.get(key) ?? { text: eventSource.slice(unit.eventScope.start, unit.eventScope.end), units: [], event: unit.eventScope }
      entry.units.push(unit); groups.set(key, entry); continue
    }
    // Keep an explicit experience title on the same non-blank block. A full
    // stop ends an event assertion; a semicolon may bind its team/person roles.
    const before = source.slice(0, unit.start), after = source.slice(unit.end)
    const preceding = [...before.matchAll(/[。！？!?]|\n\s*\n/gu)].at(-1)
    const start = preceding ? preceding.index! + preceding[0].length : 0
    const next = after.search(/[。！？!?]|\n\s*\n/u), end = next < 0 ? source.length : unit.end + next
    const key = `${unit.sourceId}:${start}:${end}`
    const entry = groups.get(key) ?? { text: source.slice(start, end), units: [] }
    entry.units.push(unit); groups.set(key, entry)
  }
  // Establish literal event references before filtering team/role facts from
  // personal answers. An event anchor is context, not the candidate's action.
  const namesKnownEvent = (query: string) => [...groups.values()].some(group => group.event ? namesSpokenEvent(query, group.event) : namesLegacyEvent(query, group.text))
  const explicitCurrent = personalFollowup && (/项目|经历/u.test(context.question) || namesKnownEvent(context.question))
  const requiresAntecedent = personalFollowup && action.requiresAntecedent
  const preceding = personalFollowup && (requiresAntecedent || action.contextualContribution) ? [...(context.actualDialogue?.turns ?? [])].reverse().find(turn => turn.speaker === 'interviewer' && turn.text !== context.question && (!requestsPersonalContribution(turn.text) || /项目|经历/u.test(turn.text) || namesKnownEvent(turn.text)))?.text : undefined
  const previous = preceding && classifyAnswerTask({ question: preceding }).kind !== 'scenario' ? preceding : undefined
  const missingReference = requiresAntecedent && !explicitCurrent && !previous
  let question = personalFollowup && !explicitCurrent && previous ? previous : task.question
  if (task.mixed) question = question.split(/再说说|再说|你如何理解|如何理解|怎么理解|谈谈.*理解/u)[0]
  const queries = question.split(/和|与|以及|分别|再说说/u).map(text => ({ text, terms: terms(text) })).filter(query => query.terms.length)
  if (!queries.length) {
    if (missingReference) return { units: [], excluded: units.length, reason: '当前实际对话没有明确所问事件，未从简历或AI建议猜测项目。请先确认是哪段经历。' }
    const direct = personalFollowup ? units.filter(requestedContent) : units
    return { units: direct, excluded: units.length - direct.length }
  }
  const linked = [...groups.values()].filter(group => !group.event && namesLegacyEvent(question, group.text))
  let legacyGroup = linked.length === 1 ? linked[0] : undefined
  if (missingReference) {
    // Legacy material may state “团队完成报表上线；我维护用例” without a
    // heading. Require the question to name that literal event description,
    // not merely share a generic action/object with one resume sentence.
    if (linked.length !== 1) return { units: [], excluded: units.length, reason: '当前问题和实际对话没有唯一对应的原文事件，未猜测本人经历。请先确认是哪段经历。' }
    legacyGroup = linked[0]
  }
  const selected = new Set<SourceQuoteUnit>()
  for (const query of queries) {
    const candidates = [...groups.values()].filter(group => !legacyGroup || group === legacyGroup)
    const named = candidates.filter(group => group.event && namesSpokenEvent(query.text, group.event))
    if (named.length) { for (const group of named) for (const unit of group.units) selected.add(unit); continue }
    if ([...groups.values()].some(group => group.event) && /项目/u.test(query.text)) continue
    const scored = candidates.map(group => ({ group, score: query.terms.reduce((sum, term) => sum + (group.text.includes(term) ? 1 : 0), 0) }))
    const best = Math.max(0, ...scored.map(row => row.score))
    if (best) for (const { group, score } of scored) if (score === best) for (const unit of group.units) selected.add(unit)
  }
  const scoped = units.filter(unit => selected.has(unit) && (!personalFollowup || requestedContent(unit)))
  // If no literal event matched, a direct narrowing can still quote the
  // immediately preceding real answer. Keep it on that turn; do not invent a
  // project relationship. Existing explicitly scoped facts stay preferred.
  if (!scoped.length && requiresAntecedent && !explicitCurrent) {
    const turns = [...(context.actualDialogue?.turns ?? [])]
    if (turns.at(-1)?.speaker === 'interviewer' && turns.at(-1)?.text === context.question) turns.pop()
    const last = turns.at(-1)
    const asked = turns.slice(0, -1).reverse().find(turn => turn.speaker === 'interviewer')
    if (last?.speaker === 'candidate' && asked && classifyAnswerTask({ question: asked.text }).kind === 'experience') {
      const direct = units.filter(unit => unit.sourceId === `turn:${last.id}` && hasOwnActionHead(unit.baseText ?? unit.text))
      if (direct.length) return { units: direct, excluded: units.length - direct.length,
        reason: '已承接紧邻的本人实际回答，只保留本人明确行动；未据此补写项目归属或其他职责。' }
    }
  }
  return { units: scoped, excluded: units.length - scoped.length,
    reason: scoped.length ? '已按当前问题的明确事件保留原文片段。岗位层面的其他职责不自动归入该事件。' : '本次资料未明确关联所问事件或本人行动。没有用无关简历片段填充个人回答。' }
}
