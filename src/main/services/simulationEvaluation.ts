import { compactCapabilityPayload } from '../../shared/capabilityCards'
import { createMockSimulationCandidate } from '../../shared/simulationRuntime'
import type {
  ProviderProfile,
  SimulationCoverageCandidate,
  SimulationDimensionCandidate,
  SimulationEvaluationInput,
  SimulationEvaluationResult,
  SimulationNewFactCandidate
} from '../../shared/types'
import { getSecret, loadState } from './storage'
import { ModelRequestTimeoutError } from './modelRequestErrors'
import { latencyTuning, openAiTokenLimit } from './providerOptions'

type ModelEvaluationPayload = {
  dimensions: SimulationDimensionCandidate[]
  newFacts: SimulationNewFactCandidate[]
}

function evaluationPrompt(input: {
  question: string
  answer: string
  dimensions: Array<{ id: string; label: string; required: boolean }>
  cardContext: string[]
  followUpRound: number
  repair?: boolean
}): string {
  return [
    '你是结构化模拟面试的回答覆盖判断器。只判断候选人这一次真实回答是否覆盖指定维度，不评价人格，不替候选人补写答案。',
    '只返回一个 JSON 对象，不要 Markdown。顶层字段固定为 dimensions、newFacts，两个字段都必须是数组。',
    'dimensions 每项固定字段：dimensionId、coverage、evidenceQuote、missingContent、followUpSuggestion、followUpIntent。coverage 只能是 sufficient、partial、missing。',
    'sufficient 或 partial 必须逐字引用本次回答中的一个非空原句作为 evidenceQuote；无法逐字引用必须返回 missing。',
    'newFacts 仅记录本次回答里出现、但资料卡片没有明确确认的新事实；字段为 statement、evidenceQuote、relatedCardId（可省略）。新事实只会进入待确认区，不会自动写回资料。',
    '不要返回未列出的评价维度。不要把资料卡片内容当成候选人的本次回答。不要在 followUpSuggestion 中泄露卡片答案。',
    input.repair ? '上一次返回格式无效。本次必须输出可由 JSON.parse 直接解析且字段完整的对象。' : '',
    `当前主问题：${input.question}`,
    `当前追问轮数：${input.followUpRound}`,
    `指定评价维度：\n${input.dimensions.map((item) => `- ${item.id}｜${item.label}｜${item.required ? '必考' : '辅助'}`).join('\n')}`,
    `候选人本次真实回答：\n${input.answer}`,
    `仅用于事实一致性核验的已确认资料：\n${input.cardContext.length ? input.cardContext.join('\n\n') : '无关联卡片。'}`
  ].filter(Boolean).join('\n\n')
}

function providerRequest(provider: ProviderProfile, prompt: string): { endpoint: string; headers: Record<string, string>; body: unknown } {
  if (provider.kind === 'anthropic') return {
    endpoint: provider.endpoint,
    headers: { 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01' },
    body: { model: provider.model, max_tokens: 1_400, temperature: 0, messages: [{ role: 'user', content: prompt }] }
  }
  if (provider.kind === 'gemini') return {
    endpoint: `${provider.endpoint.replace(/\/$/u, '')}/models/${encodeURIComponent(provider.model)}:generateContent`,
    headers: { 'Content-Type': 'application/json' },
    body: { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0, maxOutputTokens: 1_400, responseMimeType: 'application/json' } }
  }
  return {
    endpoint: provider.endpoint,
    headers: { 'Content-Type': 'application/json' },
    body: { model: provider.model, stream: false, temperature: 0, ...openAiTokenLimit(provider, 2_400), ...latencyTuning(provider), messages: [{ role: 'user', content: prompt }] }
  }
}

function responseText(provider: ProviderProfile, payload: unknown): string {
  const value = payload as {
    choices?: Array<{ message?: { content?: string } }>
    content?: Array<{ text?: string }>
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
  }
  if (provider.kind === 'anthropic') return value.content?.map((item) => item.text ?? '').join('') ?? ''
  if (provider.kind === 'gemini') return value.candidates?.[0]?.content?.parts?.map((item) => item.text ?? '').join('') ?? ''
  return value.choices?.[0]?.message?.content ?? ''
}

export function parseSimulationEvaluationPayload(text: string, allowedDimensionIds: string[]): ModelEvaluationPayload {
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
  return value as ModelEvaluationPayload
}

async function callProvider(provider: ProviderProfile, apiKey: string, prompt: string): Promise<string> {
  const request = providerRequest(provider, prompt)
  if (provider.kind === 'anthropic') request.headers['x-api-key'] = apiKey
  else if (provider.kind === 'gemini') request.headers['x-goog-api-key'] = apiKey
  else request.headers.Authorization = `Bearer ${apiKey}`
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 90_000)
  try {
    const response = await fetch(request.endpoint, { method: 'POST', headers: request.headers, body: JSON.stringify(request.body), signal: controller.signal })
    if (!response.ok) throw new Error(`模拟回答评估失败：${response.status} ${(await response.text()).slice(0, 240)}`)
    return responseText(provider, await response.json())
  } catch (error) {
    if (controller.signal.aborted) throw new ModelRequestTimeoutError('模拟回答评估超过 90 秒，请检查服务状态后重试。', { cause: error })
    throw error
  } finally {
    clearTimeout(timeout)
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
  const cards = question.capabilityCardIds.map((id) => state.capabilityCards.find((card) => card.id === id)).filter((card): card is NonNullable<typeof card> => Boolean(card))
  const cardPayloads = cards.map(compactCapabilityPayload)
  const provider = state.providers.find((item) => item.id === state.settings.activeProviderId) ?? state.providers[0]
  if (!provider) throw new Error('没有可用的评估模型。')
  if (provider.kind === 'mock') {
    return { candidate: createMockSimulationCandidate({ session, providerId: provider.id, model: provider.model, cardTerms: cardTerms(cardPayloads) }) }
  }
  const apiKey = await getSecret(provider.id)
  if (!apiKey) throw new Error(`${provider.name} 尚未配置 API Key，回答已保留，可配置后重新评估。`)
  const base = {
    question: turn.prompt,
    answer: turn.actualAnswer,
    dimensions: question.evaluationDimensions.map(({ id, label, required }) => ({ id, label, required })),
    cardContext: cardPayloads,
    followUpRound: run.followUpCount
  }
  let payload: ModelEvaluationPayload
  try {
    payload = parseSimulationEvaluationPayload(await callProvider(provider, apiKey, evaluationPrompt(base)), base.dimensions.map((item) => item.id))
  } catch (error) {
    if (error instanceof ModelRequestTimeoutError) throw error
    payload = parseSimulationEvaluationPayload(await callProvider(provider, apiKey, evaluationPrompt({ ...base, repair: true })), base.dimensions.map((item) => item.id))
  }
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
    createdAt: now
  }
  return { candidate }
}
