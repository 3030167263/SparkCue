import { describe, expect, it } from 'vitest'
import { effectiveAnswerPolicy, resolveAnswerQuestion } from '../src/shared/answerPolicy'
import { spokenFactUnits } from '../src/shared/spokenFacts'
import { buildSpokenTaskContract, spokenTaskText } from '../src/shared/spokenTask'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import type { GenerateAnswerRequest, GroundingLevel } from '../src/shared/types'
import { mockNaturalAnswer } from '../src/shared/naturalMock'

const source = '项目：松鹭\n我核对15份工单。\n我记录4项口径差异。\n团队完成首轮上线。\n项目：青溪\n我维护9条用例。'
const input: GenerateAnswerRequest = { requestId: 'introduction', providerId: 'mock', stage: 'final', question: '请做个自我介绍，让我知道你为什么适合这个岗位。', role: '售后产品经理', groundingLevel: 5, answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [], candidateContext: { name: '周禾', sourceDocumentIds: ['cv'], facts: [source] } }
const units = spokenFactUnits(input).units
const name = units.find(unit => unit.sourceId === 'candidate-name')!
const action = units.find(unit => unit.baseText === '我核对15份工单')!
const second = units.find(unit => unit.baseText === '我记录4项口径差异')!
const facts = `<<<F:${name.id}>>><<<F:${action.id}>>><<<F:${second.id}>>>`
const connection = '我理解这个岗位需要先把工单口径核清楚，再讨论流程改进。'
const tail = '<<<SPARKCUE_SUPPORT_V1>>>' + JSON.stringify({ intent: { act: 'question', focus: '经历与岗位的关联', questionQuote: '自我介绍' } })
function decode(raw: string, request = input, mode: 'facts-only' | 'facts-first-inference' = 'facts-first-inference') {
  const stream = new SpeechStreamDecoder(request, mode, 4)
  const text = stream.push(raw) + stream.finish().text
  return { text, support: stream.finish().support }
}

