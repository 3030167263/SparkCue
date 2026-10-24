import { describe, expect, it } from 'vitest'
import { buildAnswerContract } from '../src/shared/answerContract'
import { NEEDS_INPUT_TOKEN, parseSpeechSupport, SpeechStreamDecoder } from '../src/shared/speechAnswer'
import { SPEECH_SUPPORT_DELIMITER } from '../src/shared/prompts/naturalAnswerPrompts'
import type { GenerateAnswerRequest } from '../src/shared/types'

const request: GenerateAnswerRequest = { requestId: 'contract', providerId: 'mock', question: '你的工作量是多少？', role: '产品经理', stage: 'final', answerLength: 'standard', groundingLevel: 10, transcriptContext: '', customInstructions: '', language: 'zh', framework: 'direct',
  evidence: [{ documentId: 'cv', documentName: '简历', documentType: 'resume', quote: '我参加评审，记录意见。', score: 1 }], candidateContext: { facts: ['我参加评审，记录意见。'], sourceDocumentIds: ['cv'] } }
const metadata = { citations: [1], supplements: [], needsInput: [], intent: { act: 'question', focus: '本人工作量', questionQuote: '工作量' } }

describe('request scope and separate missing personal information', () => {
  it('does not treat a narrow fact question as permission for a future plan at high levels', () => {
    const contract = buildAnswerContract(request)
    expect(contract.task).toBe('fact-check')
    expect(contract.stop).toContain('只答所问事实')
    expect(buildAnswerContract({ ...request, question: '如果是你，你会怎样设计下一版？' }).task).toBe('future-plan')
    expect(buildAnswerContract({ ...request, question: '如果只有一个季度，你会怎样安排？' }).task).toBe('future-plan')
    expect(buildAnswerContract({ ...request, question: '你如何推动大家接受你的优先级排序。' }).task).toBe('past-experience')
    expect(contract.sources.map((item) => item.id)).toEqual(['fact:1', 'evidence:1'])
  })
  it('keeps the missing-information channel out of prose at every byte boundary', () => {
    const raw = `我负责记录评审意见。\n${NEEDS_INPUT_TOKEN}\n请补充你实际是否参与排序及具体动作。\n${SPEECH_SUPPORT_DELIMITER}${JSON.stringify(metadata)}`
    for (let split = 1; split < NEEDS_INPUT_TOKEN.length; split++) {
      const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 2)
      const boundary = raw.indexOf(NEEDS_INPUT_TOKEN) + split
      const visible = decoder.push(raw.slice(0, boundary)) + decoder.push(raw.slice(boundary))
      expect(visible.trim()).toBe('我负责记录评审意见。')
      expect(decoder.finish().support.needsInput).toEqual(['请补充你实际是否参与排序及具体动作。'])
    }
    const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 2)
    let visible = ''
    for (const character of NEEDS_INPUT_TOKEN + '请补充当前薪资及预期范围。') visible += decoder.push(character)
    expect(visible).toBe('')
    expect(decoder.currentNeedsInput()).toBe('请补充当前薪资及预期范围。')
    expect(decoder.finish().support.needsInput).toHaveLength(1)
  })
  it('validates a short exact source span and rejects a wrong source, offset or prose', () => {
    const text = '我会把意见按影响归类。'
    const item = { text, kind: 'method', basis: 'personal', sourceId: 'fact:1', start: 6, end: 10, anchor: '记录意见', reason: '用记录工作作为方法来源' }
    const parse = (supplement: object) => parseSpeechSupport(JSON.stringify({ ...metadata, supplements: [supplement] }), { ...request, answer: text }, 'facts-first-inference', 2)
    expect(parse(item).status).toBe('complete')
    expect(parse(item).supplements[0].anchor).toBe('记录意见')
    for (const changed of [{ sourceId: 'fact:99' }, { start: 0 }, { text: '我当时推动了整个项目。' }]) {
      const result = parse({ ...item, ...changed })
      expect(result.status).toBe('partial'); expect(result.supplements).toEqual([])
      expect(result.citations).toEqual([1]); expect(result.intent).toEqual(metadata.intent)
    }
  })
  it('allows an explicitly general method without inventing an experience anchor', () => {
    const text = '我会先做一个小范围试点。'
    const general = { text, kind: 'method', basis: 'general', anchor: '', reason: '通用验证方法' }
    const raw = JSON.stringify({ ...metadata, supplements: [general] })
    expect(parseSpeechSupport(raw, { ...request, answer: text }, 'facts-first-inference', 2).status).toBe('complete')
    expect(parseSpeechSupport(JSON.stringify({ ...metadata, supplements: [{ ...general, sourceId: null }] }), { ...request, answer: text }, 'facts-first-inference', 2).status).toBe('complete')
    expect(parseSpeechSupport(JSON.stringify({ ...metadata, supplements: [{ ...general, sourceId: 'fact:99' }] }), { ...request, answer: text }, 'facts-first-inference', 2).parts?.supplements).toBe('invalid')
    expect(parseSpeechSupport(JSON.stringify(metadata), { ...request, answer: text }, 'facts-first-inference', 2).parts?.supplements).toBe('missing')
    expect(parseSpeechSupport(raw, { ...request, answer: text }, 'facts-only', 2).parts?.supplements).toBe('invalid')
    const absent = parseSpeechSupport(JSON.stringify({ citations: [], supplements: [], needsInput: [] }), request, 'facts-first-inference', 2)
    expect(absent.status).toBe('partial'); expect(absent.parts?.intent).toBe('missing')
  })
})
