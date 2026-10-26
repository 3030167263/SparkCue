import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
const runtime = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.root } }))
vi.mock('../src/main/services/storage', () => ({ getSecret: vi.fn(), loadState: vi.fn() }))
import { getSecret, loadState } from '../src/main/services/storage'
import { discoverModels, invalidateModelCatalog, loadModelCatalog, refreshModelCatalog } from '../src/main/services/modelCatalog'
import { DEFAULT_PROVIDERS, createDefaultState } from '../src/shared/defaults'
import { fallbackCatalog, modelRefKey, providerForModel, purposeModel } from '../src/shared/modelCatalog'
const provider = (id: string) => ({ ...DEFAULT_PROVIDERS.find((item) => item.id === id)! })
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status })

describe('model catalogs without paid inference', () => {
  it('keeps a provider-declared output limit without inventing missing capabilities', async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(json({ data: [{ id: 'claude-fixture', display_name: 'Claude fixture', max_tokens: 64000, max_input_tokens: 200000 }, { id: 'unknown', max_tokens: 0 }] }))
    const models = await discoverModels({ ...provider('deepseek'), kind: 'anthropic', endpoint: 'https://api.anthropic.com/v1/messages' }, 'fixture', transport)
    expect(models.find((row) => row.id === 'claude-fixture')).toEqual({ id: 'claude-fixture', name: 'Claude fixture', maxOutputTokens: 64000, maxInputTokens: 200000 })
    expect(models.find((row) => row.id === 'unknown')).not.toHaveProperty('maxOutputTokens')
  })
  afterEach(async () => {
    vi.unstubAllGlobals()
    if (runtime.root) { await rm(runtime.root, { recursive: true, force: true }); runtime.root = '' }
  })
  it('discovers DeepSeek by GET /models with one selected vendor key', async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(json({ data: [{ id: 'flash' }, { id: 'pro' }, { id: 'flash' }] }))
    const models = await discoverModels(provider('deepseek'), 'fixture-only', transport)
    expect(models.map((item) => item.id)).toEqual(['flash', 'pro'])
    expect(transport).toHaveBeenCalledTimes(1)
    const [url, init] = transport.mock.calls[0]
    expect(url).toBe('https://api.deepseek.com/models')
    expect(init?.headers).toEqual({ Authorization: 'Bearer fixture-only' })
    expect(init?.redirect).toBe('error')
    expect(JSON.stringify(models)).not.toContain('fixture-only')
  })
  it('paginates Claude without guessing chat suffixes', async () => {
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({ data: [{ id: 'a' }], has_more: true, last_id: 'a' }))
      .mockResolvedValueOnce(json({ data: [{ id: 'b' }], has_more: false }))
    expect(await discoverModels(provider('claude'), 'fixture', transport)).toHaveLength(2)
    expect(transport.mock.calls[1][0]).toBe('https://api.anthropic.com/v1/models?after_id=a')
  })
  it('paginates Gemini and filters non-generation models without URL secrets', async () => {
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({ models: [{ name: 'models/flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed', supportedGenerationMethods: ['embedContent'] }], nextPageToken: 'next' }))
      .mockResolvedValueOnce(json({ models: [{ name: 'models/pro', supportedGenerationMethods: ['generateContent'] }] }))
    expect((await discoverModels(provider('gemini'), 'fixture', transport)).map((item) => item.id)).toEqual(['flash', 'pro'])
    expect(transport.mock.calls[1][0]).toContain('pageToken=next')
    expect(transport.mock.calls[0][0]).not.toContain('fixture')
    expect(transport.mock.calls[0][1]?.headers).toEqual({ 'x-goog-api-key': 'fixture' })
  })
  it('uses Qwen regional directory rather than compatible chat /models', async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(json({ data: [{ id: 'qwen' }] }))
    await discoverModels(provider('qwen'), 'fixture', transport)
    expect(transport.mock.calls[0][0]).toBe('https://dashscope.aliyuncs.com/api/v1/models?page_no=1&page_size=100')
  })
  it.each([401, 403, 500])('reports HTTP %i without reflecting error-body secrets', async (status) => {
    await expect(discoverModels(provider('deepseek'), 'fixture', vi.fn<typeof fetch>().mockResolvedValue(json({ secret: 'do-not-reflect' }, status)))).rejects.not.toThrow('do-not-reflect')
  })
  it('rejects empty/malformed directories and missing keys', async () => {
    await expect(discoverModels(provider('deepseek'), '', vi.fn())).rejects.toThrow('API Key')
    await expect(discoverModels(provider('deepseek'), 'fixture', vi.fn<typeof fetch>().mockResolvedValue(json({ data: [] })))).rejects.toThrow('没有返回')
  })
  it('rejects repeated page cursors instead of marking partial data complete', async () => {
    const transport = vi.fn<typeof fetch>().mockImplementation(async () => json({ data: [{ id: 'a' }], has_more: true, last_id: 'a' }))
    await expect(discoverModels(provider('claude'), 'fixture', transport)).rejects.toThrow('分页重复')
  })
  it('retains old models and catalog timestamps as explicitly unverified', () => {
    const old = { ...fallbackCatalog(provider('deepseek')), source: 'remote' as const, status: 'listed' as const, fetchedAt: 123, models: [{ id: 'legacy', name: 'legacy' }] }
    const next = fallbackCatalog(provider('deepseek'), old, '认证失败')
    expect(next.status).toBe('pending'); expect(next.source).toBe('history'); expect(next.fetchedAt).toBe(123)
    expect(next.models.some((item) => item.id === 'legacy')).toBe(true)
  })
  it('separates answer/preparation defaults, overrides, and same-vendor models', () => {
    const state = createDefaultState()
    state.settings.modelBindings = { answer: { providerId: 'deepseek', modelId: 'flash' }, preparation: { providerId: 'deepseek', modelId: 'pro' }, overrides: { questions: { providerId: 'claude', modelId: 'custom' } } }
    expect(purposeModel(state, 'answer').modelId).toBe('flash')
    expect(providerForModel(state, 'job-analysis').model).toBe('pro')
    expect(providerForModel(state, 'questions').model).toBe('custom')
    expect(modelRefKey(purposeModel(state, 'answer'))).not.toBe(modelRefKey(purposeModel(state, 'preparation')))
  })
  it('persists catalogs atomically, retains them on failure and invalidates after key change', async () => {
    runtime.root = await mkdtemp(path.join(tmpdir(), 'sparkcue-models-'))
    const state = createDefaultState()
    vi.mocked(loadState).mockResolvedValue(state)
    vi.mocked(getSecret).mockResolvedValue('fixture-secret-never-persist')
    const transport = vi.fn<typeof fetch>().mockResolvedValue(json({ data: [{ id: 'listed-model' }] }))
    vi.stubGlobal('fetch', transport)
    const listed = await refreshModelCatalog('deepseek')
    expect(listed.status).toBe('listed')
    expect(await loadModelCatalog('deepseek')).toEqual(listed)
    expect(await readFile(path.join(runtime.root, 'model-catalogs.json'), 'utf8')).not.toContain('fixture-secret-never-persist')
    await invalidateModelCatalog('deepseek')
    expect((await loadModelCatalog('deepseek')).status).toBe('pending')
    transport.mockRejectedValue(new Error('network error with unsafe details'))
    const failed = await refreshModelCatalog('deepseek')
    expect(failed.status).toBe('pending'); expect(failed.source).toBe('history')
    expect(failed.models.some((item) => item.id === 'listed-model')).toBe(true)
    expect(failed.message).not.toContain('unsafe details')
    expect(state.settings.activeProviderId).toBe('mock')
  })
  it('does not save late discovery after key invalidation', async () => {
    runtime.root = await mkdtemp(path.join(tmpdir(), 'sparkcue-models-'))
    vi.mocked(loadState).mockResolvedValue(createDefaultState())
    vi.mocked(getSecret).mockResolvedValue('fixture')
    let respond!: (response: Response) => void
    const transport = vi.fn<typeof fetch>().mockImplementation(() => new Promise((resolve) => { respond = resolve }))
    vi.stubGlobal('fetch', transport)
    const discovery = refreshModelCatalog('deepseek')
    await vi.waitFor(() => expect(transport).toHaveBeenCalledOnce())
    await invalidateModelCatalog('deepseek')
    respond(json({ data: [{ id: 'stale-model' }] }))
    expect((await discovery).status).toBe('pending')
    expect((await loadModelCatalog('deepseek')).models.some((item) => item.id === 'stale-model')).toBe(false)
  })
})
