import { app, safeStorage } from 'electron'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { createDefaultState, PERSISTED_STATE_SCHEMA_VERSION } from '../../shared/defaults'
import { normalizeCaptureProtection } from '../../shared/captureProtection'
import { normalizeUiTheme } from '../../shared/uiTheme'
import { validateGroupConfig, validateGroupInterview } from '../../shared/groupInterview'
import { validateGroupAdviceNode } from '../../shared/groupAssistance'
import { fingerprintContent, formatDocumentShortId } from '../../shared/documentIdentity'
import { inferJobDescriptionMetadata, structureForDocument } from '../../shared/documentStructure'
import { createEmptyUserProfile, refreshUserProfile } from '../../shared/userProfile'
import { normalizeProviderProfile } from '../../shared/providerNormalization'
import { refreshProjectAvailability } from '../../shared/interviewProjects'
import { validatePreparationTask } from '../../shared/preparationTasks'
import { validatePracticePlan } from '../../shared/practice'
import { validatePracticeAnswerTiming, validatePracticeResponseTiming } from '../../shared/practiceTiming'
import { validateAnswerDraft } from '../../shared/answerDraft'
import { validatePracticeAnswerEvaluation } from '../../shared/answerEvaluationContext'
import { validateSimulationPlan } from '../../shared/simulationPlanner'
import { validateSimulationSession } from '../../shared/simulationRuntime'
import { validateStructuredSimulationReview } from '../../shared/simulationReview'
import type { DataRecoveryState, InterviewProject, KnowledgeDocument, PersistedState, PracticeSession, PreparationTask, ProviderProfile, SimulationPlan, SimulationSession, StateMigrationResult } from '../../shared/types'
import { DurableJsonStore, DurableStoreError, type DurableNormalized } from './durableJsonStore'
import { redactCredentialText } from '../../shared/sourceQuality'
import { validateIntentReview } from '../../shared/intentReview'

const statePath = (): string => path.join(app.getPath('userData'), 'interview-state.json')
const secretPath = (): string => path.join(app.getPath('userData'), 'provider-secrets.json')
const stateBackupPath = (): string => path.join(app.getPath('userData'), 'state-backups')
let activeStorePath = ''
let activeStore: DurableJsonStore<PersistedState> | undefined
let secretWriteQueue: Promise<void> = Promise.resolve()

const LEGACY_ENDPOINTS: Record<string, Set<string>> = {
  minimax: new Set(['https://api.minimax.chat/v1/text/chatcompletion_v2'])
}

function migrateProviders(stored: ProviderProfile[] | undefined, defaults: ProviderProfile[]): ProviderProfile[] {
  if (!stored?.length) return defaults
  const storedById = new Map(stored.map((provider) => [provider.id, provider]))
  const known = defaults.map((fallback) => {
    const provider = storedById.get(fallback.id)
    if (!provider) return fallback
    const normalized = normalizeProviderProfile(provider)
    return {
      ...fallback,
      ...normalized.provider,
      model: provider.model,
      endpoint: LEGACY_ENDPOINTS[provider.id]?.has(normalized.provider.endpoint) ? fallback.endpoint : normalized.provider.endpoint
    }
  })
  const custom = stored.filter((provider) => !defaults.some((fallback) => fallback.id === provider.id))
  return [...known, ...custom]
}

function migrateDocuments(stored: KnowledgeDocument[] | undefined): KnowledgeDocument[] {
  const usedShortIds = new Set<string>()
  return (stored ?? []).map((document, index) => {
    const createdAt = Number.isFinite(document.createdAt) ? document.createdAt : Date.now() + index
    const structure = structureForDocument(document.content || '', document.type, document.metadata?.structure)
    const baseShortId = document.shortId || formatDocumentShortId(document.type, createdAt, document.id || `legacy${index}`)
    let shortId = baseShortId
    let suffix = 2
    while (usedShortIds.has(shortId)) {
      shortId = `${baseShortId}-${suffix}`
      suffix += 1
    }
    usedShortIds.add(shortId)
    return {
      ...document,
      createdAt,
      rootId: document.rootId || document.id,
      version: Math.max(1, document.version || 1),
      shortId,
      contentHash: document.contentHash || fingerprintContent(document.content || ''),
      metadata: {
        ...document.metadata,
        ...(document.type === 'job-description'
          ? { jobDescription: inferJobDescriptionMetadata(document.name, document.content || '', document.metadata?.jobDescription, structure) }
          : {}),
        structure
      }
    }
  })
}

