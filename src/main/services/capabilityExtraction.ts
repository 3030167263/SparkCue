import { extractLocalCapabilityCards, validateCapabilityCard } from '../../shared/capabilityCards'
import type { CapabilityCard, CapabilityExtractionInput, CapabilityExtractionResult, ProviderProfile } from '../../shared/types'
import { getSecret, loadState } from './storage'
import { ModelRequestTimeoutError } from './modelRequestErrors'
import { latencyTuning, openAiTokenLimit } from './providerOptions'
import { providerErrorMessage } from '../../shared/providerPrivacy'

export type ModelCapabilityField = { text: string; quote: string }
export type ModelCapabilityCandidate = {
  name: string
  roles: ModelCapabilityField[]
  actions: ModelCapabilityField[]
  results: ModelCapabilityField[]
  metrics: ModelCapabilityField[]
  tools: ModelCapabilityField[]
  unknowns: string[]
  capabilityDirections: string[]
  questionTypes: string[]
}

function extractionPrompt(block: string, repair = false): string {
  return [
    '你是资料事实提取器，只处理下面一个资料区块。不得补充、推测或改写成区块中没有的个人事实。',
    '只返回一个 JSON 对象，不要 Markdown。字段固定为 name、roles、actions、results、metrics、tools、unknowns、capabilityDirections、questionTypes。',
    'roles/actions/results/metrics/tools 中每项必须是 {"text":"字段值","quote":"区块中的完整原句"}。无法逐字引用就不要返回。所有数组必须存在。',
    'name 必须是非空字符串。unknowns/capabilityDirections/questionTypes 必须是非空字符串组成的数组（无内容用空数组），不得放入 {text,quote} 对象。',
    repair ? '上一次响应格式无效。本次必须严格输出可由 JSON.parse 解析的对象。' : '',
    `资料区块：\n${block.slice(0, 5_000)}`
  ].filter(Boolean).join('\n\n')
}

function providerBody(provider: ProviderProfile, prompt: string): { endpoint: string; headers: Record<string, string>; body: unknown } {
  if (provider.kind === 'anthropic') return {
    endpoint: provider.endpoint,
    headers: { 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01' },
    body: { model: provider.model, max_tokens: 1_200, temperature: 0.1, messages: [{ role: 'user', content: prompt }] }
  }
  if (provider.kind === 'gemini') return {
    endpoint: `${provider.endpoint.replace(/\/$/u, '')}/models/${encodeURIComponent(provider.model)}:generateContent`,
    headers: { 'Content-Type': 'application/json' },
    body: { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.1, maxOutputTokens: 1_200, responseMimeType: 'application/json' } }
  }
  return {
    endpoint: provider.endpoint,
    headers: { 'Content-Type': 'application/json' },
    body: { model: provider.model, stream: false, temperature: 0.1, ...openAiTokenLimit(provider, 2_400), ...latencyTuning(provider), messages: [{ role: 'user', content: prompt }] }
  }
}

function responseText(provider: ProviderProfile, value: unknown): string {
  const payload = value as {
    choices?: Array<{ message?: { content?: string } }>
    content?: Array<{ text?: string }>
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
  }
  if (provider.kind === 'anthropic') return payload.content?.map((item) => item.text ?? '').join('') ?? ''
  if (provider.kind === 'gemini') return payload.candidates?.[0]?.content?.parts?.map((item) => item.text ?? '').join('') ?? ''
  return payload.choices?.[0]?.message?.content ?? ''
}

