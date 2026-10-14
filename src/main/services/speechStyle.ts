import { app } from 'electron'
import path from 'node:path'
import { readdir, rm, stat } from 'node:fs/promises'
import { DurableJsonStore } from './durableJsonStore'
import { resolvePromptSource } from '../../shared/promptAssembler'
import { createSpeechStyleWorkspace, validateSpeechStyleWorkspace, addSpeechSample, setSpeechSampleIncluded, activateSpeechStyleVersion, ingestSpeechSessions, learnSpeechStyle, speechStyleContext, speechVersionUsable, copiedAiExpression } from '../../shared/speechStyle'
import { loadState } from './storage'
import { previewSpeechHistory, importSpeechHistory, type SpeechHistoryImportInput, type SpeechHistoryItem } from '../../shared/speechHistory'
import type { SpeechSampleInput, SpeechStyleWorkspace } from '../../shared/speechStyle'
import type { GenerateAnswerRequest, PersistedState, PromptWorkspace } from '../../shared/types'
import { fingerprintContent } from '../../shared/documentIdentity'
import { randomUUID } from 'node:crypto'
import { containsCredentialText } from '../../shared/sourceQuality'
import { parseSpeechAnalysis, type SpeechAnalysisSnapshot, type SpeechAnalysisContent } from '../../shared/speechAnalysis'