function migrateProjects(stored: unknown[] | undefined, documents: KnowledgeDocument[]): InterviewProject[] {
  return (stored ?? []).map((value, index) => {
    if (!isRecord(value) || typeof value.id !== 'string' || !isRecord(value.binding) || !Array.isArray(value.snapshots) || !isRecord(value.links)) {
      throw new Error(`第 ${index + 1} 个面试项目结构无效。`)
    }
    const project = value as unknown as InterviewProject
    return refreshProjectAvailability({
      ...project,
      links: {
        capabilityCardIds: Array.isArray(project.links.capabilityCardIds) ? project.links.capabilityCardIds : [],
        jobMatrixIds: Array.isArray(project.links.jobMatrixIds) ? project.links.jobMatrixIds : [],
        preparationTaskIds: Array.isArray(project.links.preparationTaskIds) ? project.links.preparationTaskIds : [],
        practiceSessionIds: Array.isArray(project.links.practiceSessionIds) ? project.links.practiceSessionIds : [],
        simulationPlanIds: Array.isArray(project.links.simulationPlanIds) ? project.links.simulationPlanIds : [],
        simulationSessionIds: Array.isArray(project.links.simulationSessionIds) ? project.links.simulationSessionIds : [],
        formalSessionIds: Array.isArray(project.links.formalSessionIds) ? project.links.formalSessionIds : []
      }
    }, documents)
  })
}

function migratePreparationTasks(stored: unknown[] | undefined, projects: InterviewProject[]): PreparationTask[] {
  const projectsById = new Map(projects.map((project) => [project.id, project]))
  return (stored ?? []).map((value, index) => {
    if (!isRecord(value)) throw new Error(`第 ${index + 1} 个准备任务结构无效。`)
    const task = value as unknown as PreparationTask
    const project = projectsById.get(task.projectId)
    const migrated = {
      ...task,
      projectSnapshotId: task.projectSnapshotId || project?.currentSnapshotId || '',
      occurrences: Array.isArray(task.occurrences) ? task.occurrences : []
    }
    const errors = validatePreparationTask(migrated)
    if (errors.length) throw new Error(`第 ${index + 1} 个准备任务无效：${errors.join(' ')}`)
    return migrated
  })
}

function migratePracticeSessions(stored: unknown[] | undefined, projects: InterviewProject[]): PracticeSession[] {
  const projectIds = new Set(projects.map((project) => project.id))
  return (stored ?? []).map((value, index) => {
    if (!isRecord(value)) throw new Error(`第 ${index + 1} 个定向练习结构无效。`)
    const session = value as unknown as PracticeSession
    if (!session.id || !projectIds.has(session.projectId) || !session.plan || validatePracticePlan(session.plan).length) {
      throw new Error(`第 ${index + 1} 个定向练习无效。`)
    }
    if (Array.isArray(session.responses) && session.responses.some((response) => response.followUpAsked !== undefined && typeof response.followUpAsked !== 'boolean')) {
      throw new Error(`第 ${index + 1} 个定向练习追问记录无效。`)
    }
    if (validatePracticeAnswerTiming(session).length) throw new Error(`第 ${index + 1} 个定向练习计时无效。`)
    if (validateAnswerDraft(session).length) throw new Error(`第 ${index + 1} 个定向练习未提交草稿无效。`)
    if (validatePracticeAnswerEvaluation(session).length) throw new Error(`第 ${index + 1} 个定向练习的等级或请求记录无效。`)
    if (Array.isArray(session.responses) && session.responses.some((response) => validatePracticeResponseTiming(response).length)) {
      throw new Error(`第 ${index + 1} 个定向练习回答计时来源无效。`)
    }
    return {
      ...session,
      responses: Array.isArray(session.responses) ? session.responses : [],
      reviews: Array.isArray(session.reviews) ? session.reviews : []
    }
  })
}

