import type { PracticeAiCoachInput, PracticeAiCoachResult } from '../../shared/types'
import type { AnswerDimensionObservation, AnswerDimensionRubric, AnswerEvaluationTrace } from '../../shared/types'
import { assessAnswerDimension, type RecordedAnswerEvidence } from '../../shared/answerEvaluation'
import { ANSWER_QUALITY_RULES, answerEvaluationContextKey, confirmedEvaluationCardContext, parseAnswerQualityObservations, practiceAnswerEvidence } from '../../shared/answerEvaluationContext'
import { getSecret, loadState } from './storage'
import { prepareStructuredModelRequest, requestStructuredModel } from './structuredModel'
import { AnswerEvaluationRequestError } from '../../shared/answerEvaluationFailure'

type CoachPayload = Pick<PracticeAiCoachResult, 'strengths' | 'improvements'> & { quality?: AnswerDimensionObservation[] }

function coachingPrompt(input: {
  question: string
  answer: string
  dimensions: string[]
  cardContext: string[]
  answerTurns: RecordedAnswerEvidence[]
  rubrics: AnswerDimensionRubric[]
  repair?: boolean
}): string {
  return [
    '你是面试定向练习的补充教练。题目来源与本题标准已锁定；根据全部实际主答和追答逐项观察，本地核验后更新复盘和改进任务。没有等级标准的旧计划仅提供补充建议。不能替用户编造经历。',
    `只返回可由 JSON.parse 解析的对象，字段为 strengths、improvements${input.rubrics.length ? '、quality' : ''}。strengths 和 improvements 均为数组且每组最多 3 条。不要 Markdown。`,
    'strengths 每条包含 point、evidenceQuote；evidenceQuote 必须逐字摘自这次实际回答，找不到原句就不要写该优点。',
    'improvements 每条包含 point，可选 evidenceQuote；若填写 evidenceQuote，也必须逐字摘自这次实际回答。建议须说明怎样补充或表达，不得断言用户做过未提及的事。',
    '不要把参考卡片中的内容当作本次实际回答。不要增添回答与原句中不存在的数字、公司、学历、项目成果。',
    input.repair ? '上一版格式或引文校验失败。请只保留能逐字定位的引文并严格返回指定 JSON。' : '',
    input.rubrics.length ? ANSWER_QUALITY_RULES : '',
    `本题：${input.question}`,
    `观察维度：${input.dimensions.join('、') || '回答相关性、行动与结果'}`,
    `用户本次实际回答：\n${input.answer}`,
    input.rubrics.length ? `本题主答与追答 answerTurns：\n${JSON.stringify(input.answerTurns)}` : '',
    input.rubrics.length ? `锁定等级标准 rubrics：\n${JSON.stringify(input.rubrics)}` : '',
    `仅供事实边界参照的已确认能力卡片：\n${input.cardContext.join('\n\n') || '无。'}`
  ].filter(Boolean).join('\n\n')
}

export function parsePracticeAiCoachPayload(text: string, actualAnswer: string, rubrics: AnswerDimensionRubric[] = [], answerTurns?: RecordedAnswerEvidence[]): CoachPayload {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '')
  const parsed = JSON.parse(cleaned) as Partial<CoachPayload>
  if (!Array.isArray(parsed.strengths) || !Array.isArray(parsed.improvements) || parsed.strengths.length > 3 || parsed.improvements.length > 3) {
    throw new Error('AI 练习建议格式无效：优点和建议必须各为最多 3 条。')
  }
  const numbersInAnswer = new Set(actualAnswer.match(/\d+(?:\.\d+)?%?/gu) ?? [])
  const checkPoint = (point: unknown): point is string => {
    if (typeof point !== 'string' || !point.trim() || point.length > 240) return false
    return (point.match(/\d+(?:\.\d+)?%?/gu) ?? []).every((value) => numbersInAnswer.has(value))
  }
  for (const item of parsed.strengths) {
    if (!item || !checkPoint(item.point) || typeof item.evidenceQuote !== 'string' || !item.evidenceQuote.trim() || !actualAnswer.includes(item.evidenceQuote.trim())
      || (answerTurns && !answerTurns.some((turn) => turn.actualAnswer.includes(item.evidenceQuote.trim())))) {
      throw new Error('AI 练习优点缺少实际回答的逐字证据，未保存模型建议。')
    }
  }
  for (const item of parsed.improvements) {
    if (!item || !checkPoint(item.point) || (item.evidenceQuote !== undefined && (typeof item.evidenceQuote !== 'string' || !actualAnswer.includes(item.evidenceQuote.trim())
      || (answerTurns && item.evidenceQuote.trim() && !answerTurns.some((turn) => turn.actualAnswer.includes(item.evidenceQuote!.trim())))))) {
      throw new Error('AI 练习建议包含无依据的数字或无法定位的引文，未保存模型建议。')
    }
  }
  return {
    strengths: parsed.strengths.map((item) => ({ point: item.point.trim(), evidenceQuote: item.evidenceQuote.trim() })),
    improvements: parsed.improvements.map((item) => ({ point: item.point.trim(), ...(item.evidenceQuote?.trim() ? { evidenceQuote: item.evidenceQuote.trim() } : {}) })),
    ...(rubrics.length ? { quality: parseAnswerQualityObservations(parsed.quality, rubrics) } : {})
  }
}

