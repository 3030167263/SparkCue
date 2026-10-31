import { describe, expect, it } from 'vitest'
import { buildSpokenTaskContract, spokenTaskText } from '../src/shared/spokenTask'
import { spokenFactUnits } from '../src/shared/spokenFacts'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import type { GenerateAnswerRequest } from '../src/shared/types'

const input: GenerateAnswerRequest = { requestId: 'decision-link-local', providerId: 'mock', question: '河湾接哪些渠道由谁决定？你跟那个人各自做了什么？', role: '服务产品经理', stage: 'final', answerLength: 'standard', groundingLevel: 6, language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [], candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：河湾工单（简称 HW）\n我核对7个状态。\n我整理15条分类。\n团队完成试运行。\n主管决定接入渠道。\n主管复核2份验收单。\n主管的团队整理8条分类。\n经理决定上线时间。\n项目：云津回访\n我维护11条用例。\n经理决定回访渠道。'] } }
const units = spokenFactUnits(input).units
const fact = (base: string, title = '河湾工单') => units.find(unit => unit.baseText === base && unit.eventScope?.title === title)!
const decision = fact('主管决定接入渠道'), own = fact('我核对7个状态'), otherOwn = fact('我维护11条用例', '云津回访'), otherDecision = fact('经理决定上线时间')
const f = (id: string) => `<<<F:${id}>>>`
const decode = (raw: string) => { const stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4); const answer = stream.push(raw) + stream.finish().text; return { answer, check: stream.finish().support.sourceCheck! } }

describe('R8 decision source establishes the same-turn actor without guessing an alias', () => {
  it('exposes the dependency in the same prompt contract used by the decoder', () => {
    const contract = buildSpokenTaskContract(input, 'facts-first-inference', units)
    expect(contract.parts[1].inheritedEvent).toBeUndefined()
    expect(contract.parts[1].decisionReferencePartId).toBe('q1')
    expect(spokenTaskText(contract)).toContain('先输出前一部分的决定F')
  })
  it('retains both the decision and candidate actions in the verified event', () => {
    const secondOwn = fact('我整理15条分类')
    const result = decode(`<<<T:q1>>>${f(decision.id)}<<<T:q2>>>${f(own.id)}${f(secondOwn.id)}${f(decision.id)}`)
    expect(result.answer).toContain('核对7个状态，整理15条分类')
    expect(result.check.taskCoverage?.parts.map(part => part.status)).toEqual(['received', 'received'])
    expect(result.check.taskCoverage?.parts[1].decisionReference).toEqual({ eventId: decision.eventScope!.id, actor: '主管' })
  })
  it.each(['other-event', 'other-decision-maker', 'team'])('blocks an unrequested source relationship: %s', kind => {
    const selected = kind === 'other-event' ? otherOwn : kind === 'other-decision-maker' ? otherDecision : fact('团队完成试运行')
    const result = decode(`<<<T:q1>>>${f(decision.id)}<<<T:q2>>>${f(selected.id)}${f(own.id)}`)
    expect(result.check.used.map(unit => unit.id)).not.toContain(selected.id)
    expect(result.check.rejected.some(item => item.category === 'scope')).toBe(true)
    expect(result.answer).toContain('核对7个状态')
  })
  it.each(['no-source', 'two-actors', 'two-events'])('does not choose an actor when the preceding part is unresolved: %s', mode => {
    const prior = mode === 'no-source' ? '' : f(decision.id) + f(mode === 'two-actors' ? otherDecision.id : fact('经理决定回访渠道', '云津回访').id)
    const result = decode(`<<<T:q1>>>${prior}<<<T:q2>>>${f(own.id)}`)
    expect(result.check.taskCoverage?.parts[1].status).toBe('empty')
    expect(result.answer).not.toContain('核对7个状态')
  })
  it('allows clarification instead of forcing a person or project', () => {
    const result = decode('<<<T:q1>>><<<C>>>你指的是哪一段经历？\n<<<T:q2>>><<<C>>>你指的是哪位决策者？\n')
    expect(result.check.taskCoverage?.parts.map(part => part.status)).toEqual(['clarification', 'clarification'])
  })
  it('retains other sourced actions by the resolved actor without adopting their team', () => {
    const action = fact('主管复核2份验收单'), team = fact('主管的团队整理8条分类')
    const result = decode(`<<<T:q1>>>${f(decision.id)}<<<T:q2>>>${f(action.id)}${f(team.id)}${f(own.id)}`)
    expect(result.answer).toContain('主管复核2份验收单')
    expect(result.answer).not.toContain('团队整理')
    expect(result.check.used.map(unit => unit.id)).toContain(action.id)
  })
  it('does not reinterpret a prior part after its decision has been used', () => {
    const result = decode(`<<<T:q1>>>${f(decision.id)}<<<T:q2>>>${f(own.id)}<<<T:q1>>>${f(otherDecision.id)}<<<T:q2>>>${f(otherDecision.id)}`)
    expect(result.check.used.map(unit => unit.id)).not.toContain(otherDecision.id)
    expect(result.check.taskCoverage?.parts[1].decisionReference?.actor).toBe('主管')
  })
  it('does not apply this rule to a dangling single-question reference', () => {
    const contract = buildSpokenTaskContract({ ...input, question: '你跟那个人各自做了什么？' }, 'facts-first-inference')
    expect(contract.parts[0].decisionReferencePartId).toBeUndefined()
  })
  it('does not carry team or manager facts into a personal-only inherited event', () => {
    const request = { ...input, question: 'HW接入范围由谁决定？你本人在那个项目亲手做了什么？' }
    const contract = buildSpokenTaskContract(request, 'facts-first-inference', units)
    expect(contract.parts[1].inheritedEvent?.title).toBe('河湾工单')
    expect(contract.parts[1].factIds).toContain(own.id)
    expect(contract.parts[1].factIds).not.toContain(decision.id)
    expect(contract.parts[1].factIds).not.toContain(fact('团队完成试运行').id)
  })
  it('has identical source scope across every packet boundary', () => {
    const raw = `<<<T:q1>>>${f(decision.id)}<<<T:q2>>>${f(otherOwn.id)}${f(own.id)}`
    const expected = decode(raw)
    for (let index = 1; index < raw.length; index++) {
      const stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
      expect(stream.push(raw.slice(0, index)) + stream.push(raw.slice(index)) + stream.finish().text).toBe(expected.answer)
      expect(stream.finish().support.sourceCheck?.taskCoverage).toEqual(expected.check.taskCoverage)
    }
  })
})
