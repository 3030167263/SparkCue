import { fingerprintContent } from './documentIdentity'
import type { AnswerEvaluationFailure, AnswerDimensionObservation, AnswerDimensionRubric, AnswerEvaluationTrace, PracticeQuestion, PracticeResponse, PracticeSession, PracticeCardSnapshot } from './types'
import { answerAssessmentSummary, validateAnswerAssessmentSnapshot, type RecordedAnswerEvidence } from './answerEvaluation'
import { compactPracticeCardSnapshot } from './practiceCardSnapshot'
import { containsCredentialText } from './sourceQuality'
import { isCredentialField, redactProviderEndpoint } from './providerPrivacy'

/** Unrecorded legacy materials stay unrecorded: never substitute today's edited card. */
export function confirmedEvaluationCardContext(snapshot: PracticeCardSnapshot | undefined, cardIds: string[]): string[] {
  if (!snapshot) return ['旧计划没有保存资料快照；本次仅评价实际回答，不使用当前已修改的资料追溯当时事实。']
  const cards = snapshot.cards.filter((card) => cardIds.includes(card.id) && ['confirmed', 'partial'].includes(card.status))
    .map((card) => ({ ...card, facts: card.facts.filter((fact) => fact.status === 'confirmed') }))
  return compactPracticeCardSnapshot({ ...snapshot, cards }, cards.map((card) => card.id))
}

export function validateAnswerEvaluationTrace(value: unknown, kind: AnswerEvaluationTrace['kind'], questionId: string,
  question: string, turns: RecordedAnswerEvidence[], rubrics: AnswerDimensionRubric[], allowFailure = false): string[] {
  const fail = ['回答评价请求记录的来源、回答快照或脱敏字段无效。']
  const safeObject = (entry: unknown): boolean => {
    if (typeof entry === 'string') return !containsCredentialText(entry)
    if (Array.isArray(entry)) return entry.every(safeObject)
    if (entry && typeof entry === 'object') return Object.entries(entry).every(([key, child]) => !isCredentialField(key) && safeObject(child))
    return entry === null || typeof entry === 'number' && Number.isFinite(entry) || typeof entry === 'boolean'
  }
  try {
    const trace = value as AnswerEvaluationTrace
    if (!trace || trace.version !== 'sparkcue-answer-evaluation-v1' || trace.kind !== kind || trace.questionId !== questionId
      || Object.keys(trace).some((key) => !['version', 'kind', 'questionId', 'answerTurnIds', 'answerContextKey', 'requests', 'preview', 'status'].includes(key))
      || !Array.isArray(trace.answerTurnIds) || !trace.answerTurnIds.length || trace.answerTurnIds.length > turns.length
      || trace.answerTurnIds.some((id, index) => id !== turns[index].id)
      || trace.answerContextKey !== answerEvaluationContextKey(question, turns.slice(0, trace.answerTurnIds.length), rubrics)
      || !Array.isArray(trace.requests) || trace.requests.length > 2 || !(allowFailure ? ['failed'] : ['model', 'local-unassessed']).includes(trace.status)
      || (trace.status === 'model' ? !trace.requests.length : trace.status === 'local-unassessed' && trace.requests.length !== 0)) return fail
    for (const request of [trace.preview, ...trace.requests]) {
      if (!request || typeof request.purpose !== 'string' || !request.purpose.trim() || !Number.isFinite(request.preparedAt)
        || !Array.isArray(request.messages) || !request.messages.length
        || request.messages.some((message) => !message || !['system', 'user', 'assistant'].includes(message.role) || typeof message.content !== 'string')
        || !request.providerRequest || typeof request.providerRequest.providerId !== 'string' || typeof request.providerRequest.model !== 'string'
        || !['mock', 'openai-compatible', 'anthropic', 'gemini'].includes(request.providerRequest.providerKind)
        || typeof request.providerRequest.endpoint !== 'string' || redactProviderEndpoint(request.providerRequest.endpoint) !== request.providerRequest.endpoint
        || !request.providerRequest.body || Array.isArray(request.providerRequest.body) || !safeObject(request)) return fail
    }
    if (trace.requests.length && JSON.stringify(trace.preview) !== JSON.stringify(trace.requests[0])) return fail
    return []
  } catch { return fail }
}