function migrateSimulationPlans(stored: unknown[] | undefined, projects: InterviewProject[], capabilities: PersistedState['jobCapabilities']): SimulationPlan[] {
  const projectIds = new Set(projects.map((project) => project.id))
  return (stored ?? []).map((value, index) => {
    if (!isRecord(value)) throw new Error(`第 ${index + 1} 个模拟计划结构无效。`)
    const plan = value as unknown as SimulationPlan
    if (!plan.id || !projectIds.has(plan.projectId) || !plan.settings || !Array.isArray(plan.questions)) {
      throw new Error(`第 ${index + 1} 个模拟计划无效。`)
    }
    const errors = validateSimulationPlan(plan, capabilities.filter((capability) => capability.projectId === plan.projectId))
    if (errors.length) throw new Error(`第 ${index + 1} 个模拟计划无效：${errors.join(' ')}`)
    return plan
  })
}

function migrateSimulationSessions(stored: unknown[] | undefined, projects: InterviewProject[], plans: SimulationPlan[]): SimulationSession[] {
  const projectIds = new Set(projects.map((project) => project.id))
  const planIds = new Set(plans.map((plan) => plan.id))
  return (stored ?? []).map((value, index) => {
    if (!isRecord(value)) throw new Error(`第 ${index + 1} 个模拟会话结构无效。`)
    const session = value as unknown as SimulationSession
    if (!projectIds.has(session.projectId) || !planIds.has(session.planId)) throw new Error(`第 ${index + 1} 个模拟会话失去项目或计划来源。`)
    const errors = validateSimulationSession(session)
    if (errors.length) throw new Error(`第 ${index + 1} 个模拟会话无效：${errors.join(' ')}`)
    if (session.review) {
      const reviewErrors = validateStructuredSimulationReview(session.review, session)
      if (reviewErrors.length) throw new Error(`第 ${index + 1} 个模拟复盘无效：${reviewErrors.join(' ')}`)
    }
    return session
  })
}

async function ensureUserData(): Promise<void> {
  await mkdir(app.getPath('userData'), { recursive: true })
}

