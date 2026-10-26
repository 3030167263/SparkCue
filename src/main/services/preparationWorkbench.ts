import { app } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { DurableJsonStore } from './durableJsonStore'
import { getSecret, loadState } from './storage'
import { aiFetch, runAiOperation, setAiTaskModel } from './aiTasks'
import { providerForModel } from '../../shared/modelCatalog'
import { preparationAnchors } from '../../shared/preparationSources'
import { DEFAULT_PREPARATION_OPTIONS, PREPARATION_MODULES, PreparationModuleDecoder, preparationWorkbenchPrompt, preparationRunContext, validatePreparationModule, validatePreparationOptions } from '../../shared/preparationWorkbench'
import type { PreparationDraft, PreparationModuleId, PreparationOptions, PreparationQuestionChange, PreparationRun, PreparationSearch, PreparationStart, PreparationWorkspace } from '../../shared/preparationWorkbench'
import type { GenerateAnswerRequest, KnowledgeDocument, PersistedState, ProviderProfile } from '../../shared/types'
import { normalizeProviderProfile } from '../../shared/providerNormalization'
import { providerErrorMessage } from '../../shared/providerPrivacy'
import { sanitizeEndpoint, sanitizeRequestBody } from './promptRuntime'
import { isTruncatedFinishReason } from '../../shared/outputTokens'
import { redactCredentialText } from '../../shared/sourceQuality'
import { recordProviderResponse } from '../../shared/providerUsage'

