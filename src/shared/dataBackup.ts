import type { BackupManifest, PersistedState, PromptWorkspace, SparkCueDataBackup } from './types'
import { redactProviderEndpoint } from './providerPrivacy'
import { containsCredentialText } from './sourceQuality'
import { validateQuestionBank, type QuestionBankWorkspace } from './questionBank'
import { validateSpeechStyleWorkspace, type SpeechStyleWorkspace } from './speechStyle'
import { validatePreparationWorkspace, type PreparationWorkspace } from './preparationWorkbench'

export const DATA_BACKUP_FORMAT_VERSION = 1 as const

export class DataBackupCredentialError extends Error {
  constructor(location: string) {
    super(`${location} 中检测到不允许导出的凭据，已停止导出。`)
    this.name = 'DataBackupCredentialError'
  }
}

function redactSensitiveEndpoint(endpoint: string): string {
  // Preserve legacy vendor-specific query matching as well as standard URL credentials.
  const redacted = redactProviderEndpoint(endpoint)
  try {
    const url = new URL(redacted)
    for (const key of [...url.searchParams.keys()]) {
      if (/(?:api[-_]?key|access[-_]?token|authorization|password|secret)/iu.test(key)) {
        url.searchParams.set(key, '[REDACTED]')
      }
    }
    return url.toString()
  } catch {
    return redacted.replace(/([?&](?:api[-_]?key|access[-_]?token|authorization|password|secret)=)[^&\s]+/giu, '$1[REDACTED]')
  }
}

export function sanitizeStateForBackup(state: PersistedState): PersistedState {
  return {
    ...state,
    providers: state.providers.map(({ hasApiKey: _hasApiKey, ...provider }) => ({
      ...provider,
      endpoint: redactSensitiveEndpoint(provider.endpoint)
    }))
  }
}

function assertNoSecretMaterial(value: unknown, location = 'backup'): void {
  if (typeof value === 'string') {
    if (containsCredentialText(value)) {
      throw new DataBackupCredentialError(location)
    }
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoSecretMaterial(item, `${location}[${index}]`))
    return
  }
  if (!value || typeof value !== 'object') return
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (/^(?:api[-_]?key|authorization|password|secret|ciphertext)$/iu.test(key)) {
      throw new DataBackupCredentialError(`${location}.${key}`)
    }
    assertNoSecretMaterial(item, `${location}.${key}`)
  }
}

export function createDataBackup(
  state: PersistedState,
  promptWorkspace: PromptWorkspace,
  appVersion: string,
  createdAt = Date.now(),
  questionBank?: QuestionBankWorkspace,
  speechStyle?: SpeechStyleWorkspace,
  preparationWorkspace?: PreparationWorkspace
): SparkCueDataBackup {
  if (questionBank) validateQuestionBank(questionBank)
  if (speechStyle) validateSpeechStyleWorkspace(speechStyle)
  if (preparationWorkspace) validatePreparationWorkspace(preparationWorkspace)
  const sanitizedState = sanitizeStateForBackup(state)
  const manifest: BackupManifest = {
    kind: 'sparkcue-full-backup',
    formatVersion: DATA_BACKUP_FORMAT_VERSION,
    createdAt,
    appVersion,
    stateSchemaVersion: sanitizedState.schemaVersion,
    promptSchemaVersion: promptWorkspace.schemaVersion,
    ...(questionBank ? { questionBankSchemaVersion: questionBank.schemaVersion } : {}),
    counts: {
      documents: sanitizedState.documents.length,
      documentVersions: sanitizedState.documents.filter((document) => (document.version ?? 1) > 1 || Boolean(document.supersedesId)).length,
      projects: sanitizedState.projects.length,
      capabilityCards: sanitizedState.capabilityCards.length,
      jobCapabilities: sanitizedState.jobCapabilities.length,
      preparationTasks: sanitizedState.preparationTasks.length,
      practiceSessions: sanitizedState.practiceSessions.length,
      simulationPlans: sanitizedState.simulationPlans.length,
      simulationSessions: sanitizedState.simulationSessions.length,
      sessions: sanitizedState.sessions.length,
      promptSchemes: promptWorkspace.schemes.length,
      promptVersions: promptWorkspace.versions.length,
      profileRevisions: sanitizedState.userProfile.revisions.length,
      ...(questionBank ? { questionBankEntries: questionBank.entries.length, questionGenerationBatches: questionBank.batches.length } : {}),
      ...(speechStyle ? { speechSamples: speechStyle.samples.length, speechStyleVersions: speechStyle.versions.length } : {}),
      ...(preparationWorkspace ? { preparationDrafts: preparationWorkspace.drafts.length, preparationRuns: preparationWorkspace.runs.length } : {})
    },
    excluded: [
      'API Key 明文',
      'Windows safeStorage 密文',
      'Authorization Header',
      '离线 FunASR/OCR 运行环境与模型',
      '可重新生成的强模型后台准备缓存',
        '可重新生成的材料准备缓存与模型目录',
        '操作调用诊断列表（正式答案的完整请求 Trace 已随历史记录备份）',
      '资料原始文件'
    ]
  }
  const backup: SparkCueDataBackup = { manifest, state: sanitizedState, promptWorkspace, ...(questionBank ? { questionBank: structuredClone(questionBank) } : {}), ...(speechStyle ? { speechStyle: structuredClone(speechStyle) } : {}), ...(preparationWorkspace ? { preparationWorkspace: structuredClone(preparationWorkspace) } : {}) }
  assertNoSecretMaterial(backup)
  return backup
}

