import { app } from 'electron'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { providerForModel } from '../../shared/modelCatalog'
import { materialAnalysisPrompt, materialAnswerContext, materialChunks, parseMaterialAnalysis, type MaterialPreparationInput, type MaterialPreparationPlan, type MaterialPreparationStatus } from '../../shared/materialPreparation'
import type { GenerateAnswerRequest, KnowledgeDocument, PersistedState } from '../../shared/types'
import { loadState, getSecret } from './storage'
import { DurableJsonStore } from './durableJsonStore'
import { requestStructuredModel } from './structuredModel'
import { runAiOperation, updateAiTaskProgress } from './aiTasks'
import { providerErrorMessage } from '../../shared/providerPrivacy'

const statuses = new Map<string, MaterialPreparationStatus>()
const jobs = new Map<string, Promise<MaterialPreparationStatus>>()
const controllers = new Map<string, AbortController>()
const cancelled = new Set<string>()
let writes: Promise<unknown> = Promise.resolve()
const repository = () => new DurableJsonStore<MaterialPreparationPlan[]>({ filePath: path.join(app.getPath('userData'), 'material-preparations.json'), backupDirectory: path.join(app.getPath('userData'), 'material-preparation-backups'), backupPrefix: 'materials', normalize: (raw) => {
  if (!Array.isArray(raw)) throw new Error('材料准备缓存格式无效。')
  return { value: raw as MaterialPreparationPlan[], schemaVersion: 1, sourceVersion: 1, migrated: false }
}, serialize: (value) => JSON.stringify(value) })
function context(input: MaterialPreparationInput, state: PersistedState) {
  if (!input.requestId || input.requestId.length > 160 || !Array.isArray(input.documentIds) || input.documentIds.length > 30) throw new Error('材料准备参数无效。')
  const ids = [...new Set(input.documentIds)].sort()
  const documents = ids.map((id) => state.documents.find((item) => item.id === id))
  if (documents.some((item) => !item || ['resume', 'job-description'].includes(item.type))) throw new Error('补充材料已不存在，或包含简历/JD；请重新选择。')
  const jd = state.documents.find((item) => item.id === input.jobDescriptionId && item.type === 'job-description')
  if (!jd) throw new Error('请先选择本场 JD。材料准备失败不影响已校验的面试绑定。')
  const provider = providerForModel(state, 'materials')
  const valid = documents as KnowledgeDocument[]
  const role = input.role.trim() || jd.metadata?.jobDescription?.jobTitle || '未命名岗位'
  const cacheKey = createHash('sha256').update(JSON.stringify({ documents: valid.map((item) => [item.id, item.content]), jd: [jd.id, jd.content], role, model: [provider.id, provider.model, provider.endpoint, provider.temperature, provider.maxOutputTokens], rules: 'materials-v1' })).digest('hex')
  return { documents: valid, jd, provider, cacheKey }
}
export async function materialPreparationStatus(input: MaterialPreparationInput): Promise<MaterialPreparationStatus> {
  const old = statuses.get(input.requestId)
  if (old && ['preparing', 'failed', 'cancelled'].includes(old.phase)) return old
  const state = await loadState(), current = context(input, state)
  const cached = (await repository().load())?.value.find((item) => item.cacheKey === current.cacheKey)
  if (cached) return { requestId: input.requestId, phase: 'ready', completedChunks: cached.completedChunks, totalChunks: cached.totalChunks, plan: cached, cacheHit: true, message: `已准备 ${cached.completedChunks}/${cached.totalChunks} 块，缓存与当前材料、JD、模型一致。` }
  return { requestId: input.requestId, phase: old?.plan ? 'stale' : 'idle', completedChunks: 0, totalChunks: materialChunks(current.documents).length, message: old?.plan ? '材料、JD 或模型已改变，旧准备已过期；原文仍可检索，请重新准备。' : '尚未进行本次材料分析；可先开始面试，原文仍可检索。' }
}
export function cancelMaterialPreparation(id: string): void { if (jobs.has(id) || controllers.has(id)) cancelled.add(id); controllers.get(id)?.abort() }
export async function clearMaterialPreparations(): Promise<void> {
  for (const id of jobs.keys()) cancelMaterialPreparation(id)
  await Promise.allSettled([...jobs.values()]); await writes
  statuses.clear(); cancelled.clear()
  const store = repository(); await store.save([], true); await store.clearBackups()
}
export function startMaterialPreparation(input: MaterialPreparationInput): Promise<MaterialPreparationStatus> {
  const existing = jobs.get(input.requestId)
  if (existing) return existing
  cancelled.delete(input.requestId)
  statuses.set(input.requestId, { requestId: input.requestId, phase: 'preparing', completedChunks: 0, totalChunks: 0, message: '正在检查已应用材料、模型与缓存；尚未发送模型请求。' })
  const job = runAiOperation('materials', async () => {
    const controller = new AbortController(); controllers.set(input.requestId, controller)
    if (cancelled.has(input.requestId)) controller.abort()
    let key = '', endpoint = ''
    const update = (status: MaterialPreparationStatus) => { statuses.set(input.requestId, status); return status }
    let completedChunks = 0, totalChunks = 0
    try {
      const state = await loadState(), current = context(input, state)
      const chunks = materialChunks(current.documents); totalChunks = chunks.length
      if (!chunks.length || chunks.length > 80 || current.jd.content.length > 24_000) throw new Error('材料为空、超过 80 块或 JD 超过 24000 字符；请缩小范围。未截断并冒称全部读完。')
      if (!input.force) {
        const cached = (await repository().load())?.value.find((item) => item.cacheKey === current.cacheKey)
        controller.signal.throwIfAborted()
        if (cached) return update({ requestId: input.requestId, phase: 'ready', completedChunks: cached.completedChunks, totalChunks: cached.totalChunks, plan: cached, cacheHit: true, message: '材料已应用，复用与当前材料、JD 和模型一致的准备结果；本次未新调用 AI。' })
      }
      endpoint = current.provider.endpoint
      key = current.provider.kind === 'mock' ? '' : await getSecret(current.provider.id)
      if (current.provider.kind !== 'mock' && !key) throw new Error('材料准备模型缺少可用密钥；原文仍可检索，面试不受阻止。')
      const analyses: MaterialPreparationPlan['analyses'] = [], requests: MaterialPreparationPlan['requests'] = []
      for (const chunk of chunks) {
        controller.signal.throwIfAborted()
        update({ requestId: input.requestId, phase: 'preparing', completedChunks, totalChunks, message: `正在分析 ${chunk.documentName}，已完成 ${completedChunks}/${totalChunks} 块；等待模型不显示虚构百分比。` })
        updateAiTaskProgress(completedChunks, totalChunks)
        const raw = current.provider.kind === 'mock' ? JSON.stringify({ summary: '演示模式仅摘录本块参考原文，未调用云端分析。', directions: ['结合 JD 核对可能的面试方向'], uncertainties: ['材料不自动代表本人经历，需本人核实。'], quote: chunk.text.slice(0, 200), kind: 'other' }) : await requestStructuredModel(current.provider, key, materialAnalysisPrompt(chunk, current.jd.content, input.role), '补充材料准备', 1800, { signal: controller.signal, onPrepared: (trace) => requests.push(trace.providerRequest) })
        analyses.push(parseMaterialAnalysis(raw, chunk)); completedChunks++
        updateAiTaskProgress(completedChunks, totalChunks)
      }
      if (context(input, await loadState()).cacheKey !== current.cacheKey) throw new Error('材料、JD 或模型已改变，迟到结果未采用；请重新准备。')
      controller.signal.throwIfAborted()
      const plan: MaterialPreparationPlan = { id: randomUUID(), cacheKey: current.cacheKey, createdAt: Date.now(), model: { providerId: current.provider.id, modelId: current.provider.model }, documentIds: current.documents.map((item) => item.id), jobDescriptionId: current.jd.id, completedChunks, totalChunks, analyses, requests, localOnly: current.provider.kind === 'mock' }
      const write = writes.then(async () => { controller.signal.throwIfAborted(); const store = repository(); const old = (await store.load())?.value ?? []; await store.save([plan, ...old.filter((item) => item.cacheKey !== plan.cacheKey)].slice(0, 30)) })
      writes = write.catch(() => undefined); await write
      return update({ requestId: input.requestId, phase: 'ready', completedChunks, totalChunks, plan, message: `${plan.localOnly ? '本地演示' : '分析'}完成，覆盖 ${completedChunks}/${totalChunks} 块；下一次回答可采用，新增内容仍非个人事实。` })
    } catch (error) { return update({ requestId: input.requestId, phase: controller.signal.aborted ? 'cancelled' : 'failed', completedChunks, totalChunks, message: providerErrorMessage(error, { apiKey: key, endpoint }, '材料准备失败；原文可检索，仍可开始面试。') }) }
    finally { controllers.delete(input.requestId); cancelled.delete(input.requestId) }
  }, input.requestId).finally(() => jobs.delete(input.requestId))
  jobs.set(input.requestId, job); return job
}
export async function hydrateMaterialContext(request: GenerateAnswerRequest, state: PersistedState): Promise<GenerateAnswerRequest> {
  const clean = { ...request, resolvedMaterials: undefined }
  if (!request.materialContext?.documentIds.length) return clean
  const documents = state.documents.filter((item) => request.materialContext!.documentIds.includes(item.id) && !['resume', 'job-description'].includes(item.type))
  let plan: MaterialPreparationPlan | undefined
  try {
    const input = { requestId: request.requestId, documentIds: documents.map((item) => item.id), jobDescriptionId: request.materialContext.jobDescriptionId, role: request.role }
    const current = context(input, state)
    plan = (await repository().load())?.value.find((item) => (!request.materialContext!.preparationId || item.id === request.materialContext!.preparationId) && item.cacheKey === current.cacheKey)
  } catch { /* Raw retrieval remains available even if analysis/model is unavailable. */ }
  const contextText = materialAnswerContext(request.question, documents, plan, request.practiceReference ? { maxChunks: 2, excerptCharacters: 450 } : undefined)
  return { ...clean, resolvedMaterials: { content: contextText.content }, evidence: [...request.evidence.filter((item) => !documents.some((document) => document.id === item.documentId)), ...contextText.evidence] }
}
