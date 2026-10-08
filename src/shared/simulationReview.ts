import { createReviewPreparationTask, findReviewPreparationTask, upsertReviewPreparationTask } from './preparationTasks'
import { ANSWER_EVALUATION_DISCLAIMER, cumulativeAnswerCoverage } from './answerEvaluation'
import { appendAnswerQualityTasks, currentAnswerAssessments } from './answerEvaluationReview'
import { comparePracticeCardSnapshots, validatePracticeCardSnapshot } from './practiceCardSnapshot'
import type {
  CapabilityCard,
  CapabilityFact,
  InterviewProject,
  PreparationTask,
  PreparationTaskType,
  SimulationAnswerTurn,
  SimulationCardFactReview,
  SimulationDimensionEvaluation,
  SimulationDimensionReview,
  SimulationDimensionComparison,
  SimulationDirectionComparison,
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

function reviewFact(card: Pick<CapabilityCard, 'id' | 'name'>, fact: CapabilityFact): SimulationCardFactReview {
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
  const snapshot = session.planSnapshot.cardSnapshot
  const linked = snapshot ? snapshot.cards.filter((card) => question?.capabilityCardIds.includes(card.id))
    : cards.filter((card) => question?.capabilityCardIds.includes(card.id))
  const facts = linked.flatMap((card) => ('facts' in card ? card.facts : allFacts(card)).filter((fact) => fact.status !== 'rejected').map((fact) => reviewFact(card, fact)))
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
    if (item.qualityAssessments !== undefined) {
      try {
        const planned = session.planSnapshot.questions.find((question) => question.id === item.questionId)
        const run = session.questionRuns.find((question) => question.questionId === item.questionId)
        if (!planned || !run || !Array.isArray(item.qualityAssessments)) throw new Error('评价来源无效')
        const rubrics = planned.evaluationDimensions.flatMap((dimension) => dimension.evaluationRubric ? [dimension.evaluationRubric] : [])
        const expected = currentAnswerAssessments({ questionId: item.questionId, rubrics, turns: run.answerTurns, assessments: run.qualityAssessments, now: item.createdAt })
        if (JSON.stringify(expected) !== JSON.stringify(item.qualityAssessments)) throw new Error('评价与最新累计回答不一致')
        for (const assessment of expected) {
          const coverage = cumulativeAnswerCoverage(assessment)
          const dimension = item.dimensions.find((entry) => entry.dimensionId === assessment.dimensionId)
          if (!dimension || (coverage ? dimension.coverage !== coverage.coverage || dimension.evidenceQuote !== coverage.evidenceQuote
            || dimension.answerTurnId !== coverage.answerTurnId || dimension.missingContent !== coverage.missingContent
            : dimension.coverage !== 'missing' || dimension.evidenceQuote || dimension.answerTurnId)) throw new Error('覆盖提示与累计观察不一致')
        }
      } catch { errors.push(`题目 ${item.questionId} 的累计质量评价或覆盖依据不一致。`) }
    }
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
    const rubrics = question.evaluationDimensions.flatMap((dimension) => dimension.evaluationRubric ? [dimension.evaluationRubric] : [])
    const qualityAssessments = transcript ? currentAnswerAssessments({ questionId: question.id, rubrics, turns: run.answerTurns, assessments: run.qualityAssessments, now }) : []
    const dimensionReviews: SimulationDimensionReview[] = transcript ? question.evaluationDimensions.map((dimension) => {
      const quality = qualityAssessments.find((item) => item.dimensionId === dimension.id)
      const evaluation = cumulativeAnswerCoverage(quality) ?? (quality ? undefined : bestEvaluation(run.evaluations, dimension.id))
      return {
        dimensionId: dimension.id,
        label: dimension.label,
        type: dimension.type,
        required: dimension.required,
        coverage: evaluation?.coverage ?? 'missing',
        evidenceQuote: evaluation?.evidenceQuote ?? '',
        missingContent: evaluation?.missingContent || (evaluation?.coverage === 'sufficient' ? '' : quality ? '最新累计回答尚未进行质量评价；不把本地覆盖提示当成等级。' : `${dimension.label}尚未得到可核验回答。`),
        ...(evaluation?.answerTurnId ? { answerTurnId: evaluation.answerTurnId } : {}),
        quoteValid: evaluation && 'quoteValid' in evaluation && typeof evaluation.quoteValid === 'boolean' ? evaluation.quoteValid : true
      }
    }) : []
    const expression = qualityAssessments.length ? { issue: false, quote: '', reason: '' } : expressionIssue(transcript, run.elapsedMs)
    if (expression.issue) {
      const existing = dimensionReviews.find((dimension) => dimension.dimensionId === 'expression-quality')
      if (existing) Object.assign(existing, { coverage: 'partial', evidenceQuote: expression.quote, missingContent: expression.reason, quoteValid: transcript.includes(expression.quote) })
      else dimensionReviews.push({ dimensionId: 'expression-quality', label: '表达质量', type: 'general', required: false, coverage: 'partial', evidenceQuote: expression.quote, missingContent: expression.reason, quoteValid: transcript.includes(expression.quote) })
    }
    const preparationTaskIds: string[] = []
    const qualityTasks = appendAnswerQualityTasks({ project: input.project, projectSnapshotId: input.session.projectSnapshotId,
      sessionId: input.session.id, sourceLabel: `结构化模拟质量复盘 · 第 ${question.order} 题`, questionId: question.id, question: question.question,
      assessments: qualityAssessments, existingTasks: tasks, capabilityCardId: question.capabilityCardIds[0],
      jobCapabilityId: question.evaluationDimensions.find((item) => item.sourceId)?.sourceId, answerLength: 'standard', now })
    tasks = qualityTasks.tasks
    preparationTaskIds.push(...qualityTasks.taskIds)
    for (const dimension of dimensionReviews.filter((item) => item.coverage !== 'sufficient' && !qualityAssessments.some((quality) => quality.dimensionId === item.dimensionId))) {
      const type = taskTypeForDimension(dimension.dimensionId)
      // A required dimension must always close the loop. The local expression
      // detector only suppresses optional noise; it must never leave a required
      // plan dimension without a preparation task.
      if (type === 'expression-practice' && !dimension.required && !expression.issue) continue
      const reason = taskReasonForDimension(dimension.dimensionId, dimension.label, dimension.missingContent)
      const candidate = createReviewPreparationTask({
        project: input.project,
        projectSnapshotId: input.session.projectSnapshotId,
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
      const linked = findReviewPreparationTask(tasks, candidate)
      if (linked) preparationTaskIds.push(linked.id)
    }
    for (const pending of input.session.pendingFacts.filter((fact) => fact.questionId === question.id)) {
      const reason = `本题出现尚未在资料中确认的新事实：“${pending.statement}”。必须核对后才能进入能力卡片。`
      const candidate = createReviewPreparationTask({
        project: input.project,
        projectSnapshotId: input.session.projectSnapshotId,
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
      const linked = findReviewPreparationTask(tasks, candidate)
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
      ...(qualityAssessments.length ? { qualityAssessments } : {}),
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
    disclaimer: questions.some((question) => question.qualityAssessments?.length) ? ANSWER_EVALUATION_DISCLAIMER : SIMULATION_REVIEW_DISCLAIMER,
    questions,
    createdAt: now
  }
  const errors = validateStructuredSimulationReview(review, input.session)
  if (errors.length) throw new Error(errors.join(' '))
  return { session: { ...input.session, review, updatedAt: now }, review, tasks }
}

function sameRecordedTurns(reviewTurns: SimulationAnswerTurn[], recordedTurns: SimulationAnswerTurn[]): boolean {
  // JSON property order is not evidence. Compare persisted fields while retaining
  // turn order, so equivalent imports pass but edited or reordered answers do not.
  const fields = ['id', 'questionId', 'kind', 'prompt', 'actualAnswer', 'inputMode', 'voiceRecorded', 'startedAt', 'completedAt', 'durationMs'] as const satisfies readonly (keyof SimulationAnswerTurn)[]
  return reviewTurns.length === recordedTurns.length && reviewTurns.every((turn, index) =>
    fields.every((field) => turn[field] === recordedTurns[index][field])
      && (turn.timing === undefined ? recordedTurns[index].timing === undefined
        : turn.timing.version === recordedTurns[index].timing?.version && turn.timing.source === recordedTurns[index].timing?.source
          && turn.timing.stoppedAt === recordedTurns[index].timing?.stoppedAt
          && turn.timing.recoveredFromCheckpoint === recordedTurns[index].timing?.recoveredFromCheckpoint))
}

function comparisonSnapshot(session: SimulationSession, unfinishedTasks: PreparationTask[]): SimulationPracticeComparisonSnapshot {
  if (!session.review || !Number.isFinite(session.endedAt) || !session.endedAt || !['COMPLETED', 'CANCELLED'].includes(session.state)) throw new Error('比较只能使用两次已结束且有逐题复盘的真实记录。')
  const errors = validateStructuredSimulationReview(session.review, session)
  errors.push(...validatePracticeCardSnapshot(session.planSnapshot.cardSnapshot, session.projectId, session.projectSnapshotId,
    [...new Set(session.planSnapshot.questions.flatMap((question) => question.capabilityCardIds))]))
  const reviewIds = session.review.questions.map((question) => question.questionId)
  const planIds = session.planSnapshot.questions.map((question) => question.id)
  const runIds = session.questionRuns.map((run) => run.questionId)
  if (errors.length || session.planSnapshot.projectId !== session.projectId || session.planSnapshot.id !== session.planId
    || session.review.projectSnapshotId !== session.projectSnapshotId || session.planSnapshot.projectSnapshotId !== session.projectSnapshotId
    || new Set(reviewIds).size !== reviewIds.length || new Set(planIds).size !== planIds.length
    || runIds.length !== planIds.length || new Set(runIds).size !== runIds.length) {
    throw new Error('比较记录的原题或复盘来源不一致。')
  }
  for (const question of session.review.questions) {
    const planned = session.planSnapshot.questions.find((item) => item.id === question.questionId)
    const run = session.questionRuns.find((item) => item.questionId === question.questionId)
    if (!planned || !run || question.mainQuestion !== planned.question || directionKey(question.mainDirectionName) !== directionKey(planned.mainDirectionName)
      || !sameRecordedTurns(question.answerTurns, run.answerTurns)
      || question.actualAnswerTranscript !== run.answerTurns.map((turn) => turn.actualAnswer).filter(Boolean).join('\n')) {
      throw new Error('比较记录的原题或实际回答与原始记录不一致。')
    }
    if (new Set(question.answerTurns.map((turn) => turn.id)).size !== question.answerTurns.length
      || new Set(run.followUpDecisions.map((decision) => decision.id)).size !== run.followUpDecisions.length
      || new Set(question.dimensions.map((dimension) => dimension.dimensionId)).size !== question.dimensions.length) throw new Error('比较记录存在重复回答、追问或维度 ID。')
    if (question.answerTurns.some((turn) => turn.questionId !== question.questionId || !Number.isFinite(turn.completedAt) || turn.completedAt > session.endedAt!)) throw new Error('比较记录的回答来源或结束时间无效。')
  }
  if (!session.review.questions.some(hasRecordedAnswer)) throw new Error('比较记录没有实际录入的回答。')
  const dimensions = session.review.questions.flatMap((question) => question.dimensions.map((dimension) => dimensionAnswer(session, question, dimension.dimensionId)))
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
    unfinishedTaskIds: [...new Set(session.review.questions.flatMap((question) => question.preparationTaskIds).filter((id) => unfinishedTasks.some((task) => task.id === id && task.projectId === session.projectId && !['completed', 'dismissed'].includes(task.status))))]
  }
}

function directionKey(value: string): string {
  return value.trim().toLowerCase()
}

function hasRecordedAnswer(question: SimulationQuestionReview): boolean {
  return question.answerTurns.some((turn) => turn.actualAnswer.trim() && (turn.inputMode === 'manual' || (turn.inputMode === 'voice' && turn.voiceRecorded === true)))
}

function answerDuration(questions: SimulationQuestionReview[]): number | undefined {
  const turns = questions.flatMap((question) => question.answerTurns).filter((turn) => turn.actualAnswer.trim()
    && (turn.inputMode === 'manual' || (turn.inputMode === 'voice' && turn.voiceRecorded === true)))
  return turns.length && turns.every((turn) => Number.isFinite(turn.durationMs) && turn.durationMs >= 0)
    ? turns.reduce((sum, turn) => sum + turn.durationMs, 0) : undefined
}

function actualFollowUps(session: SimulationSession, questions: SimulationQuestionReview[]): number {
  // A suggested follow-up is not an asked follow-up. Count persisted ask decisions,
  // including an asked question whose answer was interrupted or never submitted.
  const ids = new Set(questions.map((question) => question.questionId))
  return session.questionRuns.filter((run) => ids.has(run.questionId)).reduce((sum, run) => sum
    + new Set(run.followUpDecisions.filter((decision) => decision.decision === 'ask' && decision.prompt?.trim()).map((decision) => decision.id)).size, 0)
}

function dimensionAnswer(session: SimulationSession, question: SimulationQuestionReview, dimensionId: string): SimulationDimensionComparison['currentAnswers'][number] {
  const dimension = question.dimensions.find((item) => item.dimensionId === dimensionId)
  const planned = session.planSnapshot.questions.find((item) => item.id === question.questionId)
  const run = session.questionRuns.find((item) => item.questionId === question.questionId)
  const turn = dimension?.answerTurnId ? question.answerTurns.find((item) => item.id === dimension.answerTurnId)
    : question.answerTurns.find((item) => dimension?.evidenceQuote && item.actualAnswer.includes(dimension.evidenceQuote))
  const recorded = turn && (turn.inputMode === 'manual' || (turn.inputMode === 'voice' && turn.voiceRecorded === true))
  const evaluation = run?.evaluations.find((item) => item.dimensionId === dimensionId && item.coverage === dimension?.coverage
    && item.evidenceQuote === dimension?.evidenceQuote && (!dimension?.answerTurnId || item.answerTurnId === dimension.answerTurnId))
  const quality = question.qualityAssessments?.find((item) => item.dimensionId === dimensionId)
  const cumulative = cumulativeAnswerCoverage(quality)
  const validated = cumulative ? cumulative.coverage === dimension?.coverage && cumulative.evidenceQuote === dimension.evidenceQuote
    && cumulative.answerTurnId === dimension.answerTurnId : Boolean(evaluation?.quoteValid)
  const exists = planned?.evaluationDimensions.some((item) => item.id === dimensionId)
  const needsQuality = planned?.evaluationDimensions.some((item) => item.id === dimensionId && item.evaluationRubric)
  const coverage = !dimension || !exists || !hasRecordedAnswer(question) || needsQuality && quality?.source !== 'model' ? 'unassessed'
    : !['missing', 'partial', 'sufficient'].includes(dimension.coverage) ? 'unverifiable'
      : dimension.coverage === 'missing' ? 'missing'
        : !recorded || !dimension.quoteValid || !dimension.evidenceQuote.trim() || !turn.actualAnswer.includes(dimension.evidenceQuote)
          || !validated ? 'unverifiable' : dimension.coverage
  return {
    questionId: question.questionId,
    question: question.mainQuestion,
    actualAnswer: question.actualAnswerTranscript,
    coverage,
    evidenceQuote: coverage === 'partial' || coverage === 'sufficient' ? dimension?.evidenceQuote ?? '' : '',
    ...(recorded ? { answerTurnId: turn.id } : {})
  }
}

function compareDirection(previous: SimulationSession, current: SimulationSession, key: string): SimulationDirectionComparison {
  const before = previous.review!.questions.filter((question) => directionKey(question.mainDirectionName) === key && hasRecordedAnswer(question))
  const after = current.review!.questions.filter((question) => directionKey(question.mainDirectionName) === key && hasRecordedAnswer(question))
  const dimensions: SimulationDimensionComparison[] = before.flatMap((question) => question.dimensions
    .filter((dimension) => ['partial', 'missing'].includes(dimension.coverage)
      && ['partial', 'missing'].includes(dimensionAnswer(previous, question, dimension.dimensionId).coverage))
    .map((dimension) => {
      const relevant = after.filter((candidate) => current.planSnapshot.questions.find((item) => item.id === candidate.questionId)?.evaluationDimensions.some((item) => item.id === dimension.dimensionId))
      const currentAnswers = relevant.map((candidate) => dimensionAnswer(current, candidate, dimension.dimensionId))
      const levels = new Set(currentAnswers.map((item) => item.coverage))
      const currentCoverage = levels.size === 0 ? 'unassessed' : levels.size > 1 ? 'mixed' : currentAnswers[0].coverage
      return {
        dimensionId: dimension.dimensionId, label: dimension.label, previousCoverage: dimension.coverage,
        previousQuestionId: question.questionId, previousQuestion: question.mainQuestion,
        previousAnswer: question.actualAnswerTranscript, previousEvidenceQuote: dimension.evidenceQuote,
        currentCoverage, currentQuestionIds: currentAnswers.map((item) => item.questionId), currentAnswers
      }
    }))
  return {
    directionName: after[0].mainDirectionName.trim(), previousQuestionIds: before.map((question) => question.questionId),
    currentQuestionIds: after.map((question) => question.questionId), dimensions,
    previousAnswerDurationMs: answerDuration(before), currentAnswerDurationMs: answerDuration(after),
    previousFollowUpCount: actualFollowUps(previous, before), currentFollowUpCount: actualFollowUps(current, after)
  }
}

export function compareSimulationPractices(previous: SimulationSession, current: SimulationSession, tasks: PreparationTask[]): SimulationPracticeComparison {
  if (previous.id === current.id || previous.projectId !== current.projectId) throw new Error('请选择同一项目的两次不同真实模拟记录。')
  const before = comparisonSnapshot(previous, tasks)
  const after = comparisonSnapshot(current, tasks)
  if (before.endedAt >= after.endedAt) throw new Error('上次记录的结束时间必须早于本次记录，不能颠倒时间先后。')
  const previousDirections = new Set(previous.review!.questions.filter(hasRecordedAnswer).map((question) => directionKey(question.mainDirectionName)).filter(Boolean))
  const commonDirections = [...new Set(current.review!.questions.filter(hasRecordedAnswer).map((question) => directionKey(question.mainDirectionName)))].filter((key) => previousDirections.has(key))
  if (!commonDirections.length) throw new Error('两次实际回答没有共同主方向，不能作为同方向再次练习比较。')
  const directionComparisons = commonDirections.map((key) => compareDirection(previous, current, key))
  const questions = [...previous.review!.questions, ...current.review!.questions].filter((question) => commonDirections.includes(directionKey(question.mainDirectionName)) && hasRecordedAnswer(question))
  const taskIds = [...new Set(questions.flatMap((question) => question.preparationTaskIds))]
  const linkedTasks = tasks.filter((task) => task.projectId === current.projectId && taskIds.includes(task.id))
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
    directionComparisons,
    cardChanges: comparePracticeCardSnapshots(previous.planSnapshot.cardSnapshot, current.planSnapshot.cardSnapshot,
      [...new Set(previous.planSnapshot.questions.filter((question) => commonDirections.includes(directionKey(question.mainDirectionName))).flatMap((question) => question.capabilityCardIds))],
      [...new Set(current.planSnapshot.questions.filter((question) => commonDirections.includes(directionKey(question.mainDirectionName))).flatMap((question) => question.capabilityCardIds))]),
    openTasks: linkedTasks.filter((task) => !['completed', 'dismissed'].includes(task.status)).map((task) => ({
      id: task.id, title: task.title, reason: task.reason, status: task.status, question: task.question,
      questionIds: [...new Set(questions.filter((question) => question.preparationTaskIds.includes(task.id)).map((question) => question.questionId))]
    })),
    unavailableTaskIds: taskIds.filter((id) => !linkedTasks.some((task) => task.id === id)),
    note: '只对共同主方向逐题比较已录入回答；用时来自当时的回答记录，不拿整场用时替代，也不自动扣除未单独记录的暂停时间。任务显示当前状态，不重建历史状态；卡片引用数量不代表新增或完成字段。不据此推断面试能力变好或变差。'
  }
}

/** Invalid, unrelated, unreviewed or unanswered records must not crash the review UI. */
export function selectPreviousSimulationComparison(current: SimulationSession, sessions: SimulationSession[], tasks: PreparationTask[]): SimulationPracticeComparison | undefined {
  const candidates = sessions.filter((item) => item.id !== current.id && item.projectId === current.projectId && item.endedAt && current.endedAt && item.endedAt < current.endedAt)
    .sort((left, right) => right.endedAt! - left.endedAt! || left.id.localeCompare(right.id))
  for (const previous of candidates) {
    try { return compareSimulationPractices(previous, current, tasks) } catch { /* Skip records without verifiable same-direction evidence. */ }
  }
  return undefined
}
