import { describe, expect, it } from 'vitest'
import { spokenFactRegistry, spokenFactUnits } from '../src/shared/spokenFacts'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import { sourceQuoteUnits } from '../src/shared/sourceQuote'
import type { GenerateAnswerRequest } from '../src/shared/types'

const request: GenerateAnswerRequest = { requestId: 'r9-correction', providerId: 'mock', question: '按更正后的口径，澜禾项目核验了多少条入库规则？', role: '仓储产品经理', groundingLevel: 5, stage: 'final', answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [], candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：澜禾\n我核验26条入库规则。\n我记录6项字段差异。'] } }
function corrected(text: string, speaker: 'candidate' | 'interviewer' = 'candidate'): GenerateAnswerRequest {
  return { ...structuredClone(request), actualDialogue: { sessionId: 's', capturedAt: 3, turns: [{ id: 'q', speaker: 'interviewer', label: '面试官', text: '澜禾核验了26条入库规则，对吗？', timestamp: 1 }, { id: 'fix', speaker, label: speaker === 'candidate' ? '我' : '面试官', text, timestamp: 2 }] } }
}

describe('R9 candidate correction actor and numeric field binding', () => {
  it.each(['我要更正一下', '我想纠正一下', '我再更正一下', '纠正一下', '我更正', '刚才我说错了'])('binds an unambiguous unchanged personal field after %s', introduction => {
    const text = `${introduction}，实际核验了29条入库规则，不是26条。`
    const input = corrected(text), before = JSON.stringify(input)
    const units = spokenFactUnits(input).units, unit = units.find(item => item.correction)!
    expect(unit).toBeDefined()
    expect(unit.text).toBe('在澜禾项目中，我实际核验了29条入库规则')
    expect(unit.sourceId).toBe('turn:fix')
    expect(text.slice(unit.start, unit.end)).toBe(unit.quote)
    expect(unit.quote).toBe('实际核验了29条入库规则')
    expect(units.some(item => item.baseText === '我核验26条入库规则')).toBe(false)
    expect(units.some(item => (item.baseText ?? item.text).includes('记录6项字段差异'))).toBe(true)
    expect(spokenFactRegistry(input)).toContain('本场最新明确数字更正')
    expect(sourceQuoteUnits(input).units.some(item => item.text === introduction)).toBe(false)
    expect(JSON.stringify(input)).toBe(before)
    const stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
    expect(stream.push(`<<<F:${unit.id}>>>`) + stream.finish().text).toBe(unit.text + '。\n')
  })
  it('does not infer an actor or a new event when no corresponding personal field exists', () => {
    const input = { ...corrected('我要更正一下，实际核验了29条入库规则。'), candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：澜禾\n团队核验26条入库规则。'] } }
    const units = spokenFactUnits(input).units
    expect(units.some(unit => unit.correction)).toBe(false)
    expect(units.some(unit => /^我.*29/u.test(unit.baseText ?? unit.text))).toBe(false)
    expect(units.some(unit => unit.quote.includes('29'))).toBe(false)
  })
  it.each(['我不想更正一下，实际核验了29条入库规则。', '我要更正一下，可能实际核验了29条入库规则。', '我要更正一下，实际设计了29条入库规则。', '我要更正一下，实际核验了29份入库规则。', '我要更正一下，实际没有核验29条入库规则。', '我要更正一下，是主管负责，实际核验了29条入库规则。'])('does not apply a changed, uncertain or unbound field: %s', text => {
    const units = spokenFactUnits(corrected(text)).units
    expect(units.some(unit => unit.correction)).toBe(false)
    expect(units.some(unit => unit.baseText === '我核验26条入库规则')).toBe(true)
  })
  it('does not choose between two original events sharing the same personal field', () => {
    const input = corrected('我要更正一下，实际核验了29条入库规则。')
    input.candidateContext!.facts.push('项目：莲浦\n我核验26条入库规则。')
    expect(spokenFactUnits(input).units.some(unit => unit.correction)).toBe(false)
  })
  it('does not take an interviewer correction as the candidate’s fact', () => {
    const input = corrected('我要更正一下，实际核验了29条入库规则。', 'interviewer')
    const units = spokenFactUnits(input).units
    expect(units.some(unit => unit.sourceId.startsWith('turn:'))).toBe(false)
    expect(units.some(unit => unit.correction)).toBe(false)
    expect(units.some(unit => unit.baseText === '我核验26条入库规则')).toBe(true)
  })
  it('does not promote a current question, including a correction introduction, to personal evidence', () => {
    const input = { ...request, question: '我要更正一下，我核验29条入库规则。请确认。' }
    expect(sourceQuoteUnits(input).units.some(unit => unit.sourceId === 'current-explicit-correction')).toBe(false)
    expect(spokenFactUnits(input).units.some(unit => unit.quote.includes('29'))).toBe(false)
  })
  it('uses the newest valid correction and preserves both actual turns', () => {
    const input = corrected('我要更正一下，实际核验了29条入库规则。')
    input.actualDialogue!.turns.push({ id: 'fix2', speaker: 'candidate', label: '我', text: '我想更正一下，实际核验了31条入库规则。', timestamp: 4 })
    const before = JSON.stringify(input)
    const units = spokenFactUnits(input).units
    expect(units.filter(unit => unit.correction)).toHaveLength(1)
    expect(units.find(unit => unit.correction)?.text).toContain('31条入库规则')
    expect(units.some(unit => unit.sourceId === 'turn:fix' && unit.quote.includes('29'))).toBe(false)
    expect(JSON.stringify(input)).toBe(before)
  })
})
