import { describe, expect, it } from 'vitest'
import {
  buildStructuredSimulationReview,
  compareSimulationPractices,
  SIMULATION_REVIEW_DISCLAIMER,
  validateStructuredSimulationReview
} from '../src/shared/simulationReview'
import type {
  CapabilityCard,
  CapabilityFact,
  InterviewProject,
  SimulationSession
} from '../src/shared/types'
import { runtimePlan, RUNTIME_NOW } from './fixtures/simulationRuntime'
import { capturePracticeCards } from '../src/shared/practiceCardSnapshot'

const REVIEW_NOW = RUNTIME_NOW + 20_000

const project: InterviewProject = {
  id: 'project-runtime', name: '结构化模拟验收', companyName: '星河科技', targetRole: '产品经理', round: '专业面',
  binding: { primaryResumeId: 'cv', supplementaryResumeIds: [], jobDescriptionId: 'jd', status: 'ready' },
  workMaterialIds: [], status: 'ready', issues: [], currentSnapshotId: 'snapshot-runtime', snapshots: [],
  links: { capabilityCardIds: ['card-one', 'card-two'], jobMatrixIds: [], preparationTaskIds: [], practiceSessionIds: [], simulationPlanIds: ['plan-runtime'], simulationSessionIds: [], formalSessionIds: [] },
  createdAt: RUNTIME_NOW, updatedAt: RUNTIME_NOW
}

function fact(id: string, kind: CapabilityFact['kind'], text: string, status: CapabilityFact['status'] = 'confirmed'): CapabilityFact {
  return {
    id, kind, originalText: text, status,
    source: { documentId: 'cv', documentRootId: 'cv', documentName: '候选人简历', documentVersion: 1, contentHash: 'hash', page: 1, range: { start: 0, end: text.length }, quote: text }
  }
}

function cards(): CapabilityCard[] {
  return [
    {
      id: 'card-one', projectId: project.id, projectSnapshotId: project.currentSnapshotId, name: '项目推进', status: 'confirmed',
      confirmedRoles: [fact('fact-role', 'role', '我担任项目负责人')], pendingRoles: [],
      confirmedActions: [fact('fact-action', 'action', '我拆解任务并协调团队')],
      confirmedResults: [fact('fact-result', 'result', '项目按期上线')], confirmedMetrics: [], toolsAndMethods: [],
      unknowns: [], capabilityDirections: ['项目推进'], questionTypes: ['行为题'], sourceAnchors: [], completeness: 80,
      extractionSource: 'local-rules', extractionWarnings: [], createdAt: RUNTIME_NOW, updatedAt: RUNTIME_NOW
    },
    {
      id: 'card-two', projectId: project.id, projectSnapshotId: project.currentSnapshotId, name: '客户研究', status: 'partial',
      confirmedRoles: [], pendingRoles: [fact('fact-pending-role', 'role', '负责客户研究范围待确认', 'pending')],
      confirmedActions: [], confirmedResults: [], confirmedMetrics: [], toolsAndMethods: [], unknowns: ['本人责任边界'],
      capabilityDirections: ['客户研究'], questionTypes: ['项目题'], sourceAnchors: [], completeness: 30,
      extractionSource: 'local-rules', extractionWarnings: [], createdAt: RUNTIME_NOW, updatedAt: RUNTIME_NOW
    }
  ]
}