describe('source-backed introduction organization', () => {
  it('shares source groups and composition instructions with the visible task contract', () => {
    const contract = buildSpokenTaskContract(input, 'facts-first-inference', units)
    expect(contract.introduction?.identityFactIds).toEqual([name.id])
    expect(contract.introduction?.events).toHaveLength(2)
    expect(contract.introduction?.events[0].factIds).toEqual([action.id, second.id])
    expect(spokenTaskText(contract)).toContain('当前理解或未来应用')
    expect(spokenTaskText(contract)).not.toContain('团队完成首轮上线')
  })
  it('keeps a natural introduction with original facts and a current connection statement', () => {
    const result = decode(facts + `<<<G>>>${connection}` + tail)
    expect(result.text).toBe('我叫周禾。\n在松鹭项目中，我核对15份工单，记录4项口径差异。\n' + connection + '\n')
    expect(result.support.status).toBe('complete')
    expect(result.support.sourceCheck?.introduction).toMatchObject({ kind: 'structure-only', sourceFacts: { available: 3, used: 2 }, connectingStatements: 1, missing: [] })
    for (const unit of result.support.sourceCheck!.used.filter(unit => unit.sourceId === 'fact:1')) expect(source.slice(unit.start, unit.end)).toBe(unit.quote)
  })
  it('marks only a fact list as structurally incomplete, while retaining the readable facts', () => {
    const result = decode(facts + tail)
    expect(result.text).toContain('核对15份工单，记录4项口径差异')
    expect(result.support.status).toBe('partial')
    expect(result.support.sourceCheck?.introduction?.missing).toEqual(['connection'])
    expect(result.support.needsInput).toEqual([])
  })
  it.each(['对。', '确实。', '我觉得很有道理。'])('does not count a bare agreement as a job connection: %s', acknowledgement => {
    const result = decode(facts + `<<<G>>>${acknowledgement}` + tail)
    expect(result.text).toContain(acknowledgement)
    expect(result.support.sourceCheck?.introduction?.connectingStatements).toBe(0)
    expect(result.support.sourceCheck?.introduction?.missing).toEqual(['connection'])
    expect(result.support.status).toBe('partial')
  })
  it('does not replace personal experience with only a generic application statement', () => {
    const result = decode(`<<<G>>>${connection}` + tail)
    expect(result.support.sourceCheck?.introduction?.missing).toEqual(['experience'])
    expect(result.support.status).toBe('partial')
  })
  it('does not manufacture past competence to make the introduction complete', () => {
    const result = decode(facts + '<<<G>>>我积累了丰富的客户运营经验。' + tail)
    expect(result.text).not.toContain('丰富')
    expect(result.support.sourceCheck?.introduction?.missing).toEqual(['connection'])
    expect(result.support.sourceCheck?.rejected).toHaveLength(1)
  })
  it.each(['团队已经完成了两轮上线。', '我认为松鹭项目已经提升了90%的成功率。', '团队没有完成首轮上线。', '主管已经决定了新的覆盖范围。'])(
    'does not let an unsourced third-person outcome masquerade as an introduction connection: %s', text => {
      const result = decode(facts + '<<<G>>>' + text + tail)
      expect(result.text).not.toContain(text)
      expect(result.support.sourceCheck?.introduction?.missing).toEqual(['connection'])
      expect(result.support.sourceCheck?.rejected).toHaveLength(1)
    })
  it.each(['我理解团队协作需要把口径说清楚。', '如果项目已经完成了试点，我会先核对试点覆盖范围。', '我会先确认团队完成了多少轮试点。'])(
    'keeps a general view or explicit hypothetical outcome: %s', text => {
      const result = decode(facts + '<<<G>>>' + text + tail)
      expect(result.text).toContain(text)
      expect(result.support.sourceCheck?.rejected).toEqual([])
    })
  it('retains an exact sourced team result without moving it to the candidate', () => {
    const team = units.find(unit => unit.baseText === '团队完成首轮上线')!
    const result = decode(`<<<F:${team.id}>>>` + tail)
    expect(result.text).toContain('团队完成首轮上线')
    expect(result.support.sourceCheck?.used[0].quote).toBe('团队完成首轮上线')
    expect(result.support.sourceCheck?.rejected).toEqual([])
  })
  it('does not let a future inquiry exempt a later unsupported project result', () => {
    const text = '我会先确认团队完成了多少轮试点，松鹭项目已经提升了90%的成功率。'
    const result = decode(facts + '<<<G>>>' + text + tail)
    expect(result.text).not.toContain('90%')
    expect(result.support.sourceCheck?.rejected).toHaveLength(1)
  })
  it('does not add general speech when the user selected facts only', () => {
    const result = decode(facts + tail, input, 'facts-only')
    expect(result.support.sourceCheck?.introduction?.missing).toEqual([])
    expect(result.support.status).toBe('complete')
    expect(result.text).not.toContain('我理解')
  })
  it('honors an explicit name-only introduction before the general introduction template', () => {
    const request = { ...input, question: '自我介绍只报姓名。' }
    const contract = buildSpokenTaskContract(request, 'facts-first-inference')
    expect(contract.introduction?.onlyIdentity).toBe(true)
    expect(contract.parts[0].factIds).toEqual([name.id])
    expect(contract.parts[0].allowGeneral).toBe(false)
    const result = decode(facts + `<<<G>>>${connection}`, request)
    expect(result.text).toBe('我叫周禾。\n')
    expect(result.support.sourceCheck?.introduction?.missing).toEqual([])
  })
  it('retains untitled personal actions without inventing a project heading', () => {
    const request = { ...input, candidateContext: { ...input.candidateContext!, facts: ['我核对15份工单。'] } }
    const known = spokenFactUnits(request).units.find(unit => unit.text === '我核对15份工单')!
    const contract = buildSpokenTaskContract(request, 'facts-first-inference')
    expect(contract.introduction?.events).toEqual([])
    expect(contract.introduction?.unscopedFactIds).toEqual([known.id])
    expect(spokenTaskText(contract)).toContain('原文未标注事件')
    const result = decode(`<<<F:${known.id}>>>` + tail, request)
    expect(result.support.sourceCheck?.introduction).toMatchObject({ sourceFacts: { available: 1, used: 1 }, missing: ['connection'] })
  })
  it('changes the organization allowance without changing available facts across ten levels', () => {
    for (let level = 1; level <= 10; level++) {
      const contract = buildSpokenTaskContract({ ...input, groundingLevel: level as GroundingLevel }, 'facts-first-inference')
      expect(contract.introduction?.maxEvents).toBe(level <= 3 ? 1 : level <= 7 ? 2 : 3)
      expect(contract.introduction?.events.flatMap(event => event.factIds)).toEqual([action.id, second.id, units.find(unit => unit.baseText === '我维护9条用例')!.id])
    }
  })
  it('emits the first verified fact before the connection or metadata arrives', () => {
    const stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
    expect(stream.push(`<<<F:${name.id}>>>`)).toBe('我叫周禾。\n')
    expect(stream.push(`<<<F:${action.id}>>>`)).toBe(action.text)
  })
  it('does not require a complete introduction from an outline', () => {
    expect(buildSpokenTaskContract({ ...input, stage: 'outline' }, 'facts-first-inference').introduction).toBeUndefined()
  })
  it('lets the demo exercise the same introduction structure without claiming real model quality', () => {
    const result = decode(mockNaturalAnswer(input, 'facts-first-inference', 4))
    expect(result.support.sourceCheck?.introduction?.missing).toEqual([])
    expect(result.support.intent?.focus).toContain('演示')
    expect(result.support.status).toBe('complete')
  })
  it('keeps output and introduction receipts invariant across every packet boundary', () => {
    const raw = facts + `<<<G>>>${connection}` + tail, expected = decode(raw)
    for (let split = 0; split <= raw.length; split++) {
      const stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
      expect(stream.push(raw.slice(0, split)) + stream.push(raw.slice(split)) + stream.finish().text).toBe(expected.text)
      expect(stream.finish().support.sourceCheck?.introduction).toEqual(expected.support.sourceCheck?.introduction)
    }
  })
})

