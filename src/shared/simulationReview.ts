import { createReviewPreparationTask, upsertReviewPreparationTask } from './preparationTasks'
import type {
  CapabilityCard,
  CapabilityFact,
  InterviewProject,
  PreparationTask,
  PreparationTaskType,
  SimulationCardFactReview,
  SimulationDimensionEvaluation,
  SimulationDimensionReview,
  SimulationPracticeComparison,
  SimulationPracticeComparisonSnapshot,
  SimulationQuestionReview,
  SimulationSession,
  StructuredSimulationReview
} from './types'

const COVERAGE_SCORE = { missing: 0, partial: 1, sufficient: 2 } as const
export const SIMULATION_REVIEW_DISCLAIMER = '以下内容只反映本次资料与转写记录的完整度，不代表真实面试表现，也不生成综合表现分数。'

function stableHash(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function allFacts(card: CapabilityCard): CapabilityFact[] {
  return [
    ...card.confirmedRoles,
    ...card.pendingRoles,
    ...card.confirmedActions,
    ...card.confirmedResults,
    ...card.confirmedMetrics,
    ...card.toolsAndMethods,
    ...(card.timeInfo ? [card.timeInfo] : []),
    ...(card.teamInfo ? [card.teamInfo] : [])
  ]
}

function reviewFact(card: CapabilityCard, fact: CapabilityFact): SimulationCardFactReview {
  return {
    cardId: card.id,
    cardName: card.name,
    factId: fact.id,
    kind: fact.kind,
    text: fact.confirmedText?.trim() || fact.originalText.trim(),
    status: fact.status,
    sourceLabel: `${fact.source.documentName} · V${fact.source.documentVersion}${fact.source.page ? ` · 第 ${fact.source.page} 页` : ''}`,
    sourceQuote: fact.source.quote
  }
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[\s，。；：、,.!?！？:;（）()\[\]【】“”"']/gu, '')
}

function factMentioned(fact: SimulationCardFactReview, transcript: string): boolean {
  const answer = normalizeText(transcript)
  if (!answer) return false
  const values = [fact.text, fact.sourceQuote].map(normalizeText).filter(Boolean)
  return values.some((value) => {
    if (answer.includes(value) || value.includes(answer)) return Math.min(answer.length, value.length) >= 4
    const windows = value.length <= 10 ? [value] : Array.from({ length: Math.max(1, value.length - 7) }, (_, index) => value.slice(index, index + 8))
    return windows.some((part) => part.length >= 4 && answer.includes(part))
  })
}

function bestEvaluation(evaluations: SimulationDimensionEvaluation[], dimensionId: string): SimulationDimensionEvaluation | undefined {
  return evaluations
    .filter((item) => item.dimensionId === dimensionId)
    .sort((left, right) => COVERAGE_SCORE[right.coverage] - COVERAGE_SCORE[left.coverage] || Number(right.quoteValid) - Number(left.quoteValid))[0]
}

function expressionIssue(transcript: string, durationMs: number): { issue: boolean; quote: string; reason: string } {
  if (!transcript.trim()) return { issue: false, quote: '', reason: '' }
  const fillers = transcript.match(/(?:嗯+|呃+|额+|就是|然后|那个)/gu) ?? []
  const overlong = transcript.length > 420 || durationMs > 150_000
  if (!overlong && fillers.length < 4) return { issue: false, quote: '', reason: '' }
  return {
    issue: true,
    quote: fillers[0] ?? transcript.slice(0, 28),
    reason: overlong && fillers.length >= 4
      ? '回答篇幅较长且语气词较多，需要练习压缩结构与停顿。'
      : overlong ? '回答篇幅或时长较长，需要练习结论优先和信息取舍。' : '回答中的语气词较多，需要练习稳定停顿与简洁表达。'
  }
}

function taskTypeForDimension(dimensionId: string): Exclude<PreparationTaskType, 'environment-check'> {
  if (dimensionId === 'role-clarity' || dimensionId === 'result-evidence' || dimensionId === 'fact-consistency') return 'fact-completion'
  if (dimensionId === 'expression-quality') return 'expression-practice'
  return 'answer-preparation'
}

function taskReasonForDimension(dimensionId: string, label: string, missingContent: string): string {
  const prefix: Record<string, string> = {
    'role-clarity': '本题没有明确本人角色、责任边界或可归因贡献。',
    'action-specificity': '本题行动仍停留在抽象描述，需要补充具体步骤与处理方式。',
    'result-evidence': '本题缺少可核验结果、数据或明确反馈。',
    'decision-reasoning': '本题没有说明备选方案、判断依据与取舍过程。',
    'expression-quality': '本题表达篇幅过长或语气词较多。',
    'fact-consistency': '本题回答与能力卡片事实存在需要核对的内容。'
  }
  return `${prefix[dimensionId] ?? `本题未充分覆盖“${label}”。`}${missingContent ? ` ${missingContent}` : ''}`.trim()
}

function buildCardGroups(session: SimulationSession, questionId: string, cards: CapabilityCard[], transcript: string): SimulationQuestionReview['cardFacts'] {
  const question = session.planSnapshot.questions.find((item) => item.id === questionId)
  const run = session.questionRuns.find((item) => item.questionId === questionId)
  const linked = cards.filter((card) => question?.capabilityCardIds.includes(card.id))
  const facts = linked.flatMap((card) => allFacts(card).filter((fact) => fact.status !== 'rejected').map((fact) => reviewFact(card, fact)))
  const used = facts.filter((fact) => factMentioned(fact, transcript))
  const usedIds = new Set(used.map((fact) => fact.factId))
  const clarifyCardIds = new Set([
    ...(run?.followUpDecisions.some((decision) => decision.trigger === 'card-inconsistency') ? linked.map((card) => card.id) : []),
    ...session.pendingFacts.filter((fact) => fact.questionId === questionId && fact.relatedCardId).map((fact) => fact.relatedCardId!)
  ])
  const needsClarification = facts.filter((fact) => !usedIds.has(fact.factId) && (['pending', 'source-stale'].includes(fact.status) || clarifyCardIds.has(fact.cardId)))
  const clarifyIds = new Set(needsClarification.map((fact) => fact.factId))
  const availableIds = new Set(run?.availableUnusedCardFactIds ?? [])
  const availableUnused = facts.filter((fact) => availableIds.has(fact.factId) && !usedIds.has(fact.factId) && !clarifyIds.has(fact.factId) && fact.status === 'confirmed')
  return { used, availableUnused, needsClarification }
}

export function validateStructuredSimulationReview(review: StructuredSimulationReview, session: SimulationSession): string[] {
  const errors: string[] = []
  if (review.version !== 1 || review.sessionId !== session.id || review.projectId !== session.projectId) errors.push('复盘身份与模拟记录不一致。')
  if (review.questionCount !== session.planSnapshot.questions.length || review.questions.length !== review.questionCount) errors.push('逐题复盘数量与模拟计划不一致。')
  const questionIds = new Set(session.planSnapshot.questions.map((item) => item.id))
  for (const item of review.questions) {
    if (!questionIds.has(item.questionId)) errors.push(`复盘包含未知题目：${item.questionId}`)
    if (item.actualAnswerTranscript && item.dimensions.some((dimension) => dimension.evidenceQuote && !item.actualAnswerTranscript.includes(dimension.evidenceQuote))) errors.push(`题目 ${item.questionId} 的维度引用无法定位。`)
    if (!item.actualAnswerTranscript && item.dimensions.length) errors.push(`题目 ${item.questionId} 没有回答却生成了评价。`)
  }
  return errors
}

export function buildStructuredSimulationReview(input: {
  session: SimulationSession
  project: InterviewProject
  cards: CapabilityCard[]
  existingTasks: PreparationTask[]
  now?: number
}): { session: SimulationSession; review: StructuredSimulationReview; tasks: PreparationTask[] } {
  const now = input.now ?? Date.now()
  if (!['COMPLETED', 'CANCELLED'].includes(input.session.state)) throw new Error('模拟结束后才能生成逐题复盘。')
  if (input.session.projectId !== input.project.id) throw new Error('模拟记录与项目不一致。')
  if (input.session.review) return { session: input.session, review: input.session.review, tasks: input.existingTasks }
  let tasks = input.existingTasks
  const questions = input.session.planSnapshot.questions.map<SimulationQuestionReview>((question) => {
    const run = input.session.questionRuns.find((item) => item.questionId === question.id)
    if (!run) throw new Error(`题目 ${question.order} 缺少运行记录。`)
    const transcript = run.answerTurns.map((turn) => turn.actualAnswer).filter(Boolean).join('\n')
    const dimensionReviews: SimulationDimensionReview[] = transcript ? question.evaluationDimensions.map((dimension) => {
      const evaluation = bestEvaluation(run.evaluations, dimension.id)
      return {
        dimensionId: dimension.id,
        label: dimension.label,
        type: dimension.type,
        required: dimension.required,
        coverage: evaluation?.coverage ?? 'missing',
        evidenceQuote: evaluation?.evidenceQuote ?? '',
        missingContent: evaluation?.missingContent || (evaluation?.coverage === 'sufficient' ? '' : `${dimension.label}尚未得到可核验回答。`),
        ...(evaluation?.answerTurnId ? { answerTurnId: evaluation.answerTurnId } : {}),
        quoteValid: evaluation?.quoteValid ?? true
      }
    }) : []
    const expression = expressionIssue(transcript, run.elapsedMs)
    if (expression.issue) {
      const existing = dimensionReviews.find((dimension) => dimension.dimensionId === 'expression-quality')
      if (existing) Object.assign(existing, { coverage: 'partial', evidenceQuote: expression.quote, missingContent: expression.reason, quoteValid: transcript.includes(expression.quote) })
      else dimensionReviews.push({ dimensionId: 'expression-quality', label: '表达质量', type: 'general', required: false, coverage: 'partial', evidenceQuote: expression.quote, missingContent: expression.reason, quoteValid: transcript.includes(expression.quote) })
    }
    const preparationTaskIds: string[] = []
    for (const dimension of dimensionReviews.filter((item) => item.coverage !== 'sufficient')) {
      const type = taskTypeForDimension(dimension.dimensionId)
      // A required dimension must always close the loop. The local expression
      // detector only suppresses optional noise; it must never leave a required
      // plan dimension without a preparation task.
      if (type === 'expression-practice' && !dimension.required && !expression.issue) continue
      const reason = taskReasonForDimension(dimension.dimensionId, dimension.label, dimension.missingContent)
      const candidate = createReviewPreparationTask({
        project: input.project,
        originType: 'simulation-review',
        sourceId: input.session.id,
        sourceLabel: `结构化模拟复盘 · 第 ${question.order} 题`,
        questionId: question.id,
        question: question.question,
        reason,
        type,
        capabilityCardId: question.capabilityCardIds[0],
        jobCapabilityId: question.evaluationDimensions.find((item) => item.sourceId)?.sourceId,
        targetAnswerLength: 'standard',
        primaryDimensionUncovered: dimension.required,
        gapKey: `simulation|${question.id}|${dimension.dimensionId}`
      }, now)
      tasks = upsertReviewPreparationTask(tasks, candidate, now)
      const linked = tasks.find((task) => task.dedupeKey === candidate.dedupeKey)
      if (linked) preparationTaskIds.push(linked.id)
    }
    for (const pending of input.session.pendingFacts.filter((fact) => fact.questionId === question.id)) {
      const reason = `本题出现尚未在资料中确认的新事实：“${pending.statement}”。必须核对后才能进入能力卡片。`
      const candidate = createReviewPreparationTask({
        project: input.project,
        originType: 'simulation-review',
        sourceId: input.session.id,
        sourceLabel: `结构化模拟复盘 · 待确认事实`,
        questionId: question.id,
        question: question.question,
        reason,
        type: 'fact-completion',
        capabilityCardId: pending.relatedCardId,
        targetAnswerLength: 'standard',
        primaryDimensionUncovered: true,
        gapKey: `simulation|${question.id}|pending-fact|${normalizeText(pending.statement)}`
      }, now)
      tasks = upsertReviewPreparationTask(tasks, candidate, now)
      const linked = tasks.find((task) => task.dedupeKey === candidate.dedupeKey)
      if (linked) preparationTaskIds.push(linked.id)
    }
    const cardFacts = buildCardGroups(input.session, question.id, input.cards, transcript)
    const followUps = run.followUpDecisions.filter((decision) => decision.decision === 'ask' && decision.prompt).map((decision) => {
      const answer = run.answerTurns.find((turn) => turn.kind === 'follow-up' && turn.prompt === decision.prompt)
      return {
        decisionId: decision.id,
        prompt: decision.prompt!,
        round: decision.round,
        ...(decision.trigger ? { trigger: decision.trigger } : {}),
        ...(decision.targetDimensionId ? { targetDimensionId: decision.targetDimensionId } : {}),
        ...(decision.evidenceQuote ? { evidenceQuote: decision.evidenceQuote } : {}),
        reason: decision.reason,
        ...(answer ? { answerTurnId: answer.id, actualAnswer: answer.actualAnswer } : {})
      }
    })
    return {
      id: `simulation-question-review-${stableHash(`${input.session.id}|${question.id}`)}`,
      questionId: question.id,
      order: question.order,
      status: run.status,
      ...(run.cancellationReason ? { cancellationReason: run.cancellationReason } : {}),
      mainQuestion: question.question,
      mainDirectionName: question.mainDirectionName,
      auxiliaryDirectionNames: question.directionWeights.filter((item) => item.role === 'auxiliary').map((item) => item.directionName),
      sources: question.sources,
      answerTurns: run.answerTurns,
      actualAnswerTranscript: transcript,
      followUps,
      dimensions: dimensionReviews,
      cardFacts,
      pendingFactIds: [...run.pendingFactIds],
      preparationTaskIds: [...new Set(preparationTaskIds)],
      durationMs: run.elapsedMs,
      followUpCount: run.followUpCount,
      createdAt: now
    }
  })
  const review: StructuredSimulationReview = {
    id: `simulation-review-${stableHash(input.session.id)}`,
    version: 1,
    sessionId: input.session.id,
    projectId: input.session.projectId,
    projectSnapshotId: input.session.projectSnapshotId,
    questionCount: questions.length,
    completedQuestionCount: questions.filter((item) => item.status === 'completed').length,
    disclaimer: SIMULATION_REVIEW_DISCLAIMER,
    questions,
    createdAt: now
  }
  const errors = validateStructuredSimulationReview(review, input.session)
  if (errors.length) throw new Error(errors.join(' '))
  return { session: { ...input.session, review, updatedAt: now }, review, tasks }
}

function comparisonSnapshot(session: SimulationSession, unfinishedTasks: PreparationTask[]): SimulationPracticeComparisonSnapshot {
  if (!session.review || !session.endedAt) throw new Error('比较只能使用两次已完成且有逐题复盘的真实记录。')
  const dimensions = session.review.questions.flatMap((question) => question.dimensions)
  return {
    sessionId: session.id,
    endedAt: session.endedAt,
    answeredQuestionCount: session.review.questions.filter((question) => question.actualAnswerTranscript).length,
    sufficientDimensionCount: dimensions.filter((item) => item.coverage === 'sufficient').length,
    partialDimensionCount: dimensions.filter((item) => item.coverage === 'partial').length,
    missingDimensionCount: dimensions.filter((item) => item.coverage === 'missing').length,
    durationMs: session.elapsedMs,
    followUpCount: session.review.questions.reduce((sum, question) => sum + question.followUpCount, 0),
    usedCardFactIds: [...new Set(session.review.questions.flatMap((question) => question.cardFacts.used.map((fact) => fact.factId)))],
    unfinishedTaskIds: [...new Set(session.review.questions.flatMap((question) => question.preparationTaskIds).filter((id) => unfinishedTasks.some((task) => task.id === id && !['completed', 'dismissed'].includes(task.status))))]
  }
}

export function compareSimulationPractices(previous: SimulationSession, current: SimulationSession, tasks: PreparationTask[]): SimulationPracticeComparison {
  if (previous.id === current.id || previous.projectId !== current.projectId) throw new Error('请选择同一项目的两次不同真实模拟记录。')
  const before = comparisonSnapshot(previous, tasks)
  const after = comparisonSnapshot(current, tasks)
  return {
    previous: before,
    current: after,
    differences: {
      sufficientDimensions: after.sufficientDimensionCount - before.sufficientDimensionCount,
      durationMs: after.durationMs - before.durationMs,
      followUps: after.followUpCount - before.followUpCount,
      usedCardFacts: after.usedCardFactIds.length - before.usedCardFactIds.length,
      unfinishedTasks: after.unfinishedTaskIds.length - before.unfinishedTaskIds.length
    },
    note: '仅比较两次真实记录中的覆盖、时长、追问、卡片引用和未完成任务数量；不据此推断面试能力变好或变差。'
  }
}