let filePath = ''
let store: DurableJsonStore<SpeechStyleWorkspace> | undefined
let cachedWorkspace: SpeechStyleWorkspace | undefined
let cachedStamp = ''
let cachedFailure: unknown
let queue: Promise<void> = Promise.resolve()
const listeners = new Set<(workspace: SpeechStyleWorkspace) => void>()
let maintenance = 0
export async function withSpeechStyleMaintenance<T>(run: () => Promise<T>): Promise<T> { maintenance += 1; try { await queue; return await run() } finally { maintenance -= 1 } }
function repository(): DurableJsonStore<SpeechStyleWorkspace> {
  const next = path.join(app.getPath('userData'), 'speech-style.json')
  if (!store || filePath !== next) {
    filePath = next
    cachedWorkspace = undefined; cachedStamp = ''; cachedFailure = undefined
    store = new DurableJsonStore({ filePath: next, backupDirectory: path.join(app.getPath('userData'), 'speech-style-backups'), backupPrefix: 'speech-style', normalize: (raw) => {
      validateSpeechStyleWorkspace(raw)
      return { value: raw, schemaVersion: 1, sourceVersion: 1, migrated: false }
    }, serialize: (value) => JSON.stringify(value) })
  }
  return store
}
async function stamp(): Promise<string> {
  try { const info = await stat(filePath, { bigint: true }); return `${info.mtimeNs}:${info.size}` }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing'; throw error }
}
async function read(): Promise<SpeechStyleWorkspace> {
  const target = repository(), current = await stamp()
  if (current === cachedStamp) { if (cachedFailure) throw cachedFailure; if (cachedWorkspace) return cachedWorkspace }
  try {
    const value = (await target.load())?.value ?? createSpeechStyleWorkspace()
    cachedStamp = current; cachedWorkspace = value; cachedFailure = undefined
    return value
  } catch (error) { cachedStamp = current; cachedWorkspace = undefined; cachedFailure = error; throw error }
}
async function updateCache(workspace: SpeechStyleWorkspace): Promise<void> { cachedStamp = await stamp(); cachedWorkspace = workspace; cachedFailure = undefined }
export async function loadSpeechStyle(): Promise<SpeechStyleWorkspace> { await queue; return read() }
function publish(workspace: SpeechStyleWorkspace): void { for (const listener of listeners) { try { listener(workspace) } catch { /* UI listeners cannot invalidate durable state. */ } } }
export function onSpeechStyleSaved(listener: (workspace: SpeechStyleWorkspace) => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } }
async function mutate(operation: (workspace: SpeechStyleWorkspace) => SpeechStyleWorkspace): Promise<SpeechStyleWorkspace> {
  const task = queue.then(async () => {
    const current = await read(), next = operation(current)
    if (next === current) return current
    next.updatedAt = Math.max(Date.now(), next.updatedAt, current.updatedAt + 1)
    validateSpeechStyleWorkspace(next)
    await repository().save(next)
    await updateCache(next)
    publish(next)
    return next
  })
  queue = task.then(() => undefined, () => undefined)
  return task
}
export function configureSpeechStyle(patch: Partial<Pick<SpeechStyleWorkspace, 'mode' | 'autoLearn' | 'deliveryMode' | 'analysisPrompt'>>): Promise<SpeechStyleWorkspace> {
  if (!patch || Object.keys(patch).some((key) => !['mode', 'autoLearn', 'deliveryMode', 'analysisPrompt'].includes(key))) return Promise.reject(new Error('个人表达设置字段无效。'))
  if (patch.mode !== undefined && !['natural', 'personal'].includes(patch.mode) || patch.autoLearn !== undefined && typeof patch.autoLearn !== 'boolean' || patch.deliveryMode !== undefined && !['read-aloud', 'natural'].includes(patch.deliveryMode)) return Promise.reject(new Error('个人表达设置值无效。'))
  if (patch.analysisPrompt !== undefined && (typeof patch.analysisPrompt !== 'string' || patch.analysisPrompt.length > 4000 || containsCredentialText(patch.analysisPrompt))) return Promise.reject(new Error('分析规则不能超过 4000 字或含凭据。'))
  return mutate((current) => ({ ...current, ...patch, learningEnabledAt: patch.autoLearn === true && !current.autoLearn ? Date.now() : current.learningEnabledAt, updatedAt: Date.now(), notice: patch.autoLearn !== undefined ? patch.autoLearn ? '自动学习已开启；仅纳入此后开始的会话，不追溯学习旧面试。' : '自动学习已关闭；已有样本与版本保留，不再新增会话样本。' : '表达设置已保存；仅影响下一次回答或下一场样本分类。' }))
}
export async function saveSpeechSample(input: SpeechSampleInput): Promise<SpeechStyleWorkspace> {
  if (input?.mode !== 'read-aloud') {
    const state = await loadState()
    const answers = state.sessions.flatMap((session) => [...(session.styleExcludedAiDrafts ?? []), ...session.answers.flatMap((answer) => [answer.answer, answer.outline, ...(answer.comparisons ?? []).map((comparison) => comparison.answer)])])
    if (typeof input?.text === 'string' && copiedAiExpression(input.text, answers)) throw new Error('样本与已保存AI稿件高度相近。请实质改写后再添加，或选择朗读类型，不学为原创措辞。')
  }
  return mutate((workspace) => addSpeechSample(workspace, input))
}
export function includeSpeechSample(id: string, included: boolean): Promise<SpeechStyleWorkspace> {
  if (typeof included !== 'boolean') return Promise.reject(new Error('样本选择无效。'))
  return mutate((workspace) => setSpeechSampleIncluded(workspace, id, included))
}
export function relearnSpeechStyle(): Promise<SpeechStyleWorkspace> { return mutate((workspace) => learnSpeechStyle(workspace)) }
export async function previewHistorySpeech(sessionIds: string[]): Promise<SpeechHistoryItem[]> {
  const [state, workspace] = await Promise.all([loadState(), loadSpeechStyle()])
  return previewSpeechHistory(state.sessions, workspace, sessionIds)
}
export async function importHistorySpeech(input: SpeechHistoryImportInput): Promise<SpeechStyleWorkspace> {
  const state = await loadState()
  return mutate((workspace) => importSpeechHistory(workspace, state.sessions, input))
}
export function commitSpeechAnalysis(versionId: string, analysis: SpeechAnalysisSnapshot, signal?: AbortSignal): Promise<SpeechStyleWorkspace> {
  return mutate((workspace) => {
    if (signal?.aborted) throw new Error('表达分析已取消，结果未保存。')
    const base = workspace.versions.find((version) => version.id === versionId)
    if (!base || !speechVersionUsable(workspace, base)) throw new Error('样本或表达版本已变化，分析结果未采用。')
    for (const ref of analysis.sampleRefs) if (!base.samples.some((sample) => sample.id === ref.id && sample.contentHash === ref.contentHash) || !workspace.samples.some((sample) => sample.id === ref.id && sample.contentHash === ref.contentHash && sample.included)) throw new Error('分析样本已改变或排除，请重新预览。')
    const content = parseSpeechAnalysis(JSON.stringify(analysis), analysis.sampleRefs.map((ref) => ref.id))
    const signature = fingerprintContent(JSON.stringify({ refs: base.samples, analysis: { ...analysis, ...content } }))
    if (workspace.versions.some((version) => version.signature === signature)) return workspace
    const next = structuredClone(workspace)
    const version = { ...structuredClone(base), id: `speech-version-${randomUUID()}`, version: Math.max(0, ...workspace.versions.map((item) => item.version)) + 1, signature, createdAt: Date.now(), notes: 'AI 表达分析候选版本；需本人查看并采用', analysis: { ...analysis, ...content } }
    next.versions.push(version)
    next.notice = `表达分析 V${version.version} 已保存，尚未采用；请在风格版本查看依据并决定是否使用。`
    return next
  })
}
export async function editSpeechAnalysis(versionId: string, content: SpeechAnalysisContent): Promise<SpeechStyleWorkspace> {
  const workspace = await loadSpeechStyle()
  const base = workspace.versions.find((version) => version.id === versionId)
  if (!base?.analysis) throw new Error('此版本没有可编辑的表达分析。')
  return commitSpeechAnalysis(versionId, { ...base.analysis, ...parseSpeechAnalysis(JSON.stringify(content), base.analysis.sampleRefs.map((ref) => ref.id)), editedByUser: true })
}
export function useSpeechStyleVersion(id: string): Promise<SpeechStyleWorkspace> { return mutate((workspace) => ({ ...activateSpeechStyleVersion(workspace, id), mode: 'personal' })) }
export function learnSpeechFromState(state: PersistedState): Promise<SpeechStyleWorkspace | undefined> {
  if (maintenance) return Promise.resolve(undefined)
  if (!state.sessions.some((session) => session.endedAt && session.styleLearningEnabledAtStart)) return Promise.resolve(undefined)
  return mutate((workspace) => ingestSpeechSessions(workspace, state.sessions))
}

