import { reallocateSimulationPlanAfterOverrun, simulationEndDecision } from './simulationPlanner'
import { validatePracticeCardSnapshot } from './practiceCardSnapshot'
import { validateAnswerDraft } from './answerDraft'
import { assessAnswerDimension, cumulativeAnswerCoverage, validateAnswerAssessmentSnapshot } from './answerEvaluation'
import { answerEvaluationContextKey, appendAnswerEvaluationFailure, parseAnswerQualityObservations, validateAnswerEvaluationTrace, validateAnswerEvaluationFailures } from './answerEvaluationContext'
import type {
  AnswerEvaluationFailure,
  PlannedSimulationQuestion,
  SimulationAnswerTurn,
  SimulationAnswerTiming,
  SimulationCoverageCandidate,
  SimulationCoverageLevel,
  SimulationDimensionCandidate,
  SimulationDimensionEvaluation,
  SimulationEvaluationDimension,
  SimulationFollowUpDecision,
  SimulationFollowUpTrigger,
  SimulationInputMode,
  SimulationNewFactCandidate,
  SimulationPendingFact,
  SimulationPlan,
  SimulationQuestionRun,
  SimulationRuntimeState,
  SimulationSession
} from './types'

const COVERAGE_SCORE: Record<SimulationCoverageLevel, number> = { missing: 0, partial: 1, sufficient: 2 }

const ACTIVE_STATES = new Set<SimulationRuntimeState>(['ASKING', 'ANSWERING', 'FOLLOW_UP'])

function isPausableState(state: SimulationRuntimeState): state is 'ASKING' | 'ANSWERING' | 'FOLLOW_UP' | 'NEXT_QUESTION' {
  return state === 'ASKING' || state === 'ANSWERING' || state === 'FOLLOW_UP' || state === 'NEXT_QUESTION'
}

const TRIGGER_PRIORITY: Array<{ dimensionId: string; trigger: SimulationFollowUpTrigger }> = [
  { dimensionId: 'role-clarity', trigger: 'role-unclear' },
  { dimensionId: 'action-specificity', trigger: 'action-abstract' },
  { dimensionId: 'result-evidence', trigger: 'result-missing' },
  { dimensionId: 'decision-reasoning', trigger: 'decision-missing' },
  { dimensionId: 'fact-consistency', trigger: 'card-inconsistency' },
  { dimensionId: 'reflection', trigger: 'difficulty-reflection-risk' }
]

export const SIMULATION_RUNTIME_STATE_LABELS: Record<SimulationRuntimeState, string> = {
  PLANNED: '计划已锁定',
  READY: '可以开始',
  ASKING: '面试官提问',
  ANSWERING: '正在回答',
  EVALUATING: '正在判断回答覆盖',
  FOLLOW_UP: '进入追问',
  NEXT_QUESTION: '本题已结束',
  PAUSED: '模拟已暂停',
  COMPLETED: '模拟已完成',
  CANCELLED: '模拟已取消',
  ERROR: '等待恢复'
}

export const SIMULATION_FOLLOW_UP_LABELS: Record<SimulationFollowUpTrigger, string> = {
  'role-unclear': '角色不清',
  'action-abstract': '行动过于抽象',
  'result-missing': '结果与证据缺失',
  'decision-missing': '决策与取舍缺失',
  'card-inconsistency': '与已确认资料需核对',
  'difficulty-reflection-risk': '反思、风险或反事实不足'
}

function makeId(prefix: string, values: Array<string | number>): string {
  const source = values.join('|')
  let hash = 2166136261
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `${prefix}-${(hash >>> 0).toString(36)}`
}

function currentQuestion(session: SimulationSession): PlannedSimulationQuestion | undefined {
  return session.planSnapshot.questions[session.currentQuestionIndex]
}

function currentRun(session: SimulationSession): SimulationQuestionRun | undefined {
  const question = currentQuestion(session)
  return question ? session.questionRuns.find((item) => item.questionId === question.id) : undefined
}

function replaceRun(session: SimulationSession, run: SimulationQuestionRun): SimulationSession {
  return { ...session, questionRuns: session.questionRuns.map((item) => item.questionId === run.questionId ? run : item) }
}

function pendingQuestionIndex(session: SimulationSession): number {
  const afterCurrent = session.planSnapshot.questions.findIndex((question, index) => index > session.currentQuestionIndex && question.status === 'planned' && session.questionRuns.find((run) => run.questionId === question.id)?.status === 'pending')
  if (afterCurrent >= 0) return afterCurrent
  return session.planSnapshot.questions.findIndex((question) => question.status === 'planned' && session.questionRuns.find((run) => run.questionId === question.id)?.status === 'pending')
}

function timerSnapshot(session: SimulationSession, now: number, keepRunning: boolean): SimulationSession {
  const sessionDelta = session.runningSince === undefined ? 0 : Math.max(0, now - session.runningSince)
  const questionDelta = session.questionRunningSince === undefined ? 0 : Math.max(0, now - session.questionRunningSince)
  const run = currentRun(session)
  const nextRun = run && questionDelta > 0 ? { ...run, elapsedMs: run.elapsedMs + questionDelta } : run
  const next = nextRun ? replaceRun(session, nextRun) : session
  const shouldRun = keepRunning && ACTIVE_STATES.has(session.state)
  return {
    ...next,
    ...(session.answerTiming ? { answerTiming: answerTimingSnapshot(session.answerTiming, now, keepRunning && session.state === 'ANSWERING') } : {}),
    elapsedMs: session.elapsedMs + sessionDelta,
    currentQuestionElapsedMs: session.currentQuestionElapsedMs + questionDelta,
    runningSince: shouldRun ? now : undefined,
    questionRunningSince: shouldRun ? now : undefined,
    updatedAt: now
  }
}

