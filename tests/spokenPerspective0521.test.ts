import { describe, it, expect } from 'vitest'
import { inspectSpokenPerspective } from '../src/shared/spokenPerspective'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import type { GenerateAnswerRequest } from '../src/shared/types'

const input: GenerateAnswerRequest = { requestId: 'perspective', providerId: 'mock', question: '试点最重要的是边界清楚。', interactionMode: 'chat', role: '产品经理', stage: 'final', groundingLevel: 8, answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [], candidateContext: { sourceDocumentIds: ['cv'], facts: [] } }
const decode = (raw: string, context = input) => { const stream = new SpeechStreamDecoder(context, 'facts-first-inference', 4); return stream.push(raw) + stream.finish().text }

describe('present perspective is not a bypass for personal history', () => {
  it.each(['我同意这个说法。', '我不太认同先把全部规则改掉。', '我并不认为规则越多就越准确。', '我首先会怀疑入口和规则没有对齐。', '我更愿意先把问题摆出来。', '我的看法是先确认流程边界。', '我对流程的理解是要明确交接人。', '如果由我来处理，我会先核对当前状态。'])('retains a current stance or explicit method:%s', text => {
    expect(inspectSpokenPerspective(text).requiresPersonalSource).toBe(false)
    expect(decode(text)).toBe(text + '\n')
  })
  it.each(['我同意这个说法，我以前主导过全部开发。', '我认为，去年主导了整个发布。', '我同意，去年主导全部发布。', '我觉得，负责过全部产品设计。', '我更愿意先验证，因为我曾经做过同类项目。'])('still checks embedded or omitted-subject history:%s', text => {
    expect(inspectSpokenPerspective(text).requiresPersonalSource).toBe(true)
    expect(decode(text)).toBe('')
  })
  it.each(['当时我更愿意直接发布。', '以前我的看法是直接上线。', '当时规则很多，我会先合并规则。'])('does not convert a past preference or routine into a present one:%s', text => {
    expect(inspectSpokenPerspective(text).requiresPersonalSource).toBe(true)
    expect(decode(text)).toBe('')
  })
  it('permits a clearly marked current frame after historical background', () => {
    expect(decode('过去规则很多，现在我会先核对触发条件。')).toBe('过去规则很多，现在我会先核对触发条件。\n')
  })
  it.each(['我首先会Python。', '我很会说英语。', '我首先会两种语言。'])('does not use adverbs to invent a capability:%s', text => {
    expect(inspectSpokenPerspective(text).requiresPersonalSource).toBe(true)
    expect(decode(text)).toBe('')
  })
  it('does not turn an unknown hobby into a current opinion', () => {
    expect(decode('我觉得我最喜欢徒步。', { ...input, question: '你最喜欢哪项运动？', interactionMode: 'question' })).toBe('')
  })
  it('keeps exactly sourced history available before applying stance checks', () => {
    const context = { ...input, candidateContext: { sourceDocumentIds: ['cv'], facts: ['我以前主导过需求核验。'] } }
    expect(decode('我以前主导过需求核验。', context)).toBe('我以前主导过需求核验。\n')
  })
})
