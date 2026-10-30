import { describe, it, expect } from 'vitest'
import { analyzeActionRequest } from '../src/shared/actionRequest'
import { effectiveAnswerPolicy, requestsPersonalContribution } from '../src/shared/answerPolicy'
import { spokenFactUnits } from '../src/shared/spokenFacts'
import { buildSpokenTaskContract } from '../src/shared/spokenTask'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import type { GenerateAnswerRequest } from '../src/shared/types'

const base: GenerateAnswerRequest = { requestId: 'action-signals', providerId: 'mock', question: '', stage: 'final', role: '产品经理', groundingLevel: 5, answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [], candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：北辰\n我核对14份记录。\n我整理6项问题。\n团队完成试点；主管决定范围。\n项目：南桥\n我维护9条用例。'] }, actualDialogue: { sessionId: 's', capturedAt: 2, turns: [{ id: 'q', speaker: 'interviewer', label: '面试官', text: '北辰项目里团队和你分别做了什么？', timestamp: 1 }] } }
const own = (question: string) => spokenFactUnits({ ...base, question }).units.map(unit => unit.baseText ?? unit.text)

describe('action requests preserve actor, time, and task boundaries', () => {
  it.each(['你亲手做的那部分呢？', '你个人干的那部分再说清楚。', '你本人承担的部分。', '你自己的贡献是什么？', '我想再听清楚你个人干的那部分。'])('recognizes neutral contribution:%s', question => {
    expect(analyzeActionRequest(question).time).toBe('past')
    expect(effectiveAnswerPolicy({ ...base, question }).allowMethods).toBe(false)
    expect(own(question)).toEqual(['我核对14份记录', '我整理6项问题'])
  })
  it.each(['如果由你本人负责，你会怎么做？', '你个人会怎么处理这种情况？', '假设你亲自负责这个项目，先做什么？'])('keeps a hypothetical assignment open:%s', question => {
    expect(analyzeActionRequest(question).time).toBe('future')
    expect(requestsPersonalContribution(question)).toBe(false)
    expect(effectiveAnswerPolicy({ ...base, question }).allowMethods).toBe(true)
  })
  it.each(['北辰项目里团队和你分别做了什么？', '北辰项目里你和主管各自做了什么？'])('keeps explicitly requested other actors:%s', question => {
    expect(analyzeActionRequest(question).actor).toBe('multiple')
    expect(requestsPersonalContribution(question)).toBe(false)
    expect(own(question)).toContain('团队完成试点')
    expect(own(question)).toContain('主管决定范围')
  })
  it('uses a newly named source event without requiring the literal word 项目', () => {
    expect(own('南桥里你亲手做了哪些事情？')).toEqual(['我维护9条用例'])
  })
  it('does not use a candidate turn or the resume to invent the antecedent', () => {
    const input = { ...base, question: '你个人干的那部分。', actualDialogue: { ...base.actualDialogue!, turns: [{ id: 'a', speaker: 'candidate' as const, label: '我', text: '我在北辰做了记录核对。', timestamp: 1 }] } }
    expect(spokenFactUnits(input).units).toEqual([])
  })
  it('answers a direct personal-action question without inventing a single project', () => {
    const input = { ...base, question: '你亲手做了什么？', actualDialogue: undefined }
    expect(analyzeActionRequest(input.question).requiresAntecedent).toBe(false)
    const available = spokenFactUnits(input).units
    expect(available.map(unit => unit.baseText)).toEqual(['我核对14份记录', '我整理6项问题', '我维护9条用例'])
    expect(new Set(available.map(unit => unit.eventScope?.title))).toEqual(new Set(['北辰', '南桥']))
  })
  it('does not bind a direct contribution question to an unrelated previous hypothetical question', () => {
    const input = { ...base, question: '你个人负责了什么？你如何理解核验？', actualDialogue: { ...base.actualDialogue!, turns: [{ id: 'q', speaker: 'interviewer' as const, label: '面试官', text: '如果交付返工，你会怎么处理？只说第一步。', timestamp: 1 }] } }
    const units = spokenFactUnits(input).units, contract = buildSpokenTaskContract(input, 'facts-first-inference', units)
    const own = units.find(unit => unit.baseText === '我核对14份记录')!
    expect(contract.parts[0].factIds).toContain(own.id)
    const stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
    const text = stream.push(`<<<T:q1>>><<<F:${own.id}>>><<<T:q2>>><<<G>>>核验帮助核对交付是否符合预期。`) + stream.finish().text
    expect(text).toContain('核对14份记录')
    expect(text).toContain('核验帮助核对交付是否符合预期')
  })
  it('keeps a direct contribution request usable without guessing an antecedent', () => {
    const input = { ...base, question: '你自己的贡献是什么？', actualDialogue: undefined }
    expect(spokenFactUnits(input).units.map(unit => unit.baseText)).toEqual(['我核对14份记录', '我整理6项问题', '我维护9条用例'])
  })
  it('preserves all introduction facts instead of treating it as an event followup', () => {
    const question = '请自我介绍，讲讲你亲手做的工作。'
    expect(requestsPersonalContribution(question)).toBe(false)
    expect(effectiveAnswerPolicy({ ...base, question }).kind).toBe('introduction')
    expect(own(question)).toContain('我维护9条用例')
  })
  it('does not let a reasoning request be swallowed by the personal-action part', () => {
    const question = '北辰项目你亲手做了什么？再说你如何理解核验。'
    const input = { ...base, question }, units = spokenFactUnits(input).units
    const contract = buildSpokenTaskContract(input, 'facts-first-inference', units)
    expect(contract.parts.map(part => part.allowGeneral)).toEqual([false, true])
    const fact = units.find(unit => unit.baseText === '我核对14份记录')!
    const stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
    const text = stream.push(`<<<T:q1>>><<<F:${fact.id}>>><<<T:q2>>><<<G>>>核验用于检查交付是否符合预期。`) + stream.finish().text
    expect(text).toContain('核对14份记录')
    expect(text).toContain('核验用于检查交付是否符合预期')
  })
  it('separates an explicit past question from a following future question', () => {
    const question = '北辰项目你做了哪些事情，以后怎么处理类似问题？'
    const contract = buildSpokenTaskContract({ ...base, question }, 'facts-first-inference')
    expect(contract.parts.map(part => part.allowGeneral)).toEqual([false, true])
    expect(contract.parts.map(part => part.kind)).toEqual(['experience', 'scenario'])
  })
  it('does not invent a past-answer task from background in a hypothetical question', () => {
    const question = '你以前做过的项目，如果规模扩大你会怎么改？'
    const contract = buildSpokenTaskContract({ ...base, question }, 'facts-first-inference')
    expect(contract.parts).toHaveLength(1)
    expect(contract.parts[0].allowGeneral).toBe(true)
  })
  it('does not mistake a future revision or a customer type for a personal-only past request', () => {
    expect(effectiveAnswerPolicy({ ...base, question: '你个人干的部分未来怎么改？' }).kind).toBe('scenario')
    expect(analyzeActionRequest('你做了什么，个人用户怎么评价？').personalOnly).toBe(false)
  })
  it('requires a literal named legacy event, not one matching generic word', () => {
    const input = { ...base, actualDialogue: undefined, candidateContext: { sourceDocumentIds: ['cv'], facts: ['团队完成报表上线；我核对14份记录。'] } }
    expect(spokenFactUnits({ ...input, question: '当时报表上线，你个人干的那部分？' }).units.map(unit => unit.text)).toEqual(['我核对14份记录'])
    for (const question of ['你本人做的部分。', '当时新报表上线，你个人干的那部分？']) expect(spokenFactUnits({ ...input, question }).units, question).toEqual([])
  })
})
