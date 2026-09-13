import { describe, expect, it } from 'vitest'
import {
  analyzeLanguage,
  detectQuestionLanguage,
  LanguageTracker,
  realtimeLanguages
} from '../src/renderer/src/services/language'
import { cloudAsrLanguage } from '../src/shared/languageMode'

describe('question language detection', () => {
  it('follows clear Chinese and English interview questions', () => {
    expect(detectQuestionLanguage('请介绍一下你最有挑战的项目')).toBe('zh')
    expect(detectQuestionLanguage('Tell me about your most challenging project.')).toBe('en')
  })

  it('does not let English technical terms override a Chinese sentence', () => {
    const result = analyzeLanguage('请介绍一下 API gateway 和 WebSocket 项目，你是怎么优化延迟的？')
    expect(result.language).toBe('zh')
    expect(result.confidence).toBeGreaterThan(0.5)
  })

  it('keeps an English question English when it contains a Chinese business noun', () => {
    const result = analyzeLanguage('How did you improve 订单 conversion rate in that project?')
    expect(result.language).toBe('en')
    expect(result.confidence).toBeGreaterThan(0.5)
  })

  it('uses rolling history for short ambiguous code fragments', () => {
    const tracker = new LanguageTracker('auto')
    tracker.observe('Tell me about your experience leading a product team.', { final: true })
    const fragment = tracker.observe('API HTTP WebSocket', { final: false })
    expect(fragment.language).toBe('en')
    expect(fragment.source).toBe('history')
  })

  it('requires stable evidence before a partial transcript switches language', () => {
    const tracker = new LanguageTracker('auto')
    tracker.observe('请介绍一下你负责的核心项目。', { final: true })
    expect(tracker.observe('How did you', { final: false }).language).toBe('zh')
    expect(tracker.observe('How did you resolve the most difficult production incident?', { final: true }).language).toBe('en')
  })

  it('lets a confirmed strong question override several older-language turns', () => {
    const tracker = new LanguageTracker('auto')
    for (const question of [
      '请介绍一下你自己。',
      '你为什么想应聘这个岗位？',
      '说说你遇到过的最大挑战。',
      '你是如何推动跨团队协作的？'
    ]) {
      tracker.observe(question, { final: true })
    }
    expect(tracker.observe('What would you change if you could lead that project again?', { final: true }).language).toBe('en')
  })

  it('uses a strong ASR hint when text is ambiguous', () => {
    const tracker = new LanguageTracker('auto')
    const decision = tracker.observe('OK', { hint: 'en-US', hintConfidence: 0.95, final: true })
    expect(decision.language).toBe('en')
    expect(decision.source).toBe('asr')
  })

  it('always respects manual Chinese and English locks', () => {
    const chinese = new LanguageTracker('zh')
    const english = new LanguageTracker('en')
    expect(chinese.decideQuestion('Why should we hire you?')).toMatchObject({ language: 'zh', confidence: 1, source: 'manual' })
    expect(english.decideQuestion('请介绍一下你自己')).toMatchObject({ language: 'en', confidence: 1, source: 'manual' })
  })

  it('maps language modes to realtime ASR language constraints', () => {
    expect(realtimeLanguages('auto')).toEqual(['zh-cn', 'en'])
    expect(realtimeLanguages('zh')).toEqual(['zh-cn'])
    expect(realtimeLanguages('en')).toEqual(['en'])
    expect(cloudAsrLanguage('auto')).toBeUndefined()
    expect(cloudAsrLanguage('zh')).toBe('zh')
    expect(cloudAsrLanguage('en')).toBe('en')
  })
})