async function atomicWrite(filePath: string, content: string): Promise<void> {
  await ensureUserData()
  const temporary = `${filePath}.${process.pid}.${randomUUID()}.tmp`
  await writeFile(temporary, content, 'utf8')
  await rename(temporary, filePath)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export function migratePersistedState(raw: unknown): StateMigrationResult {
  if (!isRecord(raw)) throw new Error('状态根节点必须是对象。')
  const defaults = createDefaultState()
  const sourceVersion = raw.schemaVersion === undefined ? 1 : Number(raw.schemaVersion)
  if (!Number.isInteger(sourceVersion) || sourceVersion < 1) throw new Error('状态版本号无效。')
  if (sourceVersion > PERSISTED_STATE_SCHEMA_VERSION) {
    throw new Error(`数据来自更高版本（${sourceVersion}），当前版本无法安全打开。`)
  }
  const isLegacy = sourceVersion === 1
  const invalidKnownField =
    (raw.settings !== undefined && !isRecord(raw.settings)) ||
    (raw.providers !== undefined && !Array.isArray(raw.providers)) ||
    (raw.documents !== undefined && !Array.isArray(raw.documents)) ||
    (raw.projects !== undefined && !Array.isArray(raw.projects)) ||
    (raw.capabilityCards !== undefined && !Array.isArray(raw.capabilityCards)) ||
    (raw.jobCapabilities !== undefined && !Array.isArray(raw.jobCapabilities)) ||
    (raw.preparationTasks !== undefined && !Array.isArray(raw.preparationTasks)) ||
    (raw.practiceSessions !== undefined && !Array.isArray(raw.practiceSessions)) ||
    (raw.simulationPlans !== undefined && !Array.isArray(raw.simulationPlans)) ||
    (raw.simulationSessions !== undefined && !Array.isArray(raw.simulationSessions)) ||
    (raw.sessions !== undefined && !Array.isArray(raw.sessions)) ||
    (raw.userProfile !== undefined && !isRecord(raw.userProfile))
  if (invalidKnownField || (!isLegacy && (!isRecord(raw.settings) || !Array.isArray(raw.providers) || !Array.isArray(raw.documents) || !Array.isArray(raw.sessions))) || (sourceVersion >= 3 && !Array.isArray(raw.projects)) || (sourceVersion >= 4 && !Array.isArray(raw.capabilityCards)) || (sourceVersion >= 5 && !Array.isArray(raw.jobCapabilities)) || (sourceVersion >= 6 && !Array.isArray(raw.preparationTasks)) || (sourceVersion >= 7 && !Array.isArray(raw.practiceSessions)) || (sourceVersion >= 8 && !Array.isArray(raw.simulationPlans)) || (sourceVersion >= 9 && !Array.isArray(raw.simulationSessions))) {
    throw new Error('状态缺少设置、模型、资料或面试记录等必要字段。')
  }

  const stored = raw as unknown as Partial<PersistedState>
  const providers = migrateProviders(Array.isArray(stored.providers) ? stored.providers : undefined, defaults.providers)
  const documents = migrateDocuments(Array.isArray(stored.documents) ? stored.documents : undefined)
  const storedProjects = Array.isArray(stored.projects) ? stored.projects : []
  const projects = migrateProjects(storedProjects, documents)
  const preparationTasks = migratePreparationTasks(Array.isArray(stored.preparationTasks) ? stored.preparationTasks : [], projects)
  const practiceSessions = migratePracticeSessions(Array.isArray(stored.practiceSessions) ? stored.practiceSessions : [], projects)
  const jobCapabilities = Array.isArray(stored.jobCapabilities) ? stored.jobCapabilities : []
  const simulationPlans = migrateSimulationPlans(Array.isArray(stored.simulationPlans) ? stored.simulationPlans : [], projects, jobCapabilities)
  const simulationSessions = migrateSimulationSessions(Array.isArray(stored.simulationSessions) ? stored.simulationSessions : [], projects, simulationPlans)
  const sessions = Array.isArray(stored.sessions) ? stored.sessions : []
  for (const session of sessions) {
    if (session.confirmedAnswerFacts !== undefined && (!Array.isArray(session.confirmedAnswerFacts) || session.confirmedAnswerFacts.length > 12 || session.confirmedAnswerFacts.some((fact) => !fact || typeof fact.id !== 'string' || typeof fact.text !== 'string' || !fact.text.trim() || fact.text.length > 2000 || !Number.isFinite(fact.createdAt)))) {
      throw new Error('本场已确认信息格式无效，请恢复有效备份。')
    }
  }
  if (stored.settings?.groupInterview !== undefined) validateGroupConfig(stored.settings.groupInterview)
  sessions.forEach(validateGroupInterview)
  sessions.forEach((session) => { if (session.intentReview) validateIntentReview(session.intentReview) })
  sessions.forEach((session) => session.answers?.forEach((answer) => { if (answer.groupNode !== undefined) validateGroupAdviceNode(answer.groupNode) }))
  const baseProfile = { ...createEmptyUserProfile(), ...stored.userProfile, revisions: stored.userProfile?.revisions ?? [] }
  const userProfile = stored.userProfile ? baseProfile : documents.some((document) => document.type === 'resume')
    ? refreshUserProfile(baseProfile, documents, sessions, 'resume')
    : baseProfile
  const state: PersistedState = {
    schemaVersion: PERSISTED_STATE_SCHEMA_VERSION,
    settings: {
      ...defaults.settings,
      ...(isRecord(stored.settings) ? stored.settings : {}),
      uiTheme: normalizeUiTheme(stored.settings?.uiTheme),
      captureProtection: normalizeCaptureProtection(stored.settings?.captureProtection),
      asr: { ...defaults.settings.asr, ...(isRecord(stored.settings?.asr) ? stored.settings.asr : {}) }
    },
    providers,
    documents,
    importFeedback: Array.isArray(stored.importFeedback) ? stored.importFeedback : [],
    projects,
    capabilityCards: Array.isArray(stored.capabilityCards) ? stored.capabilityCards : [],
    jobCapabilities,
    preparationTasks,
    practiceSessions,
    simulationPlans,
    simulationSessions,
    sessions,
    userProfile
  }
  return {
    state,
    sourceVersion,
    targetVersion: PERSISTED_STATE_SCHEMA_VERSION,
    migrated: sourceVersion !== PERSISTED_STATE_SCHEMA_VERSION || raw.schemaVersion === undefined || JSON.stringify(storedProjects) !== JSON.stringify(projects)
  }
}

function normalizeForStore(raw: unknown): DurableNormalized<PersistedState> {
  const result = migratePersistedState(raw)
  return {
    value: sanitizeState(result.state),
    schemaVersion: result.targetVersion,
    sourceVersion: result.sourceVersion,
    migrated: result.migrated
  }
}

function sanitizeState(state: PersistedState): PersistedState {
  return {
    schemaVersion: PERSISTED_STATE_SCHEMA_VERSION,
    settings: state.settings,
    providers: state.providers.map(({ hasApiKey: _hasApiKey, ...provider }) => provider),
    documents: state.documents,
    importFeedback: state.importFeedback,
    projects: state.projects,
    capabilityCards: state.capabilityCards,
    jobCapabilities: state.jobCapabilities,
    preparationTasks: state.preparationTasks,
    practiceSessions: state.practiceSessions,
    simulationPlans: state.simulationPlans,
    simulationSessions: state.simulationSessions,
    sessions: state.sessions,
    userProfile: state.userProfile
  }
}

function store(): DurableJsonStore<PersistedState> {
  const filePath = statePath()
  if (!activeStore || activeStorePath !== filePath) {
    activeStorePath = filePath
    activeStore = new DurableJsonStore<PersistedState>({
      filePath,
      backupDirectory: stateBackupPath(),
      backupPrefix: 'interview-state',
      retainBackups: 3,
      normalize: normalizeForStore,
      serialize: (state) => JSON.stringify(sanitizeState(state), null, 2)
    })
  }
  return activeStore
}

async function withKeyStatus(state: PersistedState): Promise<PersistedState> {
  const providers = await Promise.all(state.providers.map(async (provider) => ({
    ...provider,
    hasApiKey: await hasSecret(provider.id)
  })))
  return { ...state, providers }
}

export async function loadState(): Promise<PersistedState> {
  const target = store()
  const loaded = await target.load()
  if (!loaded) {
    const defaults = createDefaultState()
    await target.save(defaults)
    return withKeyStatus(defaults)
  }
  if (loaded.migrated) await target.save(loaded.value)
  return withKeyStatus(loaded.value)
}

const stateSaveListeners = new Set<(state: PersistedState) => void>()

/** Notify native settings only after the durable write succeeds, including recovery. */
export function onStateSaved(listener: (state: PersistedState) => void): () => void {
  stateSaveListeners.add(listener)
  return () => { stateSaveListeners.delete(listener) }
}

function notifyStateSaved(state: PersistedState): void {
  for (const listener of stateSaveListeners) {
    try { listener(state) } catch (error) { console.error('Unable to apply saved native settings:', error) }
  }
}

export async function saveState(state: PersistedState): Promise<void> {
  const normalized = migratePersistedState(state)
  await store().save(normalized.state)
  notifyStateSaved(normalized.state)
}

export async function flushStateWrites(): Promise<void> { await store().waitForIdle() }

export async function replaceStateForRecovery(state: PersistedState): Promise<void> {
  const normalized = migratePersistedState(state)
  await store().save(normalized.state, true)
  notifyStateSaved(normalized.state)
}

export async function restoreLatestStateBackup(): Promise<PersistedState> {
  const state = await store().restoreLatest()
  notifyStateSaved(state)
  return withKeyStatus(state)
}

export async function getDataRecoveryState(): Promise<DataRecoveryState> {
  const target = store()
  const backups = await target.listBackups()
  const failure = target.failure()
  return {
    status: failure ? 'recovery-required' : 'healthy',
    schemaVersion: PERSISTED_STATE_SCHEMA_VERSION,
    backupCount: backups.length,
    backups: backups.map((backup) => ({
      id: backup.id,
      createdAt: backup.createdAt,
      fileName: backup.fileName,
      schemaVersion: backup.schemaVersion
    })),
    latestBackupAt: backups[0]?.createdAt,
    errorCode: failure?.code,
    message: failure?.message,
    corruptFileName: failure?.corruptPath ? path.basename(failure.corruptPath) : undefined,
    canRestore: backups.length > 0,
    canExportCorrupt: Boolean(failure?.corruptPath)
  }
}

export async function exportCorruptState(destination: string): Promise<void> {
  await store().copyCorruptFile(destination, redactCredentialText)
}

export async function clearStateBackups(): Promise<void> {
  await store().clearBackups()
}

export async function clearStateRecoveryCopies(): Promise<void> {
  const directory = app.getPath('userData')
  const prefix = `${path.basename(statePath())}.corrupt-`
  const entries = await readdir(directory).catch(() => [] as string[])
  await Promise.all(entries.filter((entry) => entry.startsWith(prefix)).map((entry) => rm(path.join(directory, entry), { force: true })))
  store().clearFailure()
}

export function currentStateFilePath(): string {
  return statePath()
}

async function loadSecretMap(): Promise<Record<string, string>> {
  try {
    return JSON.parse(await readFile(secretPath(), 'utf8')) as Record<string, string>
  } catch {
    return {}
  }
}

export async function setSecret(providerId: string, value: string): Promise<void> {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('当前 Windows 环境无法使用系统安全存储。')
  }
  const task = secretWriteQueue.then(async () => {
    const secrets = await loadSecretMap()
    secrets[providerId] = safeStorage.encryptString(value).toString('base64')
    await atomicWrite(secretPath(), JSON.stringify(secrets, null, 2))
  })
  secretWriteQueue = task.then(() => undefined, () => undefined)
  await task
}

export async function getSecret(providerId: string): Promise<string> {
  const secrets = await loadSecretMap()
  const encoded = secrets[providerId]
  if (!encoded) return ''
  if (!safeStorage.isEncryptionAvailable()) return ''
  try {
    return safeStorage.decryptString(Buffer.from(encoded, 'base64'))
  } catch {
    return ''
  }
}

export async function hasSecret(providerId: string): Promise<boolean> {
  // A ciphertext can survive an app or Windows migration while no longer
  // being decryptable by safeStorage. Only report a key as configured when it
  // can actually be used; otherwise the UI would promise a working provider
  // and every request would fail with a misleading "missing API Key" error.
  return Boolean(await getSecret(providerId))
}

export async function removeSecret(providerId: string): Promise<void> {
  const task = secretWriteQueue.then(async () => {
    const secrets = await loadSecretMap()
    delete secrets[providerId]
    await atomicWrite(secretPath(), JSON.stringify(secrets, null, 2))
  })
  secretWriteQueue = task.then(() => undefined, () => undefined)
  await task
}

export { DurableStoreError }