export async function replaceSpeechStyle(workspace: SpeechStyleWorkspace): Promise<void> {
  validateSpeechStyleWorkspace(workspace)
  const task = queue.then(async () => { const copy = structuredClone(workspace); await repository().save(copy, true); await updateCache(copy); publish(copy) })
  queue = task.then(() => undefined, () => undefined)
  await task
}
/** Explicit clearing only; preserve resumes, sessions, prompts, keys and ASR. */
export async function clearSpeechStyle(): Promise<SpeechStyleWorkspace> {
  const result = createSpeechStyleWorkspace()
  const task = queue.then(async () => {
    await repository().save(result, true)
    await updateCache(result)
    await repository().clearBackups()
    const directory = app.getPath('userData')
    for (const name of await readdir(directory)) {
      if (/^speech-style\.json\.corrupt-[a-z0-9.-]+\.json$/iu.test(name)) await rm(path.join(directory, name), { force: true })
    }
    publish(result)
  })
  queue = task.then(() => undefined, () => undefined)
  await task
  return result
}

export async function hydrateSpeakingStyle(request: GenerateAnswerRequest, workspace: PromptWorkspace, source: 'published' | 'draft' = 'published'): Promise<GenerateAnswerRequest> {
  const clean = { ...request, resolvedSpeakingStyle: undefined }
  const resolved = resolvePromptSource(workspace, request, source)
  if (!resolved.snapshot.naturalAnswer) return clean
  const mode = request.speakingStyleMode ?? resolved.snapshot.naturalAnswer.styleMode
  if (mode !== 'personal') return clean
  if (request.language !== 'zh') return { ...clean, resolvedSpeakingStyle: { available: false, content: '', notice: '当前风格统计来自中文本人样本；本轮使用通用自然外语，不机械套用中文语速和措辞。' } }
  try {
    const preferences = await loadSpeechStyle()
    const active = preferences.versions.find((version) => version.id === preferences.activeVersionId)
    if (!active || !speechVersionUsable(preferences, active)) return { ...clean, resolvedSpeakingStyle: { available: false, content: '', notice: '有效本人样本或可用版本不足，回退通用口语。' } }
    return { ...clean, resolvedSpeakingStyle: { versionId: active.id, available: true, content: speechStyleContext(active), notice: `采用本人表达V${active.version}；不学习经历事实。` } }
  } catch { return { ...clean, resolvedSpeakingStyle: { available: false, content: '', notice: '个人表达数据未能安全加载，回退通用口语；原数据未删除。' } } }
}
