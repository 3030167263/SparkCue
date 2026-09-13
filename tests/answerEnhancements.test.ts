import { describe, expect, it } from 'vitest'
import {
  detectAnswerFramework,
  extractAnswerCitations,
  predictFollowUpQuestions
} from '../src/shared/answerEnhancements'
import type { EvidenceItem } from '../src/shared/types'

const evidence: EvidenceItem[] = [
  { documentId: 'resume', documentName: '简历.pdf', documentType: 'resume', quote: '负责低延迟语音产品。', score: 0.9 },
  { documentId: 'project', documentName: '项目.md', documentType: 'project', quote: '首段延迟降低到 0.7 秒。', score: 0.88 }
]

describe('answer enhancements', () => {
  it('uses STAR for behavioral/project questions but not self-introduction or knowledge questions', () => {
    expect(detectAnswerFramework('请说说你遇到过的最大项目挑战')).toBe('star')
    expect(detectAnswerFramework('Tell me about a time you resolved a team conflict.')).toBe('star')
    expect(detectAnswerFramework('请介绍一下你自己')).toBe('direct')
    expect(detectAnswerFramework('What is an API gateway?')).toBe('direct')
  })

  it('extracts unique valid evidence markers and ignores missing indexes', () => {
    expect(extractAnswerCitations('我负责语音产品[资料1]，延迟降到 0.7 秒[资料2]。[资料2][资料9]', evidence))
      .toEqual([
        expect.objectContaining({ marker: '[资料1]', documentId: 'resume' }),
        expect.objectContaining({ marker: '[资料2]', documentId: 'project' })
      ])
  })

  it('predicts three language-matched follow-up questions without inventing evidence', () => {
    const chinese = predictFollowUpQuestions({
      question: '项目挑战是什么？', answer: '延迟降低了 30%。', language: 'zh', framework: 'star', evidence
    })
    const english = predictFollowUpQuestions({
      question: 'Why this role?', answer: 'It matches my goals.', language: 'en', framework: 'direct', evidence: []
    })
    expect(chinese).toHaveLength(3)
    expect(chinese[1]).toContain('衡量')
    expect(english).toHaveLength(3)
    expect(english[0]).toContain('real experience')
  })
})
