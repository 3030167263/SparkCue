import { describe, expect, it } from 'vitest'
import { buildGroupPromptContext, detectDiscussionNode, groupAdviceNode, shouldRetractGroupAdvice, validateGroupPromptContext, DEFAULT_DISCUSSION_RULES } from '../src/shared/groupAssistance'
import { createGroupInterview, DEFAULT_GROUP_CONFIG } from '../src/shared/groupInterview'
import type { InterviewSession, TranscriptSegment } from '../src/shared/types'
const segment = (text: string, extra: Partial<TranscriptSegment> = {}): TranscriptSegment => ({ id: 't1', utteranceId: 'u1', speaker: 'mixed', kind: 'final', text, timestamp: 10000, ...extra })
const session = (): InterviewSession => ({ id: 'g', title: '讨论', targetRole: '产品', startedAt: 1000, documentIds: [], answers: [], transcripts: [], groupInterview: createGroupInterview({ ...DEFAULT_GROUP_CONFIG, enabled: true, mode: 'discussion', topic: '提升留存' }) })
describe('group discussion nodes and attributed context', () => {
  it('uses only group metadata when transcript memory supplies attributed speech', () => {
    const active = session(); active.transcripts = [segment('不应重复发送的旧发言。')]
    const context = buildGroupPromptContext(active, groupAdviceNode(active, undefined, 'manual'), 10000, true)!
    expect(context.context).toContain('提升留存')
    expect(context.context).not.toContain('不应重复发送')
    expect(context.rules).toBe(DEFAULT_DISCUSSION_RULES)
  })
  it('retracts corrected automatic questions but keeps intentional manual advice and peer discussion nodes', () => {
    const active = session()
    active.groupInterview!.participants.push({ id: 'p', name: 'A', role: 'peer', source: 'mixed', createdAt: 1 })
    active.transcripts = [segment('轮到你说说。', { participantId: 'p' })]
    const node = groupAdviceNode(active, active.transcripts[0], 'addressed')
    expect(shouldRetractGroupAdvice(active, node)).toBe(false)
    active.groupInterview!.config.mode = 'panel'
    expect(shouldRetractGroupAdvice(active, node)).toBe(true)
    expect(shouldRetractGroupAdvice(active, { ...node, kind: 'manual' })).toBe(false)
    active.transcripts[0].speaker = 'candidate'
    expect(shouldRetractGroupAdvice(active, node)).toBe(true)
  })
  it('retains ordinary viewpoints without making every sentence an advice trigger', () => {
    expect(detectDiscussionNode(session(), segment('我觉得可以从新手引导开始。'))).toBeUndefined()
    expect(detectDiscussionNode(session(), segment('轮到你说说方案。', { kind: 'partial' }))).toBeUndefined()
  })
  it.each([['轮到你发言了。', 'addressed'], ['我们先明确讨论目标。', 'clarify'], ['我不同意这个方向。', 'disagreement'], ['请总结一下目前的方案。', 'summary'], ['时间不多了，最后形成结论。', 'closing']])('recognizes %s as %s', (text, kind) => {
    expect(detectDiscussionNode(session(), segment(text), undefined, 12000)?.kind).toBe(kind)
  })
  it('never treats my actual contribution as a trigger from another person', () => {
    expect(detectDiscussionNode(session(), segment('我来总结一下。', { speaker: 'candidate' }))).toBeUndefined()
  })
  it('deduplicates a corrected node and bounds incidental advice, without losing direct invitations', () => {
    const active = session(), previous = groupAdviceNode(active, segment('我不同意。'), 'disagreement', 10000)
    expect(detectDiscussionNode(active, segment('我不同意这个方案。'), previous, 11000)).toBeUndefined()
    expect(detectDiscussionNode(active, segment('总结一下。', { id: 't2', utteranceId: 'u2' }), previous, 11000)).toBeUndefined()
    expect(detectDiscussionNode(active, segment('轮到你。', { id: 't2', utteranceId: 'u2' }), previous, 11000)?.kind).toBe('addressed')
    expect(detectDiscussionNode(active, segment('轮到你。', { id: 'new-id', utteranceId: 'u1' }), previous, 21000)).toBeUndefined()
  })
  it('keeps peer viewpoints apart from mine, labels tentative consensus, and snapshots rules', () => {
    const active = session(); active.transcripts = [segment('我同意这个方向。'), segment('我的建议是先做小范围验证。', { id: 't2', speaker: 'candidate' })]
    const node = groupAdviceNode(active, active.transcripts[0], 'summary', 10000)
    const context = buildGroupPromptContext(active, node)!
    expect(context.rules).toBe(DEFAULT_DISCUSSION_RULES)
    expect(context.context).toContain('不代表全组已形成共识')
    expect(context.context.split('本人实际发言')[1].split('原文中的一致')[0]).not.toContain('我同意这个方向')
    validateGroupPromptContext(context)
    active.groupInterview!.config.discussionRules = ''
    expect(buildGroupPromptContext(active, node)?.rules).toBe('')
    expect(context.rules).toBe(DEFAULT_DISCUSSION_RULES)
  })
  it('limits long context and rejects malformed request metadata', () => {
    const active = session(); active.transcripts = Array.from({ length: 100 }, (_, i) => segment('长文'.repeat(1000), { id: `t${i}` }))
    const context = buildGroupPromptContext(active, groupAdviceNode(active, undefined, 'manual', 10000))!
    expect(context.context.length).toBeLessThanOrEqual(16000)
    expect(() => validateGroupPromptContext({ ...context, rules: 'a'.repeat(10001) })).toThrow()
  })
  it('retains earlier attributed viewpoints and my contribution beyond the recent window', () => {
    const active = session()
    active.groupInterview!.participants.push({ id: 'p1', name: '候选人 A', role: 'peer', source: 'mixed', createdAt: 1 })
    active.transcripts = [segment('此前我建议先降低新用户上手成本。', { participantId: 'p1' }), segment('我建议验证首日路径。', { id: 'mine', speaker: 'candidate' }), ...Array.from({ length: 40 }, (_, index) => segment(`后续讨论 ${index}`, { id: `later-${index}` }))]
    const context = buildGroupPromptContext(active, groupAdviceNode(active, undefined, 'manual'))!
    expect(context.context).toContain('[t1] 候选人 A')
    expect(context.context).toContain('[mine] 我建议验证首日路径')
  })
})
