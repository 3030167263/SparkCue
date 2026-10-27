import { app } from 'electron'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { AiTaskRecord } from '../../shared/aiTasks'
import type { ModelPurpose } from '../../shared/modelCatalog'
import { purposeModel } from '../../shared/modelCatalog'
import { redactProviderEndpoint, providerErrorMessage } from '../../shared/providerPrivacy'
import { redactCredentialText } from '../../shared/sourceQuality'
import { DurableJsonStore } from './durableJsonStore'
import { getSecret, loadState } from './storage'
import { evaluationLedgerForRequest, finishEvaluationCall, reserveEvaluationCall } from './evaluationBudget'
import { reservePreparationEvaluationRequest } from './preparationEvaluation'
import { reservePreparationPracticeQaCall } from './preparationPracticeBudget'

const context = new AsyncLocalStorage<AiTaskRecord>()
const transportObserver = new AsyncLocalStorage<(at: number) => void>()
export function observeAiTransport<T>(onSent: (at: number) => void, operation: () => Promise<T>): Promise<T> {
  return transportObserver.run(onSent, operation)
}
const live = new Map<string, AiTaskRecord>()
const listeners = new Set<(task: AiTaskRecord) => void>()
let writeQueue: Promise<unknown> = Promise.resolve()
export async function flushAiTaskWrites(): Promise<void> { await writeQueue }
let epoch = 0
const taskEpochs = new WeakMap<AiTaskRecord, number>()
const destinations: Record<ModelPurpose, string> = {
  'intent-review': '意图疑点候选，返回复盘后由本人确认保存',
  answer: '本场回答；正式记录由面试页面保存', preparation: '后台准备，下一次回答采用', 'preparation-change': '面试准备中的替换题目', 'preparation-grade': '逐题试答评分', capabilities: '能力卡片候选，待确认',
  'job-analysis': '岗位分析候选，待审核采用', questions: '新题目计划，待使用', simulation: '模拟复盘', practice: '练习复盘',
  'speech-style': '表达学习候选', 'prompt-test': '仅测试结果，不写正式面试', materials: '材料准备摘要，下一次回答采用', 'prompt-design': 'AI 规则候选，预览后明确采用'
}
function repo(): DurableJsonStore<AiTaskRecord[]> {
  return new DurableJsonStore({ filePath: path.join(app.getPath('userData'), 'ai-tasks.json'), backupDirectory: path.join(app.getPath('userData'), 'ai-task-backups'), backupPrefix: 'ai-tasks',
    normalize: (raw) => {
      if (!Array.isArray(raw)) throw new Error('AI 任务记录格式无效。')
      return { value: raw as AiTaskRecord[], schemaVersion: 1, sourceVersion: 1, migrated: false }
    }, serialize: (value) => JSON.stringify(value) })
}
function notify(task: AiTaskRecord): void {
  if (taskEpochs.get(task) !== epoch) return
  task.updatedAt = Date.now()
  live.set(task.id, task)
  for (const listener of listeners) { try { listener(structuredClone(task)) } catch { /* Closing views must not fail a business operation. */ } }
}
export function onAiTaskUpdated(listener: (task: AiTaskRecord) => void): () => void { listeners.add(listener); return () => listeners.delete(listener) }
export async function listAiTasks(): Promise<AiTaskRecord[]> {
  const records = (await repo().load())?.value ?? []
  const all = new Map(records.map((item) => [item.id, item]))
  for (const task of live.values()) all.set(task.id, task)
  return [...all.values()].sort((a, b) => b.startedAt - a.startedAt).slice(0, 100).map((task) => !task.finishedAt && !live.has(task.id)
    ? { ...task, phase: 'cancelled', finishedAt: task.updatedAt, message: '应用退出前未完成；未冒称成功，原结果保留。' } : task)
}
async function persist(task: AiTaskRecord): Promise<void> {
  const generation = taskEpochs.get(task)
  const root = app.getPath('userData')
  const copy = structuredClone(task)
  const write = writeQueue.then(async () => {
    if (app.getPath('userData') !== root || generation !== epoch) return
    const store = repo()
    const rows = (await store.load())?.value ?? []
    await store.save([copy, ...rows.filter((row) => row.id !== copy.id)].slice(0, 100))
  })
  writeQueue = write.catch(() => undefined)
  await write
}

