import { describe, expect, it } from 'vitest'
import { buildSpokenTaskContract, spokenTaskText } from '../src/shared/spokenTask'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import { EXPLANATION_SLOTS } from '../src/shared/spokenExplanation'
import type { GenerateAnswerRequest, GroundingLevel } from '../src/shared/types'

const input: GenerateAnswerRequest = { requestId: 'explanation-local', providerId: 'mock', question: '解释一下幂等处理是什么意思。', role: '产品经理', stage: 'final', groundingLevel: 1, answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [] }
const tail = '<<<SPARKCUE_SUPPORT_V1>>>' + JSON.stringify({ intent: { act: 'question', focus: '幂等含义', questionQuote: '幂等处理' } })
function decode(raw: string, request = input, mode: 'facts-only' | 'facts-first-inference' = 'facts-first-inference') {
  const decoder = new SpeechStreamDecoder(request, mode, 4)
  const text = decoder.push(raw + tail) + decoder.finish().text
  return { text, support: decoder.finish().support }
}
describe('R8 task-aware explanation delivery', () => {
  it.each(Array.from({ length: 10 }, (_, i) => i + 1))('exposes the level %i requirements in the same prompt and runtime contract', level => {
    const request = { ...input, groundingLevel: level as GroundingLevel }
    const contract = buildSpokenTaskContract(request, 'facts-first-inference')
    expect(contract.parts[0].planSlots).toEqual(EXPLANATION_SLOTS[request.groundingLevel].map(([id]) => id))
    const prompt = spokenTaskText(contract)
    for (const [, description] of EXPLANATION_SLOTS[request.groundingLevel]) expect(prompt).toContain(description)
    const result = decode(EXPLANATION_SLOTS[request.groundingLevel].map(([id]) => `<<<P:${id}>>>同一请求重复执行，产生的结果应保持一致。\n`).join(''), request)
    expect(result.support.sourceCheck?.planCoverage?.[0].slots.every(slot => slot.status === 'received')).toBe(true)
  })
  it('uses distinct structural requirements at all levels', () => {
    expect(new Set(Object.values(EXPLANATION_SLOTS).map(slots => JSON.stringify(slots))).size).toBe(10)
  })
  it.each(['你怎么理解“先检查再提交”这句话？', '你如何理解先核对状态的重要性？'])('does not confuse a quoted rule or its meaning with an action request: %s', question => {
    expect(buildSpokenTaskContract({ ...input, question }, 'facts-first-inference').parts[0].planSlots).toEqual(['definition', 'example'])
  })
  it('does not force an action or rollout plan into a basic definition', () => {
    const contract = buildSpokenTaskContract(input, 'facts-first-inference')
    expect(contract.parts[0].planSlots).toEqual(['definition', 'example'])
    expect(contract.parts[0].planDescriptions?.definition).toContain('核心含义')
  })
  it.each(['用一句话解释一下幂等。', '只回答一句，解释一下幂等。', '解释一下幂等，不要举例。'])('respects an explicit concise explanation request: %s', question => {
    expect(buildSpokenTaskContract({ ...input, question }, 'facts-first-inference').parts[0].planSlots).toEqual(['definition'])
  })
  it('does not interpret a negated sentence limit as a positive limit', () => {
    expect(buildSpokenTaskContract({ ...input, question: '不要只答一句，解释一下幂等。' }, 'facts-first-inference').parts[0].planSlots).toEqual(['definition', 'example'])
  })
  it('retains action and completion requirements in a combined understanding/application question', () => {
    const contract = buildSpokenTaskContract({ ...input, question: '你怎么理解状态口径不一致，又会先核对什么？' }, 'facts-first-inference')
    expect(contract.parts[0].kind).toBe('concept')
    expect(contract.parts[0].planSlots).toEqual(['action', 'completion'])
    expect(spokenTaskText(contract)).toContain('能观察到的完成标准')
  })
  it('records a missing typed example but leaves the definition visible', () => {
    const result = decode('<<<P:definition>>>同一个请求重复执行，结果仍应保持一致。\n')
    expect(result.text).toContain('结果仍应保持一致')
    expect(result.support.sourceCheck?.planCoverage?.[0].slots.map(slot => slot.status)).toEqual(['received', 'missing'])
  })
  it('emits the first complete explanation before later sections or auxiliary data arrive', () => {
    const decoder = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
    expect(decoder.push('<<<P:definition>>>重复执行仍保持相同结果。')).toBe('重复执行仍保持相同结果。\n')
  })
  it('allows natural prose without claiming its meaning has been checked', () => {
    const result = decode('幂等就是同一请求重复执行后，结果仍然一致。比如重复确认同一笔操作，不应重复产生一份结果。')
    expect(result.text).toContain('重复执行')
    expect(result.support.sourceCheck?.planCoverage?.[0].slots.every(slot => slot.status === 'unverified')).toBe(true)
  })
  it('keeps legacy P marker prose readable and unverified rather than counting it as a definition', () => {
    const result = decode('<<<P:action>>>我会先确认请求是否已经处理。\n')
    expect(result.text).toContain('先确认请求')
    expect(result.support.sourceCheck?.planCoverage?.[0].slots.every(slot => slot.status === 'unverified')).toBe(true)
  })
  it('does not change facts-only permission into permission to explain', () => {
    expect(buildSpokenTaskContract(input, 'facts-only').parts[0].planSlots).toEqual([])
    expect(decode('<<<P:definition>>>幂等是重复执行不改变结果。\n', input, 'facts-only').text).toBe('')
  })
  it('does not attach explanatory sections to personal facts or introductions', () => {
    for (const question of ['你的月薪是多少？', '请做个自我介绍。', '你过去亲手做了哪些事情？']) expect(buildSpokenTaskContract({ ...input, question }, 'facts-first-inference').parts[0].planDescriptions).toBeUndefined()
  })
  it('continues rejecting invented past work inside an explanation', () => {
    const result = decode('<<<P:definition>>>我以前独立主导过幂等改造。\n')
    expect(result.text).not.toContain('独立主导')
    expect(result.support.sourceCheck?.planCoverage?.[0].slots[0].status).toBe('blocked')
  })
  it('keeps explicit first-step scope above explanatory depth', () => {
    const request = { ...input, groundingLevel: 10 as const, question: '你怎么理解记录不一致，又会怎么处理？只给第一步。' }
    const contract = buildSpokenTaskContract(request, 'facts-first-inference')
    expect(contract.firstStepOnly).toBe(true)
    expect(contract.parts[0].planDescriptions).toBeUndefined()
  })
  it('keeps the same visible response and coverage over every packet boundary', () => {
    const raw = '<<<P:definition>>>重复执行仍保持相同结果。\n<<<P:example>>>例如，同一操作提交两次，不应生成两份结果。\n' + tail
    const expected = decode(raw.replace(tail, ''))
    for (let i = 1; i < raw.length; i++) {
      const decoder = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
      expect(decoder.push(raw.slice(0, i)) + decoder.push(raw.slice(i)) + decoder.finish().text).toBe(expected.text)
      expect(decoder.finish().support.sourceCheck?.planCoverage).toEqual(expected.support.sourceCheck?.planCoverage)
    }
  })
})
