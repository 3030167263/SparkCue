import { describe, expect, it } from 'vitest'
import { matchPreparationQuote, preparationAnchors } from '../src/shared/preparationSources'
describe('preparation format compatibility with source ranges', () => {
  it('returns original whitespace and punctuation rather than the model wording', () => {
    const original = '负责用户访谈，\n整理反馈；验证（新方案）。'
    const match = matchPreparationQuote(original, '负责用户访谈,整理反馈;验证(新方案)。')!
    expect(match.match).toBe('format-compatible'); expect(match.quote).toBe(original)
    expect(original.slice(match.start, match.end)).toBe(match.quote)
  })
  it.each(['把成功率提升到95%', '成功率从50%提升到99%', '未把成功率提升到95%', '我独立负责项目交付', '收入从1.5提升到15万元', '支出为-15万元'])('rejects changed personal content: %s', (quote) => {
    expect(matchPreparationQuote('团队把成功率提升到90%；收入从1.5提升到1.8万元；支出为15万元。', quote)).toBeUndefined()
  })
  it('does not merge English words or number boundaries', () => {
    expect(matchPreparationQuote('The work is not able to finish.', 'The work is notable to finish.')).toBeUndefined()
    expect(matchPreparationQuote('系统编号为10 00，已经确认', '系统编号为1000，已经确认')).toBeUndefined()
    expect(matchPreparationQuote('We collect user\nfeedback every day.', 'We collect user feedback every day.')?.match).toBe('format-compatible')
  })
  it('rejects literal excerpts that drop a negation, sign, decimal or percent boundary', () => {
    expect(matchPreparationQuote('本人未负责系统方案设计。', '负责系统方案设计')).toBeUndefined()
    expect(matchPreparationQuote('本人没有参与性能方案设计。', '参与性能方案设计')).toBeUndefined()
    expect(matchPreparationQuote('We were not responsible for delivery.', 'responsible for delivery')).toBeUndefined()
    expect(matchPreparationQuote('最终指标为-12.5%的下降。', '12.5%的下降')).toBeUndefined()
    expect(matchPreparationQuote('系统成功率90.5%达到预期。', '系统成功率90')).toBeUndefined()
    expect(matchPreparationQuote('系统成功率90%达到预期。', '系统成功率90')).toBeUndefined()
  })
  it('anchors preserve every original source location including long lines', () => {
    const doc = { id: 'cv', name: '简历', type: 'resume' as const, content: '负责用户访谈。\n' + '甲'.repeat(1300), createdAt: 1, version: 2 }
    const anchors = preparationAnchors([doc]); expect(anchors.length).toBe(4)
    for (const anchor of anchors) expect(doc.content.slice(anchor.start, anchor.end)).toBe(anchor.quote)
    expect(new Set(anchors.map((row) => row.id)).size).toBe(anchors.length)
  })
})
