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
  it('locks one complete rubric per dimension and preserves older ungraded plans', () => {
    const { plan } = planFixture(3)
    expect(plan.questions.every((question) => question.evaluationRubrics?.length === question.evaluationDimensions.length)).toBe(true)
    const restored = JSON.parse(JSON.stringify(plan)) as typeof plan
    expect(restored.questions[0].evaluationRubrics).toEqual(plan.questions[0].evaluationRubrics)
    restored.questions.forEach((question) => { delete question.evaluationRubrics })
    expect(validatePracticePlan(restored)).toEqual([])
    expect(restored.questions[0].evaluationRubrics).toBeUndefined()
  })
  it('rejects grading standards swapped between dimensions', () => {
    const { plan } = planFixture(3)
    plan.questions[0].evaluationRubrics![0].dimensionId = '别的维度'
    expect(validatePracticePlan(plan)).toContain('逐维度等级标准与本题计划不一致。')
  })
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

  it('does not assign unrelated JD statements or gaps to a custom direction', () => {
    const { project, matrix } = fixture()
    const plan = createPracticePlan({
      project, primaryDirection: '独立的自定义验收方向', cards: [], capabilities: matrix,
      confirmedCardIds: [], questionCount: 3, answerLength: 'standard',
      usePreviousWeakQuestions: false, previousSessions: []
    }, NOW + 100)
    expect(plan.questions.flatMap((question) => question.sources).every((source) => source.type === 'general-intent')).toBe(true)
  })

  it('does not use a stale selected capability after the user changes the direction', () => {
    const { project, cards, matrix } = fixture()
    const selected = matrix.find((item) => item.sourceLevel === 'jd-explicit')!
    const plan = createPracticePlan({
      project, primaryDirection: '独立的自定义验收方向', primaryJobCapabilityId: selected.id,
      cards, capabilities: matrix, confirmedCardIds: [], questionCount: 3, answerLength: 'standard',
      usePreviousWeakQuestions: false, previousSessions: []
    }, NOW + 100)
    expect(plan.primaryJobCapabilityId).toBeUndefined()
    expect(plan.recommendedCardIds).toEqual([])
    expect(plan.questions.flatMap((question) => question.sources).every((source) => source.type === 'general-intent')).toBe(true)
  })

  it('supports JD, card, evidence gap, historical gap, and bounded general intent sources', () => {
    const { project, cards, matrix } = fixture()
    const primary = matrix.find((item) => item.sourceLevel === 'jd-explicit') ?? matrix[0]
    const basePlan = createPracticePlan({
      project, primaryDirection: primary.name, primaryJobCapabilityId: primary.id, cards, capabilities: matrix,
      confirmedCardIds: cards.slice(0, 1).map((card) => card.id), questionCount: 3,
      answerLength: 'standard', usePreviousWeakQuestions: false, previousSessions: []
    }, NOW + 100)
    const previous = cancelPracticeSession(recordPracticeResponse(
      startPracticeSession(createPracticeSession(basePlan, NOW + 200), NOW + 201),
      { actualAnswer: '在客户服务智能体试点中，团队先访谈一线客服并分类高频问题，再安排灰度上线与逐条验收，最终验证了处理时长降低20%的结果。', inputMode: 'manual' }, NOW + 250
    ), NOW + 300)
    expect(previous.reviews[0].uncoveredDimensions).toEqual(['本人行动'])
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
    const session = cancelPracticeSession(recordPracticeResponse(
      startPracticeSession(createPracticeSession(plan, NOW + 200), NOW + 201),
      { actualAnswer: '答', inputMode: 'manual' }, NOW + 250
    ), NOW + 300)
    expect(previousPracticeSummary(plan.projectId, [session], plan.primaryDirection)).toEqual({
      dimensions: session.reviews[0].uncoveredDimensions,
      sources: session.reviews[0].sourceIds,
      sessionId: session.id,
      questionIds: [session.responses[0].questionId],
      completedAt: session.endedAt
    })
  })
})
