import { createMockSimulationCandidate } from '../../shared/simulationRuntime'
import { ANSWER_QUALITY_RULES, answerEvaluationContextKey, confirmedEvaluationCardContext, parseAnswerQualityObservations } from '../../shared/answerEvaluationContext'
import { assessAnswerDimension, type RecordedAnswerEvidence } from '../../shared/answerEvaluation'
import type {
  AnswerDimensionObservation,
  AnswerDimensionRubric,
  AnswerEvaluationTrace,
  SimulationCoverageCandidate,
  SimulationDimensionCandidate,
  SimulationEvaluationInput,
  SimulationEvaluationResult,
  SimulationNewFactCandidate
} from '../../shared/types'
import { getSecret, loadState } from './storage'
import { prepareStructuredModelRequest, requestStructuredModel } from './structuredModel'
import { AnswerEvaluationRequestError } from '../../shared/answerEvaluationFailure'

type ModelEvaluationPayload = {
  dimensions: SimulationDimensionCandidate[]
  newFacts: SimulationNewFactCandidate[]
  quality?: AnswerDimensionObservation[]
}

function evaluationPrompt(input: {
  question: string
  answer: string
  dimensions: Array<{ id: string; label: string; required: boolean; definition?: string; observationCriteria?: string[] }>
  cardContext: string[]
  followUpRound: number
  mainQuestion: string
  answerTurns: RecordedAnswerEvidence[]
  rubrics: AnswerDimensionRubric[]
  repair?: boolean
}): string {
  return [
    '你是结构化模拟面试的回答覆盖判断器。只判断候选人这一次真实回答是否覆盖指定维度，不评价人格，不替候选人补写答案。',
    `只返回一个 JSON 对象，不要 Markdown。顶层字段为 dimensions、newFacts${input.rubrics.length ? '、quality' : ''}，字段都必须是数组。`,
    'dimensions 每项固定字段：dimensionId、coverage、evidenceQuote、missingContent、followUpSuggestion、followUpIntent。coverage 只能是 sufficient、partial、missing。',
    'sufficient 或 partial 必须逐字引用本次回答中的一个非空原句作为 evidenceQuote；无法逐字引用必须返回 missing。',
    'newFacts 仅记录本次回答里出现、但资料卡片没有明确确认的新事实；字段为 statement、evidenceQuote、relatedCardId（可省略）。新事实只会进入待确认区，不会自动写回资料。',
    '不要返回未列出的评价维度。不要把资料卡片内容当成候选人的本次回答。不要在 followUpSuggestion 中泄露卡片答案。',
    input.repair ? '上一次返回格式无效。本次必须输出可由 JSON.parse 直接解析且字段完整的对象。' : '',
    input.rubrics.length ? ANSWER_QUALITY_RULES : '',
    `原始主问题：${input.mainQuestion}`,
    `当前主问题：${input.question}`,
    `当前追问轮数：${input.followUpRound}`,
    `指定评价维度：\n${input.dimensions.map((item) => `- ${item.id}｜${item.label}｜${item.required ? '必考' : '辅助'}｜定义：${item.definition ?? '按该维度名称判断实际回答的覆盖情况'}｜观察标准：${item.observationCriteria?.join('；') ?? '必须给出本次实际回答的原句依据'}`).join('\n')}`,
    `候选人本次真实回答：\n${input.answer}`,
    input.rubrics.length ? `本题全部已提交回答（仅用于累计质量观察；dimensions 和 newFacts 仍只引用当前回答）：\n${JSON.stringify(input.answerTurns)}` : '',
    input.rubrics.length ? `锁定等级标准 rubrics：\n${JSON.stringify(input.rubrics)}` : '',
    `仅用于事实一致性核验的已确认资料：\n${input.cardContext.length ? input.cardContext.join('\n\n') : '无关联卡片。'}`
  ].filter(Boolean).join('\n\n')
}

