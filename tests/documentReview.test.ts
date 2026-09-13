import { describe, expect, it } from 'vitest'
import { assessDocument, documentPreviewExcerpt, findDocumentTextMatches } from '../src/shared/documentReview'

describe('document visibility assessment', () => {
  it('keeps the document card summary readable without changing stored content', () => {
    const content = '[第 1 页]\n负责实时语音面试产品的设计、交付和性能优化。\n\n[第 2 页]\n通过缓存和异步队列将首段回答准备时间降低。'
    expect(documentPreviewExcerpt(content, 40)).toBe('负责实时语音面试产品的设计、交付和性能优化。 通过缓存和异步队列将首段回答准备…')
    expect(content).toContain('[第 1 页]')
  })

  it('marks complete native text as ready for AI retrieval', () => {
    const assessment = assessDocument({
      content: '负责实时语音产品的完整设计、用户研究、系统协同和交付复盘。'.repeat(12),
      extraction: { method: 'native', pageCount: 2, ocrPages: [], cachedPages: [], failedPages: [] }
    })
    expect(assessment).toMatchObject({ readiness: 'ready', label: '可直接使用' })
    expect(assessment.reasons).toEqual([])
  })

  it('keeps OCR text available while surfacing failed pages and low confidence', () => {
    const assessment = assessDocument({
      content: '项目经历：负责语音识别与面试流程优化。'.repeat(10),
      extraction: {
        method: 'mixed', pageCount: 4, ocrPages: [2, 3], cachedPages: [], failedPages: [4], averageConfidence: 0.62,
        engine: 'PP-OCRv5-mobile'
      }
    })
    expect(assessment).toMatchObject({ readiness: 'attention', label: '可能不完整' })
    expect(assessment.reasons.join(' ')).toContain('第 4 页')
    expect(assessment.reasons.join(' ')).toContain('62%')
  })

  it('asks for action when text is too short to be safely used', () => {
    const assessment = assessDocument({ content: '封面', extraction: { method: 'native', pageCount: 1, ocrPages: [], cachedPages: [], failedPages: [] } })
    expect(assessment).toMatchObject({ readiness: 'needs-review', label: '需要处理' })
  })

  it('finds a quote despite line-break and whitespace differences for citation jump', () => {
    const content = '我负责跨团队上线验证，\n并进行灰度观察和异常回滚预案。'
    const matches = findDocumentTextMatches(content, '跨团队上线验证， 并进行灰度观察')
    expect(matches).toHaveLength(1)
    expect(content.slice(matches[0].start, matches[0].end)).toBe('跨团队上线验证，\n并进行灰度观察')
  })

  it('finds evidence quotes that preserve PDF page labels and Chinese punctuation', () => {
    const content = '[第 1 页]\n姓名：测试候选人\n我应聘产品岗位时，会重点说明自己负责实时语音面试辅助产品的设计、用户研究、系统协同和交付复盘，并持续跟踪候选人使用反馈。'
    const quote = '[第 1 页] 姓名：测试候选人 我应聘产品岗位时，会重点说明自己负责实时语音面试辅助产品的设计、用户研究、系统协同和交付复盘，并持续跟踪候选人使用反馈。'
    expect(findDocumentTextMatches(content, quote)).toHaveLength(1)
  })

  it('searches a long locally stored document without an avoidable delay', () => {
    const content = '项目背景、职责拆解、关键行动、结果复盘和后续改进。'.repeat(8_000)
    const startedAt = performance.now()
    const matches = findDocumentTextMatches(content, '职责拆解 关键行动 结果复盘')
    expect(matches).toHaveLength(80)
    expect(performance.now() - startedAt).toBeLessThan(500)
  })
})
