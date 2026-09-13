import { describe, expect, it } from 'vitest'
import type { KnowledgeDocument } from '../src/shared/types'
import { extractKeywords, rankEvidence, scoreAnswerBasis } from '../src/renderer/src/services/knowledge'

const documents: KnowledgeDocument[] = [
  {
    id: 'resume',
    name: '我的简历.md',
    type: 'resume',
    content: '我负责电商订单系统重构，通过缓存和异步队列把接口延迟降低了40%。',
    createdAt: 1
  },
  {
    id: 'jd',
    name: '岗位JD.txt',
    type: 'job-description',
    content: '负责用户增长、活动运营和数据分析。',
    createdAt: 1
  }
]

describe('knowledge retrieval', () => {
  it('extracts Chinese bigram keywords', () => {
    expect(extractKeywords('请介绍订单系统性能优化项目')).toContain('订单')
  })

  it('ranks the relevant resume first', () => {
    const result = rankEvidence('你是如何优化订单系统接口性能的？', documents)
    expect(result[0]?.documentId).toBe('resume')
    expect(result[0]?.documentType).toBe('resume')
    expect(result[0]?.quote).toContain('延迟降低了40%')
  })

  it('returns conservative scores without evidence', () => {
    expect(scoreAnswerBasis([])).toEqual({ evidenceScore: 0, confidenceScore: 35 })
  })

  it('does not treat an unrelated resume as evidence', () => {
    expect(rankEvidence('你如何规划品牌市场活动？', [documents[0]])).toEqual([])
  })

  it('retrieves evidence for English questions without question stop words', () => {
    const englishDocument: KnowledgeDocument = {
      id: 'english-project',
      name: 'project.md',
      type: 'project',
      content: 'I improved checkout conversion by simplifying the payment flow and validating the result with an A/B test.',
      createdAt: 2
    }
    const result = rankEvidence('How did you improve checkout conversion?', [englishDocument])
    expect(result[0]?.documentId).toBe('english-project')
  })
})
