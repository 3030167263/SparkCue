import { describe, expect, it } from 'vitest'
import { buildSessionRounds, formatSessionMarkdown, formatSessionText, reviewSession, unassignedReviewTranscripts } from '../src/shared/sessionReview'
import { safeSessionFileName } from '../src/main/services/sessionExport'
import type { InterviewSession } from '../src/shared/types'

const session: InterviewSession = {
  id: 'session-1',
  title: '产品经理面试',
  targetRole: '产品经理',
  documentIds: ['resume'],
  bindingSnapshot: {
    primaryResume: { id: 'resume', rootId: 'resume', shortId: 'CV-TEST-001', version: 2, name: '简历.pdf', type: 'resume', contentHash: 'r', content: '简历正文' },
    supplementaryResumes: [],
    jobDescription: { id: 'jd', rootId: 'jd', shortId: 'JD-TEST-001', version: 1, name: 'JD.pdf', type: 'job-description', contentHash: 'j', content: 'JD 正文' },
    capturedAt: 1
  },
  groundingSummary: { answerCount: 1, latestLevel: 4, latestPolicy: 'evidence-priority', evidencePercent: 80, generalPercent: 20 },
  asrMode: 'demo',
  providerId: 'mock',
  providerName: '演示模型',
  modelName: 'demo',
  startedAt: new Date('2026-08-30T08:00:00+08:00').getTime(),
  endedAt: new Date('2026-08-30T08:30:00+08:00').getTime(),
  transcripts: [
    { id: 'q', speaker: 'interviewer', text: '请说说项目挑战。', kind: 'final', timestamp: 1 }
  ],
  answers: [{
    id: 'a',
    question: '请说说项目挑战。',
    outline: '',
    answer: 'S（情境）：项目延迟较高。\nT（任务）：我负责优化。\nA（行动）：我拆分链路并逐段测试。\nR（结果）：延迟降低 30%。',
    answerLength: 'standard',
    evidence: [{ documentId: 'resume', documentName: '简历.pdf', quote: '负责实时语音项目。', score: 0.9 }],
    evidenceScore: 90,
    confidenceScore: 88,
    basis: 'documents',
    language: 'zh',
    framework: 'star',
    important: true,
    followUpQuestions: ['这个结果是如何衡量的？'],
    citations: [],
    groundingLevel: 4,
    groundingPolicy: 'evidence-priority',
    sourceMix: { evidencePercent: 80, generalPercent: 20 },
    createdAt: 2
  }]
}