function reviewedSession(id = 'simulation-review-source-one', endedAt = REVIEW_NOW): SimulationSession {
  const plan = runtimePlan()
  const first = plan.questions[0]
  first.capabilityCardIds = ['card-one', 'card-two']
  first.auxiliaryDirectionIds = ['direction-customer-research']
  first.directionWeights.push({ directionId: 'direction-customer-research', directionName: '客户研究', role: 'auxiliary', weight: 30 })
  first.sources.push({ type: 'capability-card', sourceId: 'card-one', label: '能力卡片', detail: '项目推进真实经历', quote: '我担任项目负责人' })
  first.evaluationDimensions.push(
    { id: 'decision-reasoning', label: '决策依据', type: 'general', weight: 20, required: true },
    { id: 'expression-quality', label: '表达质量', type: 'general', weight: 10, required: true }
  )
  const main = '我担任项目负责人，我拆解任务并协调团队。嗯，然后，那个，我当时就是先推进需求。'
  const followUp = '我选择先验证高频场景，但没有记录完整的备选方案；新增识别了 42 个意图。'
  const mainTurn = {
    id: 'turn-main', questionId: first.id, kind: 'main' as const, prompt: first.question, actualAnswer: main,
    inputMode: 'voice' as const, voiceRecorded: true, startedAt: REVIEW_NOW - 130_000, completedAt: REVIEW_NOW - 20_000, durationMs: 110_000
  }
  const followUpTurn = {
    id: 'turn-follow-up', questionId: first.id, kind: 'follow-up' as const, prompt: '请说明当时的判断依据。', actualAnswer: followUp,
    inputMode: 'voice' as const, voiceRecorded: true, startedAt: REVIEW_NOW - 19_000, completedAt: REVIEW_NOW - 1_000, durationMs: 18_000
  }
  const evaluation = (dimensionId: string, coverage: 'sufficient' | 'partial' | 'missing', evidenceQuote: string, answerTurnId = mainTurn.id) => ({
    candidateId: `candidate-${dimensionId}`, answerTurnId, dimensionId, coverage, evidenceQuote,
    missingContent: coverage === 'sufficient' ? '' : `${dimensionId} 仍需补充`, followUpSuggestion: '继续追问', followUpIntent: `补足 ${dimensionId}`, quoteValid: true
  })
  const pendingFact = {
    id: 'pending-fact-one', questionId: first.id, answerTurnId: followUpTurn.id, statement: '识别了 42 个意图', evidenceQuote: '新增识别了 42 个意图',
    relatedCardId: 'card-two', status: 'pending-confirmation' as const, createdAt: REVIEW_NOW - 500
  }
  return {
    id, projectId: project.id, projectSnapshotId: project.currentSnapshotId, planId: plan.id, planSnapshot: plan,
    state: 'COMPLETED', currentQuestionIndex: 1,
    questionRuns: [
      {
        questionId: first.id, status: 'completed', answerTurns: [mainTurn, followUpTurn], modelCandidates: [],
        evaluations: [
          evaluation('role-clarity', 'partial', '我担任项目负责人'),
          evaluation('action-specificity', 'partial', '我拆解任务并协调团队'),
          evaluation('result-evidence', 'missing', ''),
          evaluation('decision-reasoning', 'partial', '我选择先验证高频场景', followUpTurn.id),
          evaluation('expression-quality', 'partial', '嗯', mainTurn.id)
        ],
        followUpDecisions: [{
          id: 'decision-one', questionId: first.id, round: 1, decision: 'ask', trigger: 'decision-missing', targetDimensionId: 'decision-reasoning',
          evidenceQuote: '我选择先验证高频场景', reason: '需要补充备选方案和取舍依据。', prompt: followUpTurn.prompt,
          candidateId: 'candidate-decision-reasoning', createdAt: REVIEW_NOW - 19_500
        }],
        followUpCount: 1, availableUnusedCardFactIds: ['fact-role', 'fact-action', 'fact-result', 'fact-pending-role'],
        pendingFactIds: [pendingFact.id], startedAt: REVIEW_NOW - 130_000, completedAt: REVIEW_NOW - 500, elapsedMs: 128_000
      },
      {
        questionId: plan.questions[1].id, status: 'cancelled', cancellationReason: 'user-ended', answerTurns: [], modelCandidates: [], evaluations: [],
        followUpDecisions: [], followUpCount: 0, availableUnusedCardFactIds: [], pendingFactIds: [], elapsedMs: 0
      }
    ],
    pendingFacts: [pendingFact], elapsedMs: 128_000, currentQuestionElapsedMs: 0,
    startedAt: REVIEW_NOW - 130_000, endedAt, createdAt: REVIEW_NOW - 140_000, updatedAt: endedAt
  }
}

