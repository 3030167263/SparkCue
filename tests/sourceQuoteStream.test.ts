import { describe, expect, it } from 'vitest'
import { SourceQuoteStream } from '../src/shared/sourceQuoteStream'
import { sourceQuoteUnits } from '../src/shared/sourceQuote'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
const units = sourceQuoteUnits({ question: '你负责什么？', evidence: [], candidateContext: { name: '林舟', facts: ['林舟记录了评审意见；项目经理确定优先级。'], sourceDocumentIds: [] } }).units
describe('streaming source verification before display', () => {
  it('repairs plain future prose with inline F markers only for legacy practice', () => {
    const raw = '我的结论是：我会先核对需求。<<<F:S1>>>，所以后续我会整理证据。\n<<<G>>>我会先核对。<<<F:S2>>>\n我主导了排序。\n调研由本人主导。\n'
    const stream = new SourceQuoteStream(units, { slots: [], allowGeneral: true, acceptPlainMethods: true })
    const result = stream.push(raw) + stream.finish()
    expect(result).toContain('我的结论是：我会先核对需求')
    expect(result).toContain('我记录了评审意见')
    expect(result).toContain('所以后续我会整理证据')
    expect(result).not.toContain('我主导'); expect(result).not.toContain('本人主导')
    expect(stream.check().used).toHaveLength(2)
    expect(stream.check().rejected).toHaveLength(2)
    const formal = new SourceQuoteStream(units, { slots: [], allowGeneral: true })
    expect(formal.push('我会先核对。\n') + formal.finish()).toBe('')
    const disguised = new SourceQuoteStream(units, { slots: [], allowGeneral: true, acceptPlainMethods: true })
    expect(disguised.push('我会先核对，去年完成了30次访谈。\n') + disguised.finish()).toBe('')
  })
  it('keeps legacy practice facts exact while allowing future suggestions without new-style slots', () => {
    const stream = new SpeechStreamDecoder({ question: '你当时如何安排？', groundingLevel: 2, evidence: [], candidateContext: { name: '林舟', facts: ['林舟记录了评审意见。'], sourceDocumentIds: [] } }, undefined, 3, undefined, { slots: [], allowGeneral: true })
    const emitted = stream.push('<<<F:S1>>>\n<<<G>>>我主导了优先级决策。\n<<<G>>>我会先核对需求，再向负责人确认。\n')
    const result = stream.finish()
    expect(emitted + result.text).toContain('我记录了评审意见。')
    expect(result.answer).toContain('我会先核对需求')
    expect(result.answer).not.toContain('我主导')
    expect(result.support.sourceCheck?.missingSlots).toEqual([])
    expect(result.support.sourceCheck?.rejected).toHaveLength(1)
  })
  it('uses only local source text at every marker boundary and passes the auxiliary protocol through', () => {
    const raw = '<<<F:S1>>>\n<<<SPARKCUE_SUPPORT_V1>>>\n{"citations":[]}'
    for (let split = 1; split < raw.length; split++) {
      const stream = new SourceQuoteStream(units, { slots: [], allowGeneral: false })
      const output = stream.push(raw.slice(0, split)) + stream.push(raw.slice(split)) + stream.finish()
      expect(output).toBe('我记录了评审意见。\n<<<SPARKCUE_SUPPORT_V1>>>\n{"citations":[]}')
      expect(stream.check().used[0].quote).toBe('林舟记录了评审意见')
    }
  })
  it('never emits an invented negative, an unknown source or duplicated facts', () => {
    const stream = new SourceQuoteStream(units, { slots: [], allowGeneral: false })
    const out = stream.push('我没参与排序。\n<<<F:S999>>>\n<<<F:S1>>>\n<<<F:S1>>>\n<<<G>>>所以不是我负责。\n') + stream.finish()
    expect(out).toBe('我记录了评审意见。\n')
    expect(stream.check().rejected).toHaveLength(3)
  })
  it('keeps method slots distinct and rejects personal claims disguised as future reasoning', () => {
    const stream = new SourceQuoteStream(units, { slots: ['action', 'completion'], allowGeneral: false })
    const out = stream.push('<<<P:action>>>我会先核对同一批反馈。\n<<<P:completion>>>因为我以前推动过交付，所以能做。\n<<<P:other>>>再开一场会。\n') + stream.finish()
    expect(out).toBe('我会先核对同一批反馈。\n')
    expect(stream.check().missingSlots).toEqual(['completion'])
    expect(stream.check().rejected).toHaveLength(2)
  })
  it('permits one clarification without inventing an answer when the referent is unclear', () => {
    const stream = new SourceQuoteStream(units, { slots: [], allowGeneral: false })
    expect(stream.push('<<<C>>>你指的是哪项工作？\n') + stream.finish()).toBe('你指的是哪项工作？\n')
    expect(stream.check().rejected).toEqual([])
  })
  it('accepts punctuation between valid markers and limits a narrow fact answer without inventing a missing fact', () => {
    const stream = new SourceQuoteStream(units, { slots: [], allowGeneral: false, maxFacts: 1 })
    expect(stream.push('<<<F:S1>>>，<<<F:S2>>>。\n') + stream.finish()).toBe('我记录了评审意见。\n')
    expect(stream.check().rejected).toEqual([])
    expect(stream.check().suppressed?.[0].id).toBe('S2')
  })
  it('allows a method marker on the preceding line at every stream boundary', () => {
    const raw = '<<<P:action>>>\n我会先核对一条反馈。\n'
    for (let split = 1; split < raw.length; split++) {
      const stream = new SourceQuoteStream(units, { slots: ['action'], allowGeneral: false })
      const output = stream.push(raw.slice(0, split)) + stream.push(raw.slice(split)) + stream.finish()
      expect(output).toBe('我会先核对一条反馈。\n')
      expect(stream.check().missingSlots).toEqual([])
      expect(stream.check().rejected).toEqual([])
    }
  })
  it('does not let a chat paragraph paraphrase personal history outside the source channel', () => {
    const stream = new SourceQuoteStream(units, { slots: [], allowGeneral: true })
    expect(stream.push('<<<G>>>我在项目里也是先做访谈。\n<<<G>>>我理解先聊清楚的价值，后续我会把关键结论整理出来。\n') + stream.finish()).toBe('我理解先聊清楚的价值，后续我会把关键结论整理出来。\n')
    expect(stream.check().rejected).toHaveLength(1)
  })
})
