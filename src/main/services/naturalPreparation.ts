import { app } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { normalizeOutputTokens, isTruncatedFinishReason, preparationTimeoutMs } from '../../shared/outputTokens'
import path from 'node:path'
import { DurableJsonStore } from './durableJsonStore'
import { getSecret, loadState } from './storage'
import { loadPromptWorkspace } from './promptStorage'
import { resolvePromptSource } from '../../shared/promptAssembler'
import { buildProviderRequest, sanitizeEndpoint, sanitizeRequestBody } from './promptRuntime'
import { normalizeProviderProfile } from '../../shared/providerNormalization'
import { redactCredentialText } from '../../shared/sourceQuality'
import { providerErrorMessage } from '../../shared/providerPrivacy'
import { recordProviderResponse } from '../../shared/providerUsage'
import { naturalPreparationPrompt, parseNaturalPreparation, preparationContext, preparationExcerpt, preparationSignature, PreparationResultError } from '../../shared/naturalPreparation'
import { mockRoleBrief, rolePreparationSettings } from '../../shared/rolePreparation'
import { preparationFailureGuide, type PreparationFailureCode, type PreparationIssue } from '../../shared/preparationFailure'
import type { NaturalPreparationInput, NaturalPreparationPlan, NaturalPreparationStatus } from '../../shared/naturalPreparation'
import type { GenerateAnswerRequest, KnowledgeDocument, PersistedState, PromptWorkspace, ProviderProfile } from '../../shared/types'

type PreparationStore = { schemaVersion: 1; plans: NaturalPreparationPlan[] }
let storePath = ''
let store: DurableJsonStore<PreparationStore> | undefined
const tasks = new Map<string, AbortController>()
const statuses = new Map<string, NaturalPreparationStatus>()
const jobs = new Map<string, Promise<NaturalPreparationStatus>>()
let cacheWriteQueue: Promise<void> = Promise.resolve()
class PreparationHttpError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

function cacheStore(): DurableJsonStore<PreparationStore> {
  const nextPath = path.join(app.getPath('userData'), 'natural-preparation.json')
  if (!store || storePath !== nextPath) {
    storePath = nextPath
    store = new DurableJsonStore({ filePath: nextPath, backupDirectory: path.join(app.getPath('userData'), 'natural-preparation-backups'), backupPrefix: 'natural-preparation',
      normalize: (raw) => {
        const data = raw as PreparationStore
        if (data?.schemaVersion !== 1 || !Array.isArray(data.plans) || data.plans.some((plan) => !plan.id || !plan.cacheKey || !Array.isArray(plan.facts) || !Array.isArray(plan.directions))) throw new Error('后台准备缓存格式无效。')
        return { value: data, schemaVersion: 1, sourceVersion: 1, migrated: false }
      }, serialize: (value) => JSON.stringify(value) })
  }
  return store
}

