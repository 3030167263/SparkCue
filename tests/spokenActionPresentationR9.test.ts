import { describe, expect, it } from 'vitest'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import { matchesSpokenFact, spokenFactUnits } from '../src/shared/spokenFacts'
import { spokenFactSyntax } from '../src/shared/spokenFactSyntax'
import type { GenerateAnswerRequest } from '../src/shared/types'

const source = '项目：苔港\n我对照11张调拨单。\n我检查8条拣货规则。\n团队完成试运行。'
const request: GenerateAnswerRequest = { requestId: 'r9-action-local', providerId: 'mock', question: '苔港项目里，你本人做了哪些工作？', role: '履约产品经理', groundingLevel: 5, stage: 'final', answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [], candidateContext: { sourceDocumentIds: ['cv'], facts: [source] } }
const units = spokenFactUnits(request).units
const tail = '<<<SPARKCUE_SUPPORT_V1>>>' + JSON.stringify({ intent: { act: 'question', focus: '本人工作', questionQuote: '本人做了哪些' } })
const decode = (raw: string, input = request) => {
  const decoder = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
  const text = decoder.push(raw + tail) + decoder.finish().text
  return { text, support: decoder.finish().support }
}

describe('R9 source-derived action presentations', () => {
  it.each(['我主要做的是', '我实际做的是', '我亲手做的是', '我亲自做的是'])('selects the complete original predicate after %s', prefix => {
    const result = decode(`${prefix}对照了11张调拨单。`)
    expect(result.text).toBe('在苔港项目中，我对照11张调拨单。\n')
    expect(result.support.sourceCheck?.rejected).toEqual([])
    expect(result.support.sourceCheck?.used).toHaveLength(1)
    const used = result.support.sourceCheck!.used[0]
    expect(source.slice(used.start, used.end)).toBe(used.quote)
  })
  it('composes both verified actions in an enumerated personal answer', () => {
    const result = decode('我亲手做的是两块：一是对照了11张调拨单，二是检查了8条拣货规则。')
    expect(result.text).toBe('在苔港项目中，我对照11张调拨单，检查8条拣货规则。\n')
    expect(result.support.sourceCheck?.used).toHaveLength(2)
    expect(result.support.sourceCheck?.rejected).toEqual([])
  })
  it('uses a verified role as context for requested actions without repeating the unasked role', () => {
    const input = { ...request, candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目经历  苔港项目 · 协作成员 2025.02 – 2025.06 • 我对照11张调拨单。 • 我检查8条拣货规则。'] } }
    const result = decode('我在苔港项目担任协作成员，主要做的是对照11张调拨单，并检查8条拣货规则。', input)
    expect(result.text).toContain('对照11张调拨单，检查8条拣货规则')
    expect(result.text).not.toContain('担任协作成员')
    expect(result.support.sourceCheck?.used).toHaveLength(2)
    expect(result.support.sourceCheck?.rejected).toEqual([])
  })
  it.each(['我主要做的是对照12张调拨单。', '我实际做的是设计11张调拨单。', '我亲手做的是独立对照11张调拨单。', '我主要做的是没有对照11张调拨单。', '我实际做的是团队完成试运行。'])('rejects a changed relation: %s', raw => {
    const result = decode(raw)
    expect(result.text).toBe('')
    expect(result.support.sourceCheck?.used).toHaveLength(0)
    expect(result.support.sourceCheck?.rejected?.length).toBeGreaterThan(0)
  })
  it('retains a valid action without adopting the next invented action', () => {
    const result = decode('我主要做的是对照11张调拨单，并主导整个平台上线。')
    expect(result.text).toBe('在苔港项目中，我对照11张调拨单。\n')
    expect(result.support.sourceCheck?.rejected?.some(item => item.text.includes('主导'))).toBe(true)
  })
  it('does not remove a source qualifier to make the statement match', () => {
    const input = { ...request, candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：苔港\n我协助对照11张调拨单。'] } }
    expect(decode('我主要做的是对照11张调拨单。', input).text).toBe('')
    expect(decode('我主要做的是协助对照11张调拨单。', input).text).toContain('我协助对照11张调拨单')
  })
  it('keeps relative clauses out of action grammar', () => {
    const unit = { ...units[0], text: '在苔港项目中，我检查的规则有8条', baseText: '我检查的规则有8条' }
    expect(spokenFactSyntax(unit)).toBeUndefined()
    expect(matchesSpokenFact('我具体做的是检查8条拣货规则', unit)).toBe(false)
  })
  it('does not silently pick the first of identical actions in different events', () => {
    const input = { ...request, question: '你实际做过哪些工作？', candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：苔港\n我对照11张调拨单。\n项目：岚浦\n我对照11张调拨单。'] } }
    const result = decode('我主要做的是对照11张调拨单。', input)
    expect(result.text).toBe('')
    expect(result.support.sourceCheck?.rejected?.some(item => item.reason.includes('多段来源事件'))).toBe(true)
  })
  it('allows identical canonical statements corroborated by more than one source', () => {
    const input = { ...request, candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：苔港\n我对照11张调拨单。', '项目：苔港\n我对照11张调拨单。'] } }
    const result = decode('我主要做的是对照11张调拨单。', input)
    expect(result.text).toBe('在苔港项目中，我对照11张调拨单。\n')
    expect(result.support.sourceCheck?.rejected).toEqual([])
  })
  it('preserves the same output at every packet boundary', () => {
    const raw = '我亲手做的是两块：一是对照了11张调拨单，二是检查了8条拣货规则。'
    const expected = decode(raw).text
    for (let split = 0; split <= raw.length; split++) {
      const stream = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
      expect(stream.push(raw.slice(0, split)) + stream.push(raw.slice(split) + tail) + stream.finish().text).toBe(expected)
    }
  })
})