function answerTimingSnapshot(timing: SimulationAnswerTiming, now: number, keepRunning: boolean): SimulationAnswerTiming {
  const delta = timing.runningSince === undefined ? 0 : Math.max(0, now - timing.runningSince)
  return { ...timing, elapsedMs: timing.elapsedMs + delta,
    runningSince: keepRunning && timing.runningSince !== undefined ? now : undefined }
}

/** Freeze before awaiting ASR finalization. It never changes the answer text. */
export function stopSimulationAnswerTiming(session: SimulationSession, now = Date.now()): SimulationSession {
  if (session.state !== 'ANSWERING' || !session.answerTiming || session.answerTiming.stoppedAt !== undefined) return session
  return { ...session, answerTiming: { ...answerTimingSnapshot(session.answerTiming, now, false), stoppedAt: now }, updatedAt: now }
}

/** Editing or recording again is new answer activity, not a new answer clock. */
export function continueSimulationAnswerTiming(session: SimulationSession, now = Date.now()): SimulationSession {
  if (session.state !== 'ANSWERING' || !session.answerTiming || session.answerTiming.runningSince !== undefined) return session
  return { ...session, answerTiming: { ...session.answerTiming, stoppedAt: undefined, runningSince: now }, updatedAt: now }
}

export function snapshotSimulationTiming(session: SimulationSession, now = Date.now()): SimulationSession {
  return timerSnapshot(session, now, true)
}

export function simulationTimerView(session: SimulationSession, now = Date.now()): {
  elapsedMs: number
  remainingMs: number
  currentQuestionElapsedMs: number
  currentQuestionRemainingMs: number
} {
  const snapshot = timerSnapshot(session, now, false)
  const question = currentQuestion(snapshot)
  return {
    elapsedMs: snapshot.elapsedMs,
    remainingMs: Math.max(0, snapshot.planSnapshot.settings.durationMinutes * 60_000 - snapshot.elapsedMs),
    currentQuestionElapsedMs: snapshot.currentQuestionElapsedMs,
    currentQuestionRemainingMs: Math.max(0, (question?.timeBudget.totalMs ?? 0) - snapshot.currentQuestionElapsedMs)
  }
}

export function createSimulationSession(
  plan: SimulationPlan,
  cardFactIds: Record<string, string[]> = {},
  now = Date.now()
): SimulationSession {
  if (!plan.confirmedAt) throw new Error('只能从已确认的模拟计划开始。')
  if (plan.preview.blockingIssues.length) throw new Error(plan.preview.blockingIssues.join(' '))
  const questionRuns = plan.questions.map<SimulationQuestionRun>((question) => ({
    questionId: question.id,
    status: question.status === 'cancelled' ? 'cancelled' : 'pending',
    ...(question.cancellationReason ? { cancellationReason: question.cancellationReason } : {}),
    answerTurns: [],
    modelCandidates: [],
    evaluations: [],
    followUpDecisions: [],
    followUpCount: 0,
    availableUnusedCardFactIds: [...new Set(question.capabilityCardIds.flatMap((cardId) => cardFactIds[cardId] ?? []))],
    pendingFactIds: [],
    elapsedMs: 0
  }))
  const session: SimulationSession = {
    id: makeId('simulation-session', [plan.id, now]),
    projectId: plan.projectId,
    projectSnapshotId: plan.projectSnapshotId,
    planId: plan.id,
    planSnapshot: JSON.parse(JSON.stringify(plan)) as SimulationPlan,
    state: 'PLANNED',
    currentQuestionIndex: Math.max(0, plan.questions.findIndex((question) => question.status === 'planned')),
    questionRuns,
    pendingFacts: [],
    elapsedMs: 0,
    currentQuestionElapsedMs: 0,
    createdAt: now,
    updatedAt: now
  }
  const errors = validateSimulationSession(session)
  if (errors.length) throw new Error(errors.join(' '))
  return session
}

export function prepareSimulationSession(session: SimulationSession, now = Date.now()): SimulationSession {
  if (session.state !== 'PLANNED') throw new Error('只有已锁定计划可以进入准备完成状态。')
  return { ...session, state: 'READY', updatedAt: now }
}

export function startSimulationSession(session: SimulationSession, now = Date.now()): SimulationSession {
  if (session.state !== 'READY') throw new Error('模拟尚未准备完成或已经开始。')
  const index = pendingQuestionIndex({ ...session, currentQuestionIndex: -1 })
  if (index < 0) return { ...session, state: 'COMPLETED', startedAt: now, endedAt: now, updatedAt: now }
  const question = session.planSnapshot.questions[index]
  const run = session.questionRuns.find((item) => item.questionId === question.id)!
  return replaceRun({
    ...session,
    state: 'ASKING',
    currentQuestionIndex: index,
    currentQuestionElapsedMs: run.elapsedMs,
    runningSince: now,
    questionRunningSince: now,
    startedAt: session.startedAt ?? now,
    updatedAt: now
  }, { ...run, status: 'active', startedAt: run.startedAt ?? now })
}

export function beginSimulationAnswer(session: SimulationSession, now = Date.now()): SimulationSession {
  if (!['ASKING', 'FOLLOW_UP'].includes(session.state)) throw new Error('当前状态不能开始回答。')
  const question = currentQuestion(session)
  if (!question) throw new Error('当前题目不存在。')
  return { ...session, state: 'ANSWERING', answerTiming: { version: 1, questionId: question.id, startedAt: now, elapsedMs: 0, runningSince: now }, updatedAt: now }
}