export function parseModelCapabilityCandidate(text: string, block: string): ModelCapabilityCandidate {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '')
  const value = JSON.parse(cleaned) as Partial<ModelCapabilityCandidate>
  const fieldNames = ['roles', 'actions', 'results', 'metrics', 'tools'] as const
  if (!value || typeof value.name !== 'string' || !value.name.trim() || !Array.isArray(value.unknowns) || !Array.isArray(value.capabilityDirections) || !Array.isArray(value.questionTypes)) throw new Error('模型 JSON 缺少固定字段。')
  for (const field of ['unknowns', 'capabilityDirections', 'questionTypes'] as const) {
    const labels = value[field]
    if (!Array.isArray(labels) || !labels.every((item) => typeof item === 'string' && Boolean(item.trim()))) throw new Error(`${field} 必须是非空字符串数组。`)
  }
  for (const field of fieldNames) {
    if (!Array.isArray(value[field])) throw new Error(`模型 JSON 缺少 ${field} 数组。`)
    for (const item of value[field] as ModelCapabilityField[]) {
      if (!item || typeof item.text !== 'string' || !item.text.trim() || typeof item.quote !== 'string' || !item.quote.trim() || !block.includes(item.quote) || !item.quote.includes(item.text)) {
        throw new Error(`${field} 存在无法定位的字段或引用。`)
      }
    }
  }
  return value as ModelCapabilityCandidate
}

function recoverValidModelFields(text: string, block: string): { candidate: ModelCapabilityCandidate; discarded: number } {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '')
  const value = JSON.parse(cleaned) as Partial<ModelCapabilityCandidate>
  if (!value || typeof value.name !== 'string' || !value.name.trim() || !Array.isArray(value.unknowns) || !Array.isArray(value.capabilityDirections) || !Array.isArray(value.questionTypes)) {
    throw new Error('模型 JSON 缺少固定字段。')
  }
  const candidate: ModelCapabilityCandidate = {
    name: value.name,
    roles: [], actions: [], results: [], metrics: [], tools: [],
    unknowns: value.unknowns.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).slice(0, 12),
    capabilityDirections: value.capabilityDirections.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).slice(0, 12),
    questionTypes: value.questionTypes.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).slice(0, 12)
  }
  let discarded = (['unknowns', 'capabilityDirections', 'questionTypes'] as const).reduce((count, field) => count + value[field]!.length - candidate[field].length, 0)
  let valid = 0
  for (const field of ['roles', 'actions', 'results', 'metrics', 'tools'] as const) {
    if (!Array.isArray(value[field])) throw new Error(`模型 JSON 缺少 ${field} 数组。`)
    for (const item of value[field] as ModelCapabilityField[]) {
      if (item && typeof item.text === 'string' && item.text.trim() && typeof item.quote === 'string' && item.quote.trim() && block.includes(item.quote) && item.quote.includes(item.text)) {
        candidate[field].push(item)
        valid += 1
      } else {
        discarded += 1
      }
    }
  }
  if (valid === 0) throw new Error('模型字段都无法定位到原文。')
  return { candidate, discarded }
}

async function callModel(provider: ProviderProfile, apiKey: string, prompt: string): Promise<string> {
  const request = providerBody(provider, prompt)
  if (provider.kind === 'anthropic') request.headers['x-api-key'] = apiKey
  else if (provider.kind === 'gemini') request.headers['x-goog-api-key'] = apiKey
  else request.headers.Authorization = `Bearer ${apiKey}`
  const controller = new AbortController()
  // Provider responses may arrive after the live-answer first-token target.
  // Extraction runs outside the live turn and must not be discarded at 25 s.
  const timeout = setTimeout(() => controller.abort(), 90_000)
  try {
    const response = await fetch(request.endpoint, { method: 'POST', headers: request.headers, body: JSON.stringify(request.body), signal: controller.signal })
    if (!response.ok) throw new Error(`模型提取失败：${response.status} ${providerErrorMessage(await response.text(), { apiKey, endpoint: request.endpoint }, '', 240)}`)
    return responseText(provider, await response.json())
  } catch (error) {
    const safeError = new Error(providerErrorMessage(error, { apiKey, endpoint: request.endpoint }))
    if (controller.signal.aborted) throw new ModelRequestTimeoutError('能力卡片模型验证超过 90 秒，请检查服务状态后重试。', { cause: safeError })
    throw safeError
  } finally {
    clearTimeout(timeout)
  }
}