export function parseSimulationEvaluationPayload(text: string, allowedDimensionIds: string[], rubrics: AnswerDimensionRubric[] = []): ModelEvaluationPayload {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '')
  const value = JSON.parse(cleaned) as Partial<ModelEvaluationPayload>
  if (!Array.isArray(value.dimensions) || !Array.isArray(value.newFacts)) throw new Error('模型 JSON 缺少 dimensions 或 newFacts 数组。')
  const allowed = new Set(allowedDimensionIds)
  const seen = new Set<string>()
  for (const item of value.dimensions) {
    if (!item || !allowed.has(item.dimensionId) || seen.has(item.dimensionId)) throw new Error('模型返回了未知或重复的评价维度。')
    seen.add(item.dimensionId)
    if (!['sufficient', 'partial', 'missing'].includes(item.coverage) || typeof item.evidenceQuote !== 'string' || typeof item.missingContent !== 'string' || typeof item.followUpSuggestion !== 'string' || typeof item.followUpIntent !== 'string') {
      throw new Error(`评价维度 ${item.dimensionId} 的字段结构无效。`)
    }
  }
  for (const item of value.newFacts) {
    if (!item || typeof item.statement !== 'string' || typeof item.evidenceQuote !== 'string' || (item.relatedCardId !== undefined && typeof item.relatedCardId !== 'string')) throw new Error('newFacts 字段结构无效。')
  }
  return {
    dimensions: value.dimensions.map(({ dimensionId, coverage, evidenceQuote, missingContent, followUpSuggestion, followUpIntent }) => ({ dimensionId, coverage, evidenceQuote, missingContent, followUpSuggestion, followUpIntent })),
    newFacts: value.newFacts.map(({ statement, evidenceQuote, relatedCardId }) => ({ statement, evidenceQuote, ...(relatedCardId ? { relatedCardId } : {}) })),
    ...(rubrics.length ? { quality: parseAnswerQualityObservations(value.quality, rubrics) } : {})
  }
}

function cardTerms(payloads: string[]): string[] {
  return [...new Set(payloads.flatMap((payload) => payload.match(/[\p{L}\p{N}]{2,}/gu) ?? []))].slice(0, 80)
}

