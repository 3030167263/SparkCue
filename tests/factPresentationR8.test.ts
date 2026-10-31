import { describe, expect, it } from 'vitest'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import { spokenFactUnits, matchesSpokenFact } from '../src/shared/spokenFacts'
import type { GenerateAnswerRequest } from '../src/shared/types'

const source = '项目经历  清岚项目 · 验证成员 2025.01 – 2025.04 • 我核对17个流转状态。 • 我维护9条核验用例。  海桥项目 · 协作成员 2025.05 – 2025.06 • 我记录2项交接差异。'
const input: GenerateAnswerRequest = { requestId: 'r8-fact-forms', providerId: 'mock', question: '请做个自我介绍，说明经历与岗位的关联。', role: '服务产品经理', stage: 'final', groundingLevel: 7, answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [], candidateContext: { name: '江映', sourceDocumentIds: ['cv'], facts: [source] } }
const units = spokenFactUnits(input).units, state = units.find(unit => unit.baseText === '我核对17个流转状态')!
function decode(raw: string) {
  const decoder = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
  const answer = decoder.push(raw) + decoder.finish().text
  return { answer, check: decoder.finish().support.sourceCheck! }
}
describe('R8 verified fact presentation without new personal facts', () => {
  it.each(['我核对的是17个流转状态', '流转状态这块我核对的是17个流转状态', '我具体做的是核对17个流转状态'])('accepts an unchanged source relation: %s', text => {
    expect(matchesSpokenFact(text, state)).toBe(true)
    const result = decode(text + '。')
    expect(result.answer).toBe('在清岚项目中，我核对17个流转状态。\n')
    expect(result.check.used).toHaveLength(1)
    expect(source.slice(result.check.used[0].start, result.check.used[0].end)).toBe(result.check.used[0].quote)
  })
  it('accepts a presentation list while retaining each separate fact', () => {
    const result = decode('在清岚项目中，我主要做两件事：一是核对17个流转状态，二是维护9条核验用例。')
    expect(result.answer).toBe('在清岚项目中，我核对17个流转状态，维护9条核验用例。\n')
    expect(result.check.used).toHaveLength(2)
    expect(result.check.rejected).toEqual([])
  })
  it('requires a verified role to own a bare continuation', () => {
    expect(matchesSpokenFact('具体做的是核对17个流转状态', state)).toBe(false)
    const result = decode('我在清岚项目是验证成员，具体做的是核对17个流转状态。')
    expect(result.answer).toBe('我在清岚项目担任验证成员，核对17个流转状态。\n')
    expect(result.check.used).toHaveLength(2)
  })
  it.each(['我核对的是170个流转状态', '我制定的是17个流转状态', '主管核对的是17个流转状态', '我没有核对17个流转状态', '在海桥项目中，我核对的是17个流转状态'])('rejects altered relation or scope: %s', text => {
    expect(matchesSpokenFact(text, state)).toBe(false)
    expect(decode(text + '。').answer).toBe('')
  })
  it('does not keep an invented outcome after a known action', () => {
    const result = decode('在清岚项目中，我主要做两件事：一是核对17个流转状态，二是独立完成全部改造。')
    expect(result.answer).toContain('核对17个流转状态')
    expect(result.answer).not.toContain('独立完成')
    expect(result.check.used).toHaveLength(1)
    expect(result.check.rejected).toHaveLength(1)
  })
  it.each(['主管核对的是17个流转状态。', '主管没有记录2项差异。', '团队维护了9条用例。'])('requires a source for another actor in an experience answer: %s', text => {
    expect(decode(text).answer).toBe('')
  })
  it('retains an explicitly proposed handoff rather than treating it as completed history', () => {
    const text = '我会请主管核对17个流转状态。'
    expect(decode(text).answer).toBe(text + '\n')
  })
  it('does not turn topic headings or a bare major into spoken sentences', () => {
    const result = decode(`工单这边。<<<F:${state.id}>>>\n回访这边。信息管理专业。`)
    expect(result.answer).toBe(state.text + '。\n')
    expect(result.check.rejected.some(row => row.text.includes('信息管理专业'))).toBe(true)
    expect(result.answer).not.toMatch(/这边|专业/)
  })
  it('does not mistake a full descriptive predicate for a bare academic major', () => {
    const text = '清楚的术语会让表达显得更专业。'
    expect(decode(text).answer).toBe(text + '\n')
  })
  it('preserves immediate first facts and all packet boundaries', () => {
    const raw = `工单这边。<<<F:${state.id}>>>\n<<<G>>>我理解岗位需要先对齐状态口径。\n`
    const expected = decode(raw).answer
    for (let index = 1; index < raw.length; index++) {
      const decoder = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
      expect(decoder.push(raw.slice(0, index)) + decoder.push(raw.slice(index)) + decoder.finish().text).toBe(expected)
    }
    const decoder = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
    expect(decoder.push(`<<<F:${state.id}>>>`)).toBe(state.text)
  })
})