function inputContext(input: NaturalPreparationInput, state: PersistedState, workspace: PromptWorkspace) {
  const probe: GenerateAnswerRequest = { requestId: input.requestId, providerId: '', question: '', role: input.role, groundingLevel: 5, answerLength: 'standard', stage: 'final', transcriptContext: '', evidence: [], customInstructions: '', language: 'zh', framework: 'direct', promptScheme: { schemeId: input.schemeId, versionId: input.versionId } }
  const source = resolvePromptSource(workspace, probe)
  const configuration = source.snapshot.naturalAnswer
  if (!configuration) throw new Error('此方案未启用自然口语后台准备。')
  const rules = source.snapshot.modules.find((module) => module.id === 'preparation-rules' && module.enabled)?.content.trim()
  if (!rules) throw new Error('后台准备规则已关闭、删除或为空；不发送隐藏规则，实时回答不受影响。')
  if (!Array.isArray(input.documentIds) || input.documentIds.length < 2 || input.documentIds.length > 40) throw new Error('请先绑定本场简历和JD，合计最多40份资料。')
  const ids = [...new Set(input.documentIds)].sort()
  const documents = ids.map((id) => state.documents.find((document) => document.id === id))
  if (documents.some((item) => !item) || !documents.some((item) => item?.type === 'resume') || documents.filter((item) => item?.type === 'job-description').length !== 1) throw new Error('准备必须使用当前存在的简历和唯一JD。')
  const configured = state.providers.find((provider) => provider.id === configuration.preparationModel.providerId && provider.enabled)
  if (!configured && !state.settings.modelBindings?.preparation) throw new Error('后台准备模型未启用，实时回答仍使用快速模型。')
  const provider = normalizeProviderProfile(state.settings.modelBindings?.preparation ? { ...providerForModel(state, 'preparation'), temperature: configuration.preparationModel.temperature, maxOutputTokens: configuration.preparationModel.maxOutputTokens } : { ...configured!, ...configuration.preparationModel, id: configured!.id }).provider
  provider.maxOutputTokens = normalizeOutputTokens(provider.maxOutputTokens, { providerId: provider.id, model: provider.model })
  const valid = documents as KnowledgeDocument[]
  const research = rolePreparationSettings(state.settings.rolePreparation)
  const excerpt = preparationExcerpt(valid)
  const model = { providerId: provider.id, model: provider.model, temperature: provider.temperature, maxOutputTokens: provider.maxOutputTokens }
  const cacheKey = createHash('sha256').update(JSON.stringify({ schema: 'role-preparation-v1', role: input.role.trim(), documents: valid.map((doc) => ({ id: doc.id, version: doc.version, type: doc.type, content: doc.content, company: doc.metadata?.jobDescription?.companyName, source: doc.metadata?.publicSource })), rules: preparationSignature(source.snapshot), research, model, endpoint: provider.endpoint })).digest('hex')
  return { documents: valid, excerpt, research, provider, cacheKey, model, rules }
}

function requestBody(provider: ProviderProfile, documents: KnowledgeDocument[], input: NaturalPreparationInput, rules: string, roleRules: string) {
  const prompt = redactCredentialText(naturalPreparationPrompt(documents, input.role, rules, roleRules))
  const probe: GenerateAnswerRequest = { requestId: input.requestId, providerId: provider.id, question: '', role: input.role, groundingLevel: 5, answerLength: 'detailed', stage: 'final', transcriptContext: '', evidence: [], customInstructions: '', language: 'zh', framework: 'direct' }
  const built = buildProviderRequest(provider, probe, [{ role: 'user', content: prompt }])
  built.body.stream = false
  // Preparation includes reasoning plus a compact JSON result. The live prose
  // budget must not truncate this separate, user-configured preparation budget.
  if (provider.kind === 'anthropic') built.body.max_tokens = provider.maxOutputTokens
  else if (provider.kind === 'gemini') (built.body.generationConfig as Record<string, unknown>).maxOutputTokens = provider.maxOutputTokens
  else if (provider.id === 'openai') built.body.max_completion_tokens = provider.maxOutputTokens
  else built.body.max_tokens = provider.maxOutputTokens
  if (provider.kind === 'gemini') { built.endpoint = built.endpoint.replace(':streamGenerateContent?alt=sse', ':generateContent'); delete built.body.stream }
  if (provider.id === 'deepseek') { built.body.thinking = { type: 'enabled' }; built.body.reasoning_effort = 'high' }
  if (provider.id === 'deepseek' || provider.id === 'openai') built.body.response_format = { type: 'json_object' }
  if (provider.kind === 'gemini') (built.body.generationConfig as Record<string, unknown>).responseMimeType = 'application/json'
  return built
}