export async function evaluateSimulationAnswer(input: SimulationEvaluationInput): Promise<SimulationEvaluationResult> {
  const state = await loadState()
  const session = state.simulationSessions.find((item) => item.id === input.sessionId)
  if (!session) throw new Error('模拟会话不存在。')
  if (session.state !== 'EVALUATING') throw new Error('模拟会话当前没有等待评估的回答。')
  const question = session.planSnapshot.questions[session.currentQuestionIndex]
  const run = question ? session.questionRuns.find((item) => item.questionId === question.id) : undefined
  const turn = run?.answerTurns.find((item) => item.id === input.answerTurnId)
  if (!question || !run || !turn || run.answerTurns.at(-1)?.id !== turn.id) throw new Error('待评估回答与当前题目不一致。')
  const cardPayloads = confirmedEvaluationCardContext(session.planSnapshot.cardSnapshot, question.capabilityCardIds)
  const provider = state.providers.find((item) => item.id === state.settings.activeProviderId)
  if (!provider || !provider.enabled) throw new Error('没有可用的评估模型，请选择已启用模型；未静默切换。')
  const rubrics = question.evaluationDimensions.flatMap((dimension) => dimension.evaluationRubric ? [dimension.evaluationRubric] : [])
  const answerContextKey = answerEvaluationContextKey(question.question, run.answerTurns, rubrics)
  const outputLimit = rubrics.length ? Math.min(8192, Math.max(2400, provider.maxOutputTokens, rubrics.length * 850))
    : provider.kind === 'anthropic' || provider.kind === 'gemini' ? 1_400 : 2_400
  const base = {
    question: turn.prompt,
    answer: turn.actualAnswer,
    dimensions: question.evaluationDimensions.map(({ id, label, required, definition, observationCriteria }) => ({ id, label, required, definition, observationCriteria })),
    cardContext: cardPayloads,
    followUpRound: run.followUpCount,
    mainQuestion: question.question, answerTurns: run.answerTurns, rubrics
  }
  const prompt = evaluationPrompt(base)
  if (prompt.length > 80_000) throw new Error('本题评价上下文过长；实际回答已保留，未静默截断。')
  const trace: AnswerEvaluationTrace = { version: 'sparkcue-answer-evaluation-v1', kind: 'simulation', questionId: question.id,
    answerTurnIds: run.answerTurns.map((item) => item.id), answerContextKey, requests: [],
    preview: prepareStructuredModelRequest(provider, prompt, '模拟回答评估', outputLimit).trace,
    status: provider.kind === 'mock' ? 'local-unassessed' : 'model' }
  if (provider.kind === 'mock') {
    return { candidate: { ...createMockSimulationCandidate({ session, providerId: provider.id, model: provider.model, cardTerms: cardTerms(cardPayloads) }),
      answerContextKey, evaluationTrace: trace } }
  }
  let apiKey: string | undefined
  try {
  apiKey = await getSecret(provider.id)
  if (!apiKey) throw new Error(`${provider.name} 尚未配置 API Key，回答已保留，可配置后重新评估。`)
  const signal = AbortSignal.timeout(90_000)
  const options = { signal, onPrepared: (request: AnswerEvaluationTrace['requests'][number]) => {
    if (!trace.requests.length) trace.preview = request
    trace.requests.push(request)
  } }
  let payload: ModelEvaluationPayload
  const firstResponse = await requestStructuredModel(provider, apiKey, prompt, '模拟回答评估', outputLimit, options)
  try {
    payload = parseSimulationEvaluationPayload(firstResponse, base.dimensions.map((item) => item.id), rubrics)
  } catch {
    // Only malformed model output warrants a repair prompt; transport failures
    // must not silently trigger a second billable request.
    payload = parseSimulationEvaluationPayload(await requestStructuredModel(provider, apiKey, evaluationPrompt({ ...base, repair: true }), '模拟回答评估 · 格式修正', outputLimit, options), base.dimensions.map((item) => item.id), rubrics)
  }
  // Validate semantics' evidence, not model-assigned grades. Invalid quotations
  // are downgraded locally, never repaired into invented facts.
  for (const rubric of rubrics) assessAnswerDimension({ questionId: question.id, rubric, turns: run.answerTurns,
    candidates: payload.quality?.find((item) => item.dimensionId === rubric.dimensionId)?.criteria ?? [], source: 'model' })
  const latest = await loadState()
  const latestSession = latest.simulationSessions.find((item) => item.id === session.id)
  const latestQuestion = latestSession?.planSnapshot.questions[latestSession.currentQuestionIndex]
  const latestRun = latestSession?.questionRuns.find((item) => item.questionId === question.id)
  if (latestSession?.state !== 'EVALUATING' || latestQuestion?.id !== question.id || !latestRun
    || answerEvaluationContextKey(latestQuestion.question, latestRun.answerTurns, latestQuestion.evaluationDimensions.flatMap((item) => item.evaluationRubric ? [item.evaluationRubric] : [])) !== answerContextKey
    || JSON.stringify(latest.providers.find((item) => item.id === latest.settings.activeProviderId)) !== JSON.stringify(provider)) throw new Error('评价期间回答、模型或题目已改变，未返回过期评价；原始回答保留。')
  const now = Date.now()
  const candidate: SimulationCoverageCandidate = {
    id: `simulation-candidate-${session.id}-${turn.id}-${now}`,
    sessionId: session.id,
    questionId: question.id,
    answerTurnId: turn.id,
    providerId: provider.id,
    model: provider.model,
    source: 'model',
    dimensions: payload.dimensions,
    newFacts: payload.newFacts,
    ...(payload.quality ? { qualityObservations: payload.quality } : {}),
    answerContextKey, evaluationTrace: trace,
    createdAt: now
  }
  return { candidate }
  } catch (error) { throw new AnswerEvaluationRequestError(error, trace, { apiKey, endpoint: provider.endpoint }) }
}
