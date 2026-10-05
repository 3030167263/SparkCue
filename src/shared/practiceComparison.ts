import { reviewPracticeResponse, selectPreviousPractice, validatePracticePlan } from './practice'
import { comparePracticeCardSnapshots } from './practiceCardSnapshot'
import type { PracticeRecordComparison, PracticeSession, PreparationTask, SimulationDimensionComparison } from './types'

function key(value: string): string { return value.trim().toLowerCase() }

function verified(session: PracticeSession): NonNullable<ReturnType<typeof selectPreviousPractice>> {
  const record = selectPreviousPractice(session.projectId, session.plan.primaryDirection, [session])
  if (!record || validatePracticePlan(session.plan).length || record.reviews.length !== session.responses.length
    || session.projectSnapshotId !== session.plan.projectSnapshotId
    || session.responses.some((response) => response.followUpAsked !== undefined && typeof response.followUpAsked !== 'boolean')) throw new Error('练习记录缺少可核验的原题、实际回答或复盘。')
  for (const review of record.reviews) {
    const question = session.plan.questions.find((item) => item.id === review.questionId)!
    const response = session.responses.find((item) => item.questionId === review.questionId)!
    const expected = reviewPracticeResponse(question, response, review.createdAt)
    for (const field of ['coveredDimensions', 'uncoveredDimensions'] as const) {
      if (new Set(review[field]).size !== review[field].length || review[field].length !== expected[field].length || review[field].some((dimension) => !expected[field].includes(dimension))) throw new Error('练习覆盖判断与原始回答及本地规则不一致。')
    }
  }
  return record
}

export function compareDirectedPractices(previous: PracticeSession, current: PracticeSession, tasks: PreparationTask[]): PracticeRecordComparison {
  if (previous.id === current.id || previous.projectId !== current.projectId || key(previous.plan.primaryDirection) !== key(current.plan.primaryDirection)) throw new Error('请选择同项目、同主方向的两次不同练习。')
  const before = verified(previous)
  const after = verified(current)
  const answerText = (session: PracticeSession, questionId: string): string => {
    const response = session.responses.find((item) => item.questionId === questionId)!
    return response.followUpAnswer?.trim() ? `${response.actualAnswer}\n追问实际回答：${response.followUpAnswer}` : response.actualAnswer
  }
  if (before.completedAt >= after.completedAt) throw new Error('上次练习必须早于本次练习。')
  const dimensions: SimulationDimensionComparison[] = before.reviews.flatMap((review) => review.uncoveredDimensions.map((dimension) => {
    const currentAnswers = after.reviews.filter((item) => current.plan.questions.find((question) => question.id === item.questionId)?.evaluationDimensions.includes(dimension)).map((item) => ({
      questionId: item.questionId, question: item.question, actualAnswer: answerText(current, item.questionId),
      coverage: item.coveredDimensions.includes(dimension) ? 'sufficient' as const : 'missing' as const,
      evidenceQuote: item.coveredDimensions.includes(dimension) ? answerText(current, item.questionId) : ''
    }))
    const levels = new Set(currentAnswers.map((item) => item.coverage))
    return { dimensionId: dimension, label: dimension, previousCoverage: 'missing' as const,
      previousQuestionId: review.questionId, previousQuestion: review.question, previousAnswer: answerText(previous, review.questionId), previousEvidenceQuote: '',
      currentCoverage: levels.size === 0 ? 'unassessed' as const : levels.size > 1 ? 'mixed' as const : currentAnswers[0].coverage,
      currentQuestionIds: currentAnswers.map((item) => item.questionId), currentAnswers }
  }))
  const duration = (session: PracticeSession): number | undefined => session.responses.length && session.responses.every((item) => Number.isFinite(item.durationMs) && item.durationMs! >= 0)
    ? session.responses.reduce((sum, item) => sum + item.durationMs!, 0) : undefined
  const followUps = (session: PracticeSession): number | undefined => session.responses.every((item) => typeof item.followUpAsked === 'boolean' || Boolean(item.followUpAnswer?.trim()))
    ? session.responses.filter((item) => item.followUpAsked || item.followUpAnswer?.trim()).length : undefined
  const reviews = [...before.reviews, ...after.reviews]
  const taskIds = [...new Set(reviews.flatMap((review) => review.preparationTaskIds))]
  const linked = tasks.filter((task) => task.projectId === current.projectId && taskIds.includes(task.id))
  const selectedIds = (session: PracticeSession) => [...new Set([...session.plan.confirmedCardIds, ...session.plan.questions.flatMap((question) => question.capabilityCardIds)])]
  return {
    previous: { sessionId: previous.id, endedAt: before.completedAt }, current: { sessionId: current.id, endedAt: after.completedAt },
    directionComparisons: [{ directionName: current.plan.primaryDirection.trim(), previousQuestionIds: before.reviews.map((item) => item.questionId),
      currentQuestionIds: after.reviews.map((item) => item.questionId), dimensions,
      previousAnswerDurationMs: duration(previous), currentAnswerDurationMs: duration(current), previousFollowUpCount: followUps(previous), currentFollowUpCount: followUps(current) }],
    cardChanges: comparePracticeCardSnapshots(previous.plan.cardSnapshot, current.plan.cardSnapshot, selectedIds(previous), selectedIds(current)),
    openTasks: linked.filter((task) => !['completed', 'dismissed'].includes(task.status)).map((task) => ({ id: task.id, title: task.title, reason: task.reason,
      status: task.status, question: task.question, questionIds: [...new Set(reviews.filter((review) => review.preparationTaskIds.includes(task.id)).map((review) => review.questionId))] })),
    unavailableTaskIds: taskIds.filter((id) => !linked.some((task) => task.id === id)),
    note: '比较来自两次定向练习原题、实际回答和本地覆盖规则，不以AI建议代替作答。未记录的用时或追问明确显示未记录；卡片字段来自当时快照，任务显示当前状态。不推断能力进步。'
  }
}

export function selectPreviousDirectedComparison(current: PracticeSession, sessions: PracticeSession[], tasks: PreparationTask[]): PracticeRecordComparison | undefined {
  const candidates = sessions.filter((session) => session.id !== current.id && session.projectId === current.projectId)
    .map((session) => selectPreviousPractice(current.projectId, current.plan.primaryDirection, [session]))
    .filter((record): record is NonNullable<typeof record> => Boolean(record)).sort((left, right) => right.completedAt - left.completedAt)
  for (const record of candidates) {
    try { return compareDirectedPractices(record.session, current, tasks) } catch { /* Unrelated, newer or invalid history is not a prior comparison. */ }
  }
  return undefined
}
