import { describe, expect, it } from 'vitest'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import { hasSpokenPlanGaps } from '../src/shared/spokenPlanCoverage'
import type { GenerateAnswerRequest, GroundingLevel } from '../src/shared/types'
import { SOURCE_PLAN_SLOTS } from '../src/shared/sourceQuoteProtocol'
const input: GenerateAnswerRequest = { requestId: 'plan-coverage-local', providerId: 'mock', question: '如果交接记录反复出错，你会怎么处理？', role: '服务产品经理', stage: 'final', groundingLevel: 6, answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [] }
const tail = '<<<SPARKCUE_SUPPORT_V1>>>' + JSON.stringify({ intent: { act: 'question', focus: '交接核对', questionQuote: '怎么处理' } })
function decode(raw: string, request = input) { const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 4); const text = decoder.push(raw + tail) + decoder.finish().text; return { text, support: decoder.finish().support } }
const slots = (raw: string) => decode(raw).support.sourceCheck?.planCoverage?.[0].slots
describe('R8 checks retained plan sections without pretending to grade meaning', () => {
  it.each(Array.from({ length: 10 }, (_, i) => i + 1))('shares declared section names for level %i', level => {
    const request = { ...input, groundingLevel: level as GroundingLevel }
    const raw = SOURCE_PLAN_SLOTS[request.groundingLevel].map(([slot]) => `<<<P:${slot}>>>我会先核对交接记录。\n`).join('')
    const result = decode(raw, request)
    expect(result.support.sourceCheck?.planCoverage?.[0].slots.map(slot => [slot.id, slot.status])).toEqual(SOURCE_PLAN_SLOTS[request.groundingLevel].map(([slot]) => [slot, 'received']))
    expect(hasSpokenPlanGaps(result.support.sourceCheck?.planCoverage)).toBe(false)
    // Identical prose under different markers is not proof of correct meaning.
  })
  it('records an omitted section after a typed section as missing', () => {
    expect(slots('<<<P:path>>>我会先核对状态与交接记录。\n')?.map(slot => slot.status)).toEqual(['received', 'missing'])
  })
  it('records a rejected section as blocked, not received', () => {
    const result = decode('<<<P:path>>>我会先核对记录。\n<<<P:condition-fallback>>>我以前独立主导过全部改造。\n')
    expect(result.support.sourceCheck?.planCoverage?.[0].slots[1].status).toBe('blocked')
    expect(result.text).not.toContain('独立主导')
    expect(result.support.status).toBe('partial')
  })
  it('does not mark a natural untagged answer as missing solely for its format', () => {
    const result = decode('我会先检查两侧的状态定义。如果定义一致，我会再核对字段。')
    expect(result.support.sourceCheck?.planCoverage?.[0].slots.every(slot => slot.status === 'unverified')).toBe(true)
    expect(hasSpokenPlanGaps(result.support.sourceCheck?.planCoverage)).toBe(false)
  })
  it('does not fill a typed plan section with bare agreement', () => {
    expect(slots('<<<P:path>>>我认同这个说法。\n')?.every(slot => slot.status === 'missing')).toBe(true)
  })
  it('does not force a plan after a necessary clarification', () => {
    expect(decode('<<<C>>>你指的是哪个交接环节？\n').support.sourceCheck?.planCoverage).toBeUndefined()
  })
  it('keeps parts independent when both require the same level slots', () => {
    const result = decode('<<<T:q1>>><<<P:path>>>我会先查状态。\n<<<P:condition-fallback>>>如果状态一致，我会再查交接字段。\n<<<T:q2>>><<<P:path>>>我会先比较记录。\n', { ...input, question: '如果记录出错，你会怎么处理？如果交付延后，你会怎么处理？' })
    expect(result.support.sourceCheck?.planCoverage?.map(part => part.slots.map(slot => slot.status))).toEqual([['received', 'received'], ['received', 'missing']])
  })
  it('treats an empty P block as missing', () => {
    expect(slots('<<<P:path>>>\n')?.every(slot => slot.status === 'missing')).toBe(true)
  })
  it('does not hide a rejected continuation behind the valid first sentence in a slot', () => {
    const result = decode('<<<P:path>>>我会先核对记录。我以前独立主导过全部改造。\n')
    expect(result.text).toContain('我会先核对记录')
    expect(result.support.sourceCheck?.planCoverage?.[0].slots[0].status).toBe('blocked')
  })
  it('keeps all packet boundaries equivalent', () => {
    const raw = '<<<P:path>>>我会先核对交接记录。\n<<<P:condition-fallback>>>我以前主导过改造。\n' + tail
    const expected = decode(raw.replace(tail, '')).support.sourceCheck?.planCoverage
    for (let i = 1; i < raw.length; i++) {
      const decoder = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
      decoder.push(raw.slice(0, i)); decoder.push(raw.slice(i))
      expect(decoder.finish().support.sourceCheck?.planCoverage).toEqual(expected)
    }
  })
})
