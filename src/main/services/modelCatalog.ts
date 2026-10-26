import { app } from 'electron'
import path from 'node:path'
import { fallbackCatalog, type CatalogModel, type ModelCatalog } from '../../shared/modelCatalog'
import type { ProviderProfile } from '../../shared/types'
import { redactProviderEndpoint } from '../../shared/providerPrivacy'
import { DurableJsonStore } from './durableJsonStore'
import { getSecret, loadState } from './storage'

type Catalogs = Record<string, ModelCatalog>
let storePath = ''
let store: DurableJsonStore<Catalogs> | undefined
const generations = new Map<string, number>()
const inFlight = new Map<string, Promise<ModelCatalog>>()

function repository(): DurableJsonStore<Catalogs> {
  const filePath = path.join(app.getPath('userData'), 'model-catalogs.json')
  if (!store || storePath !== filePath) {
    storePath = filePath
    store = new DurableJsonStore<Catalogs>({ filePath, backupDirectory: path.join(app.getPath('userData'), 'model-catalog-backups'), backupPrefix: 'models',
      normalize: (raw) => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('模型目录格式无效。')
        return { value: raw as Catalogs, schemaVersion: 1, sourceVersion: 1, migrated: false }
      }, serialize: (value) => JSON.stringify(value, null, 2) })
  }
  return store
}
let writes: Promise<unknown> = Promise.resolve()
async function saveCatalog(catalog: ModelCatalog): Promise<void> {
  const task = writes.then(async () => {
    const repo = repository()
    const all = (await repo.load())?.value ?? {}
    await repo.save({ ...all, [catalog.providerId]: catalog })
  })
  writes = task.catch(() => undefined)
  await task
}

function directoryUrl(provider: ProviderProfile): { url: URL; kind: 'openai' | 'anthropic' | 'gemini' | 'qwen' } {
  const url = new URL(provider.endpoint)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) throw new Error('目录连接必须使用 HTTPS（本机协议夹具除外）。')
  if (url.username || url.password) throw new Error('请勿在接口地址中保存用户名或密码。')
  // Credentials belong in headers, never URL parameters or catalog persistence.
  url.search = ''
  url.hash = ''
  if (provider.kind === 'gemini') {
    url.pathname = `${url.pathname.replace(/\/models\/.*$/u, '').replace(/\/$/u, '')}/models`
    return { url, kind: 'gemini' }
  }
  if (provider.kind === 'anthropic') {
    url.pathname = url.pathname.replace(/\/messages\/?$/u, '/models')
    return { url, kind: 'anthropic' }
  }
  if (['zhipu', 'minimax'].includes(provider.id) && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('此连接暂未提供可靠的目录适配；使用内置或历史模型，状态待验证。')
  if (provider.id === 'qwen' && /(^|\.)aliyuncs\.com$/u.test(url.hostname)) {
    url.pathname = '/api/v1/models'
    return { url, kind: 'qwen' }
  }
  // Only OpenAI-compatible transports use this convention. Unknown official
  // vendors may reject it; that is surfaced as an unverified fallback.
  if (!/\/chat\/completions\/?$/u.test(url.pathname)) throw new Error('此连接未声明模型目录地址，请在高级连接设置中检查 OpenAI 兼容地址。')
  url.pathname = url.pathname.replace(/\/chat\/completions\/?$/u, '/models')
  return { url, kind: 'openai' }
}