async function invoke(provider: ProviderProfile, built: ReturnType<typeof requestBody>, apiKey: string, signal: AbortSignal, metadata: Partial<NaturalPreparationPlan>): Promise<string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (provider.kind === 'anthropic') { headers['x-api-key'] = apiKey; headers['anthropic-version'] = '2023-06-01' }
  else if (provider.kind === 'gemini') headers['x-goog-api-key'] = apiKey
  else headers.Authorization = `Bearer ${apiKey}`
  const response = await fetch(built.endpoint, { method: 'POST', headers, body: JSON.stringify(built.body), signal })
  if (!response.ok) throw new PreparationHttpError(response.status, `后台准备失败（${response.status}）：${providerErrorMessage(await response.text(), { apiKey, endpoint: built.endpoint })}`)
  const value = await response.json() as { choices?: Array<{ message?: { content?: string } }>; content?: Array<{ text?: string }>; candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }
  recordProviderResponse(metadata, value, provider.kind === 'anthropic' ? 'anthropic' : provider.kind === 'gemini' ? 'gemini' : 'openai')
  if (isTruncatedFinishReason(metadata.finishReason)) throw new PreparationResultError('output-limit', `模型达到准备输出空间上限（${provider.maxOutputTokens} tokens），返回内容不完整。请提高准备输出上限或选择其他准备模型，再重试。`)
  return provider.kind === 'anthropic' ? value.content?.map((item) => item.text ?? '').join('') ?? '' : provider.kind === 'gemini' ? value.candidates?.[0]?.content?.parts?.map((item) => item.text ?? '').join('') ?? '' : value.choices?.[0]?.message?.content ?? ''
}

export function naturalPreparationStatus(requestId: string): NaturalPreparationStatus {
  return statuses.get(requestId) ?? { requestId, phase: 'idle', message: '后台准备尚未开始；实时回答可直接使用原始资料。' }
}
export function cancelNaturalPreparation(requestId: string): void { tasks.get(requestId)?.abort() }
/** Called only by the existing explicit delete-all workflow. */
export async function clearNaturalPreparationCache(): Promise<void> {
  for (const controller of tasks.values()) controller.abort()
  await Promise.allSettled([...jobs.values()])
  await cacheWriteQueue
  await cacheStore().save({ schemaVersion: 1, plans: [] }, true)
  await cacheStore().clearBackups()
  statuses.clear()
}

