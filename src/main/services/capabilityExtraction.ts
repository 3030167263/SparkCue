import { capabilityDocuments, capabilitySegments, candidateFromSegment, extractLocalCapabilityCards, validateCapabilityCard } from '../../shared/capabilityCards'
import { exactSourceAnchor } from '../../shared/preparationAnalysis'
import { parseDocumentStructure } from '../../shared/documentStructure'
import type { CapabilityCard, CapabilityFact, CapabilityExtractionInput, CapabilityExtractionResult, DocumentSessionSnapshot, InterviewProject, PreparationAnalysisProgress, ProviderProfile } from '../../shared/types'
import { getSecret, loadState } from './storage'
import { ModelRequestTimeoutError } from './modelRequestErrors'
import { latencyTuning, openAiTokenLimit } from './providerOptions'
import { providerErrorMessage } from '../../shared/providerPrivacy'
import { containsCredentialText, redactCredentialText } from '../../shared/sourceQuality'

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

export async function callPreparationModel(provider: ProviderProfile, apiKey: string, prompt: string, signal?: AbortSignal): Promise<string> {
  const request = providerBody(provider, redactCredentialText(prompt))
  if (provider.kind === 'anthropic') request.headers['x-api-key'] = apiKey
  else if (provider.kind === 'gemini') request.headers['x-goog-api-key'] = apiKey
  else request.headers.Authorization = `Bearer ${apiKey}`
  const controller = new AbortController()
  const cancel = (): void => controller.abort()
  signal?.addEventListener('abort', cancel, { once: true })
  if (signal?.aborted) controller.abort()
  // Provider responses may arrive after the live-answer first-token target.
  // Extraction runs outside the live turn and must not be discarded at 25 s.
  const timeout = setTimeout(() => controller.abort(), 90_000)
  try {
    const response = await fetch(request.endpoint, { method: 'POST', headers: request.headers, body: JSON.stringify(request.body), signal: controller.signal })
    if (!response.ok) throw new Error(`模型提取失败：${response.status} ${providerErrorMessage(await response.text(), { apiKey, endpoint: request.endpoint }, '', 240)}`)
    return redactCredentialText(responseText(provider, await response.json()))
  } catch (error) {
    const safeError = new Error(providerErrorMessage(error, { apiKey, endpoint: request.endpoint }))
    if (signal?.aborted) throw new Error('分析已取消，已保留本地结果。')
    if (controller.signal.aborted) throw new ModelRequestTimeoutError('资料分析超过 90 秒，请检查服务状态后重试。', { cause: safeError })
    throw safeError
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', cancel)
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

const analysisControllers = new Map<string, AbortController>()
export function cancelPreparationAnalysis(requestId: string): void { analysisControllers.get(requestId)?.abort() }
export async function withPreparationAnalysis<T>(requestId: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (analysisControllers.has(requestId)) throw new Error('该分析正在进行，请勿重复启动。')
  const controller = new AbortController()
  analysisControllers.set(requestId, controller)
  try { return await run(controller.signal) } finally { analysisControllers.delete(requestId) }
}

export function cardFromModelCandidate(project: InterviewProject, document: DocumentSessionSnapshot, block: { title: string; text: string; start: number; end: number; pages: number[] }, candidate: ModelCapabilityCandidate): CapabilityCard | undefined {
  const base = candidateFromSegment(project, document, block, Date.now())
  const fields = (items: ModelCapabilityField[], kind: CapabilityFact['kind']): CapabilityFact[] => items.flatMap((item, index) => {
    const anchor = exactSourceAnchor(document, item.quote, block.start)
    if (!anchor || !block.text.includes(item.quote) || !item.quote.includes(item.text) || containsCredentialText(`${item.text}\n${item.quote}`)) return []
    return [{ id: `ai-fact-${kind}-${anchor.range.start}-${index}`, kind, originalText: item.text, status: 'pending' as const, source: anchor }]
  })
  const roles = fields(candidate.roles, 'role'), actions = fields(candidate.actions, 'action'), results = fields(candidate.results, 'result')
  const metrics = fields(candidate.metrics, 'metric').map((fact) => ({ ...fact, kind: 'metric' as const, value: fact.originalText, unit: fact.originalText.match(/%|％|人|名|个|条|次|元|万元/u)?.[0] ?? '' }))
  const tools = fields(candidate.tools, 'tool')
  const facts = [...roles, ...actions, ...results, ...metrics, ...tools]
  if (!facts.length) return base
  const now = Date.now()
  const merge = <T extends CapabilityFact>(local: T[], added: T[]): T[] => [...local, ...added.filter((item) => !local.some((old) => old.originalText === item.originalText && old.source.range.start === item.source.range.start))]
  return {
    ...(base ?? { id: `card-ai-${project.id}-${document.rootId}-${block.start}`, projectId: project.id, projectSnapshotId: project.currentSnapshotId, name: block.title, status: 'pending', pendingRoles: [], unknowns: [], sourceAnchors: [], completeness: 0, extractionWarnings: [], createdAt: now, updatedAt: now }),
    name: base?.name ?? candidate.name,
    confirmedRoles: merge(base?.confirmedRoles ?? [], roles), confirmedActions: merge(base?.confirmedActions ?? [], actions), confirmedResults: merge(base?.confirmedResults ?? [], results), confirmedMetrics: merge(base?.confirmedMetrics ?? [], metrics), toolsAndMethods: merge(base?.toolsAndMethods ?? [], tools),
    sourceAnchors: [...(base?.sourceAnchors ?? []), ...facts.map((item) => item.source)],
    capabilityDirections: [...new Set([...(base?.capabilityDirections ?? []), ...candidate.capabilityDirections])], questionTypes: [...new Set([...(base?.questionTypes ?? []), ...candidate.questionTypes])],
    unknowns: [...new Set([...(base?.unknowns ?? []), ...candidate.unknowns])], extractionSource: 'model-assisted',
    completeness: Math.round([roles.length, actions.length, results.length, metrics.length, tools.length].filter(Boolean).length / 5 * 100)
  }
}

export async function extractCapabilityCandidates(input: CapabilityExtractionInput, progress?: (value: PreparationAnalysisProgress) => void): Promise<CapabilityExtractionResult> {
  const state = await loadState()
  const project = state.projects.find((item) => item.id === input.projectId)
  if (!project) throw new Error('面试项目不存在。')
  if (project.status !== 'ready') throw new Error(`项目尚不可提取能力卡片：${project.issues.join('；')}`)
  const cards = extractLocalCapabilityCards(project)
  const sourceDocuments = capabilityDocuments(project)
  // Include unclassified blocks for optional AI recovery even when local rules produced no cards.
  const blocks = sourceDocuments.flatMap((document) => {
    const known = capabilitySegments(document)
    const covered = new Set(known.map((block) => block.start))
    const extra = document.type === 'resume' ? parseDocumentStructure(document.content, 'resume').blocks.filter((block) => block.kind === 'pending' && !covered.has(block.sourceStart)).map((block) => ({ title: block.title, text: block.text, start: block.sourceStart, end: block.sourceEnd, pages: block.sourcePages })) : []
    return [...known, ...extra].flatMap((block) => {
      const chunks = []
      for (let start = 0; start < block.text.length; start += 4_800) chunks.push({ document, block: { ...block, text: block.text.slice(start, start + 5_000), start: block.start + start, end: Math.min(block.end, block.start + start + 5_000) } })
      return chunks
    })
  })
  const totalBlocks = blocks.length
  for (const card of cards) {
    const errors = validateCapabilityCard(card, sourceDocuments)
    if (errors.length) throw new Error(`本地来源校验失败：${errors.join('；')}`)
  }
  const provider = providerForModel(state, 'capabilities')
  const localResult: CapabilityExtractionResult = { projectId: project.id, cards, warnings: cards.length ? [] : ['未找到可定位的经历事实：请检查是否导入了完整简历，或使用 AI 补充识别未分类区块。能力方向筛选会在生成卡片后出现。'], providerId: provider?.id ?? 'mock', usedModel: false, processedBlocks: totalBlocks, totalBlocks }
  if (!input.useModel || !provider || provider.kind === 'mock') return localResult
  const apiKey = await getSecret(provider.id)
  if (!apiKey) return { ...localResult, warnings: [...localResult.warnings, `${provider.name} 尚未配置可用密钥，已保留本地结果。`] }
  const warnings: string[] = []
  const verified = new Map(cards.map((card) => [card.id, card]))
  const requestId = input.requestId ?? `capabilities-${project.id}`
  if (analysisControllers.has(requestId)) throw new Error('该分析正在进行，请勿重复启动。')
  const controller = new AbortController()
  analysisControllers.set(requestId, controller)
  let processedBlocks = 0
  try {
    for (const { document, block } of blocks) {
      if (controller.signal.aborted) break
      progress?.({ requestId, projectId: project.id, completed: processedBlocks, total: totalBlocks, message: `正在分析 ${document.name} · ${block.title}，已完成 ${processedBlocks}/${totalBlocks}`, cards: [...verified.values()] })
      // Source-only skeleton allows the existing strict validator to process missed raw blocks.
      const skeleton = { ...cards[0], name: block.title, sourceAnchors: [exactSourceAnchor(document, block.text, block.start)!] } as CapabilityCard
      const result = await verifyCapabilityBlockWithRetry(skeleton, (prompt) => controller.signal.aborted ? Promise.reject(new ModelRequestTimeoutError('分析已取消')) : callPreparationModel(provider, apiKey, prompt, controller.signal))
      if (controller.signal.aborted) break
      if (result.warning) warnings.push(result.warning)
      if (result.candidate) {
        const card = cardFromModelCandidate(project, document, block, result.candidate)
        if (card && !validateCapabilityCard(card, sourceDocuments).length) verified.set(card.id, card)
      }
      processedBlocks += 1
    }
    progress?.({ requestId, projectId: project.id, completed: processedBlocks, total: totalBlocks, message: controller.signal.aborted ? '已取消，已完成的候选保留。' : '来源核验完成，请逐项确认事实。', cards: [...verified.values()] })
    return { projectId: project.id, cards: [...verified.values()], warnings, providerId: provider.id, usedModel: [...verified.values()].some((card) => card.extractionSource === 'model-assisted'), processedBlocks, totalBlocks, cancelled: controller.signal.aborted }
  } finally { analysisControllers.delete(requestId) }
}
import { aiFetch as fetch } from './aiTasks'
import { providerForModel } from '../../shared/modelCatalog'