/** Injectable protocol boundary: unit tests do not contact vendors or generate tokens. */
export async function discoverModels(provider: ProviderProfile, key: string, transport: typeof fetch = fetch): Promise<CatalogModel[]> {
  if (!key.trim()) throw new Error('未配置可解密的 API Key，请在模型连接重新保存。')
  const { url, kind } = directoryUrl(provider)
  const headers: Record<string, string> = kind === 'anthropic'
    ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
    : kind === 'gemini' ? { 'x-goog-api-key': key } : { Authorization: `Bearer ${key}` }
  const models = new Map<string, CatalogModel>()
  const seen = new Set<string>()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    for (let page = 1; page <= 50; page += 1) {
      if (kind === 'qwen') { url.searchParams.set('page_no', String(page)); url.searchParams.set('page_size', '100') }
      if (seen.has(url.href)) throw new Error('目录分页重复，未将不完整目录标记为成功。')
      seen.add(url.href)
      const response = await transport(url.href, { headers, signal: controller.signal, redirect: 'error' })
      if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? `目录认证失败（${response.status}），请检查所选厂商和密钥。` : `目录接口返回 ${response.status}，未验证模型生成权限。`)
      const body = await response.json() as Record<string, unknown>
      const data = (Array.isArray(body.data) ? body.data : Array.isArray(body.models) ? body.models : []) as Record<string, unknown>[]
      for (const item of data) {
        if (kind === 'gemini' && !(Array.isArray(item.supportedGenerationMethods) && item.supportedGenerationMethods.includes('generateContent'))) continue
        const rawId = item.id ?? item.name ?? item.model_name
        if (typeof rawId !== 'string' || !rawId.trim() || rawId.length > 300) continue
        const id = kind === 'gemini' ? rawId.replace(/^models\//u, '') : rawId
        const maximum = (value: unknown): number | undefined => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 16777216 ? value : undefined
        models.set(id, { id, name: typeof item.displayName === 'string' ? item.displayName : typeof item.display_name === 'string' ? item.display_name : id, ...(maximum(item.max_tokens) ? { maxOutputTokens: maximum(item.max_tokens) } : {}), ...(maximum(item.max_input_tokens) ? { maxInputTokens: maximum(item.max_input_tokens) } : {}) })
      }
      const token = kind === 'gemini' ? body.nextPageToken : kind === 'anthropic' && body.has_more ? body.last_id : undefined
      if (typeof token === 'string' && token) { url.searchParams.set(kind === 'gemini' ? 'pageToken' : 'after_id', token); continue }
      if (kind === 'anthropic' && body.has_more) throw new Error('目录分页缺少下一页游标。')
      if (kind === 'qwen' && data.length === 100) continue
      if (!models.size) throw new Error('目录没有返回可用于文本回答的模型；保留原选择待验证。')
      return [...models.values()].sort((a, b) => a.id.localeCompare(b.id))
    }
    throw new Error('目录超过分页上限，未将部分结果标记为完整。')
  } finally { clearTimeout(timer) }
}

export async function loadModelCatalog(providerId: string): Promise<ModelCatalog> {
  const state = await loadState()
  const provider = state.providers.find((item) => item.id === providerId)
  if (!provider) throw new Error('厂商不存在。')
  const previous = (await repository().load())?.value[providerId]
  const endpoint = redactProviderEndpoint(provider.endpoint)
  if (previous && previous.endpoint === endpoint) return previous
  return { ...fallbackCatalog(provider, previous), endpoint }
}

export async function invalidateModelCatalog(providerId: string): Promise<void> {
  generations.set(providerId, (generations.get(providerId) ?? 0) + 1)
  inFlight.delete(providerId)
  const catalog = await loadModelCatalog(providerId)
  await saveCatalog({ ...catalog, source: catalog.source === 'local' ? 'local' : 'history', status: catalog.status === 'local' ? 'local' : 'pending', message: '密钥或连接已改变，请重新获取目录；原模型保留待验证。' })
}

export async function refreshModelCatalog(providerId: string): Promise<ModelCatalog> {
  const existing = inFlight.get(providerId)
  if (existing) return existing
  const task = (async () => {
    const state = await loadState()
    const provider = state.providers.find((item) => item.id === providerId)
    if (!provider) throw new Error('厂商不存在。')
    const generation = generations.get(providerId) ?? 0
    const previous = await loadModelCatalog(providerId)
    if (provider.kind === 'mock') return previous
    let result: ModelCatalog
    try {
      const models = await discoverModels(provider, await getSecret(providerId))
      result = { providerId, models, source: 'remote', status: 'listed', endpoint: redactProviderEndpoint(provider.endpoint), fetchedAt: Date.now(), message: '目录已获取；尚未验证每个模型的生成权限、余额或质量。' }
    } catch (error) {
      // Do not reflect vendor error bodies/URLs/headers, which may echo keys.
      const detail = error instanceof Error && /^(目录|未配置|此连接|请勿|模型目录)/u.test(error.message) ? error.message : '目录获取失败或超时，请检查网络与高级连接。'
      result = { ...fallbackCatalog(provider, previous, detail), endpoint: redactProviderEndpoint(provider.endpoint) }
    }
    const current = (await loadState()).providers.find((item) => item.id === providerId)
    if ((generations.get(providerId) ?? 0) !== generation || current?.endpoint !== provider.endpoint) return loadModelCatalog(providerId)
    await saveCatalog(result)
    return result
  })().finally(() => { if (inFlight.get(providerId) === task) inFlight.delete(providerId) })
  inFlight.set(providerId, task)
  return task
}