function activePrompt(session: SimulationSession): { kind: 'main' | 'follow-up'; prompt: string } {
  const question = currentQuestion(session)
  const run = currentRun(session)
  if (!question || !run) throw new Error('当前题目不存在。')
  const followUp = [...run.followUpDecisions].reverse().find((item) => item.decision === 'ask' && item.prompt && !run.answerTurns.some((turn) => turn.kind === 'follow-up' && turn.prompt === item.prompt))
  return followUp?.prompt ? { kind: 'follow-up', prompt: followUp.prompt } : { kind: 'main', prompt: question.question }
}

export function submitSimulationAnswer(session: SimulationSession, input: {
  actualAnswer: string
  inputMode: SimulationInputMode
  voiceRecorded: boolean
  startedAt?: number
  durationMs?: number
}, now = Date.now()): SimulationSession {
  if (session.state !== 'ANSWERING') throw new Error('当前没有等待提交的回答。')
  const actualAnswer = input.actualAnswer.trim()
  if (!actualAnswer) throw new Error('回答不能为空。')
  if (input.inputMode === 'voice' && !input.voiceRecorded) throw new Error('语音回答必须包含真实识别记录。')
  if (validateAnswerDraft(session).length || session.answerDraft?.requiresReview) throw new Error('请先核对恢复的回答草稿，再提交。')
  const stopped = timerSnapshot(session, now, false)
  const run = currentRun(stopped)
  const question = currentQuestion(stopped)
  if (!run || !question) throw new Error('当前题目不存在。')
  const prompt = activePrompt(session)
  const timing = stopped.answerTiming
  if (timing && timing.questionId !== question.id) throw new Error('回答计时与当前题目不一致。')
  const startedAt = timing?.startedAt ?? input.startedAt ?? Math.max(run.startedAt ?? now, now - Math.max(0, input.durationMs ?? 0))
  const turn: SimulationAnswerTurn = {
    id: makeId('simulation-turn', [session.id, question.id, run.answerTurns.length, now]),
    questionId: question.id,
    kind: prompt.kind,
    prompt: prompt.prompt,
    actualAnswer,
    inputMode: input.inputMode,
    voiceRecorded: input.voiceRecorded,
    startedAt,
    completedAt: now,
    durationMs: timing ? timing.elapsedMs : Math.max(0, input.durationMs ?? now - startedAt),
    ...(timing ? { timing: { version: 1 as const, source: 'active-answer-clock' as const, stoppedAt: timing.stoppedAt ?? now, recoveredFromCheckpoint: timing.recoveredFromCheckpoint === true } } : {})
  }
  return replaceRun({ ...stopped, state: 'EVALUATING', answerTiming: undefined, answerDraft: undefined, updatedAt: now, error: undefined }, { ...run, answerTurns: [...run.answerTurns, turn] })
}

function assertCandidateShape(candidate: SimulationCoverageCandidate): void {
  if (!candidate.id || !candidate.sessionId || !candidate.questionId || !candidate.answerTurnId || !candidate.providerId || !candidate.model) throw new Error('覆盖判断缺少身份字段。')
  if (!Array.isArray(candidate.dimensions) || !Array.isArray(candidate.newFacts)) throw new Error('覆盖判断缺少固定数组。')
  for (const item of candidate.dimensions) {
    if (!item || typeof item.dimensionId !== 'string' || !['sufficient', 'partial', 'missing'].includes(item.coverage) || typeof item.evidenceQuote !== 'string' || typeof item.missingContent !== 'string' || typeof item.followUpSuggestion !== 'string' || typeof item.followUpIntent !== 'string') {
      throw new Error('覆盖判断维度结构无效。')
    }
  }
}

export function validateSimulationCoverageCandidate(
  candidate: SimulationCoverageCandidate,
  actualAnswer: string,
  dimensions: SimulationEvaluationDimension[]
): { evaluations: SimulationDimensionEvaluation[]; pendingFacts: SimulationNewFactCandidate[] } {
  assertCandidateShape(candidate)
  const allowed = new Set(dimensions.map((item) => item.id))
  const seen = new Set<string>()
  for (const item of candidate.dimensions) {
    if (!allowed.has(item.dimensionId)) throw new Error(`模型返回了未授权评价维度：${item.dimensionId}`)
    if (seen.has(item.dimensionId)) throw new Error(`模型重复返回评价维度：${item.dimensionId}`)
    seen.add(item.dimensionId)
  }
  const byId = new Map(candidate.dimensions.map((item) => [item.dimensionId, item]))
  const evaluations = dimensions.map<SimulationDimensionEvaluation>((dimension) => {
    const item = byId.get(dimension.id) ?? {
      dimensionId: dimension.id,
      coverage: 'missing' as const,
      evidenceQuote: '',
      missingContent: `${dimension.label}尚未得到可核验回答。`,
      followUpSuggestion: '',
      followUpIntent: `补足${dimension.label}`
    }
    const quote = item.evidenceQuote.trim()
    const quoteValid = item.coverage === 'missing' ? !quote || actualAnswer.includes(quote) : Boolean(quote && actualAnswer.includes(quote))
    return {
      ...item,
      candidateId: candidate.id,
      answerTurnId: candidate.answerTurnId,
      coverage: quoteValid ? item.coverage : 'missing',
      quoteValid,
      ...(!quoteValid ? { validationNote: '证据原句无法在本次真实回答中定位，已降级为未覆盖。' } : {})
    }
  })
  const pendingFacts = candidate.newFacts.filter((fact) => Boolean(fact.statement.trim() && fact.evidenceQuote.trim() && actualAnswer.includes(fact.evidenceQuote.trim())))
  return { evaluations, pendingFacts }
}