describe('session review and export', () => {
  it('links group suggestions by source IDs, keeps my actual contribution distinct, and preserves post-correction trace provenance', () => {
    const group: InterviewSession = { ...structuredClone(session), groupInterview: { config: { enabled: true, mode: 'discussion', topic: '产品留存', durationMinutes: 30 }, participants: [{ id: 'p', name: '候选人 A', role: 'peer', source: 'mixed', createdAt: 1 }], identityNotes: [] }, transcripts: [
      { id: 'source', utteranceId: 'u', participantId: 'p', speaker: 'mixed', text: '先总结一下目前的方案。', kind: 'final', timestamp: 1 },
      { id: 'peer', participantId: 'p', speaker: 'mixed', text: '我曾经做过销售。', kind: 'final', timestamp: 3 },
      { id: 'mine', speaker: 'candidate', text: '我建议先验证新用户的首日使用路径。', kind: 'final', timestamp: 4 }
    ], answers: [{ ...session.answers[0], interactionMode: 'chat', question: '先总结一下目前的方案。', framework: 'direct', groupNode: { kind: 'summary', segmentIds: ['source'], utteranceIds: ['u'], participantId: 'p', question: '先总结一下目前的方案。', triggeredAt: 1 } }] }
    const rounds = buildSessionRounds(group)
    expect(rounds).toHaveLength(1)
    expect(rounds[0].groupSources?.map((item) => item.id)).toEqual(['source'])
    expect(rounds[0].candidateResponses.map((item) => item.id)).toEqual(['mine'])
    expect(unassignedReviewTranscripts(group).map((item) => item.id)).toEqual(['peer'])
    expect(reviewSession(group).coverageScore).toBe(100)
    expect(formatSessionMarkdown(group)).toContain('候选人 A')
    group.answers[0].groupNode!.kind = 'panel-question'
    expect(buildSessionRounds(group)[0].identityNotice).toContain('后来更正')
  })
  it('preserves unconfirmed suggestions but does not score them as completed answer coverage', () => {
    const unconfirmed: InterviewSession = { ...session, answers: session.answers.map((item) => ({ ...item, asrConfirmation: 'unconfirmed' })) }
    const review = reviewSession(unconfirmed)
    expect(review.coverageScore).toBe(0)
    expect(review.evidenceScore).toBe(0)
    expect(review.structureScore).toBe(0)
    expect(review.improvements.some((item) => item.includes('最终语音尚未确认'))).toBe(true)
    expect(review.lowEvidenceQuestions).toEqual([])
    expect(formatSessionMarkdown(unconfirmed)).toContain('语音未确认')
    expect(formatSessionMarkdown(unconfirmed)).toContain(session.answers[0].answer)
  })
  it('scores recorded preparation without claiming to judge unrecorded speech', () => {
    const review = reviewSession(session)
    expect(review.overallScore).toBeGreaterThan(70)
    expect(review.structureScore).toBe(100)
    expect(review.improvements.some((item) => item.includes('无法评价实际表达'))).toBe(true)
    expect(review.rounds).toHaveLength(1)
    expect(review.rounds[0]).toMatchObject({
      question: '请说说项目挑战。',
      improvements: expect.arrayContaining([expect.stringContaining('无法评价实际表达')]),
      preparationItems: expect.arrayContaining([expect.stringContaining('可能追问')])
    })
    expect(review.disclaimer).toContain('不代表面试表现')
  })

  it('flags repeated filler words when candidate transcription is available', () => {
    const review = reviewSession({
      ...session,
      transcripts: [
        ...session.transcripts,
        { id: 'candidate', speaker: 'candidate', text: '嗯，我其实吧，然后呢，我会先分析问题。', kind: 'final', timestamp: 2 }
      ]
    })
    expect(review.improvements.some((item) => item.includes('重复语气词'))).toBe(true)
  })

  it('groups interviewer question, AI suggestion and actual candidate answer into one round without inventing speech', () => {
    const withCandidate = {
      ...session,
      transcripts: [
        ...session.transcripts,
        { id: 'candidate', speaker: 'candidate' as const, text: '当时我先拆解了延迟链路，再和研发逐段验证。', kind: 'final' as const, timestamp: 3 }
      ]
    }
    const rounds = buildSessionRounds(withCandidate)
    expect(rounds).toHaveLength(1)
    expect(rounds[0]).toMatchObject({ question: '请说说项目挑战。', aiAnswer: { id: 'a' } })
    expect(rounds[0].candidateResponses.map((item) => item.text)).toEqual(['当时我先拆解了延迟链路，再和研发逐段验证。'])
    expect(formatSessionMarkdown(withCandidate)).toContain('#### 我的实际回答')
    expect(formatSessionMarkdown(withCandidate)).toContain('#### 本题复盘')
  })

  it('exports metadata, review, evidence, follow-ups and important markers', () => {
    const markdown = formatSessionMarkdown(session)
    const text = formatSessionText(session)
    expect(markdown).toContain('# 产品经理面试')
    expect(markdown).toContain('综合准备度')
    expect(markdown).toContain('## 面试问答回合')
    expect(markdown).toContain('#### 面试官提问')
    expect(markdown).toContain('本回合未记录到求职者语音')
    expect(markdown).toContain('[资料1] 简历.pdf')
    expect(markdown).toContain('CV-TEST-001')
    expect(markdown).toContain('最近资料约束：4/10')
    expect(markdown).toContain('通用句：20%')
    expect(markdown).toContain('这个结果是如何衡量的？')
    expect(markdown).toContain('⭐')
    expect(text).not.toContain('# 产品经理面试')
    expect(text).toContain('[重点]')
    expect(safeSessionFileName('产品经理：一面 / 复盘?.')).toBe('产品经理：一面 复盘')
  })

  it('keeps transparent chat assistance out of question rounds while preserving it in exports', () => {
    const withChat = {
      ...session,
      transcripts: [...session.transcripts, {
        id: 'chat-transcript', speaker: 'interviewer' as const, text: '我们团队比较看重跨部门协作。', kind: 'final' as const, timestamp: 3,
        interactionMode: 'chat' as const, dialogueAct: 'chat' as const
      }],
      answers: [...session.answers, {
        ...session.answers[0],
        id: 'chat-1',
        question: '我们团队比较看重跨部门协作。',
        answer: '可选表达（请核实后自行说出）：我会用真实项目协作方式回应。',
        interactionMode: 'chat' as const,
        dialogueAct: 'chat' as const,
        createdAt: 4
      }]
    }
    expect(buildSessionRounds(withChat)).toHaveLength(1)
    expect(unassignedReviewTranscripts(withChat).map((item) => item.id)).toContain('chat-transcript')
    expect(formatSessionMarkdown(withChat)).toContain('## 聊天辅助记录')
    expect(formatSessionMarkdown(withChat)).toContain('不是系统代替候选人发送、播放或实际作答')
  })

  it('uses the merge-aware generated question when ASR persisted multiple final fragments', () => {
    const fragmented = {
      ...session,
      transcripts: [{ id: 'fragment', speaker: 'interviewer' as const, text: '但我更想了解你的个人贡献。', kind: 'final' as const, timestamp: 1 }],
      answers: [{ ...session.answers[0], question: '你刚才提到这个结果，但我更想了解你的个人贡献。' }]
    }
    expect(buildSessionRounds(fragmented)[0]?.question).toBe('你刚才提到这个结果，但我更想了解你的个人贡献。')
  })
})