export async function coachPracticeQuestion(input: PracticeAiCoachInput): Promise<PracticeAiCoachResult> {
  const state = await loadState()
  const session = state.practiceSessions.find((item) => item.id === input.sessionId)
  if (!session || !['completed', 'cancelled'].includes(session.status)) throw new Error('练习尚未完成或记录不存在，不能生成逐题补充建议。')
  const review = session.reviews.find((item) => item.questionId === input.questionId)
  const question = session.plan.questions.find((item) => item.id === input.questionId)
  const response = session.responses.find((item) => item.questionId === input.questionId)
  if (!review || !question || !response || !response.actualAnswer.trim() || review.actualAnswer !== response.actualAnswer || review.question !== question.text
    || (response.inputMode === 'voice' && !response.voiceRecorded)) throw new Error('本题没有可核对的已提交实际回答，不能生成 AI 建议。')
  const provider = state.providers.find((item) => item.id === state.settings.activeProviderId)
  if (!provider || !provider.enabled || provider.kind === 'mock') throw new Error('请先在设置中选择已启用且配置密钥的真实回答模型；演示模型不会伪造 AI 点评。')
  const snapshot = session.plan.cardSnapshot
  const snapshotCardIds = snapshot?.cards.filter((card) => question.capabilityCardIds.includes(card.id) && ['confirmed', 'partial'].includes(card.status)).map((card) => card.id)
  const answerTurns = practiceAnswerEvidence(question, response)
  const answer = answerTurns.map((turn) => turn.actualAnswer).join('\n')
  const rubrics = question.evaluationRubrics ?? []
  const answerContextKey = answerEvaluationContextKey(question.text, answerTurns, rubrics)
  const base = {
    question: review.question,
    answer,
    dimensions: question.evaluationDimensions,
    cardContext: confirmedEvaluationCardContext(snapshot, question.capabilityCardIds),
    answerTurns, rubrics
  }
  const prompt = coachingPrompt(base)
  if (prompt.length > 80_000) throw new Error('本题评价上下文过长；实际回答已保留，未静默截断。')
  const outputLimit = rubrics.length ? Math.min(8192, Math.max(2400, provider.maxOutputTokens, rubrics.length * 850)) : 1_400
  const trace: AnswerEvaluationTrace = { version: 'sparkcue-answer-evaluation-v1', kind: 'directed', questionId: question.id,
    answerTurnIds: answerTurns.map((turn) => turn.id), answerContextKey, status: 'model', requests: [],
    preview: prepareStructuredModelRequest(provider, prompt, '练习补充点评', outputLimit).trace }
  let apiKey: string | undefined
  try {
  apiKey = await getSecret(provider.id)
  if (!apiKey) throw new Error(`${provider.name} 尚未配置 API Key；原有练习复盘已保留，配置后可重试。`)
  const options = { signal: AbortSignal.timeout(90_000), onPrepared: (request: AnswerEvaluationTrace['requests'][number]) => {
    if (!trace.requests.length) trace.preview = request
    trace.requests.push(request)
  } }
  let payload: CoachPayload
  const firstResponse = await requestStructuredModel(provider, apiKey, prompt, '练习补充点评', outputLimit, options)
  try {
    payload = parsePracticeAiCoachPayload(firstResponse, answer, rubrics, answerTurns)
  } catch {
    // Retry only malformed model content. Authentication, network and rate-limit
    // errors must be surfaced immediately rather than sending the request twice.
    payload = parsePracticeAiCoachPayload(await requestStructuredModel(provider, apiKey, coachingPrompt({ ...base, repair: true }), '练习补充点评 · 格式修正', outputLimit, options), answer, rubrics, answerTurns)
  }
  const qualityAssessments = rubrics.map((rubric) => assessAnswerDimension({ questionId: question.id, rubric, turns: answerTurns,
    candidates: payload.quality?.find((item) => item.dimensionId === rubric.dimensionId)?.criteria ?? [], source: 'model' }))
  const latestState = await loadState()
  const latestSession = latestState.practiceSessions.find((item) => item.id === session.id)
  const latestQuestion = latestSession?.plan.questions.find((item) => item.id === question.id)
  const latestResponse = latestSession?.responses.find((item) => item.questionId === question.id)
  if (!latestSession || !['completed', 'cancelled'].includes(latestSession.status) || !latestQuestion || !latestResponse
    || answerEvaluationContextKey(latestQuestion.text, practiceAnswerEvidence(latestQuestion, latestResponse), latestQuestion.evaluationRubrics ?? []) !== answerContextKey
    || JSON.stringify(latestState.providers.find((item) => item.id === latestState.settings.activeProviderId)) !== JSON.stringify(provider)) throw new Error('评价期间回答、标准或模型已改变，未返回过期建议；原有复盘保留。')
  return {
    providerId: provider.id,
    model: provider.model,
    strengths: payload.strengths, improvements: payload.improvements,
    ...(rubrics.length ? { qualityAssessments } : {}),
    answerContextKey, evaluationTrace: trace,
    sourceCardIds: snapshotCardIds ?? [],
    createdAt: Date.now()
  }
  } catch (error) { throw new AnswerEvaluationRequestError(error, trace, { apiKey, endpoint: provider.endpoint }) }
}