function bestCoverage(run: SimulationQuestionRun, dimensionId: string, additions: SimulationDimensionEvaluation[] = []): SimulationDimensionEvaluation | undefined {
  const cumulative = cumulativeAnswerCoverage(run.qualityAssessments?.find((item) => item.dimensionId === dimensionId))
  if (cumulative) {
    const candidate = run.modelCandidates.at(-1)
    return { ...cumulative, dimensionId, candidateId: candidate?.id ?? '', answerTurnId: cumulative.answerTurnId ?? candidate?.answerTurnId ?? '',
      quoteValid: true, followUpSuggestion: '', followUpIntent: '依据本题主答与追答合并后的核心观察标准补足说明。' }
  }
  return [...run.evaluations, ...additions]
    .filter((item) => item.dimensionId === dimensionId)
    .sort((left, right) => COVERAGE_SCORE[right.coverage] - COVERAGE_SCORE[left.coverage] || right.candidateId.localeCompare(left.candidateId))[0]
}

function followUpPrompt(trigger: SimulationFollowUpTrigger): string {
  const prompts: Record<SimulationFollowUpTrigger, string> = {
    'role-unclear': '在刚才这段经历里，你本人承担的具体角色、责任边界和可归因贡献分别是什么？',
    'action-abstract': '请选一个关键动作展开：你具体做了什么、按什么顺序推进，遇到阻力时如何处理？',
    'result-missing': '这项工作的结果如何验证？请说明可核验的结果、数据或明确反馈；没有数据也请如实说明。',
    'decision-missing': '当时有哪些备选方案？你基于什么信息做出取舍，为什么没有选择其他方案？',
    'card-inconsistency': '你刚才的回答与已确认资料存在需要核对的地方。请只基于真实事实澄清差异，不要补写经历。',
    'difficulty-reflection-risk': '如果重新做一次，你会改变什么？请说明当时的风险、失败可能或反事实判断。'
  }
  return prompts[trigger]
}

function selectFollowUp(question: PlannedSimulationQuestion, run: SimulationQuestionRun, additions: SimulationDimensionEvaluation[]): { trigger: SimulationFollowUpTrigger; evaluation: SimulationDimensionEvaluation } | undefined {
  for (const item of TRIGGER_PRIORITY) {
    if (item.trigger === 'difficulty-reflection-risk' && !['deep', 'stress'].includes(question.difficulty)) continue
    const dimension = question.evaluationDimensions.find((candidate) => candidate.id === item.dimensionId && candidate.required)
    if (!dimension) continue
    const evaluation = bestCoverage(run, dimension.id, additions)
    if (!evaluation || evaluation.coverage !== 'sufficient') return { trigger: item.trigger, evaluation: evaluation ?? {
      candidateId: additions[0]?.candidateId ?? '',
      answerTurnId: additions[0]?.answerTurnId ?? '',
      dimensionId: dimension.id,
      coverage: 'missing',
      evidenceQuote: '',
      missingContent: `${dimension.label}未覆盖。`,
      followUpSuggestion: '',
      followUpIntent: `补足${dimension.label}`,
      quoteValid: true
    } }
  }
  return undefined
}

function completeQuestion(session: SimulationSession, run: SimulationQuestionRun, additions: SimulationDimensionEvaluation[], decision: SimulationFollowUpDecision, now: number): SimulationSession {
  const question = currentQuestion(session)!
  const covered = question.evaluationDimensions.filter((dimension) => bestCoverage(run, dimension.id, additions)?.coverage === 'sufficient').map((dimension) => dimension.id)
  const uncovered = question.evaluationDimensions.filter((dimension) => !covered.includes(dimension.id)).map((dimension) => dimension.id)
  let planSnapshot: SimulationPlan = {
    ...session.planSnapshot,
    questions: session.planSnapshot.questions.map((item) => item.id === question.id ? { ...item, coveredDimensionIds: covered, uncoveredDimensionIds: uncovered } : item),
    updatedAt: now
  }
  planSnapshot = reallocateSimulationPlanAfterOverrun(planSnapshot, { currentQuestionId: question.id, elapsedMs: session.elapsedMs })
  const runMap = new Map(session.questionRuns.map((item) => [item.questionId, item]))
  const completed: SimulationQuestionRun = { ...run, status: 'completed', evaluations: [...run.evaluations, ...additions], followUpDecisions: [...run.followUpDecisions, decision], completedAt: now }
  runMap.set(run.questionId, completed)
  for (const planned of planSnapshot.questions) {
    const item = runMap.get(planned.id)
    if (item?.status === 'pending' && planned.status === 'cancelled') runMap.set(planned.id, { ...item, status: 'cancelled', cancellationReason: planned.cancellationReason })
  }
  const nextIndex = planSnapshot.questions.findIndex((item) => item.status === 'planned' && runMap.get(item.id)?.status === 'pending')
  const totalEnded = session.elapsedMs >= planSnapshot.settings.durationMinutes * 60_000
  return {
    ...session,
    planSnapshot,
    questionRuns: [...runMap.values()],
    state: nextIndex < 0 || totalEnded ? 'COMPLETED' : 'NEXT_QUESTION',
    ...(nextIndex < 0 || totalEnded ? { endedAt: now } : {}),
    runningSince: undefined,
    questionRunningSince: undefined,
    updatedAt: now
  }
}

