import { describe, expect, it } from 'vitest'
import { askedLiteralCount, personalLiteralCount } from '../src/shared/literalCount'
import { knownQuantityFact, requestsQuantityOnly } from '../src/shared/knownQuantity'
import { spokenFactUnits } from '../src/shared/spokenFacts'
import { classifyAnswerTask } from '../src/shared/answerPolicy'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import type { GenerateAnswerRequest } from '../src/shared/types'

const request: GenerateAnswerRequest = { requestId: 'r9-count', providerId: 'mock', question: '只说数量，项岚项目对照了几张备货单？', role: '履约产品经理', groundingLevel: 5, stage: 'final', answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [], candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：项岚\n我对照18张备货单。'] } }

describe('R9 literal count fields use the same measures in questions and sources', () => {
  it.each(['张', '台', '套', '组', '家', '件', '页', '门', '种', '款', '单', '篇', '本', '场', '处', '笔', '人次', '批次'])('keeps the exact source measure %s', unit => {
    expect(askedLiteralCount(`项岚项目记录了几${unit}样本？`)).toEqual({ unit, object: '样本' })
    expect(personalLiteralCount(`我记录18${unit}样本`)).toEqual({ predicate: '记录', value: '18', unit, object: '样本' })
  })
  it('projects the count in a normal source-backed stream and preserves the complete original', () => {
    const units = spokenFactUnits(request).units, known = knownQuantityFact(request.question, units)!
    expect(known.text).toBe('18张')
    const stream = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
    expect(stream.push(`<<<F:${known.unit.id}>>>`) + stream.finish().text).toBe('18张。\n')
    expect(stream.finish().support.sourceCheck?.used[0].quote).toBe('我对照18张备货单')
    expect(stream.finish().support.sourceCheck?.factProjections?.[0].text).toBe('18张')
    expect(stream.finish().support.verifiedBody).toBeUndefined()
  })
  it('recovers a known scalar only after successful completion', () => {
    const stream = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
    stream.push('<<<SPARKCUE_NEEDS_INPUT_V1>>>请确认对照数量。')
    expect(stream.finish().answer).toBe('')
    expect(stream.completeVerifiedBody()).toBe('18张。\n')
    expect(stream.finish().support.verifiedBody?.kind).toBe('known-quantity')
  })
  it.each(['零', '十八', '一百零五', '0', '18'])('does not convert the literal number %s', value => {
    const input = { ...request, candidateContext: { sourceDocumentIds: ['cv'], facts: [`项目：项岚\n我对照${value}张备货单。`] } }
    expect(knownQuantityFact(input.question, spokenFactUnits(input).units)?.text).toBe(`${value}张`)
  })
  it.each(['我对照18.5张备货单', '我对照-18张备货单', '我对照18张以上备货单', '我对照大约18张备货单', '我没有对照18张备货单', '我对照18张备货单并检查6项规则', '我对照1 8张备货单', '我对照一 八张备货单', '我对照18%张备货单'])('does not invent an exact scalar from %s', text => expect(personalLiteralCount(text)).toBeUndefined())
  it.each(['项岚项目对照了几份备货单？', '项岚项目对照了几张验收单？', '新项岚项目对照了几张备货单？', '项岚项目团队对照了几张备货单？', '项岚项目对照了几张备货单以及如何验收？', '项岚项目对照了几张备货单，怎么核对？'])('does not convert, relocate, or reduce a compound task: %s', question => expect(knownQuantityFact(question, spokenFactUnits(request).units)).toBeUndefined())
  it('does not choose between conflicting source quantities', () => {
    const input = { ...request, candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：项岚\n我对照18张备货单。\n我对照21张备货单。'] } }
    expect(knownQuantityFact(input.question, spokenFactUnits(input).units)).toBeUndefined()
  })
  it.each(['我对照约18张备货单', '我对照二三张备货单', '我对照一两张备货单'])('does not present an estimate as an exact scalar: %s', text => expect(personalLiteralCount(text)).toBeUndefined())
  it.each(['一线客户报告', '二期验收报告'])('does not mistake an object label for a second count: %s', object => {
    expect(personalLiteralCount(`我记录18份${object}`)).toEqual({ predicate: '记录', value: '18', unit: '份', object })
  })
  it('does not remove characters inside a lexical object or action word', () => {
    expect(personalLiteralCount('我处理预约18条')).toEqual({ predicate: '处理预约', value: '18', unit: '条', object: '' })
  })
  it.each(['项岚项目你没有对照多少张备货单？', '项岚项目你没对照几张备货单？'])('does not use a positive action to answer its negation: %s', question => expect(knownQuantityFact(question, spokenFactUnits(request).units)).toBeUndefined())
  it('uses an explicitly confirmed correction without changing its source measure', () => {
    const input = { ...request, actualDialogue: { sessionId: 's', capturedAt: 2, turns: [{ id: 'fix', speaker: 'candidate' as const, label: '我', text: '我要更正一下，实际对照了21张备货单，不是18张。', timestamp: 1 }] } }
    const known = knownQuantityFact(input.question, spokenFactUnits(input).units)!
    expect(known.text).toBe('21张')
    expect(known.unit.sourceId).toBe('turn:fix')
    expect(known.unit.correction).toBeDefined()
  })
  it.each(['不要只说数量', '别只给出数字', '无需仅回答数值', '不必只报个数', '不只说数量', '不仅回答数字'])('honors the negated directive %s', text => expect(requestsQuantityOnly(text)).toBe(false))
  it('lets a later explicit directive override the previous one', () => {
    expect(requestsQuantityOnly('只说数量。不，别只说数量。')).toBe(false)
    expect(requestsQuantityOnly('不要只说数量。最后这一问仅回答数字。')).toBe(true)
  })
  it('does not truncate a valid full source sentence when quantity-only was explicitly negated', () => {
    const input = { ...request, question: '不要只说数量，项岚项目对照了几张备货单？' }
    const unit = spokenFactUnits(input).units[0], stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
    expect(stream.push(`<<<F:${unit.id}>>>`) + stream.finish().text).toBe(unit.text + '。\n')
  })
  it('keeps the full source sentence during recovery when quantity-only was explicitly negated', () => {
    const input = { ...request, question: '不要只说数量，项岚项目对照了几张备货单？' }
    const stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
    stream.push('<<<SPARKCUE_NEEDS_INPUT_V1>>>请确认数量。')
    expect(stream.completeVerifiedBody()).toBe('在项岚项目中，我对照18张备货单。\n')
    expect(stream.finish().support.sourceCheck?.factProjections).toBeUndefined()
    expect(stream.completeVerifiedBody()).toBe('')
  })
  it('recognizes additional literal measures without changing concept or future priority', () => {
    expect(classifyAnswerTask({ question: '项岚项目对照了几张备货单？' }).kind).toBe('personal-fact')
    expect(classifyAnswerTask({ question: '如何理解几组样本之间的差异？' }).kind).toBe('concept')
    expect(classifyAnswerTask({ question: '如果你要核对几张单据，会怎么安排？' }).kind).toBe('scenario')
  })
})