export function startNaturalPreparation(input: NaturalPreparationInput): Promise<NaturalPreparationStatus> {
  if (!input.requestId?.trim() || input.requestId.length > 160) return Promise.reject(new Error('准备任务ID无效。'))
  const existing = jobs.get(input.requestId)
  if (existing) return existing
  const controller = new AbortController()
  tasks.set(input.requestId, controller)
  const update = (phase: NaturalPreparationStatus['phase'], message: string, extra: Partial<NaturalPreparationStatus> = {}) => {
    const status = { requestId: input.requestId, phase, message, ...extra }
    statuses.set(input.requestId, status)
    // Bound transient status memory; completed results are in durable storage.
    if (statuses.size > 100) for (const [id, old] of statuses) { if (!tasks.has(id) && !['checking', 'generating', 'validating'].includes(old.phase)) { statuses.delete(id); break } }
    return status
  }
  const job = (async () => {
    let apiKey = '', endpoint = ''
    let outputLimit: number | undefined
    let timedOut = false
    let waitLimit = 120000
    let timeout = setTimeout(() => { timedOut = true; controller.abort() }, waitLimit)
    try {
      update('checking', '检查绑定资料、已发布规则与本地缓存…')
      const [state, workspace] = await Promise.all([loadState(), loadPromptWorkspace()])
      const context = inputContext(input, state, workspace)
      outputLimit = context.provider.maxOutputTokens
      clearTimeout(timeout)
      waitLimit = preparationTimeoutMs(context.provider.maxOutputTokens)
      timeout = setTimeout(() => { timedOut = true; controller.abort() }, waitLimit)
      const cached = (await cacheStore().load())?.value ?? { schemaVersion: 1 as const, plans: [] }
      const plan = cached.plans.find((item) => item.cacheKey === context.cacheKey && !isTruncatedFinishReason(item.finishReason))
      if (controller.signal.aborted) return update('cancelled', '准备已取消，实时回答不受影响。')
      if (plan && !input.force) {
        parseNaturalPreparation(JSON.stringify(plan), context.excerpt.documents, context.research.enabled)
        return update('ready', '已复用同一资料与规则的本地准备结果。', { cacheHit: true, plan })
      }
      const built = requestBody(context.provider, context.documents, input, context.rules, context.research.enabled ? context.research.instructions : '')
      endpoint = built.endpoint
      update('generating', (context.research.enabled ? '准备模型正在整理公司线索、岗位画像与经历匹配；不阻塞实时面试。' : '准备模型正在后台整理答题方向；不阻塞实时面试。') + (waitLimit > 120000 ? ' 本次为高额度准备，最长等待 10 分钟；可随时取消。' : ''))
      apiKey = context.provider.kind === 'mock' ? '' : await getSecret(context.provider.id)
      if (context.provider.kind !== 'mock' && !apiKey) throw new Error('后台准备模型缺少API Key。')
      const metadata: Partial<NaturalPreparationPlan> = {}
      let raw = context.provider.kind === 'mock' ? JSON.stringify({ facts: context.excerpt.documents.filter((doc) => doc.type === 'resume' && doc.content.trim().length >= 6).slice(0, 2).map((doc) => ({ documentId: doc.id, quote: doc.content.slice(0, 500) })), directions: ['先回应问题，再用已确认资料说明个人行动；未知事实使用未来处理思路。'], ...(context.research.enabled ? { roleBrief: mockRoleBrief() } : {}) }) : await invoke(context.provider, built, apiKey, controller.signal, metadata)
      if (controller.signal.aborted) return update('cancelled', '准备已取消，实时回答不受影响。')
      update('validating', '逐项核对准备内容的原文锚点…')
      let parsed: ReturnType<typeof parseNaturalPreparation>
      try { parsed = parseNaturalPreparation(raw, context.excerpt.documents, context.research.enabled) }
      catch (error) {
        // Only one format retry; never repair invented facts into accepted facts.
        if (!(error instanceof PreparationResultError) || error.code !== 'invalid-json' || context.provider.kind === 'mock') throw error
        controller.signal.throwIfAborted()
        update('generating', '模型已返回，但准备格式未通过；正在进行唯一一次格式重试。原资料与当前答案保持不变。')
        const messages = built.body.messages as Array<{ role: string; content: string }> | undefined
        if (messages) messages.push({ role: 'user', content: '上次返回未通过 JSON 结构检查。请重新按照上述已展示的准备规则返回一个完整 JSON 对象，正确转义引号和换行，不添加 JSON 之外的说明；引用仍须逐字来自资料。' })
        else if (context.provider.kind === 'gemini') (built.body.contents as Array<{ parts: Array<{ text: string }> }>)[0].parts.push({ text: '上次返回未通过 JSON 结构检查，请按上述规则重新返回完整 JSON 对象；引用仍须逐字来自资料。' })
        raw = await invoke(context.provider, built, apiKey, controller.signal, metadata)
        controller.signal.throwIfAborted()
        update('validating', '格式重试已返回，重新核对结构及原文引用…')
        parsed = parseNaturalPreparation(raw, context.excerpt.documents, context.research.enabled)
      }
      const [latestState, latestWorkspace] = await Promise.all([loadState(), loadPromptWorkspace()])
      if (inputContext(input, latestState, latestWorkspace).cacheKey !== context.cacheKey) throw new Error('资料或规则已变化，旧准备结果未采用。')
      const result: NaturalPreparationPlan = { ...metadata, id: randomUUID(), cacheKey: context.cacheKey, createdAt: Date.now(), documentIds: context.documents.map((doc) => doc.id), coverage: context.excerpt.coverage, model: context.model, ...parsed,
        publicSources: context.documents.flatMap((doc) => doc.metadata?.publicSource ? [{ documentId: doc.id, name: doc.name, url: doc.metadata.publicSource.url, retrievedAt: doc.metadata.publicSource.retrievedAt }] : []),
        providerRequest: { providerId: context.provider.id, providerKind: context.provider.kind, model: context.provider.model, endpoint: sanitizeEndpoint(endpoint), body: sanitizeRequestBody(built.body) as Record<string, unknown> } }
      // Reload before save to preserve concurrent, independent preparations.
      const write = cacheWriteQueue.then(async () => {
        if (controller.signal.aborted) throw new Error('准备已取消。')
        const value = (await cacheStore().load())?.value
        await cacheStore().save({ schemaVersion: 1, plans: [...(value?.plans ?? []).filter((item) => item.cacheKey !== result.cacheKey).slice(-29), result] })
      })
      cacheWriteQueue = write.catch(() => undefined)
      await write
      return controller.signal.aborted ? update('cancelled', '准备已取消。') : update('ready', '准备已完成；仅从下一次生成开始采用。', { cacheHit: false, plan: result })
    } catch (error) {
      if (timedOut) return update('failed', `准备请求超过 ${waitLimit / 1000} 秒，已停止等待；可重试或更换准备模型。实时回答仍可使用原始资料。`, { failure: { code: 'timeout', action: '检查连接，或选择更快的准备模型后重试。' } })
      if (controller.signal.aborted) return update('cancelled', '准备已取消，实时回答仍使用原始资料。')
      const message = providerErrorMessage(error, { apiKey, endpoint }, '后台准备失败；实时回答不受影响。')
      const code: PreparationFailureCode = error instanceof PreparationResultError ? error.code
        : error instanceof PreparationHttpError ? [401, 403].includes(error.status) ? 'authentication' : error.status === 402 ? 'quota' : error.status === 429 ? 'rate-limit' : error.status === 404 ? 'model-unavailable' : 'request-failed'
        : /资料或规则已变化/u.test(message) ? 'stale-input' : !endpoint || /缺少API Key|准备规则已关闭|准备模型未启用/u.test(message) ? 'configuration' : /fetch failed|ENOTFOUND|ECONN|网络|TLS|certificate/iu.test(message) ? 'network' : 'request-failed'
      const issue = error instanceof PreparationResultError && error.issue ? Object.fromEntries(Object.entries(error.issue).map(([key, value]) => [key, typeof value === 'string' ? providerErrorMessage(value, { apiKey, endpoint }, '', 800) : value])) as unknown as PreparationIssue : undefined
      return update('failed', message, { failure: { code, action: preparationFailureGuide(code).steps[0], ...(issue ? { issue } : {}), ...(error instanceof PreparationHttpError ? { httpStatus: error.status } : {}), ...(outputLimit ? { outputLimit } : {}) } })
    } finally { clearTimeout(timeout); tasks.delete(input.requestId); jobs.delete(input.requestId) }
  })()
  jobs.set(input.requestId, job)
  return job
}