const active = new Map<string, { run: PreparationRun; controller: AbortController; job?: Promise<void> }>()
let queue: Promise<unknown> = Promise.resolve()
let cachedWorkspace: { root: string; value: PreparationWorkspace } | undefined
export async function flushPreparationWorkbench(cancel = false): Promise<void> {
  const jobs = [...active.values()]
  if (cancel) for (const entry of jobs) entry.controller.abort(new Error('应用退出，准备任务已停止；有效模块保留。'))
  await Promise.allSettled(jobs.map((entry) => entry.job))
  await queue
}
function repository(): DurableJsonStore<PreparationWorkspace> {
  return new DurableJsonStore({ filePath: path.join(app.getPath('userData'), 'preparation-workbench.json'), backupDirectory: path.join(app.getPath('userData'), 'preparation-workbench-backups'), backupPrefix: 'preparation-workbench',
    normalize: (raw) => { const v = raw as PreparationWorkspace; if (v?.schemaVersion !== 1 || !Array.isArray(v.drafts) || !Array.isArray(v.runs)) throw new Error('面试准备工作台数据格式无效，原文件和备份保留。'); return { value: { ...v, options: validatePreparationOptions(v.options) }, schemaVersion: 1, sourceVersion: 1, migrated: false } }, serialize: JSON.stringify })
}
export async function loadPreparationWorkbench(): Promise<PreparationWorkspace> {
  const root = app.getPath('userData')
  const value = cachedWorkspace?.root === root ? structuredClone(cachedWorkspace.value) : (await repository().load())?.value ?? { schemaVersion: 1 as const, options: { ...DEFAULT_PREPARATION_OPTIONS }, drafts: [], runs: [] }
  cachedWorkspace = { root, value: structuredClone(value) }
  return { ...value, runs: value.runs.map((run) => active.get(run.id)?.run ?? (['preparing', 'searching', 'generating', 'repairing'].includes(run.phase) ? { ...run, phase: 'cancelled' as const, message: '上次退出时准备尚未完成，可继续查看有效模块并重试。' } : run)) }
}
async function change(update: (value: PreparationWorkspace) => void): Promise<PreparationWorkspace> {
  let result!: PreparationWorkspace
  const job = queue.then(async () => { const value = await loadPreparationWorkbench(); update(value); await repository().save(value); cachedWorkspace = { root: app.getPath('userData'), value: structuredClone(value) }; result = value })
  queue = job.catch(() => undefined); await job; return result
}
export async function savePreparationDraft(draft: PreparationDraft, options: PreparationOptions): Promise<PreparationWorkspace> {
  const settings = validatePreparationOptions(options)
  validateDraft(draft)
  return change((value) => { value.options = settings; value.selectedId = draft.id; value.drafts = [draft, ...value.drafts.filter((row) => row.id !== draft.id)] })
}
function validateDraft(draft: PreparationDraft): void {
  if (!draft || typeof draft.id !== 'string' || !draft.id || draft.id.length > 160 || !Array.isArray(draft.materialIds) || draft.materialIds.length > 40 || [draft.company, draft.role, draft.round, draft.primaryResumeId, draft.jobDescriptionId].some((v) => typeof v !== 'string' || v.length > 500)) throw new Error('本场准备输入无效。')
}
function documentsFor(draft: PreparationDraft, state: PersistedState): KnowledgeDocument[] {
  validateDraft(draft)
  if (!draft.company.trim() || !draft.role.trim() || !draft.round.trim()) throw new Error('请填写公司、岗位和面试轮次。')
  const ids = [draft.primaryResumeId, draft.jobDescriptionId, ...draft.materialIds], documents = ids.map((id) => state.documents.find((doc) => doc.id === id))
  if (documents.some((doc) => !doc) || documents[0]?.type !== 'resume' || documents[1]?.type !== 'job-description') throw new Error('请选择有效主简历和JD；原资料未删除。')
  if (documents.slice(2).some((doc) => ['resume', 'job-description'].includes(doc!.type))) throw new Error('补充材料只能选择非简历、非JD资料。')
  if (documents.some((doc) => !doc!.content.trim())) throw new Error('部分材料没有可读文字，请先补充或重新识别。')
  return documents as KnowledgeDocument[]
}
export function preparationInputSignature(draft: PreparationDraft, documents: KnowledgeDocument[], options: PreparationOptions, model: { providerId: string; modelId: string }): string {
  return createHash('sha256').update(JSON.stringify({ draft, documents: documents.map((doc) => [doc.id, doc.version, doc.content, doc.metadata?.publicSource]), options, model })).digest('hex')
}
function searchQuery(draft: PreparationDraft): string { return `${draft.company.trim()} ${draft.role.trim()} 招聘 任职要求 企业文化 员工评价`.slice(0, 128) }
export async function searchPreparationCompany(draft: PreparationDraft, providerId: string, signal: AbortSignal): Promise<PreparationSearch> {
  const query = searchQuery(draft), started = Date.now()
  const result = (phase: PreparationSearch['phase'], message: string, results: PreparationSearch['results'] = []): PreparationSearch => ({ phase, query, results, message, searchedAt: Date.now(), durationMs: Date.now() - started })
  try {
    const state = await loadState(), provider = state.providers.find((row) => row.id === providerId)
    if (!provider || provider.id !== 'deepseek' || !provider.enabled) throw new Error('请在模型连接配置DeepSeek官方搜索密钥，或手动添加补充材料。')
    if (new URL(provider.endpoint).hostname !== 'api.deepseek.com') throw new Error('当前DeepSeek连接不是官方地址；不会把网关密钥发送给其他站点。可手动补充公司材料。')
    const key = await getSecret(providerId); if (!key) throw new Error('DeepSeek搜索密钥尚未保存。')
    const response = await aiFetch('https://api.deepseek.com/v1/tools/search', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]), body: JSON.stringify({ query, count: 5, need_content: true }) })
    if (!response.ok) throw new Error(`搜索服务返回${response.status}：${providerErrorMessage(await response.text(), { apiKey: key })}`)
    const body = await response.json() as { results?: Array<Record<string, unknown>> }
    if (!Array.isArray(body.results)) throw new Error('搜索服务返回格式无效。')
    const rows = body.results.slice(0, 5).flatMap((row, index) => {
      if (typeof row.url !== 'string' || typeof row.title !== 'string') return []
      let url: URL; try { url = new URL(row.url) } catch { return [] }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return []
      const content = typeof row.content === 'string' ? row.content : ''
      return [{ id: `web-${index + 1}`, title: row.title, url: url.href, content, retrievedAt: Date.now(), date: typeof row.date === 'string' ? row.date : undefined, nature: 'third-party' as const, contentAvailable: Boolean(content.trim()) }]
    })
    if (!rows.length) return result('empty', '本次搜索没有找到公司与岗位相关资料。可以手动导入公司官网、招聘页或员工访谈材料。')
    if (!rows.some((row) => row.contentAvailable)) return result('unreadable', '已找到网页，但没有可读取正文。可重试搜索或手动添加材料；不会用搜索摘要冒充原文。', rows)
    return result('ready', `已搜索并取得${rows.filter((row) => row.contentAvailable).length}份可读网页。来源主张仍需核实，不代表确定的企业文化。`, rows)
  } catch (error) { if (signal.aborted) throw error; return result('failed', providerErrorMessage(error, {}, '公司搜索失败；可重试或手动补充材料。')) }
}

