import { describe, expect, it } from 'vitest'
import { buildConversationMemory, captureActualDialogue, dialogueExcerptText, type ActualDialogueSnapshot } from '../src/shared/conversationMemory'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { preparePromptExecution } from '../src/main/services/promptRuntime'
import type { GenerateAnswerRequest, InterviewSession } from '../src/shared/types'

const snapshot = (): ActualDialogueSnapshot => ({ sessionId: 'session-one', capturedAt: 500, turns: Array.from({ length: 30 }, (_, i) => ({
  id: `t-${i}`, speaker: i % 2 ? 'candidate' : 'interviewer', label: i % 2 ? '我' : '面试官', timestamp: i + 1,
  text: i === 1 ? '我负责会员迁移的用户访谈，没有参与支付开发。' : i === 2 ? '纠正一下，会员迁移最终覆盖的是老用户，不是新增用户。' : `这是另一段讨论${i}。`
})) })
const request = (actualDialogue?: ActualDialogueSnapshot): GenerateAnswerRequest => ({
  requestId: 'memory-test', providerId: 'mock', stage: 'final', question: '会员迁移那块你具体负责什么？', role: '产品经理', answerLength: 'standard', groundingLevel: 5,
  transcriptContext: 'AI_SUGGESTION_NOT_SPOKEN', actualDialogue, evidence: [], customInstructions: '', language: 'zh', framework: 'direct'
})

describe('actual dialogue rolling memory', () => {
  it('captures final transcripts only, never answer records; request snapshot survives later edits', () => {
    const session = { id: 's', transcripts: [
      { id: 'one', speaker: 'candidate', kind: 'final', text: '我只负责访谈。', timestamp: 1 },
      { id: 'two', speaker: 'interviewer', kind: 'partial', text: '那你的', timestamp: 2 },
      { id: 'three', speaker: 'mixed', kind: 'final', text: '身份不确定的发言', timestamp: 3 }
    ], answers: [{ answer: '我主导全部开发并增长100倍。' }] } as unknown as InterviewSession
    const captured = captureActualDialogue(session, 4)!
    expect(captured.turns).toHaveLength(2)
    expect(captured.turns[1].label).toBe('待确认')
    expect(JSON.stringify(captured)).not.toMatch(/100倍|那你的/)
    session.transcripts[0].text = '新的修改'
    expect(captured.turns[0].text).toBe('我只负责访谈。')
  })

  it('recalls relevant older sources, paired context and corrections with exact positions', () => {
    const source = snapshot()
    const memory = buildConversationMemory(source, '会员迁移是怎么做的？')
    expect(memory.recent).toHaveLength(12)
    expect(memory.recalled.some((item) => item.turnId === 't-1')).toBe(true)
    expect(memory.recalled.some((item) => item.turnId === 't-2')).toBe(true)
    expect(memory.omittedTurns).toBeGreaterThan(0)
    for (const item of [...memory.recent, ...memory.recalled]) expect(item.text).toBe(source.turns.find((turn) => turn.id === item.turnId)!.text.slice(item.start, item.end))
    expect(dialogueExcerptText(memory.recalled)).toContain('没有参与支付开发')
    expect(JSON.stringify(source)).not.toContain('local-extractive-v1')
  })

  it('rebuilds from originals for a new question or corrected transcript without summary drift', () => {
    const source = snapshot()
    source.turns[7].text = '另一个项目是报销系统。'
    const first = buildConversationMemory(source, '会员迁移')
    const next = buildConversationMemory(source, '报销系统')
    expect(next.recalled.some((item) => item.turnId === 't-7')).toBe(true)
    source.turns[1].text = '更正：我只旁听了会员访谈。'
    expect(dialogueExcerptText(buildConversationMemory(source, '会员访谈').recalled)).toContain('只旁听')
    expect(dialogueExcerptText(first.recalled)).toContain('我负责')
  })

  it('deduplicates ASR revisions and marks long source windows without joining unrelated fragments', () => {
    const source = snapshot()
    source.turns.push({ ...source.turns[1], id: 'revised', utteranceId: 'u', timestamp: 31, text: '我负责会员。' })
    source.turns.push({ ...source.turns[1], id: 'revised2', utteranceId: 'u', timestamp: 32, text: '前文'.repeat(2000) + '最终更正：只负责访谈。' })
    const memory = buildConversationMemory(source, '会员', 300, 100)
    expect(memory.totalTurns).toBe(31)
    expect(memory.truncatedTurns).toBeGreaterThan(0)
    expect(memory.contentCharacters).toBeLessThanOrEqual(400)
    expect(memory.recent.at(-1)?.text).toContain('最终更正')
    expect(memory.recent.at(-1)?.partial).toBe(true)
  })

  it('rejects invalid snapshots instead of interpreting assistant records as actual speech', () => {
    const source = snapshot()
    source.turns[0].speaker = 'assistant' as never
    expect(() => buildConversationMemory(source, 'test')).toThrow('片段无效')
    expect(() => buildConversationMemory({ ...snapshot(), turns: Array(10001).fill(snapshot().turns[0]) }, 'test')).toThrow('快照无效')
  })
})

