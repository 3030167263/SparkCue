import type { SimulationCoverageCandidate, SimulationPlan, SimulationSession } from '../../src/shared/types'

export const RUNTIME_NOW = 1_900_000_000_000

export function runtimePlan(maxRounds = 2): SimulationPlan {
  const dimensions = [
    { id: 'role-clarity', label: '角色清晰度', type: 'general' as const, weight: 34, required: true },
    { id: 'action-specificity', label: '行动具体度', type: 'general' as const, weight: 33, required: true },
    { id: 'result-evidence', label: '结果与证据', type: 'general' as const, weight: 33, required: true }
  ]
  const question = (id: string, order: number, direction: string) => ({
    id,
    order,
    question: `请说明一次${direction}的真实经历。`,
    questionType: 'behavioral' as const,
    mainDirectionId: `direction-${id}`,
    mainDirectionName: direction,
    auxiliaryDirectionIds: [],
    directionWeights: [{ directionId: `direction-${id}`, directionName: direction, role: 'main' as const, weight: 100 }],
    evaluationDimensions: dimensions,
    sources: [{ type: 'user-direction' as const, sourceId: `source-${id}`, label: '本场自定义', detail: direction }],
    capabilityCardIds: order === 1 ? ['card-one'] : [],
    difficulty: 'standard' as const,
    timeBudget: { mainQuestionMs: 10_000, answerMs: 60_000, followUpMs: 40_000, totalMs: 110_000 },
    followUpRule: { maxRounds, triggers: ['角色不清', '行动抽象', '结果缺失'], stopConditions: ['充分覆盖', '追问上限'] },
    coveredDimensionIds: [],
    uncoveredDimensionIds: dimensions.map((item) => item.id),
    status: 'planned' as const
  })
  return {
    id: 'plan-runtime',
    projectId: 'project-runtime',
    projectSnapshotId: 'snapshot-runtime',
    settings: {
      projectId: 'project-runtime',
      round: 'professional',
      durationMinutes: 10,
      durationPreset: 10,
      difficulty: 'standard',
      directions: [
        { id: 'direction-question-one', name: '项目推进', enabled: true, importance: 'high', sourceType: 'user-added', sourceId: 'source-question-one', sourceLabel: '用户添加', historicalWeaknesses: [] },
        { id: 'direction-question-two', name: '复盘改进', enabled: true, importance: 'low', sourceType: 'user-added', sourceId: 'source-question-two', sourceLabel: '用户添加', historicalWeaknesses: [] }
      ],
      advanced: { prioritizeCapabilityGaps: true, includeResumeRiskQuestions: true, repeatHistoricalWeaknesses: true, enablePressureFollowUps: true, maxQuestionMinutes: 3, evaluateExpression: false, verifyCapabilityCardConsistency: false }
    },
    questions: [question('question-one', 1, '项目推进'), question('question-two', 2, '复盘改进')],
    preview: {
      durationMinutes: 10,
      openingReserveMs: 30_000,
      closingReserveMs: 30_000,
      difficulty: 'standard',
      round: 'professional',
      directions: [
        { id: 'direction-question-one', name: '项目推进', importance: 'high', questionCount: 1 },
        { id: 'direction-question-two', name: '复盘改进', importance: 'low', questionCount: 1 }
      ],
      mainQuestionRange: { min: 2, max: 2 },
      followUpRange: { min: 0, max: maxRounds * 2 },
      sourceCounts: { jdRequirements: 0, capabilityCards: 1, historicalWeaknesses: 0 },
      warnings: [],
      blockingIssues: []
    },
    confirmedAt: RUNTIME_NOW - 1,
    createdAt: RUNTIME_NOW - 2,
    updatedAt: RUNTIME_NOW - 1
  }
}

export function coverageCandidate(
  session: SimulationSession,
  coverage: Partial<Record<'role-clarity' | 'action-specificity' | 'result-evidence', 'sufficient' | 'partial' | 'missing'>>,
  quote?: string,
  now = RUNTIME_NOW + 2_000
): SimulationCoverageCandidate {
  const question = session.planSnapshot.questions[session.currentQuestionIndex]
  const run = session.questionRuns.find((item) => item.questionId === question.id)!
  const turn = run.answerTurns.at(-1)!
  const evidenceQuote = quote ?? turn.actualAnswer
  return {
    id: `candidate-${now}-${run.modelCandidates.length}`,
    sessionId: session.id,
    questionId: question.id,
    answerTurnId: turn.id,
    providerId: 'mock',
    model: 'test-model',
    source: 'mock',
    dimensions: question.evaluationDimensions.map((dimension) => ({
      dimensionId: dimension.id,
      coverage: coverage[dimension.id as keyof typeof coverage] ?? 'missing',
      evidenceQuote,
      missingContent: coverage[dimension.id as keyof typeof coverage] === 'sufficient' ? '' : `${dimension.label}缺失`,
      followUpSuggestion: `追问${dimension.label}`,
      followUpIntent: `补足${dimension.label}`
    })),
    newFacts: [],
    createdAt: now
  }
}
