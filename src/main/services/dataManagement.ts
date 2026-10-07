import { app, BrowserWindow, dialog } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createDefaultState } from '../../shared/defaults'
import { createDataBackup, DataBackupCredentialError, parseDataBackup, serializeDataBackup } from '../../shared/dataBackup'
import { createPromptWorkspaceFromState, sanitizePromptWorkspace, validatePromptWorkspace } from '../../shared/promptWorkspace'
import type { DataOperationResult, PersistedState, PromptWorkspace } from '../../shared/types'
import {
  clearStateBackups,
  clearStateRecoveryCopies,
  exportCorruptState,
  getDataRecoveryState,
  loadState,
  migratePersistedState,
  replaceStateForRecovery,
  restoreLatestStateBackup
} from './storage'
import {
  clearPromptRecoveryCopies,
  loadPromptWorkspace,
  savePromptWorkspace
} from './promptStorage'

function dateLabel(timestamp = Date.now()): string {
  return new Date(timestamp).toISOString().replace(/[:.]/gu, '-').slice(0, 19)
}

async function result(ok: boolean, message: string, filePath?: string, cancelled?: boolean): Promise<DataOperationResult> {
  return { ok, message, filePath, cancelled, recovery: await getDataRecoveryState() }
}

function validateImportedPromptWorkspace(raw: PromptWorkspace): PromptWorkspace {
  const workspace = sanitizePromptWorkspace(raw)
  const issues = validatePromptWorkspace(workspace)
  if (issues.length > 0) throw new Error(`备份中的 AI Prompt 工作区无效：${issues.join('；')}`)
  return workspace
}

async function replaceBusinessData(state: PersistedState, workspace: PromptWorkspace): Promise<void> {
  let previousState: PersistedState | undefined
  let previousWorkspace: PromptWorkspace | undefined
  try { previousState = await loadState() } catch { /* Recovery import may intentionally replace a corrupt state. */ }
  try { previousWorkspace = await loadPromptWorkspace() } catch { /* Invalid prompt data is handled by its own preserved copy. */ }

  await replaceStateForRecovery(state)
  try {
    await savePromptWorkspace(workspace)
  } catch (error) {
    if (previousState) await replaceStateForRecovery(previousState).catch(() => undefined)
    if (previousWorkspace) await savePromptWorkspace(previousWorkspace).catch(() => undefined)
    throw error
  }
}

export async function exportFullDataBackup(window: BrowserWindow): Promise<DataOperationResult> {
  const [state, promptWorkspace] = await Promise.all([loadState(), loadPromptWorkspace()])
  // Do not silently redact a restore archive: that would invalidate source
  // hashes and anchors. Refuse unsafe plaintext export without altering data.
  let serialized: string
  try {
    serialized = serializeDataBackup(createDataBackup(state, promptWorkspace, app.getVersion()))
  } catch (error) {
    if (!(error instanceof DataBackupCredentialError)) throw error
    return result(false, '资料中含疑似明文凭据，未导出完整备份。请先检查原资料及历史记录中的凭据；本地数据没有改变。')
  }
  const chosen = await dialog.showSaveDialog(window, {
    title: '导出 SparkCue 完整本地备份',
    defaultPath: path.join(app.getPath('documents'), `SparkCue-完整备份-${dateLabel()}.json`),
    filters: [{ name: 'SparkCue 完整备份', extensions: ['json'] }]
  })
  if (chosen.canceled || !chosen.filePath) return result(false, '已取消导出。', undefined, true)
  await writeFile(chosen.filePath, serialized, 'utf8')
  return result(true, '完整本地备份已导出。', chosen.filePath)
}

export async function importFullDataBackup(window: BrowserWindow): Promise<DataOperationResult> {
  const chosen = await dialog.showOpenDialog(window, {
    title: '导入 SparkCue 完整本地备份',
    properties: ['openFile'],
    filters: [{ name: 'SparkCue 完整备份', extensions: ['json'] }]
  })
  const filePath = chosen.filePaths[0]
  if (chosen.canceled || !filePath) return result(false, '已取消导入。', undefined, true)
  const parsed = parseDataBackup(JSON.parse(await readFile(filePath, 'utf8')) as unknown)
  const state = migratePersistedState(parsed.state).state
  const workspace = validateImportedPromptWorkspace(parsed.promptWorkspace)
  await replaceBusinessData(state, workspace)
  return result(true, '备份已通过校验并完整恢复；应用将重新载入。', filePath)
}

export async function restoreLatestBackup(): Promise<DataOperationResult> {
  await restoreLatestStateBackup()
  return result(true, '最近一份完整主状态备份已恢复；AI Prompt 方案保持不变。')
}

export async function exportCorruptData(window: BrowserWindow): Promise<DataOperationResult> {
  const chosen = await dialog.showSaveDialog(window, {
    title: '导出损坏数据副本',
    defaultPath: path.join(app.getPath('documents'), `SparkCue-损坏数据-${dateLabel()}.json`),
    filters: [{ name: 'JSON 数据', extensions: ['json'] }]
  })
  if (chosen.canceled || !chosen.filePath) return result(false, '已取消导出。', undefined, true)
  await exportCorruptState(chosen.filePath)
  return result(true, '损坏数据副本已导出，可交给技术人员检查。', chosen.filePath)
}

export async function deleteAllBusinessData(): Promise<DataOperationResult> {
  const state = createDefaultState()
  const workspace = createPromptWorkspaceFromState(state)
  await replaceBusinessData(state, workspace)
  await clearStateBackups()
  await Promise.all([clearStateRecoveryCopies(), clearPromptRecoveryCopies()])
  return result(true, '本地业务数据已删除；API Key、离线模型、应用程序和资料原文件未删除。')
}