export function buildPreparationRequest(provider: ProviderProfile, options: PreparationOptions, prompt: string): { endpoint: string; body: Record<string, unknown> } {
  prompt = redactCredentialText(prompt)
  const deepseek = provider.id === 'deepseek' || /^deepseek[-/]/iu.test(provider.model)
  if (provider.kind === 'anthropic') return { endpoint: provider.endpoint, body: { model: provider.model, stream: true, max_tokens: options.outputMode === 'custom' ? options.maxOutputTokens : provider.maxOutputTokens, messages: [{ role: 'user', content: prompt }], temperature: options.temperature } }
  if (provider.kind === 'gemini') return { endpoint: `${provider.endpoint}/models/${provider.model}:streamGenerateContent?alt=sse`, body: { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { ...(options.outputMode === 'custom' ? { maxOutputTokens: options.maxOutputTokens } : {}), temperature: options.temperature } } }
  const body: Record<string, unknown> = { model: provider.model, stream: true, messages: [{ role: 'user', content: prompt }] }
  if (deepseek) { body.thinking = { type: options.effort === 'off' ? 'disabled' : 'enabled' }; if (options.effort !== 'off') body.reasoning_effort = options.effort; else body.temperature = options.temperature }
  else body.temperature = options.temperature
  if (options.outputMode === 'custom') body[provider.id === 'openai' ? 'max_completion_tokens' : 'max_tokens'] = options.maxOutputTokens
  return { endpoint: provider.endpoint, body }
}