describe('bounded prompt context integration', () => {
  it('formal provider body and preview use actual source dialogue, ignore legacy free text and preserve trace', () => {
    const state = createDefaultState(), workspace = createPromptWorkspaceFromState(state, 1)
    const result = preparePromptExecution(workspace, state, request(snapshot()))
    expect(JSON.stringify(result.body)).not.toContain('AI_SUGGESTION_NOT_SPOKEN')
    expect(JSON.stringify(result.body)).toContain('没有参与支付开发')
    expect(result.body).toEqual(result.trace.providerRequest.body)
    expect(result.trace.conversationMemory?.omittedTurns).toBeGreaterThan(0)
    expect(result.trace.contextBudget?.providerWindowKnown).toBe(false)
    const preview = preparePromptExecution(workspace, state, request(snapshot()))
    expect(preview.body).toEqual(result.body)
  })

  it('compacts automatically, never rewrites current input or deletes full original history', () => {
    const source = snapshot()
    for (const turn of source.turns) turn.text = '这段实际回答说明了业务背景和个人职责。'.repeat(90)
    const original = JSON.stringify(source)
    const state = createDefaultState(), workspace = createPromptWorkspaceFromState(state, 1)
    const result = preparePromptExecution(workspace, state, request(source))
    expect(result.trace.contextBudget?.automaticallyCompacted).toBe(true)
    expect(result.trace.contextBudget!.estimatedInput).toBeLessThanOrEqual(result.trace.contextBudget!.inputSoftLimit)
    expect(JSON.stringify(result.body)).toContain('会员迁移那块你具体负责什么')
    expect(JSON.stringify(source)).toBe(original)
  })

  it('fails visibly for oversized non-dialogue input rather than silently dropping facts or rules', () => {
    const state = createDefaultState(), workspace = createPromptWorkspaceFromState(state, 1)
    expect(() => preparePromptExecution(workspace, state, { ...request(snapshot()), question: '不能删除的本轮问题'.repeat(4000) })).toThrow('不会静默截断')
  })

  it('keeps rewrite drafts separately labelled and redacts credentials in source trace as well as body', () => {
    const state = createDefaultState(), workspace = createPromptWorkspaceFromState(state, 1), source = snapshot()
    source.turns.at(-1)!.text = 'api_key=sk-abcdefghijklmnopqrstuvwxyz123456'
    const result = preparePromptExecution(workspace, state, { ...request(source), priorAnswer: '上次AI建议仅供改写' })
    expect(result.trace.modules.find((item) => item.id === 'runtime-prior-answer')?.label).toContain('并非用户已说')
    expect(JSON.stringify(result.trace)).not.toContain('sk-abcdefghijklmnopqrstuvwxyz123456')
    expect(JSON.stringify(result.trace.conversationMemory)).not.toContain('上次AI建议')
  })
})