export function applySimulationEvaluation(session: SimulationSession, candidate: SimulationCoverageCandidate, now = Date.now()): SimulationSession {
  if (session.state !== 'EVALUATING') throw new Error('当前不在回答评估状态。')
  const question = currentQuestion(session)
  const run = currentRun(session)
  const turn = run?.answerTurns.at(-1)
  if (!question || !run || !turn) throw new Error('当前回答记录不存在。')
  if (candidate.sessionId !== session.id || candidate.questionId !== question.id || candidate.answerTurnId !== turn.id) throw new Error('覆盖判断与当前回答不一致。')
  const validated = validateSimulationCoverageCandidate(candidate, turn.actualAnswer, question.evaluationDimensions)
  const rubrics = question.evaluationDimensions.flatMap((dimension) => dimension.evaluationRubric ? [dimension.evaluationRubric] : [])
  const contextKey = answerEvaluationContextKey(question.question, run.answerTurns, rubrics)
  if ((candidate.answerContextKey && candidate.answerContextKey !== contextKey)
    || (candidate.qualityObservations && !candidate.answerContextKey)) throw new Error('质量评价与本题实际回答或锁定标准不一致。')
  if (candidate.evaluationTrace && (validateAnswerEvaluationTrace(candidate.evaluationTrace, 'simulation', question.id, question.question, run.answerTurns, rubrics).length
    || candidate.evaluationTrace.answerContextKey !== contextKey)) throw new Error('质量评价请求记录与当前回答不一致。')
  const observations = candidate.qualityObservations ? parseAnswerQualityObservations(candidate.qualityObservations, rubrics) : undefined
  const qualityAssessments = rubrics.map((rubric) => assessAnswerDimension({ questionId: question.id, rubric, turns: run.answerTurns,
    candidates: observations?.find((item) => item.dimensionId === rubric.dimensionId)?.criteria ?? [],
    source: candidate.source === 'model' && observations ? 'model' : 'local-unassessed', now }))
  const pendingFacts: SimulationPendingFact[] = validated.pendingFacts.map((fact, index) => ({
    id: makeId('simulation-pending-fact', [candidate.id, index, fact.statement]),
    questionId: question.id,
    answerTurnId: turn.id,
    statement: fact.statement.trim(),
    evidenceQuote: fact.evidenceQuote.trim(),
    ...(fact.relatedCardId ? { relatedCardId: fact.relatedCardId } : {}),
    status: 'pending-confirmation',
    createdAt: now
  }))
  const pendingFactIds = [...new Set([...run.pendingFactIds, ...pendingFacts.map((item) => item.id)])]
  const candidateRun = { ...run, modelCandidates: [...run.modelCandidates, candidate], pendingFactIds,
    ...(rubrics.length ? { qualityAssessments } : {}) }
  const requiredComplete = question.evaluationDimensions.filter((item) => item.required).every((item) => bestCoverage(candidateRun, item.id, validated.evaluations)?.coverage === 'sufficient')
  const target = selectFollowUp(question, candidateRun, validated.evaluations)
  const endDecision = simulationEndDecision({
    userEnded: false,
    elapsedMs: session.elapsedMs,
    durationMinutes: session.planSnapshot.settings.durationMinutes,
    isAnswering: false,
    allHighImportanceDirectionsComplete: false,
    canStartCompleteNextQuestion: true
  })
  const stopReason = requiredComplete
    ? '必考维度已充分覆盖。'
    : run.followUpCount >= question.followUpRule.maxRounds
      ? '已达到本题追问上限。'
      : run.elapsedMs >= question.timeBudget.totalMs
        ? '已达到单题最长时间。'
        : endDecision !== 'continue'
          ? '本场剩余时间不足，不再发起新追问。'
          : !target
            ? '没有符合白名单的追问原因。'
            : ''
  const decisionBase = {
    id: makeId('simulation-decision', [candidate.id, run.followUpDecisions.length, now]),
    questionId: question.id,
    round: run.followUpCount + (stopReason ? 0 : 1),
    candidateId: candidate.id,
    createdAt: now
  }
  const withFacts = { ...session, pendingFacts: [...session.pendingFacts, ...pendingFacts] }
  if (stopReason || !target) {
    return completeQuestion(withFacts, candidateRun, validated.evaluations, { ...decisionBase, decision: 'stop', reason: stopReason || '本题不需要继续追问。' }, now)
  }
  const decision: SimulationFollowUpDecision = {
    ...decisionBase,
    decision: 'ask',
    trigger: target.trigger,
    targetDimensionId: target.evaluation.dimensionId,
    ...(target.evaluation.evidenceQuote ? { evidenceQuote: target.evaluation.evidenceQuote } : {}),
    reason: target.evaluation.missingContent || SIMULATION_FOLLOW_UP_LABELS[target.trigger],
    prompt: followUpPrompt(target.trigger)
  }
  return replaceRun({
    ...withFacts,
    state: 'FOLLOW_UP',
    runningSince: now,
    questionRunningSince: now,
    error: undefined,
    updatedAt: now
  }, {
    ...candidateRun,
    evaluations: [...candidateRun.evaluations, ...validated.evaluations],
    followUpDecisions: [...candidateRun.followUpDecisions, decision],
    followUpCount: candidateRun.followUpCount + 1
  })
}

export function advanceSimulationQuestion(session: SimulationSession, now = Date.now()): SimulationSession {
  if (session.state !== 'NEXT_QUESTION') throw new Error('当前还不能进入下一题。')
  const index = pendingQuestionIndex(session)
  if (index < 0 || session.elapsedMs >= session.planSnapshot.settings.durationMinutes * 60_000) {
    return { ...session, state: 'COMPLETED', endedAt: now, updatedAt: now }
  }
  const question = session.planSnapshot.questions[index]
  const run = session.questionRuns.find((item) => item.questionId === question.id)!
  return replaceRun({
    ...session,
    state: 'ASKING',
    currentQuestionIndex: index,
    currentQuestionElapsedMs: run.elapsedMs,
    runningSince: now,
    questionRunningSince: now,
    updatedAt: now
  }, { ...run, status: 'active', startedAt: run.startedAt ?? now })
}

