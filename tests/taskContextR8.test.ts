import { describe, expect, it } from 'vitest'
import { classifyAnswerTask, effectiveAnswerPolicy } from '../src/shared/answerPolicy'
import { analyzeActionRequest } from '../src/shared/actionRequest'
import { spokenFactUnits } from '../src/shared/spokenFacts'
import { buildSpokenTaskContract } from '../src/shared/spokenTask'
import { speechGaps } from '../src/shared/speechGaps'
import type { GenerateAnswerRequest } from '../src/shared/types'

const input: GenerateAnswerRequest = {
  requestId: 'r8-local-task', providerId: 'mock', question: '', role: '服务产品经理',
  stage: 'final', groundingLevel: 6, answerLength: 'standard', language: 'zh', framework: 'direct',
  transcriptContext: '', customInstructions: '', evidence: [],
  candidateContext: { sourceDocumentIds: ['cv'], facts: [
    '项目：春汀服务（简称 CT）\n我核对7个流转状态。\n我维护12条检查用例。\n主管决定接入范围。',
    '项目：青岭回访\n我记录3项字段差异。\n经理决定回访渠道。'
  ] }
}

describe('R8 local task and same-turn reference regressions', () => {
  it.each(['CT里的状态核对，你实际负责哪一部分？', '春汀里你具体承担的工作，能讲清楚吗？', '你在该项目负责什么？'])('recognizes a direct responsibility request: %s', question => {
    expect(classifyAnswerTask({ ...input, question }).kind).toBe('experience')
    expect(analyzeActionRequest(question).actor).toBe('candidate')
  })
  it('keeps the main unknown process as a required gap', () => {
    const policy = effectiveAnswerPolicy({ ...input, question: '你那次是怎么把回访记录的差异修好的？' })
    expect(policy.kind).toBe('experience')
    expect(speechGaps('实际修复过程、本人做法和最终结果未记录。', policy, 1).needsInput).toHaveLength(1)
  })
  it.each(['假设由你本人负责，你具体承担哪些工作？', '如果你负责状态检查，你会怎么做？'])('does not recast a future responsibility as past history: %s', question => {
    expect(classifyAnswerTask({ ...input, question }).kind).toBe('scenario')
    expect(analyzeActionRequest(question).time).toBe('future')
  })
  it.each(['我们不只看整理过多少条，更看是否讲清业务含义。', '不光比你做过多少项目，还要看业务判断。'])('does not turn a conversational comparison into personal fact: %s', question => {
    const policy = effectiveAnswerPolicy({ ...input, question, interactionMode: 'chat' })
    expect(policy.kind).toBe('chat')
    expect(policy.question).toBe(question)
    expect(policy.allowMethods).toBe(true)
  })
  it.each(['你整理过多少条记录？', '不只看整理过多少条。那你实际整理了多少条？'])('retains a real numeric request: %s', question => {
    expect(classifyAnswerTask({ ...input, question, interactionMode: 'chat' }).kind).toBe('personal-fact')
  })
  it('inherits a unique event within the question and keeps both actors sourced', () => {
    const request = { ...input, question: 'CT接入范围由谁决定？你跟那个人各自做了什么？' }
    const units = spokenFactUnits(request).units, contract = buildSpokenTaskContract(request, 'facts-first-inference', units)
    expect(contract.parts).toHaveLength(2)
    expect(contract.parts[1].inheritedEvent?.title).toBe('春汀服务')
    const selected = units.filter(unit => contract.parts[1].factIds.includes(unit.id))
    expect(selected.map(unit => unit.baseText)).toEqual(expect.arrayContaining(['我核对7个流转状态', '我维护12条检查用例', '主管决定接入范围']))
    expect(selected.some(unit => unit.eventScope?.title === '青岭回访')).toBe(false)
    expect(analyzeActionRequest(contract.parts[1].question).actor).toBe('multiple')
  })
  it('does not choose between two explicitly named events', () => {
    const request = { ...input, question: '春汀服务和青岭回访各由谁决策？你跟那个人各自做了什么？' }
    const contract = buildSpokenTaskContract(request, 'facts-first-inference')
    expect(contract.parts[1].inheritedEvent).toBeUndefined()
  })
  it('does not inherit an event through 其他 or 他人', () => {
    for (const next of ['你参与过其他项目吗？', '你如何理解他人的工作？']) {
      const request = { ...input, question: `春汀服务由谁决策？${next}` }
      expect(buildSpokenTaskContract(request, 'facts-first-inference').parts[1].inheritedEvent).toBeUndefined()
    }
  })
  it('keeps an explicit second event authoritative', () => {
    const request = { ...input, question: '春汀服务由谁决策？你在青岭回访具体承担的工作是什么？' }
    const units = spokenFactUnits(request).units, part = buildSpokenTaskContract(request, 'facts-first-inference', units).parts[1]
    expect(part.inheritedEvent).toBeUndefined()
    expect(units.filter(unit => part.factIds.includes(unit.id)).every(unit => unit.eventScope?.title === '青岭回访')).toBe(true)
    expect(part.factIds.length).toBeGreaterThan(0)
  })
})
