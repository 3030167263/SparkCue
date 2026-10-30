import { describe, expect, it } from 'vitest'
import { spokenFactRegistry, spokenFactUnits } from '../src/shared/spokenFacts'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import type { GenerateAnswerRequest } from '../src/shared/types'

const input: GenerateAnswerRequest = { requestId: 'scope-check', providerId: 'mock', question: '当时报表上线，你本人负责什么？', stage: 'final', role: '产品经理', answerLength: 'standard', groundingLevel: 5, language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [],
  candidateContext: { name: '许棠', sourceDocumentIds: ['cv'], facts: ['辰公司 · 产品实习生 2023.03 – 2023.07 • 访谈24位用户；协助需求梳理和功能验收。', '我整理6份反馈；主管决定需求优先级。', '团队完成报表上线；我维护8条验收用例。', '评审因客户档期变化延后；我通知4位参会者。'] } }
const texts = (request: GenerateAnswerRequest) => spokenFactUnits(request).units.map(unit => unit.text)
describe('facts retain their explicitly stated event scope', () => {
  it('does not mistake generic task wording for an event name', () => {
    expect(texts({ ...input, question: '请说明你具体做了什么' })).toContain('我维护8条验收用例')
  })
  it('does not transfer general duties into a specific launch event', () => {
    expect(texts(input)).toEqual(['团队完成报表上线', '我维护8条验收用例'])
    expect(spokenFactRegistry(input)).toContain('岗位层面的其他职责不自动归入该事件')
    const decoder = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
    expect(decoder.push('我协助需求梳理和功能验收。')).toBe('')
  })
  it('does not fill an unknown personal event with the job title', () => {
    expect(texts({ ...input, question: '你以前主导过供应商谈判吗？讲讲经过。' })).toEqual([])
  })
  it('preserves the cause and action from the same explicit event', () => {
    expect(texts({ ...input, question: '当时评审为什么延后，你做了什么？' })).toEqual(['评审因客户档期变化延后', '我通知4位参会者'])
  })
  it('retains all topics explicitly requested by a multi-part question', () => {
    const selected = texts({ ...input, question: '你当时做用户访谈和验收支持，能分别讲清楚吗？' })
    expect(selected).toContain('在辰公司中，我访谈24位用户')
    expect(selected).toContain('我维护8条验收用例')
    expect(selected).not.toContain('我通知4位参会者')
  })
  it('uses actual dialogue for an explicit personal-part follow-up, not an AI draft', () => {
    const next = { ...input, question: '你个人那部分，别讲整个团队。', actualDialogue: { sessionId: 's', capturedAt: 2, turns: [
      { id: 'q', speaker: 'interviewer' as const, label: '面试官', text: input.question, timestamp: 1 }
    ] } }
    expect(texts(next)).toEqual(['团队完成报表上线', '我维护8条验收用例'])
  })
  it('does not establish a new event scope when the personal-part follow-up has no prior question', () => {
    expect(texts({ ...input, question: '我听下来更像团队的结果，你个人那部分。' })).toContain('我维护8条验收用例')
  })
  it('keeps full identity and experience available for an introduction', () => {
    const selected = texts({ ...input, question: '请做个自我介绍。' })
    expect(selected).toContain('我叫许棠')
    expect(selected).toContain('我在辰公司担任产品实习生')
  })
  it('does not apply event selection to scalar identity or salary fields', () => {
    expect(texts({ ...input, question: '你叫什么？' })).toContain('我叫许棠')
    expect(texts({ ...input, question: '你目前月薪是多少？', candidateContext: { ...input.candidateContext!, facts: ['我目前薪资8000元。'] } })).toContain('我目前薪资8000元')
  })
  it('does not let a mixed question’s conceptual half filter out its personal facts', () => {
    const selected = texts({ ...input, question: '你当时做了什么？再说说你如何理解反馈整理和产品决策的区别。' })
    expect(selected).toContain('我整理6份反馈')
  })
})