export function validateAnswerEvaluationFailures(failures: AnswerEvaluationFailure[] | undefined, kind: AnswerEvaluationTrace['kind'],
  questionId: string, question: string, turns: RecordedAnswerEvidence[], rubrics: AnswerDimensionRubric[]): string[] {
  if (failures === undefined) return []
  if (!Array.isArray(failures) || failures.length > 5) return ['失败评价记录数量或结构无效。']
  return failures.flatMap((failure) => {
    if (!failure || typeof failure.message !== 'string' || !failure.message.trim() || failure.message.length > 2_000
      || Object.keys(failure).some((key) => !['message', 'createdAt', 'trace'].includes(key))
      || containsCredentialText(failure.message) || !Number.isFinite(failure.createdAt) || failure.createdAt < 0) return ['失败评价说明或脱敏字段无效。']
    return failure.trace ? validateAnswerEvaluationTrace(failure.trace, kind, questionId, question, turns, rubrics, true) : []
  })
}

/** Retrying persistence of one attempt must not create a second attempt. */
export function appendAnswerEvaluationFailure(failures: AnswerEvaluationFailure[] | undefined, failure: AnswerEvaluationFailure): AnswerEvaluationFailure[] {
  const previous = failures ?? []
  if (previous.some((item) => JSON.stringify(item) === JSON.stringify(failure))) return previous
  return [...previous, failure].slice(-5)
}

export function validatePracticeAnswerEvaluation(session: PracticeSession): string[] {
  const errors: string[] = []
  for (const review of session.reviews ?? []) {
    if (review.evaluationFailures !== undefined) {
      const question = session.plan.questions.find((item) => item.id === review.questionId)
      const response = session.responses.find((item) => item.questionId === review.questionId)
      if (!question || !response) errors.push('失败评价失去实际回答来源。')
      else errors.push(...validateAnswerEvaluationFailures(review.evaluationFailures, 'directed', question.id, question.text,
        practiceAnswerEvidence(question, response), question.evaluationRubrics ?? []))
    }
    const coach = review.aiCoach
    if (review.qualityApplied !== undefined && (review.qualityApplied !== true || !coach?.qualityAssessments?.length)) errors.push('质量复盘缺少累计观察依据。')
    if (!coach || (coach.qualityAssessments === undefined && coach.evaluationTrace === undefined && coach.answerContextKey === undefined)) continue
    const question = session.plan.questions.find((item) => item.id === review.questionId)
    const response = session.responses.find((item) => item.questionId === review.questionId)
    if (!question || !response) { errors.push('练习评价失去实际回答来源。'); continue }
    const turns = practiceAnswerEvidence(question, response), rubrics = question.evaluationRubrics ?? []
    if (coach.answerContextKey !== answerEvaluationContextKey(question.text, turns, rubrics)) errors.push('练习评价与当前实际回答不一致。')
    if (coach.qualityAssessments !== undefined) {
      if (!Array.isArray(coach.qualityAssessments) || coach.qualityAssessments.length !== rubrics.length) errors.push('练习等级维度不完整。')
      else for (let index = 0; index < rubrics.length; index++) errors.push(...validateAnswerAssessmentSnapshot(coach.qualityAssessments[index], question.id, rubrics[index], turns))
    }
    if (coach.evaluationTrace) errors.push(...validateAnswerEvaluationTrace(coach.evaluationTrace, 'directed', question.id, question.text, turns, rubrics))
    if (review.qualityApplied && coach.qualityAssessments) {
      const ids = turns.filter((turn) => turn.actualAnswer.trim() && (turn.inputMode === 'manual' || turn.inputMode === 'voice' && turn.voiceRecorded)).map((turn) => turn.id)
      if (coach.qualityAssessments.some((item) => item.source !== 'model' || JSON.stringify(item.answerTurnIds) !== JSON.stringify(ids))) errors.push('质量复盘未覆盖全部已提交主答与追答。')
      const expected = answerAssessmentSummary(coach.qualityAssessments)
      for (const field of ['coveredDimensions', 'uncoveredDimensions', 'strengths', 'improvements'] as const) {
        if (JSON.stringify(expected[field]) !== JSON.stringify(review[field])) errors.push('质量复盘摘要与累计观察不一致。')
      }
    }
  }
  return [...new Set(errors)]
}