export function skipSimulationQuestion(session: SimulationSession, now = Date.now()): SimulationSession {
  if (!['ASKING', 'ANSWERING', 'FOLLOW_UP'].includes(session.state)) throw new Error('当前题目不能跳过。')
  const stopped = timerSnapshot(session, now, false)
  const run = currentRun(stopped)
  if (!run) throw new Error('当前题目不存在。')
  const updated = replaceRun(stopped, { ...run, status: 'cancelled', cancellationReason: 'user-skipped', completedAt: now })
  const hasNext = pendingQuestionIndex(updated) >= 0
  return { ...updated, answerTiming: undefined, answerDraft: undefined, state: hasNext ? 'NEXT_QUESTION' : 'COMPLETED', ...(hasNext ? {} : { endedAt: now }), updatedAt: now }
}

/** Applies hard clocks without ever truncating an answer that is in progress. */
export function enforceSimulationDeadlines(session: SimulationSession, now = Date.now()): SimulationSession {
  if (session.state === 'ANSWERING' || !['ASKING', 'FOLLOW_UP', 'NEXT_QUESTION'].includes(session.state)) return session
  const timer = simulationTimerView(session, now)
  const totalExpired = timer.remainingMs <= 0
  const questionExpired = session.state !== 'NEXT_QUESTION' && timer.currentQuestionRemainingMs <= 0
  if (!totalExpired && !questionExpired) return session
  const stopped = timerSnapshot(session, now, false)
  const active = currentRun(stopped)
  const questionRuns = stopped.questionRuns.map((run) => {
    if (run.status === 'active' && (totalExpired || questionExpired)) return { ...run, status: 'cancelled' as const, cancellationReason: 'time-insufficient' as const, completedAt: now }
    if (totalExpired && run.status === 'pending') return { ...run, status: 'cancelled' as const, cancellationReason: 'time-insufficient' as const }
    return run
  })
  const nextExists = questionRuns.some((run) => run.status === 'pending')
  return {
    ...stopped,
    questionRuns,
    state: totalExpired || !nextExists ? 'COMPLETED' : 'NEXT_QUESTION',
    ...(totalExpired || !nextExists ? { endedAt: now } : {}),
    ...(active ? {} : { currentQuestionElapsedMs: 0 }),
    updatedAt: now
  }
}

export function pauseSimulationSession(session: SimulationSession, now = Date.now()): SimulationSession {
  if (!isPausableState(session.state)) throw new Error('当前状态不能暂停。')
  const stopped = timerSnapshot(session, now, false)
  return { ...stopped, state: 'PAUSED', resumeState: session.state, pausedAt: now, updatedAt: now }
}

export function resumeSimulationSession(session: SimulationSession, now = Date.now()): SimulationSession {
  if (session.state !== 'PAUSED' || !session.resumeState) throw new Error('没有可恢复的暂停状态。')
  const active = ACTIVE_STATES.has(session.resumeState)
  return {
    ...session,
    state: session.resumeState,
    resumeState: undefined,
    pausedAt: undefined,
    runningSince: active ? now : undefined,
    questionRunningSince: active ? now : undefined,
    ...(session.answerTiming && session.resumeState === 'ANSWERING' && session.answerTiming.stoppedAt === undefined
      ? { answerTiming: { ...session.answerTiming, runningSince: now } } : {}),
    updatedAt: now
  }
}

export function cancelSimulationSession(session: SimulationSession, now = Date.now()): SimulationSession {
  if (['COMPLETED', 'CANCELLED'].includes(session.state)) return session
  const stopped = timerSnapshot(session, now, false)
  return {
    ...stopped,
    state: 'CANCELLED',
    answerTiming: undefined,
    answerDraft: undefined,
    questionRuns: stopped.questionRuns.map((run) => ['pending', 'active'].includes(run.status) ? { ...run, status: 'cancelled', cancellationReason: 'user-ended', completedAt: run.status === 'active' ? now : run.completedAt } : run),
    endedAt: now,
    error: undefined,
    updatedAt: now
  }
}

export function failSimulationEvaluation(session: SimulationSession, message: string, code: 'model-failed' | 'invalid-model-output' = 'model-failed', now = Date.now(), failure?: AnswerEvaluationFailure): SimulationSession {
  if (session.state !== 'EVALUATING') throw new Error('只有评估失败可以进入可恢复错误状态。')
  const question = currentQuestion(session), run = currentRun(session)
  if (!question || !run) throw new Error('失败评价没有当前题目来源。')
  if (failure && validateAnswerEvaluationFailures([failure], 'simulation', question.id, question.question, run.answerTurns,
    question.evaluationDimensions.flatMap((item) => item.evaluationRubric ? [item.evaluationRubric] : [])).length) throw new Error('失败请求与本题实际回答不一致，未写入。')
  if (failure?.trace && failure.trace.answerContextKey !== answerEvaluationContextKey(question.question, run.answerTurns,
    question.evaluationDimensions.flatMap((item) => item.evaluationRubric ? [item.evaluationRubric] : []))) throw new Error('失败请求不是本轮累计回答，未写入过期记录。')
  return { ...session, state: 'ERROR', error: { code, message, retryState: 'EVALUATING', occurredAt: now },
    questionRuns: failure ? session.questionRuns.map((item) => item.questionId === question.id
      ? { ...item, evaluationFailures: appendAnswerEvaluationFailure(item.evaluationFailures, failure) } : item) : session.questionRuns,
    updatedAt: now }
}