/** Uses the actual fetch boundary; previews and local/cache work never call it. */
export async function aiFetch(input: string, init: RequestInit): Promise<Response> {
  const task = context.getStore()
  init.signal?.throwIfAborted()
  await reservePreparationEvaluationRequest(input)
  await reservePreparationPracticeQaCall(input)
  const ledgerPath = evaluationLedgerForRequest(input)
  const receipt = ledgerPath ? await reserveEvaluationCall(ledgerPath, task?.purpose) : undefined
  const transmit = async (): Promise<Response> => {
    let status: number | undefined
    try {
      init.signal?.throwIfAborted()
      transportObserver.getStore()?.(Date.now())
      const response = await fetch(input, { ...init, redirect: 'error' })
      status = response.status
      return response
    } finally {
      if (receipt) {
        try { await finishEvaluationCall(receipt, status) }
        catch { console.error('验收调用结果落盘失败；发送前预留次数仍保留，禁止重置账本。') }
      }
    }
  }
  if (!task) return transmit()
  let body: unknown = {}
  try { body = JSON.parse(String(init.body ?? '{}')) } catch { body = { note: '非 JSON 请求体未记录' } }
  // Remove exact transport secrets too: API keys need not use an sk-* prefix.
  const headers = new Headers(init.headers)
  const secrets = [headers.get('authorization')?.replace(/^Bearer\s+/iu, ''), headers.get('x-api-key'), headers.get('x-goog-api-key')].filter((item): item is string => Boolean(item))
  const sanitize = (value: unknown): unknown => {
    if (typeof value === 'string') return redactCredentialText(secrets.reduce((text, key) => text.split(key).join('[REDACTED]'), value))
    if (Array.isArray(value)) return value.map(sanitize)
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, /authorization|api[_-]?key|password|secret|token$/iu.test(key) && !/max.*token/iu.test(key) ? '[REDACTED]' : sanitize(item)]))
    return value
  }
  const safeBody = sanitize(body)
  const request = { at: Date.now(), endpoint: redactProviderEndpoint(input), body: JSON.stringify(safeBody).length > 120_000 ? { note: '请求超过 120000 字符，任务列表未保存正文；请查看该功能的完整 Trace。' } : safeBody, respondedAt: undefined as number | undefined, status: undefined as number | undefined }
  task.requests.push(request); task.actualCalls += 1; task.sentAt ??= request.at
  if (body && typeof body === 'object' && typeof (body as { model?: unknown }).model === 'string') task.model = (body as { model: string }).model
  task.phase = 'sent'; task.message = '已提交网络传输，等待响应；不代表服务端已经接受。'; notify(task)
  const response = await transmit()
  request.respondedAt = Date.now(); request.status = response.status; task.respondedAt = request.respondedAt
  task.phase = 'receiving'; task.message = `已收到 HTTP ${response.status}，正在接收并核验内容；尚不代表业务成功。`; notify(task)
  return response
}

export function markAiTaskFailure(message: string, cancelled = false): void {
  const task = context.getStore()
  if (task) { task.phase = cancelled ? 'cancelled' : 'failed'; task.message = redactCredentialText(message); notify(task) }
}
export function setAiTaskModel(providerId: string, model: string): void {
  const task = context.getStore()
  if (task) { task.providerId = providerId; task.model = model; notify(task) }
}
export function updateAiTaskProgress(completed: number, total: number): void {
  const task = context.getStore()
  if (task) { task.completedChunks = completed; task.totalChunks = total; notify(task) }
}

export async function runAiOperation<T>(purpose: ModelPurpose, operation: () => Promise<T>, id: string = randomUUID(), scopeId?: string): Promise<T> {
  const state = await loadState()
  const ref = purposeModel(state, purpose)
  const task: AiTaskRecord = { id, purpose, scopeId, providerId: ref.providerId, model: ref.modelId, phase: 'preparing', startedAt: Date.now(), updatedAt: Date.now(), cacheHit: false, actualCalls: 0, requests: [], destination: destinations[purpose], message: '准备资料；尚未提交模型请求。' }
  taskEpochs.set(task, epoch)
  notify(task)
  return context.run(task, async () => {
    try {
      const result = await operation()
      const detail = result && typeof result === 'object' ? result as Record<string, unknown> : {}
      if (purpose === 'prompt-design' && detail.result) task.result = JSON.parse(redactCredentialText(JSON.stringify(detail)))
      if (purpose === 'job-analysis' && Array.isArray(detail.capabilities)) task.result = JSON.parse(redactCredentialText(JSON.stringify({ capabilities: detail.capabilities })))
      // Preparation failures contain bounded, redacted diagnostics, not a raw
      // model response. Keep them so returning to the page does not auto-call AI.
      if (purpose === 'preparation' && detail.phase === 'failed') task.result = structuredClone({ requestId: detail.requestId, phase: 'failed', message: detail.message, failure: detail.failure })
      task.cacheHit = detail.fromCache === true || detail.cacheHit === true
      if (detail.phase === 'failed') { task.phase = 'failed'; task.message = typeof detail.message === 'string' ? redactCredentialText(detail.message) : '结果核验失败，原结果保留。' }
      else if (detail.cancelled || detail.phase === 'cancelled') { task.phase = 'cancelled'; task.message = '任务已取消；原有效结果保留。' }
      else if (detail.usedModel === false && task.actualCalls > 0) { task.phase = 'failed'; task.message = '已收到模型响应，但没有通过核验的 AI 结果；原结果及本地候选保留，请查看该功能的核验说明。' }
      else if (!['failed', 'cancelled'].includes(task.phase)) {
        task.phase = 'validating'; notify(task)
        task.phase = 'complete'; task.message = task.cacheHit ? '复用已有结果，本次没有新模型调用。' : task.actualCalls ? `处理完成 · ${task.destination}` : `本地处理完成，没有云端调用 · ${task.destination}`
      }
      return result
    } catch (error) {
      task.phase = /取消|cancel|abort/iu.test(error instanceof Error ? error.message : '') ? 'cancelled' : 'failed'
      task.message = providerErrorMessage(error, { apiKey: await getSecret(ref.providerId) }, '任务失败，原有效结果保留。')
      throw error
    } finally {
      task.finishedAt = Date.now(); notify(task)
      // Telemetry persistence must not turn a successful user operation into a failure.
      try { await persist(task) } catch { task.message += '（任务记录保存失败，请检查本地存储；业务结果不因此清除。）'; notify(task) }
      if (live.size > 100) for (const [key, row] of live) if (row.finishedAt) { live.delete(key); break }
    }
  })
}

/** Called only by the user's explicit delete-all operation. In-flight receipts
 * are retired so late completions cannot recreate deleted personal context. */
export async function clearAiTasks(): Promise<void> {
  epoch += 1; live.clear()
  await writeQueue
  const store = repo(); await store.save([], true); await store.clearBackups()
}
