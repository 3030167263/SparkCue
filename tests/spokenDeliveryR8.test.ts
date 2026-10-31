import { describe, expect, it } from 'vitest'
import { CHAT_ACKNOWLEDGEMENT_MESSAGE, isBareAgreement } from '../src/shared/spokenDelivery'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import { spokenFactUnits } from '../src/shared/spokenFacts'
import type { GenerateAnswerRequest } from '../src/shared/types'

const request: GenerateAnswerRequest = { requestId: 'delivery-local', providerId: 'mock', question: '交接要留出回头的空间。', interactionMode: 'chat', stage: 'final', role: '服务产品经理', groundingLevel: 8, answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [], candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：河汀\n我记录6项交接问题。'] } }
const tail = '<<<SPARKCUE_SUPPORT_V1>>>' + JSON.stringify({ intent: { act: 'chat', focus: '交接边界', questionQuote: '留出回头的空间' } })
const decode = (raw: string) => { const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 4); const answer = decoder.push(raw + tail) + decoder.finish().text; return { answer, support: decoder.finish().support } }
describe('R8 distinguishes acknowledgement from a substantive chat reply', () => {
  it.each(['我认同这个说法。', '我也同意。', '我赞同这一点。', '是的。', '确实如此。', '对。', '确实。', '的确。', '我觉得很有道理。'])('recognizes only bare acknowledgement: %s', text => expect(isBareAgreement(text)).toBe(true))
  it.each(['我不认同直接上线。', '我认同先查交接口径。', '对，边界需要先统一。', '我同意这个说法，因为交接信息要能追溯。'])('retains meaningful positions: %s', text => expect(isBareAgreement(text)).toBe(false))
  it('preserves the visible acknowledgement but does not label it complete', () => {
    const result = decode('<<<G>>>我认同这个说法。\n')
    expect(result.answer).toBe('我认同这个说法。\n')
    expect(result.support.parts?.intent).toBe('valid')
    expect(result.support.status).toBe('partial')
    expect(result.support.warnings).toContain(CHAT_ACKNOWLEDGEMENT_MESSAGE)
    expect(result.support.sourceCheck?.rejected).toEqual([])
  })
  it('does not use a resume fact to disguise missing conversational substance', () => {
    const fact = spokenFactUnits(request).units[0]
    expect(decode(`<<<G>>>我认同这个说法。\n<<<F:${fact.id}>>>`).support.sourceCheck?.deliveryIssues).toHaveLength(1)
  })
  it('identifies facts-only chat without falsely calling it an acknowledgement', () => {
    const fact = spokenFactUnits(request).units[0]
    const result = decode(`<<<F:${fact.id}>>>`)
    expect(result.answer).toContain('记录6项交接问题')
    expect(result.support.sourceCheck?.deliveryIssues?.[0].code).toBe('chat-facts-only')
    expect(result.support.status).toBe('partial')
  })
  it('clears the issue only when retained content contains a substantive reply', () => {
    const result = decode('<<<G>>>我认同这个说法。\n交接信息要先明确由谁确认，才能在异常时回查。\n')
    expect(result.support.sourceCheck?.deliveryIssues).toBeUndefined()
    expect(result.support.status).toBe('complete')
  })
  it('checks after source filtering, not against rejected draft content', () => {
    const result = decode('<<<G>>>我认同这个说法。\n我以前主导过全部交接改造。\n')
    expect(result.answer).not.toContain('主导')
    expect(result.support.sourceCheck?.deliveryIssues).toHaveLength(1)
  })
  it('keeps necessary clarification separate from acknowledgement failure', () => {
    const result = decode('<<<C>>>你指的是哪一个交接环节？\n')
    expect(result.support.sourceCheck?.deliveryIssues).toBeUndefined()
  })
  it('produces the same issue at every packet boundary', () => {
    const raw = '<<<G>>>我认同这个说法。\n' + tail
    for (let index = 1; index < raw.length; index++) {
      const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
      decoder.push(raw.slice(0, index)); decoder.push(raw.slice(index))
      expect(decoder.finish().support.sourceCheck?.deliveryIssues?.[0].code).toBe('chat-acknowledgement-only')
    }
  })
})