describe('structured simulation review', () => {
  it('uses immutable plan card fields even when the current card text is edited', () => {
    const session = reviewedSession()
    const selected = [...new Set(session.planSnapshot.questions.flatMap((question) => question.capabilityCardIds))]
    const liveCards = cards()
    session.planSnapshot.cardSnapshot = capturePracticeCards(session.projectId, session.projectSnapshotId, selected, liveCards, session.createdAt)
    liveCards[0].confirmedRoles[0].confirmedText = '后来修改的本人角色'
    const reviewed = buildStructuredSimulationReview({ session, project, cards: liveCards, existingTasks: [], now: REVIEW_NOW })
    expect(reviewed.review.questions[0].cardFacts.used.find((item) => item.factId === 'fact-role')?.text).toBe('我担任项目负责人')
    expect(JSON.stringify(reviewed.review.questions[0].cardFacts)).not.toContain('后来修改')
  })
  it('refuses malformed card snapshots when comparing simulation records', () => {
    const source = reviewedSession('before')
    const selected = [...new Set(source.planSnapshot.questions.flatMap((question) => question.capabilityCardIds))]
    source.planSnapshot.cardSnapshot = capturePracticeCards(source.projectId, source.projectSnapshotId, selected, cards(), source.createdAt)
    source.planSnapshot.cardSnapshot.cards[0].facts[0].source.contentHash = ''
    const before = buildStructuredSimulationReview({ session: source, project, cards: cards(), existingTasks: [], now: REVIEW_NOW })
    const after = buildStructuredSimulationReview({ session: reviewedSession('after', REVIEW_NOW + 60_000), project, cards: cards(), existingTasks: [], now: REVIEW_NOW + 60_000 })
    expect(() => compareSimulationPractices(before.session, after.session, [])).toThrow(/来源不一致/u)
  })
  it('builds a complete question-by-question review from real persisted evidence only', () => {
    const sourceCards = cards()
    const beforeCards = JSON.stringify(sourceCards)
    const session = reviewedSession()
    const result = buildStructuredSimulationReview({ session, project, cards: sourceCards, existingTasks: [], now: REVIEW_NOW })
    const first = result.review.questions[0]
    const unanswered = result.review.questions[1]

    expect(result.review.disclaimer).toBe(SIMULATION_REVIEW_DISCLAIMER)
    expect(result.review.questions).toHaveLength(session.planSnapshot.questions.length)
    expect(result.review).not.toHaveProperty('score')
    expect(first.mainQuestion).toBe(session.planSnapshot.questions[0].question)
    expect(first.auxiliaryDirectionNames).toEqual(['客户研究'])
    expect(first.sources.some((source) => source.type === 'capability-card' && source.quote)).toBe(true)
    expect(first.answerTurns.map((turn) => turn.kind)).toEqual(['main', 'follow-up'])
    expect(first.actualAnswerTranscript).toContain('新增识别了 42 个意图')
    expect(first.followUps).toMatchObject([{ prompt: '请说明当时的判断依据。', actualAnswer: expect.stringContaining('备选方案') }])
    expect(first.dimensions.every((dimension) => ['sufficient', 'partial', 'missing'].includes(dimension.coverage))).toBe(true)
    expect(first.dimensions.filter((dimension) => dimension.evidenceQuote).every((dimension) => first.actualAnswerTranscript.includes(dimension.evidenceQuote))).toBe(true)
    expect(first.cardFacts.used.map((item) => item.factId)).toEqual(expect.arrayContaining(['fact-role', 'fact-action']))
    expect(first.cardFacts.availableUnused.map((item) => item.factId)).toContain('fact-result')
    expect(first.cardFacts.needsClarification.map((item) => item.factId)).toContain('fact-pending-role')
    expect(unanswered.actualAnswerTranscript).toBe('')
    expect(unanswered.dimensions).toEqual([])
    expect(JSON.stringify(sourceCards)).toBe(beforeCards)
    expect(session.pendingFacts[0].status).toBe('pending-confirmation')
    expect(validateStructuredSimulationReview(result.review, result.session)).toEqual([])
  })

  it('maps every uncovered required dimension and every new fact to an explainable task', () => {
    const result = buildStructuredSimulationReview({ session: reviewedSession(), project, cards: cards(), existingTasks: [], now: REVIEW_NOW })
    const first = result.review.questions[0]
    const requiredUncovered = first.dimensions.filter((item) => item.required && item.coverage !== 'sufficient')
    expect(first.preparationTaskIds.length).toBeGreaterThanOrEqual(requiredUncovered.length)
    expect(new Set(result.tasks.map((task) => task.type))).toEqual(new Set(['fact-completion', 'answer-preparation', 'expression-practice']))
    expect(result.tasks.some((task) => task.type === 'fact-completion' && task.reason.includes('结果'))).toBe(true)
    expect(result.tasks.some((task) => task.type === 'answer-preparation' && task.reason.includes('行动'))).toBe(true)
    expect(result.tasks.some((task) => task.type === 'answer-preparation' && task.reason.includes('判断依据'))).toBe(true)
    expect(result.tasks.some((task) => task.type === 'expression-practice')).toBe(true)
    expect(result.tasks.some((task) => task.reason.includes('尚未在资料中确认的新事实'))).toBe(true)
  })

  it('rejects review evidence quotes that do not exist in the candidate transcript', () => {
    const built = buildStructuredSimulationReview({ session: reviewedSession(), project, cards: cards(), existingTasks: [], now: REVIEW_NOW })
    const review = structuredClone(built.review)
    review.questions[0].dimensions[0].evidenceQuote = '候选人从未说过这句话'
    expect(validateStructuredSimulationReview(review, built.session)).toContain(`题目 ${review.questions[0].questionId} 的维度引用无法定位。`)
  })

  it('compares two real reviewed records without inventing a progress verdict', () => {
    const first = buildStructuredSimulationReview({ session: reviewedSession('session-before', REVIEW_NOW), project, cards: cards(), existingTasks: [], now: REVIEW_NOW })
    const secondSource = { ...reviewedSession('session-after', REVIEW_NOW + 60_000), elapsedMs: 90_000 }
    const second = buildStructuredSimulationReview({ session: secondSource, project, cards: cards(), existingTasks: first.tasks, now: REVIEW_NOW + 60_000 })
    const comparison = compareSimulationPractices(first.session, second.session, second.tasks)
    expect(comparison.previous.sessionId).toBe('session-before')
    expect(comparison.current.sessionId).toBe('session-after')
    expect(comparison.differences.durationMs).toBe(-38_000)
    expect(comparison.note).toContain('不据此推断面试能力变好或变差')
    expect(comparison).not.toHaveProperty('improved')
  })
})
