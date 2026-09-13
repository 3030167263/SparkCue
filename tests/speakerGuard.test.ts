import { describe, expect, it } from 'vitest'
import { isLikelyCrossChannelEcho, retainRecentSpeech } from '../src/renderer/src/services/speakerGuard'

describe('two-channel speech guard', () => {
  it('drops a near-identical final transcript arriving from the opposite channel', () => {
    const now = 1_000_000
    expect(isLikelyCrossChannelEcho(
      { speaker: 'candidate', text: '我负责把需求拆成可以验证的步骤。', timestamp: now },
      [{ speaker: 'interviewer', text: '我负责把需求拆成可以验证的步骤', timestamp: now - 600 }],
      now
    )).toBe(true)
  })

  it('does not suppress distinct content, short acknowledgements, or stale text', () => {
    const now = 1_000_000
    expect(isLikelyCrossChannelEcho(
      { speaker: 'candidate', text: '我会先澄清业务目标再制定方案。', timestamp: now },
      [{ speaker: 'interviewer', text: '你在项目里如何处理需求变化？', timestamp: now - 400 }],
      now
    )).toBe(false)
    expect(isLikelyCrossChannelEcho(
      { speaker: 'candidate', text: '好的', timestamp: now },
      [{ speaker: 'interviewer', text: '好的', timestamp: now - 400 }],
      now
    )).toBe(false)
    expect(retainRecentSpeech([{ speaker: 'interviewer', text: '过期文本', timestamp: now - 5_001 }], now)).toEqual([])
  })

  it('never treats the single mixed phone stream as a cross-channel echo', () => {
    const now = 1_000_000
    const repeated = '请介绍一下你最近做过的一个产品项目。'
    expect(isLikelyCrossChannelEcho(
      { speaker: 'mixed', text: repeated, timestamp: now },
      [{ speaker: 'interviewer', text: repeated, timestamp: now - 300 }],
      now
    )).toBe(false)
    expect(isLikelyCrossChannelEcho(
      { speaker: 'interviewer', text: repeated, timestamp: now },
      [{ speaker: 'mixed', text: repeated, timestamp: now - 300 }],
      now
    )).toBe(false)
  })
})
