import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractLocalCapabilityCards } from '../src/shared/capabilityCards'
import { fingerprintContent } from '../src/shared/documentIdentity'
import { parseDocumentStructure } from '../src/shared/documentStructure'
import { createInterviewProject } from '../src/shared/interviewProjects'
import { generateJobCapabilityMatrix } from '../src/shared/jobCapabilityMatrix'
import {
  cancelPracticeSession,
  completePracticeSession,
  createPracticePlan,
  createPracticeSession,
  previousPracticeSummary,
  recordPracticeResponse,
  startPracticeSession,
  validatePracticePlan
} from '../src/shared/practice'
import type { CapabilityCard, InterviewProject, KnowledgeDocument, PracticeQuestionCount, PracticeSession } from '../src/shared/types'

const NOW = 1_800_000_000_000
const FIXTURE_DIR = resolve(process.cwd(), 'docs/p0/fixtures')

function document(id: string, type: KnowledgeDocument['type'], name: string, content: string): KnowledgeDocument {
  return {
    id, rootId: id, shortId: `${type === 'resume' ? 'CV' : type === 'job-description' ? 'JD' : 'MAT'}-P6`, version: 1,
    name, type, content, contentHash: fingerprintContent(content), createdAt: NOW,
    metadata: {
      ...(type === 'job-description' ? { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: content } } : {}),
      structure: parseDocumentStructure(content, type, NOW)
    }
  }
}

function fixture(): { project: InterviewProject; cards: CapabilityCard[]; matrix: ReturnType<typeof generateJobCapabilityMatrix> } {
  const docs = [
    document('resume-p6', 'resume', '林晓验收简历', readFileSync(resolve(FIXTURE_DIR, 'resume.md'), 'utf8')),
    document('jd-p6', 'job-description', 'AI 产品经理 JD', readFileSync(resolve(FIXTURE_DIR, 'job-description.md'), 'utf8')),
    document('material-p6', 'project', '客户服务智能体项目资料', readFileSync(resolve(FIXTURE_DIR, 'project-material.md'), 'utf8'))
  ]
  const project = createInterviewProject(docs, {
    companyName: '星云智研', targetRole: 'AI 产品经理', round: '一面', primaryResumeId: 'resume-p6',
    supplementaryResumeIds: [], jobDescriptionId: 'jd-p6', workMaterialIds: ['material-p6']
  }, NOW)
  const cards = extractLocalCapabilityCards(project, NOW + 1)
  return { project, cards, matrix: generateJobCapabilityMatrix(project, cards, NOW + 2) }
}

function planFixture(count: PracticeQuestionCount, previousSessions: PracticeSession[] = []) {
  const { project, cards, matrix } = fixture()
  const primary = matrix.find((item) => item.sourceLevel === 'jd-explicit') ?? matrix[0]
  return {
    project, cards, matrix,
    plan: createPracticePlan({
      project, primaryDirection: primary.name, primaryJobCapabilityId: primary.id, cards, capabilities: matrix,
      confirmedCardIds: cards.slice(0, 1).map((card) => card.id), questionCount: count,
      answerLength: 'standard', usePreviousWeakQuestions: true, previousSessions
    }, NOW + 100)
  }
}

describe('directed practice plan', () => {
  it.each([3, 4, 5] as const)('creates exactly %i traceable main questions', (count) => {
    const { plan } = planFixture(count)
    expect(plan.questions).toHaveLength(count)
    expect(validatePracticePlan(plan)).toEqual([])
    expect(plan.questions.every((question) => question.mainDirection === plan.primaryDirection)).toBe(true)
    expect(plan.questions.every((question) => !question.auxiliaryDirection || question.auxiliaryDirection !== question.mainDirection)).toBe(true)
    expect(plan.questions.every((question) => question.sources.length > 0 && question.evaluationDimensions.length > 0)).toBe(true)
  })

  it('rejects any count outside 3, 4, or 5', () => {
    const { project, cards, matrix } = fixture()
    expect(() => createPracticePlan({
      project, primaryDirection: matrix[0].name, cards, capabilities: matrix,
      questionCount: 2 as PracticeQuestionCount, answerLength: 'brief', usePreviousWeakQuestions: false, previousSessions: []
    }, NOW)).toThrow(/3、4 或 5/u)
  })

  it('supports JD, card, evidence gap, historical gap, and bounded general intent sources', () => {
    const { project, cards, matrix } = fixture()
    const primary = matrix.find((item) => item.sourceLevel === 'jd-explicit') ?? matrix[0]
    const basePlan = createPracticePlan({
      project, primaryDirection: primary.name, primaryJobCapabilityId: primary.id, cards, capabilities: matrix,
      confirmedCardIds: cards.slice(0, 1).map((card) => card.id), questionCount: 3,
      answerLength: 'standard', usePreviousWeakQuestions: false, previousSessions: []
    }, NOW + 100)
    const previous: PracticeSession = {
      ...createPracticeSession(basePlan, NOW + 200), status: 'completed', updatedAt: NOW + 300,
      responses: [{ questionId: basePlan.questions[0].id, actualAnswer: '回答', inputMode: 'manual', voiceRecorded: false, completedAt: NOW + 250 }],
      reviews: [{ id: 'review-old', questionId: basePlan.questions[0].id, question: basePlan.questions[0].text, actualAnswer: '回答', strengths: [], improvements: ['补充本人行动'], coveredDimensions: [], uncoveredDimensions: ['本人行动'], preparationTaskIds: [], sourceIds: ['old-source'], createdAt: NOW + 260 }]
    }
    const plan = createPracticePlan({
      project, primaryDirection: primary.name, primaryJobCapabilityId: primary.id, cards, capabilities: matrix,
      confirmedCardIds: cards.slice(0, 1).map((card) => card.id), questionCount: 5,
      answerLength: 'standard', usePreviousWeakQuestions: true, previousSessions: [previous]
    }, NOW + 400)
    const types = new Set(plan.questions.flatMap((question) => question.sources.map((source) => source.type)))
    expect(types).toEqual(new Set(['historical-gap', 'jd-explicit', 'evidence-gap', 'capability-card', 'general-intent']))
    expect(plan.previousWeakDimensions[0]).toMatchObject({ dimension: '本人行动', sourceSessionId: previous.id })
  })
})