/** Canonical hydration: renderer content is never trusted. Only a validated ID is used. */
export async function hydrateNaturalPreparation(request: GenerateAnswerRequest, state: PersistedState, workspace: PromptWorkspace): Promise<GenerateAnswerRequest> {
  const clean = { ...request, resolvedPreparation: undefined }
  if (!request.preparationRef) return clean
  try {
    const ref = request.preparationRef
    if (request.candidateContext?.sourceDocumentIds.some((id) => !ref.documentIds.includes(id))) return clean
    const source = resolvePromptSource(workspace, request)
    if (!source.snapshot.naturalAnswer) return clean
    const context = inputContext({ requestId: request.requestId, schemeId: source.scheme.id, versionId: source.versionId, documentIds: ref.documentIds, role: request.role }, state, workspace)
    const plan = (await cacheStore().load())?.value.plans.find((item) => item.id === ref.id && item.cacheKey === context.cacheKey)
    if (!plan || isTruncatedFinishReason(plan.finishReason)) return clean
    parseNaturalPreparation(JSON.stringify(plan), context.excerpt.documents, context.research.enabled)
    return { ...clean, resolvedPreparation: { id: plan.id, content: preparationContext(plan) } }
  } catch { return clean }
}
import { aiFetch as fetch } from './aiTasks'
import { providerForModel } from '../../shared/modelCatalog'
