import type { NaturalAnswerConfiguration } from '../../shared/types'
import { app } from 'electron'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import {
  createPromptWorkspaceFromState,
  sanitizePromptWorkspace,
  upgradePromptWorkspaceDefaults,
  validatePromptWorkspace
} from '../../shared/promptWorkspace'
import type { AppSettings, PromptSchemeSnapshot, PromptWorkspace } from '../../shared/types'
import { currentPromptConfiguration, effectivePromptSnapshot, migratePromptConfiguration, revisePromptConfiguration } from '../../shared/promptConfiguration'
import { loadState, saveState } from './storage'
import { containsCredentialText } from '../../shared/sourceQuality'
import { upgradeIntentConfiguration } from '../../shared/intentConfigurationUpgrade'
import { upgradePreparationBudget } from '../../shared/preparationBudgetUpgrade'
import { atomicRenameWithRetry } from './atomicRename'

const promptWorkspacePath = (): string => path.join(app.getPath('userData'), 'prompt-workspace.json')
let promptWriteQueue: Promise<void> = Promise.resolve()
export async function flushPromptWrites(): Promise<void> { await promptWriteQueue }

async function ensureUserData(): Promise<void> {
  await mkdir(app.getPath('userData'), { recursive: true })
}

async function atomicWrite(filePath: string, content: string): Promise<void> {
  await ensureUserData()
  const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`
  await writeFile(temporaryPath, content, 'utf8')
  try { await atomicRenameWithRetry(temporaryPath, filePath) }
  catch (error) { await rm(temporaryPath, { force: true }).catch(() => undefined); throw error }
}

async function createMigratedWorkspace(): Promise<PromptWorkspace> {
  return createPromptWorkspaceFromState(await loadState())
}

async function preserveInvalidWorkspace(filePath: string): Promise<void> {
  const timestamp = new Date().toISOString().replace(/[:.]/gu, '-')
  try {
    await rename(filePath, `${filePath}.corrupt-${timestamp}.json`)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') console.error('Unable to preserve invalid Prompt workspace:', error)
  }
}

export async function savePromptWorkspace(workspace: PromptWorkspace): Promise<void> {
  const sanitized = sanitizePromptWorkspace(workspace)
  const issues = validatePromptWorkspace(sanitized)
  if (issues.length > 0) {
    throw new Error(`Prompt 工作区校验失败：${issues.join('；')}`)
  }
  sanitized.updatedAt = Date.now()
  const task = promptWriteQueue.then(() => atomicWrite(promptWorkspacePath(), JSON.stringify(sanitized, null, 2)))
  promptWriteQueue = task.then(() => undefined, () => undefined)
  await task
}

export async function loadPromptWorkspace(): Promise<PromptWorkspace> {
  await promptWriteQueue
  const filePath = promptWorkspacePath()
  let loaded: { workspace: PromptWorkspace; changed: boolean }
  try {
    const workspace = sanitizePromptWorkspace(JSON.parse(await readFile(filePath, 'utf8')) as PromptWorkspace)
    // Normalize additive workspace preferences before validation so a valid
    // Phase 8 file is upgraded in place instead of being mistaken for a
    // corrupt file and rebuilt from the legacy state.
    const upgraded = upgradePromptWorkspaceDefaults(workspace)
    const issues = validatePromptWorkspace(upgraded.workspace)
    if (issues.length > 0) throw new Error(issues.join('；'))
    const migrated = migratePromptConfiguration(upgraded.workspace)
    const intent = upgradeIntentConfiguration(migrated.workspace)
    const state = await loadState()
    const budget = upgradePreparationBudget(intent.workspace, state.settings.modelBindings?.preparation)
    loaded = { workspace: budget.workspace, changed: upgraded.changed || migrated.changed || intent.changed || budget.changed }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') {
      console.error('Prompt workspace is invalid; preserving it before migration:', error)
      await preserveInvalidWorkspace(filePath)
    }
    const state = await loadState()
    const workspace = upgradePreparationBudget(upgradeIntentConfiguration(migratePromptConfiguration(await createMigratedWorkspace()).workspace).workspace, state.settings.modelBindings?.preparation).workspace
    await savePromptWorkspace(workspace)
    return workspace
  }
  // A migration-write failure is not corrupt source data: keep the original
  // file intact and surface the error rather than rebuilding valid settings.
  if (loaded.changed) await savePromptWorkspace(loaded.workspace)
  return loaded.workspace
}

let configurationWrites: Promise<unknown> = Promise.resolve()
export function configurePromptSnapshot(input: { schemeId: string; baseRevision?: string; snapshot?: PromptSchemeSnapshot; inferencePolicy?: NaturalAnswerConfiguration['supplementPolicy']; notes?: string }): Promise<{ workspace: PromptWorkspace; settings: AppSettings }> {
  const task = configurationWrites.then(async () => {
    if (input.snapshot && containsCredentialText(JSON.stringify(input.snapshot))) throw new Error('设置中包含疑似密钥，请移除凭据后保存；密钥只应保存在模型连接。')
    const previous = await loadPromptWorkspace()
    if (input.inferencePolicy && previous.currentSchemeId !== input.schemeId) throw new Error('回答方案已切换。请在当前方案重新选择推演权限，原设置保留。')
    const state = await loadState()
    const snapshotInput = input.inferencePolicy ? effectivePromptSnapshot(previous, input.schemeId) : input.snapshot
    if (!snapshotInput) throw new Error('缺少回答设置。')
    if (input.inferencePolicy) {
      if (!snapshotInput.naturalAnswer) throw new Error('当前方案不支持推演权限。')
      snapshotInput.naturalAnswer.supplementPolicy = input.inferencePolicy
    }
    const next = revisePromptConfiguration(previous, { ...input, snapshot: snapshotInput, ...(input.inferencePolicy ? { baseRevision: undefined } : {}) })
    if (input.inferencePolicy) { await savePromptWorkspace(next); return { workspace: next, settings: state.settings } }
    const snapshot = effectivePromptSnapshot(next)
    if (!state.providers.some((item) => item.id === snapshot.model.providerId)) throw new Error('厂商已不存在；请重新选择模型。')
    const settings: AppSettings = { ...state.settings, activeProviderId: snapshot.model.providerId, answerLength: snapshot.answerLength, groundingLevel: snapshot.groundingLevel,
      modelBindings: { ...state.settings.modelBindings, answer: { providerId: snapshot.model.providerId, modelId: snapshot.model.model },
        ...(snapshot.naturalAnswer ? { preparation: { providerId: snapshot.naturalAnswer.preparationModel.providerId, modelId: snapshot.naturalAnswer.preparationModel.model } } : {}) } }
    await savePromptWorkspace(next)
    try { await saveState({ ...state, settings }) }
    catch (error) { await savePromptWorkspace(previous); throw error }
    return { workspace: next, settings }
  })
  configurationWrites = task.catch(() => undefined)
  return task
}

export function currentPromptWorkspacePath(): string {
  return promptWorkspacePath()
}

export async function clearPromptRecoveryCopies(): Promise<void> {
  const directory = app.getPath('userData')
  const prefix = `${path.basename(promptWorkspacePath())}.corrupt-`
  const entries = await readdir(directory).catch(() => [] as string[])
  await Promise.all(entries.filter((entry) => entry.startsWith(prefix)).map((entry) => rm(path.join(directory, entry), { force: true })))
}

export async function ensurePromptWorkspace(): Promise<void> {
  await loadPromptWorkspace()
}