export function practiceAnswerEvidence(question: PracticeQuestion, response: PracticeResponse): RecordedAnswerEvidence[] {
  if (response.questionId !== question.id) throw new Error('练习回答与题目不一致。')
  const base = { questionId: question.id, inputMode: response.inputMode, voiceRecorded: response.voiceRecorded }
  return [
    { ...base, id: `${question.id}:main`, kind: 'main' as const, actualAnswer: response.actualAnswer },
    ...(question.followUp && response.followUpAnswer?.trim() && response.followUpAsked !== false
      ? [{ ...base, id: `${question.id}:follow-up`, kind: 'follow-up' as const, actualAnswer: response.followUpAnswer }] : [])
  ]
}

/** Staleness marker, not a secret or a replacement for main-process state checks. */
export function answerEvaluationContextKey(question: string, turns: RecordedAnswerEvidence[], rubrics: AnswerDimensionRubric[]): string {
  return fingerprintContent(JSON.stringify({ question, turns: turns.map(({ id, questionId, kind, actualAnswer, inputMode, voiceRecorded }) => ({ id, questionId, kind, actualAnswer, inputMode, voiceRecorded })), rubrics }))
}

/** Parse only explicit fields. Unknown model keys (including claimed grades) are never persisted. */
export function parseAnswerQualityObservations(value: unknown, rubrics: AnswerDimensionRubric[]): AnswerDimensionObservation[] {
  if (!Array.isArray(value) || value.length !== rubrics.length) throw new Error('质量评价必须逐一返回本题锁定的等级维度。')
  const seen = new Set<string>()
  return value.map((item) => {
    const rubric = rubrics.find((candidate) => candidate.dimensionId === item?.dimensionId)
    if (!rubric || seen.has(item.dimensionId) || !Array.isArray(item.criteria)) throw new Error('质量评价包含未知、重复维度或无效观察项。')
    seen.add(item.dimensionId)
    const criterionIds = new Set<string>()
    if (item.criteria.length > rubric.criteria.length) throw new Error('质量评价观察项过多。')
    return { dimensionId: rubric.dimensionId, criteria: item.criteria.map((criterion: Record<string, unknown>) => {
      if (!criterion || typeof criterion.criterionId !== 'string' || !rubric.criteria.some((allowed) => allowed.id === criterion.criterionId)
        || criterionIds.has(criterion.criterionId) || !['fulfilled', 'partial', 'not-observed', 'requires-review'].includes(criterion.status as string)
        || typeof criterion.reason !== 'string' || !criterion.reason.trim() || criterion.reason.length > 800
        || typeof criterion.improvement !== 'string' || criterion.improvement.length > 800
        || !Array.isArray(criterion.evidence) || criterion.evidence.length > 4) throw new Error('质量评价观察项字段、编号或长度无效。')
      criterionIds.add(criterion.criterionId)
      return { criterionId: criterion.criterionId, status: criterion.status as AnswerDimensionObservation['criteria'][number]['status'],
        reason: criterion.reason.trim(), improvement: criterion.improvement.trim(),
        evidence: criterion.evidence.map((evidence) => {
          if (!evidence || typeof evidence.answerTurnId !== 'string' || typeof evidence.quote !== 'string' || evidence.quote.length > 2_000) throw new Error('质量评价引用格式无效。')
          return { answerTurnId: evidence.answerTurnId, quote: evidence.quote }
        }) }
    }) }
  })
}

export const ANSWER_QUALITY_RULES = `逐维度质量评价必须遵循本题已锁定的 rubrics，返回 quality 数组，每项为 {dimensionId,criteria}。
criteria 每项为 {criterionId,status,evidence:[{answerTurnId,quote}],reason,improvement}。
status 只能是 fulfilled、partial、not-observed、requires-review。引用必须逐字摘自对应 answerTurnId 的实际已提交回答，不能摘资料卡片、AI 参考答案或跨段拼接。
逐一观察标准的含义，而不是统计关键词、回答长度或数字数量；每项说明理由。fulfilled 必须解释原句如何完整满足标准，partial 说明不足；非 fulfilled 给出可行动的补充建议。
合并本题主答与追答判断质量；后文明确纠正前文时以修正后的说法为准，不能为了高等级保留已撤回的说法。无法确定的矛盾用 requires-review，并引用原句。
资料外的新事实仅待核实，不默认判为虚假，不把资料的已有事实当作用户已经在本题说过。不凭口音、人格或转写猜测语速，不做录用判断。
不要返回等级、总分或录用概率；本地系统依据已核验观察决定等级。不得替用户补写真实经历；建议可提出需要说明的方向，不能声称用户已经完成未知成果。`
