import { create } from 'zustand'
import { StateCheckpoint } from './stateCheckpoint'
import { intentReviewHash, validateIntentReview, type IntentReview } from '../../../shared/intentReview'
import { applyAnswerPresentation, type AnswerPresentation } from '../../../shared/runtimeTelemetry'
import { applySpeechSupportUpdate } from '../../../shared/speechSupportUpdate'

import { createDefaultState } from '../../../shared/defaults'
import { effectivePromptSnapshot } from '../../../shared/promptConfiguration'
import { redactCredentialText } from '../../../shared/sourceQuality'
import { fingerprintContent, formatDocumentShortId } from '../../../shared/documentIdentity'
import { bindingDocumentIds, createBindingSnapshot, validateInterviewBinding } from '../../../shared/interviewBinding'
import { inferJobDescriptionMetadata, parseDocumentStructure } from '../../../shared/documentStructure'
import { preparePromptSchemeActivation } from '../../../shared/promptSchemes'
import { createEmptyUserProfile, refreshUserProfile, restoreUserProfileRevision, setUserProfileManualNotes } from '../../../shared/userProfile'
import { reconcileCardsWithDocumentRevision } from '../../../shared/capabilityCards'
import { recalculateJobCapabilityMatrix } from '../../../shared/jobCapabilityMatrix'
import { rebuildQualityFilteredPreparation } from '../../../shared/preparationQuality'
import { recoverSimulationSession } from '../../../shared/simulationRuntime'
import { recoverPracticeAnswerTiming } from '../../../shared/practiceTiming'
import { registerGroupIdentity, assignGroupParticipant, mergeGroupParticipants, assignGroupSegment, type GroupIdentityEvent, type GroupParticipant, type ParticipantRole } from '../../../shared/groupInterview'
import {
  completePreparationTask as completePreparationTaskState,
  generatePreparationTasks as generatePreparationTaskSet,
  transitionPreparationTask,
  validatePreparationTask
} from '../../../shared/preparationTasks'
import type {
  AnswerComparison,
  AnswerRecord,
  AppSettings,
  CapabilityCard,
  DocumentImportFeedback,
  InterviewSession,
  InterviewBinding,
  InterviewProject,
  InterviewProjectSessionSnapshot,
  JobCapability,
  KnowledgeDocument,
  PersistedState,
  PracticeSession,
  PreparationTask,
  PreparationTaskArtifact,
  PreparationTaskStatus,
  PromptWorkspace,
  ProviderProfile,
  SimulationPlan,
  SimulationSession,
  TranscriptSegment,
  StreamChunk
} from '../../../shared/types'

// Receipts can arrive before a short response is saved or before ASR confirmation.
// They are not model context or user settings; persisted answers receive the copy.
const answerPresentations = new Map<string, AnswerPresentation>()
const answerSupportUpdates = new Map<string, StreamChunk>()

export interface InterviewRuntimeUi {
  isRunning: boolean
  status: string
  transcriptionPaused: boolean
  autoGeneratePaused: boolean
  audioLevel: number
  audioSpectrum: number[]
}

const idleInterviewRuntime: InterviewRuntimeUi = {
  isRunning: false,
  status: 'idle',
  transcriptionPaused: false,
  autoGeneratePaused: false,
  audioLevel: 0,
  audioSpectrum: []
}

interface AppStore extends PersistedState {
  hydrated: boolean
  promptWorkspace?: PromptWorkspace
  promptWorkspaceLoading: boolean
  promptWorkspaceError?: string
  storageError?: string
  activeSessionId?: string
  interviewRuntime: InterviewRuntimeUi
  hydrate(): Promise<void>
  persist(throwOnError?: boolean): Promise<void>
  flushBeforeQuit(): Promise<void>
  setPromptWorkspace(workspace: PromptWorkspace): void
  savePromptWorkspace(workspace?: PromptWorkspace): Promise<void>
  applyPromptWorkspace(workspace: PromptWorkspace, schemeId?: string, clearLegacyInstructions?: boolean): Promise<void>
  reloadPromptWorkspace(): Promise<void>
  setSettings(settings: Partial<AppSettings>): void
  setAsrSettings(settings: Partial<AppSettings['asr']>): void
  updateProvider(id: string, patch: Partial<ProviderProfile>): void
  createProject(project: InterviewProject): void
  updateProject(id: string, project: InterviewProject): void
  removeProject(id: string): void
  upsertCapabilityCards(projectId: string, cards: CapabilityCard[]): void
  updateCapabilityCard(card: CapabilityCard): void
  upsertJobCapabilities(projectId: string, capabilities: JobCapability[]): void
  rebuildQualityFilteredPreparation(projectId: string): Promise<void>
  regeneratePreparationTasks(projectId: string): PreparationTask[]
  addPreparationTask(task: PreparationTask): void
  completePreparationTask(taskId: string, artifact: PreparationTaskArtifact): void
  updatePreparationTaskStatus(taskId: string, status: PreparationTaskStatus): void
  savePracticeSession(session: PracticeSession, tasks?: PreparationTask[]): Promise<void>
  saveSimulationPlan(plan: SimulationPlan): Promise<void>
  saveSimulationSession(session: SimulationSession, tasks?: PreparationTask[]): Promise<void>
  addDocuments(documents: KnowledgeDocument[], feedback?: DocumentImportFeedback[]): void
  updateDocument(id: string, patch: Partial<KnowledgeDocument>): void
  removeDocument(id: string, mode?: 'library-only' | 'everywhere'): void
  createDocumentRevision(id: string, patch: Pick<KnowledgeDocument, 'name' | 'content'>): KnowledgeDocument | undefined
  updateUserProfileSettings(patch: Pick<PersistedState['userProfile'], 'autoUpdateFromResumes' | 'autoUpdateFromReviews'>): void
  setUserProfileManualNotes(notes: string[]): void
  refreshUserProfile(reason?: 'resume' | 'review' | 'manual'): void
  restoreUserProfileRevision(revision: number): void
  clearUserProfile(): void
  startSession(
    role: string,
    selection: string[] | InterviewBinding,
    metadata?: Pick<InterviewSession, 'asrMode' | 'providerId' | 'providerName' | 'modelName' | 'speechDeliveryMode' | 'styleLearningEnabledAtStart' | 'groupInterview'>,
    project?: { projectId: string; snapshot: InterviewProjectSessionSnapshot }
  ): InterviewSession
  endSession(): void
  deleteSession(sessionId: string): void
  saveIntentReview(sessionId: string, review: IntentReview): Promise<void>
  appendTranscript(segment: TranscriptSegment): void
  upsertPartialTranscript(segment: TranscriptSegment): void
  registerGroupIdentity(event: GroupIdentityEvent, source: GroupParticipant['source']): void
  assignGroupParticipant(sessionId: string, participantId: string, role: ParticipantRole, name: string): void
  mergeGroupParticipants(sessionId: string, fromId: string, intoId: string): void
  assignGroupSegment(sessionId: string, segmentId: string, participantId: string): void
  addAnswer(answer: AnswerRecord): void
  recordAnswerPresentation(requestId: string, at: number, surface: 'main' | 'panel'): void
  recordAnswerSupport(chunk: StreamChunk): void
  confirmAnswerFact(text: string): Promise<void>
  rememberAiDraft(text: string): void
  updateAnswerComparison(answerId: string, comparison: AnswerComparison): void
  toggleAnswerImportant(sessionId: string, answerId: string): void
  setInterviewRuntime(patch: Partial<InterviewRuntimeUi>): void
}