export function parseDataBackup(raw: unknown): SparkCueDataBackup {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('备份文件根节点无效。')
  const backup = raw as Partial<SparkCueDataBackup>
  if (backup.manifest?.kind !== 'sparkcue-full-backup' || backup.manifest.formatVersion !== DATA_BACKUP_FORMAT_VERSION) {
    throw new Error('这不是受支持的 SparkCue 完整备份。')
  }
  if (!backup.state || !backup.promptWorkspace) throw new Error('备份缺少主状态或 AI Prompt 工作区。')
  assertNoSecretMaterial(backup)
  if (backup.preparationWorkspace) {
    validatePreparationWorkspace(backup.preparationWorkspace)
    if (backup.manifest.counts.preparationDrafts !== backup.preparationWorkspace.drafts.length || backup.manifest.counts.preparationRuns !== backup.preparationWorkspace.runs.length) throw new Error('准备工作台备份数量与清单不一致。')
  } else if (backup.manifest.counts.preparationDrafts !== undefined || backup.manifest.counts.preparationRuns !== undefined) throw new Error('备份清单声明准备工作台，但内容缺失。')
  if (backup.questionBank !== undefined) {
    validateQuestionBank(backup.questionBank)
    if (backup.manifest.questionBankSchemaVersion !== backup.questionBank.schemaVersion || backup.manifest.counts.questionBankEntries !== backup.questionBank.entries.length || backup.manifest.counts.questionGenerationBatches !== backup.questionBank.batches.length) throw new Error('备份题库清单与实际内容不一致。')
  } else if (backup.manifest.questionBankSchemaVersion !== undefined) throw new Error('备份清单声明含题库，但实际题库缺失。')
  if (backup.speechStyle) {
    validateSpeechStyleWorkspace(backup.speechStyle)
    if (backup.manifest.counts.speechSamples !== backup.speechStyle.samples.length || backup.manifest.counts.speechStyleVersions !== backup.speechStyle.versions.length) throw new Error('备份个人表达清单与内容不一致。')
  } else if (backup.manifest.counts.speechSamples !== undefined || backup.manifest.counts.speechStyleVersions !== undefined) throw new Error('备份声明个人表达，但实际内容缺失。')
  return backup as SparkCueDataBackup
}

export function serializeDataBackup(backup: SparkCueDataBackup): string {
  assertNoSecretMaterial(backup)
  return JSON.stringify(backup, null, 2)
}
