import { describe, it, expect } from 'vitest'
import { spokenFactUnits, matchesSpokenFact } from '../src/shared/spokenFacts'
import { spokenFactSyntax } from '../src/shared/spokenFactSyntax'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import type { GenerateAnswerRequest } from '../src/shared/types'

const source = '项目经历  棱舟项目 · 测试成员 2025.01 – 2025.03 • 我核对16个阈值。 • 我记录4项差异。  澜桥项目 · 协作成员 2025.04 – 2025.06 • 我维护7条用例。 • 经理决定覆盖门店。 • 主管没有决定上线时间。'
const input: GenerateAnswerRequest = { requestId: 'source-syntax', providerId: 'mock', question: '请介绍你的项目经历。', role: '产品经理', stage: 'final', groundingLevel: 5, answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [], candidateContext: { sourceDocumentIds: ['cv'], facts: [source] } }
const units = spokenFactUnits(input).units
const role = units.find(unit => unit.baseText === '我在棱舟项目担任测试成员')!
const action = units.find(unit => unit.baseText === '我核对16个阈值')!
function decode(raw: string, request = input) {
  const stream = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
  const text = stream.push(raw) + stream.finish().text
  return { text, support: stream.finish().support }
}

describe('source syntax retains actor, event and complete predicate', () => {
  it('derives the role and action independently with unchanged source spans', () => {
    expect(role).toBeDefined(); expect(action).toBeDefined()
    expect(spokenFactSyntax(role)).toMatchObject({ kind: 'candidate-role', actor: '我', role: '测试成员', eventId: action.eventScope!.id })
    expect(spokenFactSyntax(action)).toMatchObject({ kind: 'own-action', actor: '我', predicate: '核对16个阈值', eventId: role.eventScope!.id })
    for (const unit of [role, action]) expect(source.slice(unit.start, unit.end)).toBe(unit.quote)
  })
  it.each(['我在棱舟项目是测试成员，核对16个阈值。', '我在棱舟项目担任测试成员，我核对16个阈值。', '在棱舟项目中，我是测试成员，核对16个阈值。'])(
    'composes an exact role and same-event action: %s', raw => {
      const result = decode(raw)
      expect(result.text).toBe('我在棱舟项目担任测试成员，核对16个阈值。\n')
      expect(result.support.sourceCheck?.used.map(unit => unit.id)).toEqual([role.id, action.id])
      expect(result.support.sourceCheck?.rejected).toEqual([])
      expect(result.support.sourceCheck?.factCompositions?.[0].factIds).toEqual([role.id, action.id])
    })
  it('composes selected source IDs immediately without waiting for a full answer', () => {
    const stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
    expect(stream.push(`<<<F:${role.id}>>>`)).toBe(role.text)
    expect(stream.push(`<<<F:${action.id}>>>`)).toBe('，核对16个阈值')
    expect(stream.finish().text).toBe('。\n')
  })
  it.each(['核对160个阈值', '没有核对16个阈值', '制定16个阈值', '经理核对16个阈值', '我们核对16个阈值', '维护7条用例', '带领团队完成上线'])(
    'keeps the verified role without adopting an unsupported continuation: %s', clause => {
      const result = decode(`我在棱舟项目是测试成员，${clause}。`)
      expect(result.text).toBe(role.text + '。\n')
      expect(result.support.sourceCheck?.used.map(unit => unit.id)).toEqual([role.id])
      expect(result.support.sourceCheck?.rejected).toHaveLength(1)
    })
  it('does not invent a role or transfer a role to another project', () => {
    for (const text of ['我在棱舟项目是负责人', '我在澜桥项目是测试成员', '我在新棱舟项目是测试成员', '我在棱舟项目不是测试成员']) expect(matchesSpokenFact(text, role), text).toBe(false)
  })
  it('keeps an explicitly future condition and its main clause after a sourced role', () => {
    const request = { ...input, question: '你如何理解测试验证？结合经历说明。' }
    const result = decode('我在棱舟项目是测试成员，核对16个阈值，如果重新核验，我会先明确检查口径。', request)
    expect(result.text).toBe('我在棱舟项目担任测试成员，核对16个阈值。\n如果重新核验，我会先明确检查口径。\n')
    expect(result.support.sourceCheck?.rejected).toEqual([])
  })
  it('keeps other verified actors in a role sentence without making them candidate actions', () => {
    const result = decode('我在澜桥项目是协作成员，覆盖门店是经理决定的。')
    expect(result.text).toBe('我在澜桥项目担任协作成员。\n在澜桥项目中，经理决定覆盖门店。\n')
    expect(result.support.sourceCheck?.used).toHaveLength(2)
    expect(result.support.sourceCheck?.rejected).toEqual([])
  })
  it('accepts object-first decision grammar from a scoped source, without changing actors', () => {
    const decision = units.find(unit => unit.baseText === '经理决定覆盖门店')!
    for (const text of ['覆盖门店是经理决定的', '覆盖门店由经理决定', '覆盖门店是由经理决定的', '在澜桥项目中，覆盖门店是经理决定的']) expect(matchesSpokenFact(text, decision), text).toBe(true)
    for (const text of ['覆盖门店是我决定的', '经理没有决定覆盖门店', '覆盖门店是主管决定的', '覆盖门店数量是经理决定的', '在棱舟项目中，覆盖门店是经理决定的']) expect(matchesSpokenFact(text, decision), text).toBe(false)
    const result = decode('覆盖门店是经理决定的。')
    expect(result.text).toBe(decision.text + '。\n')
    expect(result.support.sourceCheck?.used[0].quote).toBe('经理决定覆盖门店')
  })
  it('does not derive a positive decision from negation or planned decisions', () => {
    const negative = units.find(unit => unit.baseText === '主管没有决定上线时间')!
    expect(spokenFactSyntax(negative)).toBeUndefined()
    expect(matchesSpokenFact('上线时间是主管决定的', negative)).toBe(false)
    expect(spokenFactSyntax({ ...negative, baseText: '主管计划决定上线时间' })).toBeUndefined()
  })
  it('is independent of all packet split positions', () => {
    const raw = '我在棱舟项目是测试成员，核对16个阈值。'
    const expected = decode(raw).text
    for (let split = 0; split <= raw.length; split++) {
      const stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
      expect(stream.push(raw.slice(0, split)) + stream.push(raw.slice(split)) + stream.finish().text).toBe(expected)
    }
  })
})

