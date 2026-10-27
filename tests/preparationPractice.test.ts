import { describe, expect, it } from 'vitest'
import { parsePreparationPracticeEvaluation, unverifiedLegacyPracticeClaims } from '../src/shared/preparationPractice'

const answer = '我先整理访谈记录，再和团队确认优先级。'
const payload = () => ({
  dimensions: [
    { id: 'relevance', score: 24, reason: '回答了整理方式。', evidenceQuote: '我先整理访谈记录' },
    { id: 'action', score: 20, reason: '描述了协作步骤。', evidenceQuote: '和团队确认优先级' },
    { id: 'evidence', score: 15, reason: '说明了访谈记录。', evidenceQuote: '访谈记录' },
    { id: 'expression', score: 12, reason: '顺序清楚。', evidenceQuote: '我先整理访谈记录' }
  ],
  strengths: [{ point: '说出了行动顺序。', evidenceQuote: '我先整理访谈记录' }],
  improvements: [{ point: '可补充如何核对结果。', evidenceQuote: '' }],
  approach: ['先说明问题，再说本人行动。']
})
describe('逐题评分', () => {
  it('计算四项总分并保留用户作答中的原句', () => {
    const result = parsePreparationPracticeEvaluation(JSON.stringify(payload()), answer)
    expect(result.score).toBe(71); expect(result.dimensions[0]).toMatchObject({ id: 'relevance', score: 24 })
  })
  it('拒绝分数越界、重复维度和不属于本次回答的引文', () => {
    const invalid = payload(); invalid.dimensions[0].score = 31
    expect(() => parsePreparationPracticeEvaluation(JSON.stringify(invalid), answer)).toThrow(/超出范围/u)
    const repeated = payload(); repeated.dimensions[1].id = 'relevance'
    expect(() => parsePreparationPracticeEvaluation(JSON.stringify(repeated), answer)).toThrow(/重复或缺失/u)
    const invented = payload(); invented.strengths[0].evidenceQuote = '我主导了项目'
    expect(() => parsePreparationPracticeEvaluation(JSON.stringify(invented), answer)).toThrow(/无法对应/u)
  })
  it('不把没有写出的经历判断为没有经历', () => {
    const invalid = payload(); invalid.improvements[0].point = '你没有参与过用户访谈。'
    expect(() => parsePreparationPracticeEvaluation(JSON.stringify(invalid), answer)).toThrow(/未提及/u)
    const valid = payload(); valid.improvements[0].point = '本次回答没有说明访谈对象，可以补充。'
    expect(parsePreparationPracticeEvaluation(JSON.stringify(valid), answer).improvements[0].point).toContain('本次回答')
    const weakness = payload(); weakness.approach = ['结尾简要说明仍需补强的方面，如独立主导优先级取舍，并表达学习意愿。']
    expect(() => parsePreparationPracticeEvaluation(JSON.stringify(weakness), answer)).toThrow(/未确认的个人短板/u)
  })
  it('拒绝把建议变成本人已完成的步骤，也拒绝未经确认的高频判断', () => {
    const action = payload(); action.approach = ['由我完成原文归类、方案剥离和真伪核对。']
    expect(() => parsePreparationPracticeEvaluation(JSON.stringify(action), answer)).toThrow(/未确认的行动/u)
    const frequency = payload(); frequency.improvements[0].point = '向业务方指出这是高频痛点。'
    expect(() => parsePreparationPracticeEvaluation(JSON.stringify(frequency), answer)).toThrow(/未确认的频次/u)
    const advice = payload(); advice.approach = ['可以说明本人真实做过的核对步骤；如果没有记录，先补充。']
    expect(parsePreparationPracticeEvaluation(JSON.stringify(advice), answer).score).toBe(71)
  })
  it('旧回答方案不能把推测的具体做法写成本人经历', () => {
    const request = { question: '怎样整理访谈？', evidence: [], candidateContext: { facts: [], sourceDocumentIds: ['cv'] }, actualDialogue: { sessionId: 'p', capturedAt: 1, turns: [{ id: 'a', speaker: 'candidate', label: '本人作答', timestamp: 1, text: answer }] } } as any
    expect(unverifiedLegacyPracticeClaims('我先整理访谈记录，再和团队确认优先级。', request)).toEqual([])
    expect(unverifiedLegacyPracticeClaims('我整理过访谈记录，做法是先按场景和结果归类。', request)).toHaveLength(1)
    expect(unverifiedLegacyPracticeClaims('我会先按场景和结果核对。', request)).toEqual([])
  })
})