const defaults = createDefaultState()
const stateCheckpoint = new StateCheckpoint<PersistedState>((snapshot) => window.interviewApi.state.save(snapshot))
function persistedSnapshot(state: PersistedState): PersistedState {
  const { schemaVersion, settings, providers, documents, importFeedback, projects, capabilityCards, jobCapabilities, preparationTasks, practiceSessions, simulationPlans, simulationSessions, sessions, userProfile } = state
  return { schemaVersion, settings, providers, documents, importFeedback, projects, capabilityCards, jobCapabilities, preparationTasks, practiceSessions, simulationPlans, simulationSessions, sessions, userProfile }
}

export const useAppStore = create<AppStore>((set, get) => ({
  ...defaults,
  hydrated: false,
  promptWorkspaceLoading: true,
  interviewRuntime: idleInterviewRuntime,

  async hydrate() {
    const [state, promptResult] = await Promise.all([
      window.interviewApi.state.load(),
      window.interviewApi.prompts.load().then(
        (workspace) => ({ workspace }),
        (error: unknown) => ({ error: error instanceof Error ? error.message : 'Prompt 工作区加载失败' })
      )
    ])
    // A translucent native window makes white/purple text appear grey and
    // breaks contrast on every page. Normalize legacy saved values once while
    // keeping the setting shape and all other persisted behavior intact.
    const recoveredSessions = state.simulationSessions.map((session) => recoverSimulationSession(session))
    const recoveredPractice = state.practiceSessions.map(recoverPracticeAnswerTiming)
    const runtimeRecovered = recoveredSessions.some((session, index) => session !== state.simulationSessions[index]) ||
      recoveredPractice.some((session, index) => session !== state.practiceSessions[index])
    const normalizedState: PersistedState = {
      ...state,
      settings: state.settings.panelOpacity === 1 ? state.settings : { ...state.settings, panelOpacity: 1 },
      simulationSessions: recoveredSessions,
      practiceSessions: recoveredPractice
    }
    if (!normalizedState.settings.modelBindings && 'workspace' in promptResult && promptResult.workspace) {
      const snapshot = effectivePromptSnapshot(promptResult.workspace)
      normalizedState.settings = { ...normalizedState.settings, modelBindings: {
        answer: { providerId: snapshot.model.providerId, modelId: snapshot.model.model },
        preparation: snapshot.naturalAnswer ? { providerId: snapshot.naturalAnswer.preparationModel.providerId, modelId: snapshot.naturalAnswer.preparationModel.model } : { providerId: snapshot.model.providerId, modelId: snapshot.model.model }
      } }
    }
    set({
      ...normalizedState,
      hydrated: true,
      promptWorkspace: 'workspace' in promptResult ? promptResult.workspace : undefined,
      promptWorkspaceLoading: false,
      promptWorkspaceError: 'error' in promptResult ? promptResult.error : undefined
    })
    stateCheckpoint.initialize(persistedSnapshot(normalizedState))
    await window.interviewApi.media.setAlwaysOnTop(normalizedState.settings.alwaysOnTop)
    await window.interviewApi.media.setOpacity(1)
    await window.interviewApi.media.setCompactMode(normalizedState.settings.compactMode)
    if (state.settings.panelOpacity !== 1 || runtimeRecovered || !state.settings.modelBindings) {
      await stateCheckpoint.save(persistedSnapshot(normalizedState))
    }
    if (normalizedState.settings.asr.mode === 'local-funasr' && normalizedState.settings.asr.localAutoStart) {
      void window.interviewApi.localAsr.start({
        endpoint: normalizedState.settings.asr.localEndpoint,
        device: normalizedState.settings.asr.localDevice,
        autoRestart: normalizedState.settings.asr.localAutoRestart
      }).catch(() => undefined)
    }
  },

  async persist(throwOnError = false) {
    const { schemaVersion, settings, providers, documents, importFeedback, projects, capabilityCards, jobCapabilities, preparationTasks, practiceSessions, simulationPlans, simulationSessions, sessions, userProfile } = get()
    try {
      await stateCheckpoint.save({ schemaVersion, settings, providers, documents, importFeedback, projects, capabilityCards, jobCapabilities, preparationTasks, practiceSessions, simulationPlans, simulationSessions, sessions, userProfile })
      set({ storageError: undefined })
    } catch (error) {
      const message = error instanceof Error ? error.message : '本地数据保存失败，请立即检查数据与隐私设置。'
      set({ storageError: message })
      if (throwOnError) throw new Error(message)
    }
  },

  async flushBeforeQuit() {
    await stateCheckpoint.flush(() => persistedSnapshot(get()))
  },

  setPromptWorkspace(workspace) {
    set({ promptWorkspace: workspace, promptWorkspaceError: undefined })
  },

  async savePromptWorkspace(workspace) {
    const target = workspace ?? get().promptWorkspace
    if (!target) throw new Error('Prompt 工作区尚未加载。')
    await window.interviewApi.prompts.save(target)
    set({ promptWorkspace: target, promptWorkspaceError: undefined })
  },

  async applyPromptWorkspace(workspace, schemeId, clearLegacyInstructions = false) {
    const { schemaVersion, settings, providers, documents, importFeedback, projects, capabilityCards, jobCapabilities, preparationTasks, practiceSessions, simulationPlans, simulationSessions, sessions, userProfile } = get()
    const activation = preparePromptSchemeActivation(
      workspace,
      schemeId ?? workspace.currentSchemeId,
      providers
    )
    const targetProviderId = activation.snapshot.model.providerId
    const nextProviders = providers.map((provider) => provider.id === targetProviderId
      ? {
          ...provider,
          model: activation.snapshot.model.model,
          temperature: activation.snapshot.model.temperature,
          maxOutputTokens: activation.snapshot.model.maxOutputTokens
        }
      : provider)
    const nextSettings: AppSettings = {
      ...settings,
      ...(clearLegacyInstructions ? { customInstructions: '' } : {}),
      activeProviderId: targetProviderId,
      answerLength: activation.snapshot.answerLength,
      groundingLevel: activation.snapshot.groundingLevel
    }
    const nextState: PersistedState = {
      schemaVersion,
      settings: nextSettings,
      providers: nextProviders,
      documents,
      importFeedback,
      projects,
      capabilityCards,
      jobCapabilities,
      preparationTasks,
      practiceSessions,
      simulationPlans,
      simulationSessions,
      sessions,
      userProfile
    }
    const previousWorkspace = await window.interviewApi.prompts.load()

    await window.interviewApi.prompts.save(activation.workspace)
    try {
      await stateCheckpoint.save(nextState)
    } catch (error) {
      await window.interviewApi.prompts.save(previousWorkspace).catch(() => undefined)
      throw error
    }

    set({
      promptWorkspace: activation.workspace,
      promptWorkspaceError: undefined,
      settings: nextSettings,
      providers: nextProviders
    })
  },

  async reloadPromptWorkspace() {
    set({ promptWorkspaceLoading: true, promptWorkspaceError: undefined })
    try {
      const workspace = await window.interviewApi.prompts.load()
      set({ promptWorkspace: workspace, promptWorkspaceLoading: false })
    } catch (error) {
      set({
        promptWorkspaceLoading: false,
        promptWorkspaceError: error instanceof Error ? error.message : 'Prompt 工作区加载失败'
      })
    }
  },

  setSettings(patch) {
    set((state) => ({ settings: { ...state.settings, ...patch } }))
    void get().persist()
  },

  setAsrSettings(patch) {
    set((state) => ({ settings: { ...state.settings, asr: { ...state.settings.asr, ...patch } } }))
    void get().persist()
  },

  updateProvider(id, patch) {
    set((state) => ({ providers: state.providers.map((provider) => provider.id === id ? { ...provider, ...patch } : provider) }))
    void get().persist()
  },

  createProject(project) {
    set((state) => ({ projects: [project, ...state.projects.filter((item) => item.id !== project.id)] }))
    void get().persist()
  },

  updateProject(id, project) {
    const now = Date.now()
    set((state) => ({
      projects: state.projects.map((item) => item.id === id
        ? { ...project, links: { ...project.links, jobMatrixIds: [], preparationTaskIds: item.links.preparationTaskIds } }
        : item),
      capabilityCards: state.capabilityCards.map((card) => card.projectId === id && card.projectSnapshotId !== project.currentSnapshotId
        ? { ...card, status: 'source-stale' as const, updatedAt: now }
        : card),
      jobCapabilities: state.jobCapabilities.filter((capability) => capability.projectId !== id),
      preparationTasks: state.preparationTasks.map((task) => task.projectId === id && task.projectSnapshotId !== project.currentSnapshotId && !['completed', 'dismissed'].includes(task.status)
        ? { ...task, status: 'dismissed' as const, updatedAt: now }
        : task)
    }))
    void get().persist()
  },

  removeProject(id) {
    set((state) => ({
      projects: state.projects.filter((item) => item.id !== id),
      capabilityCards: state.capabilityCards.filter((item) => item.projectId !== id),
      jobCapabilities: state.jobCapabilities.filter((item) => item.projectId !== id),
      preparationTasks: state.preparationTasks.filter((item) => item.projectId !== id),
      practiceSessions: state.practiceSessions.filter((item) => item.projectId !== id),
      simulationPlans: state.simulationPlans.filter((item) => item.projectId !== id),
      simulationSessions: state.simulationSessions.filter((item) => item.projectId !== id)
    }))
    void get().persist()
  },

  upsertCapabilityCards(projectId, cards) {
    set((state) => {
      const existingById = new Map(state.capabilityCards.filter((item) => item.projectId === projectId).map((item) => [item.id, item]))
      const merged = cards.map((card) => {
        const existing = existingById.get(card.id)
        return existing && ['confirmed', 'partial', 'rejected'].includes(existing.status) ? existing : card
      })
      // Partial progress or a narrower scanner must never erase confirmed edits/rejections.
      merged.push(...[...existingById.values()].filter((card) => ['confirmed', 'partial', 'rejected'].includes(card.status) && !merged.some((item) => item.id === card.id)))
      const ids = merged.map((item) => item.id)
      const allCards = [...state.capabilityCards.filter((item) => item.projectId !== projectId), ...merged]
      return {
        capabilityCards: allCards,
        jobCapabilities: recalculateJobCapabilityMatrix(state.jobCapabilities, allCards),
        projects: state.projects.map((project) => project.id === projectId ? { ...project, links: { ...project.links, capabilityCardIds: ids }, updatedAt: Date.now() } : project)
      }
    })
    get().regeneratePreparationTasks(projectId)
  },

  updateCapabilityCard(card) {
    set((state) => {
      const capabilityCards = state.capabilityCards.map((item) => item.id === card.id ? card : item)
      return {
        capabilityCards,
        jobCapabilities: recalculateJobCapabilityMatrix(state.jobCapabilities, capabilityCards)
      }
    })
    get().regeneratePreparationTasks(card.projectId)
  },

  async rebuildQualityFilteredPreparation(projectId) {
    const state = get()
    const project = state.projects.find((item) => item.id === projectId)
    if (!project) throw new Error('面试项目不存在。')
    const result = rebuildQualityFilteredPreparation(project, state.capabilityCards, state.preparationTasks)
    set({ capabilityCards: result.capabilityCards,
      jobCapabilities: [...state.jobCapabilities.filter((item) => item.projectId !== projectId), ...result.jobCapabilities],
      preparationTasks: [...state.preparationTasks.filter((item) => item.projectId !== projectId), ...result.preparationTasks],
      projects: state.projects.map((item) => item.id === projectId ? { ...item, links: { ...item.links, jobMatrixIds: result.jobCapabilities.map((row) => row.id), preparationTaskIds: result.preparationTasks.map((task) => task.id) }, updatedAt: Date.now() } : item)
    })
    await get().persist(true)
  },

  upsertJobCapabilities(projectId, capabilities) {
    const ids = capabilities.map((item) => item.id)
    set((state) => ({
      jobCapabilities: [...state.jobCapabilities.filter((item) => item.projectId !== projectId), ...capabilities],
      projects: state.projects.map((project) => project.id === projectId
        ? { ...project, links: { ...project.links, jobMatrixIds: ids }, updatedAt: Date.now() }
        : project)
    }))
    get().regeneratePreparationTasks(projectId)
  },

  regeneratePreparationTasks(projectId) {
    const state = get()
    const project = state.projects.find((item) => item.id === projectId)
    if (!project) throw new Error('面试项目不存在。')
    const projectTasks = generatePreparationTaskSet(
      project,
      state.jobCapabilities.filter((item) => item.projectId === projectId),
      state.capabilityCards.filter((item) => item.projectId === projectId),
      state.preparationTasks.filter((item) => item.projectId === projectId)
    )
    const ids = projectTasks.map((item) => item.id)
    set({
      preparationTasks: [...state.preparationTasks.filter((item) => item.projectId !== projectId), ...projectTasks],
      projects: state.projects.map((item) => item.id === projectId
        ? { ...item, links: { ...item.links, preparationTaskIds: ids }, updatedAt: Date.now() }
        : item)
    })
    void get().persist()
    return projectTasks
  },

  addPreparationTask(task) {
    const errors = validatePreparationTask(task)
    if (errors.length) throw new Error(errors.join(' '))
    set((state) => {
      const duplicate = state.preparationTasks.find((item) => item.dedupeKey === task.dedupeKey && !['completed', 'dismissed'].includes(item.status))
      if (duplicate) return state
      return {
        preparationTasks: [...state.preparationTasks, task],
        projects: state.projects.map((project) => project.id === task.projectId
          ? { ...project, links: { ...project.links, preparationTaskIds: [...new Set([...project.links.preparationTaskIds, task.id])] }, updatedAt: Date.now() }
          : project)
      }
    })
    void get().persist()
  },

  completePreparationTask(taskId, artifact) {
    const state = get()
    const result = completePreparationTaskState({
      taskId,
      artifact,
      tasks: state.preparationTasks,
      cards: state.capabilityCards,
      matrix: state.jobCapabilities
    })
    set({ preparationTasks: result.tasks, capabilityCards: result.cards, jobCapabilities: result.matrix })
    const task = result.tasks.find((item) => item.id === taskId)
    if (task) get().regeneratePreparationTasks(task.projectId)
    else void get().persist()
  },

  updatePreparationTaskStatus(taskId, status) {
    if (status === 'completed') throw new Error('完成任务前必须保存完成产物。')
    set((state) => ({
      preparationTasks: state.preparationTasks.map((task) => task.id === taskId ? transitionPreparationTask(task, status) : task)
    }))
    void get().persist()
  },

  async savePracticeSession(session, tasks) {
    const previousSession = get().practiceSessions.find((item) => item.id === session.id)
    const previousTasks = get().preparationTasks
    const isQualityUpdate = Boolean(previousSession && tasks && session.reviews.some((item) => item.qualityApplied))
    const isFailureUpdate = Boolean(previousSession && JSON.stringify((session.reviews ?? []).map((item) => item.evaluationFailures))
      !== JSON.stringify((previousSession.reviews ?? []).map((item) => item.evaluationFailures)))
    const isNewPlan = session.status === 'planned' && !tasks && !get().practiceSessions.some((item) => item.id === session.id)
    set((state) => ({
      practiceSessions: [session, ...state.practiceSessions.filter((item) => item.id !== session.id)],
      ...(tasks ? { preparationTasks: tasks } : {}),
      projects: state.projects.map((project) => project.id === session.projectId
        ? {
            ...project,
            links: {
              ...project.links,
              practiceSessionIds: [...new Set([...project.links.practiceSessionIds, session.id])],
              ...(tasks ? { preparationTaskIds: [...new Set(tasks.filter((task) => task.projectId === project.id).map((task) => task.id))] } : {})
            },
            updatedAt: Date.now()
          }
        : project)
    }))
    try {
      await get().persist(true)
    } catch (error) {
      // Failed quality + task commits must not display an unsaved grade as saved.
      // Preserve original actual answers and unrelated concurrent edits.
      if ((isQualityUpdate || isFailureUpdate) && get().practiceSessions.find((item) => item.id === session.id) === session) set((state) => {
        const rollbackTasks = Boolean(tasks && state.preparationTasks === tasks)
        return {
          practiceSessions: state.practiceSessions.map((item) => item.id === session.id ? previousSession! : item),
          ...(rollbackTasks ? { preparationTasks: previousTasks,
            projects: state.projects.map((project) => project.id === session.projectId ? { ...project,
              links: { ...project.links, preparationTaskIds: previousTasks.filter((task) => task.projectId === project.id).map((task) => task.id) }
            } : project) } : {})
        }
      })
      // A failed first plan save must not expose an unsaved plan as recoverable.
      // Only roll back this insertion, not concurrent edits or an actual answer.
      if (isNewPlan && get().practiceSessions.find((item) => item.id === session.id) === session) set((state) => ({
        practiceSessions: state.practiceSessions.filter((item) => item.id !== session.id),
        projects: state.projects.map((project) => project.id === session.projectId ? { ...project, links: { ...project.links, practiceSessionIds: project.links.practiceSessionIds.filter((id) => id !== session.id) } } : project)
      }))
      throw error
    }
  },

  async saveSimulationPlan(plan) {
    const previousPlans = get().simulationPlans
    const previousProjects = get().projects
    set((state) => ({
      simulationPlans: [plan, ...state.simulationPlans.filter((item) => item.id !== plan.id)],
      projects: state.projects.map((project) => project.id === plan.projectId
        ? {
            ...project,
            links: { ...project.links, simulationPlanIds: [...new Set([...project.links.simulationPlanIds, plan.id])] },
            updatedAt: Date.now()
          }
        : project)
    }))
    try {
      await get().persist(true)
    } catch (error) {
      set({ simulationPlans: previousPlans, projects: previousProjects })
      throw error
    }
  },

  async saveSimulationSession(session, tasks) {
    const previousSession = get().simulationSessions.find((item) => item.id === session.id)
    const previousTasks = get().preparationTasks
    set((state) => ({
      simulationSessions: [session, ...state.simulationSessions.filter((item) => item.id !== session.id)],
      ...(tasks ? { preparationTasks: tasks } : {}),
      projects: state.projects.map((project) => project.id === session.projectId
        ? {
            ...project,
            links: {
              ...project.links,
              simulationSessionIds: [...new Set([...project.links.simulationSessionIds, session.id])],
              ...(tasks ? { preparationTaskIds: [...new Set(tasks.filter((task) => task.projectId === project.id).map((task) => task.id))] } : {})
            },
            updatedAt: Date.now()
          }
        : project)
    }))
    try {
      await get().persist(true)
    } catch (error) {
      if (get().simulationSessions.find((item) => item.id === session.id) === session) set((state) => {
        const rollbackTasks = Boolean(tasks && state.preparationTasks === tasks)
        return {
          simulationSessions: previousSession
            ? state.simulationSessions.map((item) => item.id === session.id ? previousSession : item)
            : state.simulationSessions.filter((item) => item.id !== session.id),
          ...(rollbackTasks ? { preparationTasks: previousTasks } : {}),
          projects: state.projects.map((project) => project.id === session.projectId ? { ...project,
            links: { ...project.links,
              ...(!previousSession ? { simulationSessionIds: project.links.simulationSessionIds.filter((id) => id !== session.id) } : {}),
              ...(rollbackTasks ? { preparationTaskIds: previousTasks.filter((task) => task.projectId === project.id).map((task) => task.id) } : {})
            }
          } : project)
        }
      })
      throw error
    }
  },

  addDocuments(newDocuments, feedback = []) {
    set((state) => {
      const used = new Set(state.documents.map((document) => document.shortId).filter(Boolean))
      const normalized = newDocuments.map((document) => {
        const base = document.shortId || formatDocumentShortId(document.type, document.createdAt, document.id)
        let shortId = base
        let suffix = 2
        while (used.has(shortId)) { shortId = `${base}-${suffix}`; suffix += 1 }
        used.add(shortId)
        return {
          ...document,
          rootId: document.rootId || document.id,
          version: document.version || 1,
          shortId,
          contentHash: document.contentHash || fingerprintContent(document.content)
        }
      })
      const documents = [...normalized, ...state.documents]
      return {
        documents,
        importFeedback: [...feedback, ...state.importFeedback].slice(0, 40),
        userProfile: normalized.some((document) => document.type === 'resume') && state.userProfile.autoUpdateFromResumes
          ? refreshUserProfile(state.userProfile, documents, state.sessions, 'resume')
          : state.userProfile
      }
    })
    void get().persist()
  },

  updateDocument(id, patch) {
    set((state) => {
      const source = state.documents.find((document) => document.id === id)
      const documents = state.documents.map((document) => document.id === id ? { ...document, ...patch } : document)
      return {
        documents,
        userProfile: source?.type === 'resume' && state.userProfile.autoUpdateFromResumes
          ? refreshUserProfile(state.userProfile, documents, state.sessions, 'resume')
          : state.userProfile
      }
    })
    void get().persist()
  },

  removeDocument(id, mode = 'library-only') {
    set((state) => {
      const source = state.documents.find((document) => document.id === id)
      const documents = state.documents.filter((document) => document.id !== id)
      const sessions = mode === 'everywhere' ? state.sessions.map((session) => ({
        ...session,
        documentIds: session.documentIds.filter((documentId) => documentId !== id),
        binding: session.binding && bindingDocumentIds(session.binding).includes(id)
          ? { ...session.binding, status: 'blocked' as const, issues: ['关联资料已被完全删除。'] }
          : session.binding,
        bindingSnapshot: session.bindingSnapshot && [
          session.bindingSnapshot.primaryResume.id,
          ...session.bindingSnapshot.supplementaryResumes.map((document) => document.id),
          session.bindingSnapshot.jobDescription.id
        ].includes(id) ? undefined : session.bindingSnapshot
      })) : state.sessions
      const projects = state.projects.map((project) => {
        const boundIds = [
          project.binding.primaryResumeId,
          ...project.binding.supplementaryResumeIds,
          project.binding.jobDescriptionId,
          ...project.workMaterialIds
        ]
        return boundIds.includes(id)
          ? { ...project, status: 'blocked' as const, issues: [...new Set([...project.issues, '当前绑定资料已从资料库删除；历史快照仍可查看。'])], updatedAt: Date.now() }
          : project
      })
      const capabilityCards = state.capabilityCards.map((card) => card.sourceAnchors.some((anchor) => anchor.documentId === id)
        ? { ...card, status: 'source-stale' as const, updatedAt: Date.now() }
        : card)
      return {
        documents,
        importFeedback: state.importFeedback.filter((item) => item.documentId !== id),
        projects,
        capabilityCards,
        jobCapabilities: recalculateJobCapabilityMatrix(state.jobCapabilities, capabilityCards),
        sessions,
        userProfile: source?.type === 'resume' && state.userProfile.autoUpdateFromResumes
          ? refreshUserProfile(state.userProfile, documents, sessions, 'resume')
          : state.userProfile
      }
    })
    void get().persist()
  },

  createDocumentRevision(id, patch) {
    const source = get().documents.find((document) => document.id === id)
    if (!source) return undefined
    const createdAt = Date.now()
    const revisionId = globalThis.crypto?.randomUUID?.() ?? `${createdAt}-${Math.random().toString(36).slice(2, 10)}`
    const rootId = source.rootId || source.id
    const version = Math.max(...get().documents.filter((document) => (document.rootId || document.id) === rootId).map((document) => document.version || 1)) + 1
    const used = new Set(get().documents.map((document) => document.shortId).filter(Boolean))
    const baseShortId = formatDocumentShortId(source.type, createdAt, revisionId)
    let shortId = baseShortId
    let suffix = 2
    while (used.has(shortId)) { shortId = `${baseShortId}-${suffix}`; suffix += 1 }
    const structure = parseDocumentStructure(patch.content, source.type, createdAt)
    const revision: KnowledgeDocument = {
      ...source,
      ...patch,
      id: revisionId,
      rootId,
      supersedesId: source.id,
      version,
      shortId,
      contentHash: fingerprintContent(patch.content),
      metadata: {
        ...source.metadata,
        ...(source.type === 'job-description' ? { jobDescription: inferJobDescriptionMetadata(patch.name, patch.content, source.metadata?.jobDescription, structure) } : {}),
        structure
      },
      path: undefined,
      createdAt
    }
    set((state) => {
      const documents = [revision, ...state.documents]
      const capabilityCards = reconcileCardsWithDocumentRevision(state.capabilityCards, revision, createdAt)
      return {
        documents,
        capabilityCards,
        jobCapabilities: recalculateJobCapabilityMatrix(state.jobCapabilities, capabilityCards),
        userProfile: revision.type === 'resume' && state.userProfile.autoUpdateFromResumes
          ? refreshUserProfile(state.userProfile, documents, state.sessions, 'resume')
          : state.userProfile
      }
    })
    void get().persist()
    return revision
  },

  startSession(role, selection, metadata, project) {
    const binding = Array.isArray(selection) ? undefined : selection
    const validation = binding && !project ? validateInterviewBinding(get().documents, binding) : undefined
    if (validation && !validation.ok) throw new Error(validation.issues.join(' '))
    const documentIds: string[] = Array.isArray(selection) ? selection : bindingDocumentIds(selection)
    const session: InterviewSession = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      title: `${role || '未命名岗位'}面试`,
      targetRole: role,
      documentIds,
      ...(binding ? {
        binding: { ...binding, status: 'ready' as const, analyzedAt: Date.now(), issues: [] },
        ...(project
          ? { bindingSnapshot: {
              primaryResume: project.snapshot.documentSnapshot.primaryResume,
              supplementaryResumes: project.snapshot.documentSnapshot.supplementaryResumes,
              supplementaryMaterials: get().documents.filter((item) => binding.supplementaryMaterialIds?.includes(item.id)).map((item) => ({ id: item.id, rootId: item.rootId || item.id, shortId: item.shortId || item.id, version: item.version || 1, name: item.name, type: item.type, contentHash: item.contentHash || '', content: item.content, metadata: item.metadata })),
              jobDescription: project.snapshot.documentSnapshot.jobDescription,
              capturedAt: project.snapshot.capturedAt
            } }
          : validation ? { bindingSnapshot: createBindingSnapshot(validation, Date.now(), get().documents.filter((item) => binding?.supplementaryMaterialIds?.includes(item.id))) } : {})
      } : {}),
      ...(project ? { projectId: project.projectId, projectSnapshot: project.snapshot } : {}),
      transcripts: [],
      answers: [],
      startedAt: Date.now(),
      ...metadata
    }
    set((state) => ({
      sessions: [session, ...state.sessions],
      projects: project ? state.projects.map((item) => item.id === project.projectId
        ? { ...item, links: { ...item.links, formalSessionIds: [...new Set([...item.links.formalSessionIds, session.id])] }, updatedAt: Date.now() }
        : item) : state.projects,
      activeSessionId: session.id
    }))
    void get().persist()
    return session
  },

  endSession() {
    const activeId = get().activeSessionId
    if (!activeId) return
    set((state) => {
      const sessions = state.sessions.map((session) => session.id === activeId ? { ...session, endedAt: Date.now() } : session)
      return {
        sessions,
        activeSessionId: undefined,
        userProfile: state.userProfile.autoUpdateFromReviews
          ? refreshUserProfile(state.userProfile, state.documents, sessions, 'review')
          : state.userProfile
      }
    })
    void get().persist()
  },

  deleteSession(sessionId) {
    set((state) => ({
      sessions: state.sessions.filter((session) => session.id !== sessionId),
      activeSessionId: state.activeSessionId === sessionId ? undefined : state.activeSessionId
    }))
    void get().persist()
  },

  async saveIntentReview(sessionId, review) {
    validateIntentReview(review)
    const session = get().sessions.find((item) => item.id === sessionId)
    if (!session || intentReviewHash(session) !== review.sourceHash) throw new Error('原始对话已变化，未覆盖记录，请重新核对。')
    const previous = session.intentReview
    set((state) => ({ sessions: state.sessions.map((item) => item.id === sessionId ? { ...item, intentReview: review } : item) }))
    try { await get().persist(true) }
    catch (error) {
      set((state) => ({ sessions: state.sessions.map((item) => item.id === sessionId && item.intentReview === review ? { ...item, intentReview: previous } : item) }))
      throw error
    }
  },

  updateUserProfileSettings(patch) {
    set((state) => ({ userProfile: { ...state.userProfile, ...patch } }))
    void get().persist()
  },

  setUserProfileManualNotes(notes) {
    set((state) => ({ userProfile: setUserProfileManualNotes(state.userProfile, notes) }))
    void get().persist()
  },

  refreshUserProfile(reason = 'manual') {
    set((state) => ({ userProfile: refreshUserProfile(state.userProfile, state.documents, state.sessions, reason) }))
    void get().persist()
  },

  restoreUserProfileRevision(revision) {
    set((state) => {
      const userProfile = restoreUserProfileRevision(state.userProfile, revision)
      return userProfile ? { userProfile } : state
    })
    void get().persist()
  },

  clearUserProfile() {
    set({ userProfile: createEmptyUserProfile() })
    void get().persist()
  },

  registerGroupIdentity(event, source) {
    let persist = false
    set((state) => ({ sessions: state.sessions.map((session) => {
      if (session.id !== event.sessionId) return session
      const next = registerGroupIdentity(session, event, source)
      if (next !== session) persist = next.groupInterview?.participants.length !== session.groupInterview?.participants.length || next.groupInterview?.identityNotes !== session.groupInterview?.identityNotes || next.transcripts.some((segment, index) => segment.kind === 'final' && segment !== session.transcripts[index])
      return next
    }) }))
    if (persist) void get().persist()
  },
  assignGroupParticipant(sessionId, participantId, role, name) {
    set((state) => ({ sessions: state.sessions.map((session) => session.id === sessionId ? assignGroupParticipant(session, participantId, role, name) : session) }))
    void get().persist()
  },
  mergeGroupParticipants(sessionId, fromId, intoId) {
    set((state) => ({ sessions: state.sessions.map((session) => session.id === sessionId ? mergeGroupParticipants(session, fromId, intoId) : session) }))
    void get().persist()
  },
  assignGroupSegment(sessionId, segmentId, participantId) {
    set((state) => ({ sessions: state.sessions.map((session) => session.id === sessionId ? assignGroupSegment(session, segmentId, participantId) : session) }))
    void get().persist()
  },
  appendTranscript(segment) {
    const activeId = get().activeSessionId
    if (!activeId) return
    set((state) => ({
      sessions: state.sessions.map((session) => session.id === activeId
        ? {
            ...session,
            transcripts: [
              ...session.transcripts.filter((item) => {
                if (item.kind !== 'partial') return true
                return segment.sourceSpeaker ? item.sourceSpeaker !== segment.sourceSpeaker : item.speaker !== segment.speaker
              }),
              segment
            ]
          }
        : session)
    }))
    if (segment.kind === 'final') void get().persist()
  },

  upsertPartialTranscript(segment) {
    const activeId = get().activeSessionId
    if (!activeId) return
    set((state) => ({
      sessions: state.sessions.map((session) => session.id === activeId
        ? {
            ...session,
            transcripts: [
              ...session.transcripts.filter((item) => !(item.kind === 'partial' && item.speaker === segment.speaker)),
              segment
            ]
          }
        : session)
    }))
  },

  addAnswer(answer) {
    const requestId = answer.runtimeLatency?.requestId ?? answer.promptTrace?.runtimeLatency?.requestId
    const presentation = requestId && answerPresentations.get(requestId)
    if (requestId && presentation) answer = applyAnswerPresentation(answer, requestId, presentation)
    if (requestId && answerSupportUpdates.has(requestId)) answer = applySpeechSupportUpdate(answer, answerSupportUpdates.get(requestId)!)
    const activeId = get().activeSessionId
    if (!activeId) return
    set((state) => ({
      sessions: state.sessions.map((session) => session.id === activeId
        ? (() => {
            const previous = session.groundingSummary
            const answerCount = (previous?.answerCount ?? 0) + 1
            const evidencePercent = Math.round(((previous?.evidencePercent ?? 0) * (answerCount - 1) + (answer.sourceMix?.evidencePercent ?? 0)) / answerCount)
            return {
              ...session,
              answers: [...session.answers, answer],
              ...(answer.groundingLevel && answer.groundingPolicy ? {
                groundingSummary: {
                  answerCount,
                  latestLevel: answer.groundingLevel,
                  latestPolicy: answer.groundingPolicy,
                  evidencePercent,
                  generalPercent: 100 - evidencePercent
                }
              } : {})
            }
          })()
        : session)
    }))
    void get().persist()
  },

  recordAnswerPresentation(requestId, at, surface) {
    if (answerPresentations.has(requestId) || !Number.isFinite(at) || at <= 0) return
    const presentation = { at, surface }
    answerPresentations.set(requestId, presentation)
    if (answerPresentations.size > 500) answerPresentations.delete(answerPresentations.keys().next().value!)
    let changed = false
    const sessions = get().sessions.map((session) => {
      const answers = session.answers.map((answer) => {
        const next = applyAnswerPresentation(answer, requestId, presentation)
        if (next !== answer) changed = true
        return next
      })
      return answers.some((answer, index) => answer !== session.answers[index]) ? { ...session, answers } : session
    })
    if (changed) { set({ sessions }); void get().persist() }
  },

  recordAnswerSupport(chunk) {
    if (!chunk.supportUpdate || !chunk.speechSupport) return
    answerSupportUpdates.set(chunk.requestId, chunk)
    if (answerSupportUpdates.size > 500) answerSupportUpdates.delete(answerSupportUpdates.keys().next().value!)
    let changed = false
    const sessions = get().sessions.map((session) => {
      const answers = session.answers.map((answer) => {
        const updated = applySpeechSupportUpdate(answer, chunk)
        if (updated !== answer) changed = true
        return updated
      })
      return answers.some((answer, index) => answer !== session.answers[index]) ? { ...session, answers } : session
    })
    if (changed) { set({ sessions }); void get().persist() }
  },

  async confirmAnswerFact(text) {
    const content = text.trim(), sessionId = get().activeSessionId
    if (!sessionId || !content || content.length > 2000) throw new Error('请填写本场已确认的信息，最多2000字。')
    if (redactCredentialText(content) !== content) throw new Error('补充信息包含凭据，请移除密钥或密码后保存。')
    const session = get().sessions.find((item) => item.id === sessionId)
    if (!session || session.endedAt) throw new Error('当前面试已结束，请在新面试中补充。')
    if ((session.confirmedAnswerFacts?.length ?? 0) >= 12) throw new Error('本场已有12条补充，请整理为资料库材料后使用。')
    const item = { id: `confirmed-detail-${crypto.randomUUID()}`, text: content, createdAt: Date.now() }
    set((state) => ({ sessions: state.sessions.map((row) => row.id === sessionId ? { ...row, confirmedAnswerFacts: [...(row.confirmedAnswerFacts ?? []), item] } : row) }))
    try { await get().persist(true) } catch (error) {
      set((state) => ({ sessions: state.sessions.map((row) => row.id === sessionId ? { ...row, confirmedAnswerFacts: row.confirmedAnswerFacts?.filter((fact) => fact.id !== item.id) } : row) }))
      throw error
    }
  },

  rememberAiDraft(text) {
    const activeId = get().activeSessionId
    const safe = redactCredentialText(text).trim().slice(0, 4000)
    if (!activeId || safe.length < 20) return
    set((state) => ({ sessions: state.sessions.map((session) => session.id === activeId && !session.styleExcludedAiDrafts?.includes(safe)
      ? { ...session, styleExcludedAiDrafts: [...(session.styleExcludedAiDrafts ?? []), safe] } : session) }))
    void get().persist()
  },

  updateAnswerComparison(answerId, comparison) {
    set((state) => ({
      sessions: state.sessions.map((session) => ({
        ...session,
        answers: session.answers.map((answer) => answer.id === answerId
          ? (() => {
            const updated = {
              ...answer,
              comparisons: [
                ...(answer.comparisons ?? []).filter((item) => item.providerId !== comparison.providerId || item.model !== comparison.model),
                comparison
              ]
            }
            const pending = answerSupportUpdates.get(comparison.promptTrace?.runtimeLatency?.requestId ?? '')
            return pending ? applySpeechSupportUpdate(updated, pending) : updated
          })()
          : answer)
      }))
    }))
    void get().persist()
  },

  toggleAnswerImportant(sessionId, answerId) {
    set((state) => ({
      sessions: state.sessions.map((session) => session.id === sessionId
        ? {
            ...session,
            answers: session.answers.map((answer) => answer.id === answerId
              ? { ...answer, important: !answer.important }
              : answer)
          }
        : session)
    }))
    void get().persist()
  },

  setInterviewRuntime(patch) {
    set((state) => ({ interviewRuntime: { ...state.interviewRuntime, ...patch } }))
  }
}))

export function currentSession(state: AppStore): InterviewSession | undefined {
  return state.sessions.find((session) => session.id === state.activeSessionId)
}