/** Merge a pending failure into the latest record; never replay an old session snapshot. */
export function retrySimulationFailureSave(session: SimulationSession, pending: SimulationSession, now = Date.now()): SimulationSession {
  const question = currentQuestion(session), previousQuestion = currentQuestion(pending)
  const run = currentRun(session), previousRun = currentRun(pending)
  if (session.id !== pending.id || session.state !== 'EVALUATING' || pending.state !== 'ERROR'
    || !pending.error || !['model-failed', 'invalid-model-output'].includes(pending.error.code)
    || !question || !previousQuestion || question.id !== previousQuestion.id || !run || !previousRun
    || JSON.stringify(session.planSnapshot) !== JSON.stringify(pending.planSnapshot)
    || JSON.stringify(run.answerTurns) !== JSON.stringify(previousRun.answerTurns)) throw new Error('会话或回答已变化，未写入旧失败状态。')
  const failure = previousRun.evaluationFailures?.at(-1)
  const alreadyRecorded = failure && run.evaluationFailures?.some((item) => JSON.stringify(item) === JSON.stringify(failure))
  return failSimulationEvaluation(session, pending.error.message, pending.error.code as 'model-failed' | 'invalid-model-output', now, alreadyRecorded ? undefined : failure)
}

export function retrySimulationEvaluation(session: SimulationSession, now = Date.now()): SimulationSession {
  if (session.state !== 'ERROR' || session.error?.retryState !== 'EVALUATING') throw new Error('当前错误不支持重新评估。')
  return { ...session, state: 'EVALUATING', error: undefined, updatedAt: now }
}

export function recoverSimulationSession(session: SimulationSession, now = Date.now()): SimulationSession {
  if (session.state === 'EVALUATING') return failSimulationEvaluation(session, '应用在覆盖判断完成前退出。已保留回答，可重新评估。', 'model-failed', now)
  if (isPausableState(session.state)) {
    const stopped = timerSnapshot(session, session.updatedAt, false)
    return { ...stopped, ...(stopped.answerTiming ? { answerTiming: { ...stopped.answerTiming, recoveredFromCheckpoint: true } } : {}), state: 'PAUSED', resumeState: session.state, pausedAt: now, updatedAt: now }
  }
  return session
}

function answerSentence(answer: string, matcher?: RegExp): string {
  const sentences = answer.split(/(?<=[。！？!?；;])/u).map((item) => item.trim()).filter(Boolean)
  return (matcher ? sentences.find((item) => matcher.test(item)) : undefined) ?? sentences[0] ?? answer.trim().slice(0, 120)
}

export function createMockSimulationCandidate(input: {
  session: SimulationSession
  providerId?: string
  model?: string
  cardTerms?: string[]
  now?: number
}): SimulationCoverageCandidate {
  const now = input.now ?? Date.now()
  const question = currentQuestion(input.session)
  const run = currentRun(input.session)
  const turn = run?.answerTurns.at(-1)
  if (!question || !run || !turn) throw new Error('没有可评估的模拟回答。')
  const answer = turn.actualAnswer
  const checks: Record<string, { matcher?: RegExp; enough: boolean; missing: string }> = {
    relevance: { enough: answer.length >= 18, missing: '请直接回应题目，并说明与岗位方向的关系。' },
    'role-clarity': { matcher: /我(?:负责|担任|主导|承担|的角色|作为)|本人负责/u, enough: /我(?:负责|担任|主导|承担|的角色|作为)|本人负责/u.test(answer), missing: '尚未说明本人角色、责任边界和可归因贡献。' },
    'action-specificity': { matcher: /我(?:先|随后|通过|设计|推动|分析|建立|协调|执行|拆解)|具体/u, enough: /我(?:先|随后|通过|设计|推动|分析|建立|协调|执行|拆解)|具体/u.test(answer), missing: '行动仍然抽象，缺少步骤、方法或关键处理。' },
    'decision-reasoning': { matcher: /因为|权衡|取舍|选择|判断|依据/u, enough: /因为|权衡|取舍|选择|判断|依据/u.test(answer), missing: '没有说明备选方案、判断依据或取舍。' },
    collaboration: { matcher: /协作|团队|同事|跨部门|沟通/u, enough: /协作|团队|同事|跨部门|沟通/u.test(answer), missing: '没有说明协作对象和协作方式。' },
    'result-evidence': { matcher: /\d|%|提升|降低|结果|上线|完成|反馈/u, enough: /\d|%|提升|降低|结果|上线|完成|反馈/u.test(answer), missing: '缺少可核验结果、数据或明确反馈。' },
    reflection: { matcher: /复盘|改进|如果重来|风险|不足|下一次/u, enough: /复盘|改进|如果重来|风险|不足|下一次/u.test(answer), missing: '没有说明复盘、风险或下一次改进。' },
    'fact-consistency': { enough: !input.cardTerms?.length || input.cardTerms.some((term) => term.length >= 2 && answer.includes(term)), missing: '回答尚未与已确认资料形成可核验对应。' },
    'expression-quality': { enough: answer.length >= 35, missing: '表达过短，尚未形成完整、清晰的口述结构。' }
  }
  const dimensions: SimulationDimensionCandidate[] = question.evaluationDimensions.map((dimension) => {
    const check = checks[dimension.id] ?? { enough: answer.length >= 35, missing: `尚未充分说明${dimension.label}。` }
    const quote = answerSentence(answer, check.matcher)
    return {
      dimensionId: dimension.id,
      coverage: check.enough ? 'sufficient' : answer.length >= 16 ? 'partial' : 'missing',
      evidenceQuote: answer ? quote : '',
      missingContent: check.enough ? '' : check.missing,
      followUpSuggestion: check.enough ? '' : `继续追问${dimension.label}`,
      followUpIntent: check.enough ? `确认${dimension.label}已覆盖` : `补足${dimension.label}`
    }
  })
  const newFacts: SimulationNewFactCandidate[] = /\d|%/u.test(answer)
    ? [{ statement: answerSentence(answer, /\d|%/u), evidenceQuote: answerSentence(answer, /\d|%/u) }]
    : []
  return {
    id: makeId('simulation-candidate', [input.session.id, turn.id, now]),
    sessionId: input.session.id,
    questionId: question.id,
    answerTurnId: turn.id,
    providerId: input.providerId ?? 'mock',
    model: input.model ?? 'local-rule-evaluator',
    source: 'mock',
    dimensions,
    newFacts,
    createdAt: now
  }
}