describe('explicit quantity-only display is not recovery or inference', () => {
  const request = { ...input, question: '只报数量，棱舟项目核对了几个阈值？' }
  it.each([`<<<F:${action?.id}>>>`, '在棱舟项目中，我核对16个阈值。', '16个。'])(
    'projects the same verified scalar for %s', raw => {
      const result = decode(raw, request)
      expect(result.text).toBe('16个。\n')
      expect(result.support.verifiedBody).toBeUndefined()
      expect(result.support.sourceCheck?.used[0]).toEqual(action)
      expect(result.support.sourceCheck?.factProjections).toEqual([{ kind: 'literal-quantity', factId: action.id, sourceId: action.sourceId, text: '16个' }])
    })
  it('does not append another source fact when only the scalar was asked', () => {
    const result = decode(`<<<F:${action.id}>>><<<F:${role.id}>>>`, request)
    expect(result.text).toBe('16个。\n')
    expect(result.support.sourceCheck?.rejected).toHaveLength(1)
  })
  it('keeps normal factual answers complete when no scalar-only instruction exists', () => {
    const result = decode(`<<<F:${action.id}>>>`, { ...request, question: '棱舟项目核对了几个阈值？' })
    expect(result.text).toBe(action.text + '。\n')
    expect(result.support.sourceCheck?.factProjections).toBeUndefined()
  })
})