export async function verifyCapabilityBlockWithRetry(
  card: CapabilityCard,
  invoke: (prompt: string) => Promise<string>
): Promise<{ candidate?: ModelCapabilityCandidate; warning?: string; attempts: number }> {
  const block = [...new Set(card.sourceAnchors.map((anchor) => anchor.quote))].join('\n')
  try {
    return { candidate: parseModelCapabilityCandidate(await invoke(extractionPrompt(block)), block), attempts: 1 }
  } catch (firstError) {
    if (firstError instanceof ModelRequestTimeoutError) {
      return { warning: `${card.name}：${firstError.message} 已保留本地规则候选，可稍后重试。`, attempts: 1 }
    }
    try {
      const repaired = await invoke(extractionPrompt(block, true))
      try {
        return { candidate: parseModelCapabilityCandidate(repaired, block), attempts: 2 }
      } catch {
        const recovered = recoverValidModelFields(repaired, block)
        return {
          candidate: recovered.candidate,
          warning: `${card.name}：模型返回 ${recovered.discarded} 个无法定位的字段，已丢弃，仅保留逐字匹配原文的字段。`,
          attempts: 2
        }
      }
    } catch (secondError) {
      const message = secondError instanceof Error ? secondError.message : firstError instanceof Error ? firstError.message : '模型输出无法修复。'
      return { warning: `${card.name}：${message} 已保留本地规则候选，可稍后重试。`, attempts: 2 }
    }
  }
}

async function verifyBlockWithModel(provider: ProviderProfile, apiKey: string, card: CapabilityCard): Promise<{ candidate?: ModelCapabilityCandidate; warning?: string }> {
  return verifyCapabilityBlockWithRetry(card, (prompt) => callModel(provider, apiKey, prompt))
}

export async function extractCapabilityCandidates(input: CapabilityExtractionInput): Promise<CapabilityExtractionResult> {
  const state = await loadState()
  const project = state.projects.find((item) => item.id === input.projectId)
  if (!project) throw new Error('面试项目不存在。')
  if (project.status !== 'ready') throw new Error(`项目尚不可提取能力卡片：${project.issues.join('；')}`)
  const cards = extractLocalCapabilityCards(project)
  const snapshot = project.snapshots.find((item) => item.id === project.currentSnapshotId)
  const sourceDocuments = snapshot ? [snapshot.primaryResume, ...snapshot.supplementaryResumes, ...snapshot.workMaterials] : []
  for (const card of cards) {
    const errors = validateCapabilityCard(card, sourceDocuments)
    if (errors.length) throw new Error(`本地来源校验失败：${errors.join('；')}`)
  }
  const provider = state.providers.find((item) => item.id === state.settings.activeProviderId) ?? state.providers[0]
  if (!provider || provider.kind === 'mock') return { projectId: project.id, cards, warnings: [], providerId: provider?.id ?? 'mock', usedModel: false, processedBlocks: cards.length }
  const apiKey = await getSecret(provider.id)
  if (!apiKey) return { projectId: project.id, cards, warnings: [`${provider.name} 尚未配置密钥，本次仅完成本地规则提取。`], providerId: provider.id, usedModel: false, processedBlocks: cards.length }
  const warnings: string[] = []
  const verified: CapabilityCard[] = []
  for (const card of cards) {
    const result = await verifyBlockWithModel(provider, apiKey, card)
    if (result.warning) warnings.push(result.warning)
    verified.push(result.candidate ? { ...card, extractionSource: 'model-assisted', capabilityDirections: [...new Set([...card.capabilityDirections, ...result.candidate.capabilityDirections])], questionTypes: [...new Set([...card.questionTypes, ...result.candidate.questionTypes])] } : card)
  }
  return { projectId: project.id, cards: verified, warnings, providerId: provider.id, usedModel: verified.some((card) => card.extractionSource === 'model-assisted'), processedBlocks: cards.length }
}
