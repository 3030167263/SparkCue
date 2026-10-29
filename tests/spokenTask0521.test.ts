import { describe, expect, it } from 'vitest'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import type { GenerateAnswerRequest } from '../src/shared/types'
import { buildSpokenTaskContract } from '../src/shared/spokenTask'
import { spokenFactUnits } from '../src/shared/spokenFacts'
import { explicitAnswerParts, requestsOnlyFirstStep } from '../src/shared/answerPolicy'
import { mockNaturalAnswer } from '../src/shared/naturalMock'

const input: GenerateAnswerRequest = { requestId: 'task-contract', providerId: 'mock', stage: 'final', question: '如果交付频繁返工，你会怎样处理？只给第一步。', role: '产品经理', groundingLevel: 10, answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [] }
function decode(raw: string, request = input) {
  const stream = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
  const answer = stream.push(raw) + stream.finish().text
  return { answer, support: stream.finish().support }
}
describe('spoken task boundaries', () => {
  it('uses the plan slot name rather than treating every P marker identically', () => {
    const raw = '<<<P:action>>>我会先整理最近的返工记录，按原因分类。\n<<<P:completion>>>之后再把改进方案落实到新版本。\n'
    const result = decode(raw)
    expect(result.answer).toBe('我会先整理最近的返工记录，按原因分类。\n')
    expect(result.support.sourceCheck?.rejected.some(item => item.reason.includes('范围'))).toBe(true)
  })
  it('does not let a nonexistent plan slot become valid speech', () => {
    expect(decode('<<<P:invented>>>我会先执行后续方案。\n').answer).toBe('')
  })
  it('keeps necessary detail in one action block without allowing a second block', () => {
    const raw = '<<<P:action>>>我会先收集返工记录。分类口径统一后才便于核对。\n<<<P:action>>>我会再执行改进方案。\n'
    expect(decode(raw).answer).toBe('我会先收集返工记录。\n分类口径统一后才便于核对。\n')
  })
  it('does not reject a negative comparison or a purpose clause as a later action', () => {
    const raw = '<<<P:action>>>第一步不是再执行方案，而是先把记录按原因分类。这样才能知道下一步需要核对哪一类。\n'
    expect(decode(raw).answer).toBe('第一步不是再执行方案，而是先把记录按原因分类。\n这样才能知道下一步需要核对哪一类。\n')
  })
  it('does not bypass the first-step limit through plain or G output', () => {
    expect(decode('<<<G>>>我会先分类，然后再执行方案。\n').answer).toBe('')
    expect(decode('我会先分类，然后再执行方案。\n').answer).toBe('')
    expect(decode('<<<P:action>>>我会先分类，再制定一个改进方案。\n').answer).toBe('')
  })
  it('keeps a dependent request for details in the same explicit event', () => {
    expect(explicitAnswerParts('你以前负责过供应商谈判吗？讲讲经过。')).toHaveLength(1)
    expect(requestsOnlyFirstStep('不要只给第一步，讲完整流程。')).toBe(false)
  })
  const compound: GenerateAnswerRequest = { ...input, question: '当时报表上线，你本人做了什么？再说说你如何理解功能验收的作用。', candidateContext: { sourceDocumentIds: ['cv'], facts: ['团队完成报表上线；我维护8条用例。', '推荐项目完成灰度；我核对6份反馈。', '我目前薪资8000元。'] } }
  it('separates personal work and professional explanation using the same contract', () => {
    const units = spokenFactUnits(compound).units, fact = units.find(unit => unit.text === '我维护8条用例')!
    const raw = `<<<T:q1>>><<<F:${fact.id}>>>\n<<<T:q2>>><<<G>>>功能验收用于核对实现是否符合预期。\n`
    const result = decode(raw, compound)
    expect(result.answer).toBe('我维护8条用例。\n功能验收用于核对实现是否符合预期。\n')
    expect(result.support.sourceCheck?.taskCoverage?.parts.map(part => part.status)).toEqual(['received', 'received'])
    expect(result.support.sourceCheck?.taskCoverage?.contract).toEqual(buildSpokenTaskContract(compound, 'facts-first-inference'))
  })
  it('rejects a different event’s genuine fact in an explicitly selected personal part', () => {
    const other = spokenFactUnits(compound).units.find(unit => unit.text === '我核对6份反馈')!
    const result = decode(`<<<T:q1>>><<<F:${other.id}>>>\n<<<T:q2>>><<<G>>>验收帮助明确交付边界。\n`, compound)
    expect(result.answer).toBe('验收帮助明确交付边界。\n')
    expect(result.support.sourceCheck?.rejected[0].category).toBe('scope')
  })
  it('does not use hypothetical methods to answer a tagged personal history part', () => {
    const result = decode('<<<T:q1>>><<<G>>>我会先制定用例。\n<<<T:q2>>><<<G>>>验收帮助核对功能是否符合预期。\n', compound)
    expect(result.answer).not.toContain('制定用例')
    expect(result.answer).toContain('核对功能')
  })
  it('keeps scalar fields in a compound registry without renumbering their references', () => {
    const request = { ...compound, question: '当时报表上线你做了什么？你目前月薪是多少？' }
    const registry = spokenFactUnits(request).units, contract = buildSpokenTaskContract(request, 'facts-first-inference', registry)
    const salary = registry.find(unit => unit.text === '我目前薪资8000元')!
    expect(contract.parts).toHaveLength(2)
    expect(contract.parts[1].factIds).toEqual([salary.id])
  })
  it('does not claim semantic coverage for legacy untagged content', () => {
    const fact = spokenFactUnits(compound).units.find(unit => unit.text === '我维护8条用例')!
    const result = decode(`<<<F:${fact.id}>>>\n验收帮助核对交付。\n`, compound)
    expect(result.answer).toContain('验收帮助')
    expect(result.support.sourceCheck?.taskCoverage?.parts.map(part => part.status)).toEqual(['unassigned', 'unassigned'])
    expect(result.support.sourceCheck?.taskCoverage?.unassignedStatements).toBe(2)
  })
  it('keeps every network packet boundary equivalent for typed task markers', () => {
    const fact = spokenFactUnits(compound).units.find(unit => unit.text === '我维护8条用例')!
    const raw = `<<<T:q1>>><<<F:${fact.id}>>>\n<<<T:q2>>><<<G>>>验收帮助核对交付。\n`, expected = decode(raw, compound).answer
    for (let i = 1; i < raw.length; i++) {
      const decoder = new SpeechStreamDecoder(compound, 'facts-first-inference', 4)
      expect(decoder.push(raw.slice(0, i)) + decoder.push(raw.slice(i)) + decoder.finish().text).toBe(expected)
    }
  })
  it('recovers from an invalid part number only after a valid part marker', () => {
    const result = decode('<<<T:q99>>><<<G>>>不应显示的段落。\n<<<T:q2>>><<<G>>>验收帮助核对交付。\n', compound)
    expect(result.answer).toBe('验收帮助核对交付。\n')
    expect(result.support.sourceCheck?.rejected[0].category).toBe('scope')
  })
  it('does not call a partly answered compound task complete just because auxiliary JSON is valid', () => {
    const raw = '<<<T:q2>>><<<G>>>验收帮助核对交付。\n<<<SPARKCUE_SUPPORT_V1>>>\n' + JSON.stringify({ intent: { act: 'question', focus: '验收作用', questionQuote: '如何理解功能验收的作用' } })
    const result = decode(raw, compound)
    expect(result.support.status).toBe('partial')
    expect(result.support.warnings).toContain('本轮问题尚未逐项关联到回答，请核对是否漏答；可按当前设置重写。')
  })
  it('limits only the explicitly constrained future part, not the preceding personal answer', () => {
    const request = { ...compound, question: '当时报表上线，你做了什么？如果现在返工，你会怎么处理，只给第一步。' }
    const registry = spokenFactUnits(request).units, contract = buildSpokenTaskContract(request, 'facts-first-inference', registry)
    expect(contract.firstStepOnly).toBe(false)
    expect(contract.parts.map(part => part.firstStepOnly)).toEqual([false, true])
    const fact = registry.find(unit => unit.text === '我维护8条用例')!
    const result = decode(`<<<T:q1>>><<<F:${fact.id}>>>\n<<<T:q2>>><<<P:action>>>我会先整理这轮返工的记录。\n<<<P:completion>>>之后再执行改进方案。\n`, request)
    expect(result.answer).toBe('我维护8条用例。\n我会先整理这轮返工的记录。\n')
    expect(result.support.sourceCheck?.taskCoverage?.parts.map(part => part.status)).toEqual(['received', 'received'])
  })
  it('preserves a necessary clarification instead of forcing a guessed first action', () => {
    const result = decode('<<<C>>>你指的是哪一个交付环节？\n<<<P:action>>>我会先制定实施方案。\n')
    expect(result.answer).toBe('你指的是哪一个交付环节？\n')
    expect(result.support.sourceCheck?.missingSlots).toEqual([])
    expect(result.support.sourceCheck?.taskCoverage?.parts[0].status).toBe('clarification')
  })
  it('keeps the local demonstration on the same mixed-task protocol', () => {
    const request = { ...compound, question: '当时报表上线，你做了什么？如果再次返工，你会怎样处理，只给第一步。' }
    const result = decode(mockNaturalAnswer(request, 'facts-first-inference', 4), request)
    expect(result.answer).not.toBe('')
    expect(result.support.sourceCheck?.taskCoverage?.parts.map(part => part.status)).toEqual(['received', 'received'])
  })
})