export function validateSimulationSession(session: SimulationSession): string[] {
  const errors: string[] = []
  errors.push(...validateAnswerDraft(session))
  errors.push(...validatePracticeCardSnapshot(session.planSnapshot.cardSnapshot, session.projectId, session.projectSnapshotId,
    [...new Set(session.planSnapshot.questions.flatMap((question) => question.capabilityCardIds))]))
  if (!session.id || !session.projectId || !session.projectSnapshotId || !session.planId) errors.push('模拟会话缺少身份字段。')
  if (session.planSnapshot.id !== session.planId || session.planSnapshot.projectId !== session.projectId) errors.push('模拟会话与计划快照不一致。')
  if (!SIMULATION_RUNTIME_STATE_LABELS[session.state]) errors.push('模拟会话状态无效。')
  if (session.currentQuestionIndex < 0 || session.currentQuestionIndex >= Math.max(1, session.planSnapshot.questions.length)) errors.push('当前题目位置无效。')
  if (session.questionRuns.length !== session.planSnapshot.questions.length) errors.push('题目运行记录与计划题目数量不一致。')
  if (new Set(session.questionRuns.map((item) => item.questionId)).size !== session.questionRuns.length) errors.push('题目运行记录存在重复 ID。')
  const timing = session.answerTiming
  if (timing !== undefined) {
    const validNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
    if (!timing || timing.version !== 1 || timing.questionId !== currentQuestion(session)?.id
      || !(session.state === 'ANSWERING' || (session.state === 'PAUSED' && session.resumeState === 'ANSWERING'))
      || !validNumber(timing.startedAt) || !validNumber(timing.elapsedMs)
      || !validNumber(session.updatedAt) || timing.startedAt > session.updatedAt || timing.elapsedMs > session.updatedAt - timing.startedAt
      || (timing.runningSince !== undefined && (!validNumber(timing.runningSince) || timing.runningSince < timing.startedAt))
      || (timing.runningSince !== undefined && timing.runningSince > session.updatedAt)
      || (timing.stoppedAt !== undefined && (!validNumber(timing.stoppedAt) || timing.stoppedAt < timing.startedAt || timing.runningSince !== undefined))
      || (timing.stoppedAt !== undefined && timing.stoppedAt > session.updatedAt)
      || (session.state === 'PAUSED' && timing.runningSince !== undefined)
      || (timing.recoveredFromCheckpoint !== undefined && typeof timing.recoveredFromCheckpoint !== 'boolean')) errors.push('回答计时结构、来源或暂停状态无效。')
  }
  for (const run of session.questionRuns) {
    const question = session.planSnapshot.questions.find((item) => item.id === run.questionId)
    if (!question) errors.push(`题目运行记录 ${run.questionId} 没有计划来源。`)
    if (question) {
      const rubrics = question.evaluationDimensions.flatMap((dimension) => dimension.evaluationRubric ? [dimension.evaluationRubric] : [])
      errors.push(...validateAnswerEvaluationFailures(run.evaluationFailures, 'simulation', question.id, question.question, run.answerTurns, rubrics))
      if (run.qualityAssessments !== undefined) {
        if (!Array.isArray(run.qualityAssessments) || run.qualityAssessments.length !== rubrics.length) errors.push('模拟等级维度不完整。')
        else for (let index = 0; index < rubrics.length; index++) errors.push(...validateAnswerAssessmentSnapshot(run.qualityAssessments[index], question.id, rubrics[index], run.answerTurns))
      }
      for (const candidate of run.modelCandidates) if (candidate.evaluationTrace) {
        errors.push(...validateAnswerEvaluationTrace(candidate.evaluationTrace, 'simulation', question.id, question.question, run.answerTurns, rubrics))
        if (candidate.answerContextKey !== candidate.evaluationTrace.answerContextKey
          || candidate.answerTurnId !== candidate.evaluationTrace.answerTurnIds.at(-1)
          || (candidate.source === 'model') !== (candidate.evaluationTrace.status === 'model')) errors.push('模拟评价请求失去候选或实际回答来源。')
      }
    }
    if (question && run.followUpCount > question.followUpRule.maxRounds) errors.push(`题目 ${question.order} 超过追问上限。`)
    if (run.followUpDecisions.some((decision) => decision.decision === 'ask' && (!decision.trigger || !decision.targetDimensionId || !decision.prompt))) errors.push(`题目 ${question?.order ?? run.questionId} 的追问决策缺少追溯信息。`)
    for (const turn of run.answerTurns) {
      if (turn.timing !== undefined && (!turn.timing || turn.timing.version !== 1 || turn.timing.source !== 'active-answer-clock'
        || !Number.isFinite(turn.startedAt) || !Number.isFinite(turn.completedAt)
        || !Number.isFinite(turn.timing.stoppedAt) || turn.timing.stoppedAt < turn.startedAt || turn.timing.stoppedAt > turn.completedAt
        || typeof turn.timing.recoveredFromCheckpoint !== 'boolean' || !Number.isFinite(turn.durationMs) || turn.durationMs < 0
        || turn.durationMs > turn.timing.stoppedAt - turn.startedAt)) errors.push('已保存回答的计时来源或用时无效。')
    }
  }
  return [...new Set(errors)]
}
