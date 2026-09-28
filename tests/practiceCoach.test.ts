import { describe, expect, it } from 'vitest'
import { parsePracticeAiCoachPayload } from '../src/main/services/practiceCoach'

describe('practice AI coach output validation', () => {
  const answer = '我访谈了 26 位客服，梳理高频意图，并推动上线后复盘。'

  it('keeps only an evidence-backed strength and bounded advice', () => {
    const result = parsePracticeAiCoachPayload(JSON.stringify({
      strengths: [{ point: '说明了用户研究动作', evidenceQuote: '访谈了 26 位客服' }],
      improvements: [{ point: '可以补充如何衡量上线后的变化。' }]
    }), answer)
    expect(result.strengths).toHaveLength(1)
    expect(result.improvements[0].evidenceQuote).toBeUndefined()
  })

  it('rejects invented evidence and numerical claims', () => {
    expect(() => parsePracticeAiCoachPayload(JSON.stringify({
      strengths: [{ point: '提到了上线', evidenceQuote: '提升了 50%' }], improvements: []
    }), answer)).toThrow(/逐字证据/u)
    expect(() => parsePracticeAiCoachPayload(JSON.stringify({
      strengths: [], improvements: [{ point: '可以说提升了 50%' }]
    }), answer)).toThrow(/无依据的数字/u)
  })

  it('rejects malformed or overlong model output', () => {
    expect(() => parsePracticeAiCoachPayload('{"strengths":[]}', answer)).toThrow(/格式无效/u)
    expect(() => parsePracticeAiCoachPayload(JSON.stringify({ strengths: [], improvements: [{ point: '可'.repeat(241) }] }), answer)).toThrow(/无依据/u)
  })
})