async function receivePreparation(provider: ProviderProfile, options: PreparationOptions, prompt: string, run: PreparationRun, signal: AbortSignal, onModule: (raw: unknown) => void): Promise<void> {
  setAiTaskModel(provider.id, provider.model)
  const key = provider.kind === 'mock' ? '' : await getSecret(provider.id)
  if (provider.kind !== 'mock' && !key) throw new Error('所选准备模型未配置Key，请在模型连接保存。')
  const built = buildPreparationRequest(provider, options, prompt)
  run.requests.push({ providerId: provider.id, providerKind: provider.kind, model: provider.model, endpoint: sanitizeEndpoint(built.endpoint), body: sanitizeRequestBody(built.body) as Record<string, unknown> })
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (provider.kind === 'anthropic') { headers['x-api-key'] = key; headers['anthropic-version'] = '2023-06-01' } else if (provider.kind === 'gemini') headers['x-goog-api-key'] = key; else headers.Authorization = `Bearer ${key}`
  run.calls++
  const sentAt = Date.now()
  const response = await aiFetch(built.endpoint, { method: 'POST', headers, signal, body: JSON.stringify(built.body) })
  run.timing.responseMs ??= Date.now() - sentAt
  if (!response.ok) throw new Error(`准备服务返回${response.status}：${providerErrorMessage(await response.text(), { apiKey: key })}`)
  const decoder = new PreparationModuleDecoder()
  const metadata: Parameters<typeof recordProviderResponse>[0] = {}
  const consume = (text: string): void => { for (const raw of decoder.feed(text)) onModule(raw) }
  const unpack = (raw: Record<string, any>): void => {
    recordProviderResponse(metadata, raw, provider.kind === 'anthropic' ? 'anthropic' : provider.kind === 'gemini' ? 'gemini' : 'openai')
    if (metadata.tokenUsage) run.usage = { ...run.usage, ...metadata.tokenUsage }
    const reason = raw.choices?.[0]?.finish_reason ?? raw.candidates?.[0]?.finishReason ?? raw.delta?.stop_reason
    if (isTruncatedFinishReason(reason) || reason === 'MAX_TOKENS') throw new Error('准备响应被服务端输出额度截断，可调整额度或降低思考强度后重试。')
    const text = provider.kind === 'anthropic' ? raw.delta?.text ?? raw.content?.map((row: { text?: string }) => row.text ?? '').join('') : provider.kind === 'gemini' ? raw.candidates?.[0]?.content?.parts?.filter((row: { thought?: boolean }) => !row.thought).map((row: { text?: string }) => row.text ?? '').join('') : raw.choices?.[0]?.delta?.content ?? raw.choices?.[0]?.message?.content
    if (typeof text === 'string') consume(text)
  }
  if (!response.headers.get('content-type')?.includes('text/event-stream')) unpack(await response.json())
  else {
    const reader = response.body?.getReader(); if (!reader) throw new Error('准备服务没有返回内容。')
    const utf8 = new TextDecoder(); let buffer = ''
    const event = (text: string): void => { const value = text.split(/\r?\n/u).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n'); if (value && value.trim() !== '[DONE]') unpack(JSON.parse(value)) }
    try { while (true) { signal.throwIfAborted(); const { value, done } = await reader.read(); buffer += done ? utf8.decode() : utf8.decode(value, { stream: true }); const parts = buffer.split(/\r?\n\r?\n/u); buffer = parts.pop() ?? ''; for (const part of parts) event(part); if (done) { if (buffer.trim()) event(buffer); break } } }
    finally { await reader.cancel().catch(() => undefined) }
  }
  if (decoder.incomplete) throw new Error('准备响应尚有未完成模块，未将截断结果计为成功。')
}

async function saveRun(run: PreparationRun): Promise<void> { run.updatedAt = Date.now(); await change((value) => { value.runs = [structuredClone(run), ...value.runs.filter((row) => row.id !== run.id)] }) }
export async function startPreparationWorkbench(input: PreparationStart): Promise<PreparationRun> {
  const state = await loadState(), options = validatePreparationOptions(input.options), documents = documentsFor(input.draft, state)
  const provider = normalizeProviderProfile(providerForModel(state, 'preparation', input.model)).provider
  const model = { providerId: provider.id, modelId: provider.model }, signature = preparationInputSignature(input.draft, documents, options, model)
  const workspace = await savePreparationDraft(input.draft, options)
  const duplicate = [...active.values()].find((row) => row.run.signature === signature)
  if (duplicate) return structuredClone(duplicate.run)
  if (!input.force) { const cached = workspace.runs.find((run) => run.signature === signature && run.phase === 'complete'); if (cached) return cached }
  const run: PreparationRun = { id: `prepare-${randomUUID()}`, draft: structuredClone(input.draft), signature, createdAt: Date.now(), updatedAt: Date.now(), phase: 'preparing', message: '正在核对本场资料；尚未发送请求。', model, options, search: { phase: 'pending', query: searchQuery(input.draft), results: [], message: '等待搜索。' }, anchors: [], coverage: [], modules: {}, calls: 0, requests: [], timing: {}, errors: [] }
  const controller = new AbortController(), entry = { run, controller, job: undefined as Promise<void> | undefined }; active.set(run.id, entry)
  await saveRun(run)
  entry.job = runAiOperation('preparation', async () => {
    const timeout = setTimeout(() => controller.abort(new Error('准备超过10分钟，已停止。可降低思考强度或减少材料。')), 600000)
    try {
      run.phase = 'searching'; run.search.phase = 'searching'; run.message = '正在搜索公司与岗位公开信息；不会发送简历。'
      const cachedSearch = !input.retrySearch && workspace.runs.find((row) => row.search.query === run.search.query && ['ready', 'empty'].includes(row.search.phase) && Date.now() - (row.search.searchedAt ?? 0) < 86400000)?.search
      run.search = cachedSearch ? { ...structuredClone(cachedSearch), cacheHit: true } : await searchPreparationCompany(input.draft, options.searchProviderId, controller.signal)
      run.timing.searchMs = cachedSearch ? 0 : run.search.durationMs
      const publicDocuments: KnowledgeDocument[] = run.search.results.filter((row) => row.contentAvailable).map((row) => ({ id: row.id, name: row.title, type: 'other', content: row.content, createdAt: row.retrievedAt, metadata: { publicSource: { url: row.url, title: row.title, retrievedAt: row.retrievedAt, originalCharacters: row.content.length, importedCharacters: row.content.length } } }))
      const allDocuments = [...documents, ...publicDocuments]
      run.anchors = preparationAnchors(allDocuments); run.coverage = allDocuments.map((doc) => ({ documentId: doc.id, name: doc.name, sentCharacters: doc.content.length, totalCharacters: doc.content.length }))
      run.phase = 'generating'; run.message = '准备模型正在分析，完整模块通过校验后立即显示。'; await saveRun(run)
      const prompt = preparationWorkbenchPrompt(input.draft, options, run.anchors, run.coverage, run.search)
      const accept = (raw: unknown): void => {
        const id = (raw as { module?: PreparationModuleId })?.module
        try { const module = validatePreparationModule(raw, run.anchors, options.questionCount); run.modules[module.id] = module; run.timing.firstModuleMs ??= Date.now() - run.createdAt; run.updatedAt = Date.now() }
        catch (error) { if (id && id in PREPARATION_MODULES) run.modules[id] = { id, phase: 'failed', items: [], error: providerErrorMessage(error, {}, '模块校验失败。'), updatedAt: Date.now() } }
      }
      let transportError: unknown
      try { await receivePreparation(provider, options, prompt, run, controller.signal, accept) } catch (error) { transportError = error; run.errors.push(providerErrorMessage(error, {}, '准备请求失败。')) }
      const missing = (): PreparationModuleId[] => (Object.keys(PREPARATION_MODULES) as PreparationModuleId[]).filter((id) => run.modules[id]?.phase !== 'ready')
      if (missing().length && !controller.signal.aborted && (!transportError || /格式|模块|JSON|截断/iu.test(String(transportError)))) {
        run.phase = 'repairing'; run.message = `正在用原模型修复${missing().map((id) => PREPARATION_MODULES[id]).join('、')}；最多自动修复一次。`; await saveRun(run)
        const repairPrompt = `${prompt}\n\n仅修复以下失败或缺失模块，不重复其他模块：${missing().join('、')}。错误：${JSON.stringify(missing().map((id) => run.modules[id]?.error ?? '未返回'))}。严格使用已有片段编号。`
        try { await receivePreparation(provider, options, repairPrompt, run, controller.signal, accept) } catch (error) { run.errors.push(providerErrorMessage(error, {}, '模块修复失败。')) }
      }
      if (controller.signal.aborted) throw controller.signal.reason
      const failed = missing(), searchFailed = ['failed', 'unreadable'].includes(run.search.phase)
      run.phase = !failed.length && !searchFailed ? 'complete' : Object.values(run.modules).some((row) => row?.phase === 'ready') ? 'partial' : 'failed'
      run.message = run.phase === 'complete' ? '准备完成。可查看预测依据、试答，并带入正式面试。' : `准备未完整通过。${searchFailed ? '搜索尚未成功，可单独重试或补充材料。' : ''}${failed.length ? `待处理：${failed.map((id) => PREPARATION_MODULES[id]).join('、')}。` : ''}有效模块已保留，不计为完整成功。`
    } catch (error) { run.phase = controller.signal.aborted ? 'cancelled' : 'failed'; run.message = providerErrorMessage(error, {}, '准备失败；原有效资料保留。'); run.errors.push(run.message) }
    finally { clearTimeout(timeout); run.timing.completeMs = Date.now() - run.createdAt; await saveRun(run); active.delete(run.id) }
    return { ...run, phase: run.phase === 'complete' ? 'ready' : run.phase === 'cancelled' ? 'cancelled' : 'failed' }
  }, run.id, input.draft.id).then(() => undefined).catch(async (error) => { run.phase = 'failed'; run.message = providerErrorMessage(error, {}, '准备记录保存失败。'); active.delete(run.id); await saveRun(run) })
  return structuredClone(run)
}
export async function preparationWorkbenchStatus(id: string): Promise<PreparationRun | undefined> { return structuredClone(active.get(id)?.run ?? (await loadPreparationWorkbench()).runs.find((row) => row.id === id)) }
export function cancelPreparationWorkbench(id: string): void { active.get(id)?.controller.abort(new Error('准备已取消。有效模块和原资料保留。')) }

export async function retryPreparationSearch(id: string): Promise<PreparationRun> {
  const run = await preparationWorkbenchStatus(id); if (!run || active.has(id)) throw new Error('请等待当前准备结束后重试搜索。')
  const controller = new AbortController()
  const search = await runAiOperation('preparation', () => searchPreparationCompany(run.draft, run.options.searchProviderId, controller.signal), `search-${randomUUID()}`, run.draft.id)
  run.search = search
  // Keep existing useful analysis visible. New web evidence is adopted only
  // after the user regenerates analysis, never silently relabel old citations.
  run.phase = 'partial'; run.message = search.phase === 'ready' || search.phase === 'empty' ? '搜索已更新。已有分析保留；点击重新准备，将新来源用于预测。' : search.message
  run.stale = true; await saveRun(run); return run
}

export async function changePreparationQuestion(input: PreparationQuestionChange): Promise<PreparationRun> {
  const run = await preparationWorkbenchStatus(input.runId); if (!run || active.has(run.id)) throw new Error('请等待本场准备完成后换题。')
  const original = run.modules.questions?.questions?.find((row) => row.id === input.questionId); if (!original) throw new Error('原题目已不存在，请刷新。')
  const state = await loadState(), provider = providerForModel(state, 'preparation', run.model)
  return runAiOperation('questions', async () => {
    const draftRun = structuredClone(run), controller = new AbortController(), timer = setTimeout(() => controller.abort(), 180000)
    let changed: ReturnType<typeof validatePreparationModule> | undefined
    try {
      const basis = run.anchors.filter((row) => original.sourceIds.includes(row.id))
      const prompt = preparationWorkbenchPrompt(run.draft, { ...run.options, questionCount: 1 }, basis, run.coverage, run.search) + `\n只返回questions模块且只生成1题，其他模块不返回。必须保留原题能力维度和全部依据编号：${JSON.stringify(original)}。改变具体提问任务或场景，不只是替换词语。不得重复这些题目：${JSON.stringify(run.modules.questions?.questions?.map((row) => row.question))}`
      await receivePreparation(provider, run.options, prompt, draftRun, controller.signal, (raw) => { const module = validatePreparationModule(raw, basis, 1); if (module.id === 'questions') changed = module })
      const replacement = changed?.questions?.[0]
      if (!replacement || replacement.dimension !== original.dimension || [...replacement.sourceIds].sort().join('|') !== [...original.sourceIds].sort().join('|') || run.modules.questions?.questions?.some((row) => row.question.replace(/[\s\p{P}]/gu, '') === replacement.question.replace(/[\s\p{P}]/gu, ''))) throw new Error('新题未保留原依据、能力维度或仍与已有题重复，原题保留。')
      replacement.id = original.id
      run.modules.questions!.questions = run.modules.questions!.questions!.map((row) => row.id === original.id ? replacement : row)
      run.modules.questions!.items = run.modules.questions!.questions!
      run.requests = draftRun.requests; run.calls = draftRun.calls; await saveRun(run); return run
    } finally { clearTimeout(timer) }
  }, `replace-${randomUUID()}`, run.draft.id)
}

export async function hydrateWorkbenchPreparation(request: GenerateAnswerRequest, state: PersistedState): Promise<GenerateAnswerRequest> {
  if (!request.preparationRef?.id.startsWith('prepare-')) return request
  const run = await preparationWorkbenchStatus(request.preparationRef.id)
  if (!run || run.stale || !['complete', 'partial'].includes(run.phase)) return { ...request, resolvedPreparation: undefined }
  try {
    const workspace = await loadPreparationWorkbench()
    const latestDraft = workspace.drafts.find((row) => row.id === run.draft.id)
    if (JSON.stringify(latestDraft) !== JSON.stringify(run.draft) || JSON.stringify(workspace.options) !== JSON.stringify(run.options) || (request.role.trim() && request.role.trim() !== run.draft.role.trim())) return { ...request, resolvedPreparation: undefined }
    const documents = documentsFor(run.draft, state)
    const required = [run.draft.primaryResumeId, run.draft.jobDescriptionId]
    if (required.some((id) => !request.preparationRef!.documentIds.includes(id)) || request.candidateContext?.sourceDocumentIds.some((id) => id !== run.draft.primaryResumeId)) return { ...request, resolvedPreparation: undefined }
    if (preparationInputSignature(run.draft, documents, run.options, run.model) !== run.signature) return { ...request, resolvedPreparation: undefined }
    return { ...request, resolvedPreparation: { id: run.id, content: preparationRunContext(run) } }
  } catch { return { ...request, resolvedPreparation: undefined } }
}
