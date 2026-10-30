import { describe, expect, it } from 'vitest'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import { matchesSpokenFact, spokenFactUnits } from '../src/shared/spokenFacts'
import type { GenerateAnswerRequest } from '../src/shared/types'

const input: GenerateAnswerRequest = { requestId: 'sentence-structural', providerId: 'mock', stage: 'final', question: '请做个自我介绍。', role: '产品经理', groundingLevel: 5, answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [],
  candidateContext: { name: '许棠', sourceDocumentIds: ['cv'], facts: ['辰公司 · 产品实习生 2023.03 – 2023.07 • 访谈24位用户；协助需求梳理。', '我维护8条验收用例；我复核6份记录。', '团队完成报表上线；主管决定上线时间。', '评审因客户档期变化延后；我通知4位参会者。', '我了解验收流程；我通过资格考试。'] } }
function stream(raw: string, question = input.question) {
  const decoder = new SpeechStreamDecoder({ ...input, question }, 'facts-first-inference', 4)
  const answer = decoder.push(raw) + decoder.finish().text
  return { answer, support: decoder.finish().support }
}

describe('complete spoken units and bounded grammar, offline regression only', () => {
  it.each(['我访谈了24位用户。', '我维护了8条验收用例。', '我复核过6份记录。'])('retains safe aspect variation: %s', raw => {
    const result = stream(raw)
    expect(result.answer).not.toBe('')
    expect(result.support.sourceCheck?.used).toHaveLength(1)
    expect(result.support.sourceCheck?.rejected).toEqual([])
  })
  it.each(['我访谈了240位用户。', '我主导需求梳理。', '我没有维护8条验收用例。', '我决定上线时间。', '我完成报表上线。', '我解验收流程。', '我通资格考试。'])('does not weaken actors, numbers, negation or lexical words: %s', raw => {
    expect(stream(raw).answer).toBe('')
  })
  it('does not merge separate digits when normalizing formatting', () => {
    const unit = { id: 'S1', sourceId: 'fact:1', quote: '我核对1 2两项', text: '我核对1 2两项', start: 0, end: 9 }
    expect(matchesSpokenFact('我核对12两项', unit)).toBe(false)
  })
  it.each(['团队完成报表上线时。', '评审因客户档期变化延后时。', '在需求交接时。', '原始数据同步时。', '我在辰公司做产品实习期间。', '因为验收标准不一致。'])('does not punctuate an unfinished clause as speech: %s', raw => {
    expect(stream(raw).answer).toBe('')
  })
  it('can salvage an exact known action without its malformed trailing punctuation', () => {
    const result = stream('协助过需求梳理，。')
    expect(result.answer).toBe('在辰公司中，我协助需求梳理。\n')
    expect(result.support.sourceCheck?.rejected).toEqual([])
  })
  it('does not create a fragment after removing an unsupported main clause', () => {
    const result = stream('团队完成报表上线时，我主导整体上线并处理所有风险。')
    expect(result.answer).not.toMatch(/上线时。|主导|所有风险/u)
    expect(result.support.sourceCheck?.rejected.length).toBeGreaterThan(0)
  })
  it('does not move an implicit personal process into the knowledge channel', () => {
    const fact = spokenFactUnits(input).units.find(unit => unit.baseText === '我协助需求梳理')!
    const result = stream(`<<<F:${fact.id}>>>\n也是先把需求梳理清楚，再跟研发一条条确认，习惯把事情做到位。`)
    expect(result.answer).toBe('在辰公司中，我协助需求梳理。\n')
    expect(result.support.sourceCheck?.rejected.length).toBeGreaterThan(0)
  })
  it('keeps complete explanations and explicitly future methods after facts', () => {
    const fact = spokenFactUnits(input).units.find(unit => unit.baseText === '我协助需求梳理')!
    const text = '信息不一致时，先对齐判断口径能减少返工。\n如果遇到类似问题，我会先明确验收标准。'
    expect(stream(`<<<F:${fact.id}>>>\n${text}`).answer).toBe('在辰公司中，我协助需求梳理。\n' + text + '\n')
    expect(stream('这条数据必须保持实时。').answer).toBe('这条数据必须保持实时。\n')
    expect(stream('同时\n我会先对齐验收标准。').answer).toBe('同时，我会先对齐验收标准。\n')
  })
  it('treats punctuation after a source marker as syntax, not a failed fact', () => {
    const fact = spokenFactUnits(input).units.find(unit => unit.text === '我维护8条验收用例')!
    const result = stream(`<<<F:${fact.id}>>>。\n`)
    expect(result.answer).toBe('我维护8条验收用例。\n')
    expect(result.support.sourceCheck?.rejected).toEqual([])
  })
  it('preserves the same complete output at every packet boundary', () => {
    const raw = '我维护了8条验收用例，评审因客户档期变化延后时，我通知了4位参会者。'
    const expected = stream(raw).answer
    expect(expected).toContain('我维护8条验收用例')
    expect(expected).toContain('我通知4位参会者')
    expect(expected).not.toContain('延后时。')
    for (let i = 1; i < raw.length; i++) {
      const decoder = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
      const actual = decoder.push(raw.slice(0, i)) + decoder.push(raw.slice(i)) + decoder.finish().text
      expect(actual).toBe(expected)
    }
  })
})
