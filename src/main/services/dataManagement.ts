import { app, BrowserWindow, dialog } from 'electron'
import { readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createDefaultState } from '../../shared/defaults'
import { createDataBackup, DataBackupCredentialError, parseDataBackup, serializeDataBackup } from '../../shared/dataBackup'
import { createPromptWorkspaceFromState, sanitizePromptWorkspace, validatePromptWorkspace } from '../../shared/promptWorkspace'
import type { DataOperationResult, PersistedState, PromptWorkspace } from '../../shared/types'
import { createQuestionBank, type QuestionBankWorkspace } from '../../shared/questionBank'
import { localQuestionBank } from './questionBankStorage'
import { localQuestionGeneration } from './questionGenerationStorage'
import { clearNaturalPreparationCache } from './naturalPreparation'
import { loadPreparationWorkbench, replacePreparationWorkbench, clearPreparationWorkbench } from './preparationWorkbench'
import type { PreparationWorkspace } from '../../shared/preparationWorkbench'
import { clearAiTasks } from './aiTasks'
import { clearSpeechSupportRepairs } from './speechSupportRepair'
import { clearMaterialPreparations } from './materialPreparation'
import { clearPromptDesign } from './promptDesign'
import { loadSpeechStyle, replaceSpeechStyle, clearSpeechStyle, withSpeechStyleMaintenance } from './speechStyle'
import type { SpeechStyleWorkspace } from '../../shared/speechStyle'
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

async function replaceBusinessData(state: PersistedState, workspace: PromptWorkspace, bank?: QuestionBankWorkspace, speechStyle?: SpeechStyleWorkspace, preparation?: PreparationWorkspace): Promise<void> {
  return withSpeechStyleMaintenance(async () => {
    let previousState: PersistedState | undefined
    let previousWorkspace: PromptWorkspace | undefined
    let previousBank: QuestionBankWorkspace | undefined
    let previousStyle: SpeechStyleWorkspace | undefined
    let previousPreparation: PreparationWorkspace | undefined
    try { previousState = await loadState() } catch { /* Recovery import may intentionally replace a corrupt state. */ }
    try { previousWorkspace = await loadPromptWorkspace() } catch { /* Invalid prompt data is handled by its own preserved copy. */ }
    if (bank) try { previousBank = await localQuestionBank().load() } catch { /* Explicit restore preserves the corrupt file's diagnostic copy. */ }
    if (speechStyle) try { previousStyle = await loadSpeechStyle() } catch { /* Explicit style restore preserves diagnostics. */ }
    if (preparation) previousPreparation = await loadPreparationWorkbench()

    await replaceStateForRecovery(state)
    try {
      await savePromptWorkspace(workspace)
      if (bank) await localQuestionBank().replaceForRecovery(bank)
      if (speechStyle) await replaceSpeechStyle(speechStyle)
      if (preparation) await replacePreparationWorkbench(preparation)
    } catch (error) {
      if (previousState) await replaceStateForRecovery(previousState).catch(() => undefined)
      if (previousWorkspace) await savePromptWorkspace(previousWorkspace).catch(() => undefined)
      if (previousBank) await localQuestionBank().replaceForRecovery(previousBank).catch(() => undefined)
      if (previousStyle) await replaceSpeechStyle(previousStyle).catch(() => undefined)
      if (previousPreparation) await replacePreparationWorkbench(previousPreparation).catch(() => undefined)
      throw error
    }
  })
}

export async function exportFullDataBackup(window: BrowserWindow): Promise<DataOperationResult> {
  const [state, promptWorkspace, bank, speechStyle, preparation] = await Promise.all([loadState(), loadPromptWorkspace(), localQuestionBank().load(), loadSpeechStyle(), loadPreparationWorkbench()])
  // Do not silently redact a restore archive: that would invalidate source
  // hashes and anchors. Refuse unsafe plaintext export without altering data.
  let serialized: string
  try {
    serialized = serializeDataBackup(createDataBackup(state, promptWorkspace, app.getVersion(), Date.now(), bank, speechStyle, preparation))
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
  await localQuestionGeneration().withMaintenance(() => replaceBusinessData(state, workspace, parsed.questionBank, parsed.speechStyle, parsed.preparationWorkspace))
  return result(true, parsed.questionBank ? '备份已通过校验并完整恢复（含共享题库）；应用将重新载入。' : '旧备份已恢复；该备份不包含题库，现有共享题库保持不变。应用将重新载入。', filePath)
}

export async function restoreLatestBackup(): Promise<DataOperationResult> {
  await localQuestionGeneration().withMaintenance(() => restoreLatestStateBackup())
  return result(true, '最近一份完整主状态备份已恢复；AI Prompt 方案和共享题库保持不变。')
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
  await localQuestionGeneration().withMaintenance(async () => {
    const state = createDefaultState()
    const workspace = createPromptWorkspaceFromState(state)
    await replaceBusinessData(state, workspace, createQuestionBank())
    await clearNaturalPreparationCache()
    await clearPreparationWorkbench()
    await clearMaterialPreparations()
    await clearPromptDesign()
    await clearAiTasks()
    await clearSpeechSupportRepairs()
    // These dedicated diagnostic copies may contain source text too. Clear
    // only the stores' exact recovery-file prefixes on explicit erase;
    // no recursive deletion and no unrelated user files or keys are touched.
    const directory = app.getPath('userData')
    const entries = await readdir(directory)
    await Promise.all(entries.filter((name) => /^(?:ai-tasks|material-preparations|speech-support-repairs|preparation-workbench)\.json\.corrupt-[^/\\]+\.json$/u.test(name))
      .map((name) => rm(path.join(directory, name), { force: true })))
    await clearSpeechStyle()
    await clearStateBackups()
    await Promise.all([clearStateRecoveryCopies(), clearPromptRecoveryCopies(), localQuestionBank().clearRecoveryCopies()])
  })
  return result(true, '本地业务数据（含共享题库及恢复副本）已删除；API Key、离线模型、应用程序和资料原文件未删除。')
}