describe('rephrase followups inherit an actual question, not a candidate or AI answer', () => {
  const prior = '如果申请在两个团队之间来回退，你的第一步是什么？只给第一步。'
  const dialogue: GenerateAnswerRequest['actualDialogue'] = { sessionId: 's', capturedAt: 4, turns: [
    { id: 'q', speaker: 'interviewer', label: '面试官', text: prior, timestamp: 1 },
    { id: 'a', speaker: 'candidate', label: '我', text: '我会先核对记录。', timestamp: 2 },
    { id: 'r', speaker: 'interviewer', label: '面试官', text: '重新回答', timestamp: 3 }
  ] }
  it.each(['说得更直白一点。', '请讲得通俗些', '解释得更简单一点吧'])(
    'keeps the original scope for %s', question => {
      const request = { ...input, question, actualDialogue: dialogue }
      expect(resolveAnswerQuestion(request)).toEqual({ question: prior, current: question, inherited: true })
      expect(effectiveAnswerPolicy(request).kind).toBe('scenario')
      expect(buildSpokenTaskContract(request, 'facts-first-inference').firstStepOnly).toBe(true)
      const result = decode('<<<P:action>>>我会先对齐这笔申请的退回记录。\n<<<P:action>>>接下来再改流程。', request)
      expect(result.text).toBe('我会先对齐这笔申请的退回记录。\n')
    })
  it('does not invent a prior question when no actual interviewer turn exists', () => {
    const request = { ...input, question: '说得更直白一点。', actualDialogue: { ...dialogue, turns: dialogue.turns.filter(turn => turn.speaker === 'candidate') } }
    expect(resolveAnswerQuestion(request).inherited).toBe(false)
  })
  it('does not hide a new explicit task behind an earlier question', () => {
    const request = { ...input, question: '说得更直白一点，你如何理解消息队列？', actualDialogue: dialogue }
    expect(resolveAnswerQuestion(request).inherited).toBe(false)
    expect(effectiveAnswerPolicy(request).kind).toBe('concept')
  })
})