describe('directed practice session', () => {
  it('requires real voice evidence or non-empty manual input', () => {
    const { plan } = planFixture(3)
    const running = startPracticeSession(createPracticeSession(plan, NOW + 1), NOW + 2)
    expect(() => recordPracticeResponse(running, { actualAnswer: '', inputMode: 'manual' }, NOW + 3)).toThrow(/真实语音转写或手动输入/u)
    expect(() => recordPracticeResponse(running, { actualAnswer: '这是伪造语音', inputMode: 'voice', voiceRecorded: false }, NOW + 3)).toThrow(/真实录音/u)
    expect(recordPracticeResponse(running, { actualAnswer: '这是我的手动回答。', inputMode: 'manual' }, NOW + 3).responses).toHaveLength(1)
    expect(recordPracticeResponse(running, { actualAnswer: '这是本次录音转写。', inputMode: 'voice', voiceRecorded: true, durationMs: 4_200 }, NOW + 3).responses[0].voiceRecorded).toBe(true)
  })

  it('cancels without creating reviews for unasked questions', () => {
    const { plan } = planFixture(4)
    let session = startPracticeSession(createPracticeSession(plan, NOW + 1), NOW + 2)
    session = recordPracticeResponse(session, { actualAnswer: '我完成了第一题的真实回答。', inputMode: 'manual' }, NOW + 3)
    const cancelled = cancelPracticeSession(session, NOW + 4)
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.responses).toHaveLength(1)
    expect(cancelled.reviews).toHaveLength(1)
    expect(cancelled.reviews[0].questionId).toBe(cancelled.responses[0].questionId)
  })

  it('creates a per-question review and links every uncovered dimension to a preparation task', () => {
    const { plan, project } = planFixture(3)
    let session = startPracticeSession(createPracticeSession(plan, NOW + 1), NOW + 2)
    for (let index = 0; index < plan.questionCount; index += 1) {
      session = recordPracticeResponse(session, { actualAnswer: '暂时没有更多信息。', inputMode: 'manual' }, NOW + 10 + index)
    }
    const result = completePracticeSession({ session, project, existingTasks: [] }, NOW + 100)
    expect(result.session.status).toBe('completed')
    expect(result.session.reviews).toHaveLength(3)
    for (const review of result.session.reviews) {
      expect(review.actualAnswer).toBeTruthy()
      expect(review.preparationTaskIds).toHaveLength(review.uncoveredDimensions.length)
      expect(review.preparationTaskIds.every((id) => result.tasks.some((task) => task.id === id))).toBe(true)
    }
  })

  it('exposes previous weak dimensions and their traceable sources for repeat practice', () => {
    const { plan } = planFixture(3)
    const session = {
      ...createPracticeSession(plan, NOW), status: 'completed' as const, updatedAt: NOW + 2,
      reviews: [{ id: 'r1', questionId: plan.questions[0].id, question: plan.questions[0].text, actualAnswer: '答', strengths: [], improvements: [], coveredDimensions: [], uncoveredDimensions: ['本人行动', '可验证结果'], preparationTaskIds: [], sourceIds: ['source-a'], createdAt: NOW + 1 }]
    }
    expect(previousPracticeSummary(plan.projectId, [session])).toEqual({ dimensions: ['本人行动', '可验证结果'], sources: ['source-a'] })
  })
})
