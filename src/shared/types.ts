import type { QuestionGenerationInput, QuestionGenerationMetadata, QuestionGenerationProgress, QuestionGenerationResult, QuestionGenerationTrace } from './questionGeneration'
import type { HistoryBankQuestion, HistoryQuestionRef } from './questionBankHistory'
import type { QuestionBankWorkspace } from './questionBank'
import type { NaturalPreparationInput, NaturalPreparationStatus } from './naturalPreparation'
import type { SpeechSampleInput, SpeechStyleMode, SpeechStyleWorkspace } from './speechStyle'
import type { SpeechHistoryImportInput, SpeechHistoryItem } from './speechHistory'
import type { SpeechAnalysisInput, SpeechAnalysisPreview, SpeechAnalysisContent } from './speechAnalysis'
import type { GroupInterviewConfig, GroupInterviewState, SpeakerIdentityStatus } from './groupInterview'

/** `mixed` is a single physical microphone source such as a phone on speaker.
 * Its speakers are intentionally not guessed. */
export type Speaker = 'interviewer' | 'candidate' | 'mixed'
export type TranscriptKind = 'partial' | 'final'
export type AnswerLength = 'one-line' | 'brief' | 'standard' | 'detailed' | 'deep' | 'adaptive'
export type TriggerMode = 'fast' | 'balanced' | 'stable'
/** The local, explainable dialogue classification used to choose an assistance flow. */
export type DialogueAct = 'question' | 'directive' | 'follow-up' | 'challenge' | 'clarification' | 'chat' | 'feedback'
export type InteractionMode = 'question' | 'chat'
export type AsrMode = 'demo' | 'local-funasr' | 'cloud-realtime' | 'cloud'
export type StreamingAsrProtocol = 'openai-realtime' | 'dashscope-paraformer' | 'custom-json'
export type CloudAsrPresetId = 'openai-fast' | 'openai-accurate' | 'groq-fast' | 'groq-accurate' | 'siliconflow-sensevoice' | 'siliconflow-telespeech' | 'custom'
export type RealtimeAsrPresetId = 'openai-live' | 'dashscope-paraformer' | 'custom'
export type RealtimeAsrDelay = 'low' | 'medium' | 'high'
export type LocalAsrDevice = 'cpu' | 'gpu'
export type AudioRoutingMode = 'speakers' | 'headphones' | 'phone'
export type LocalAsrState = 'not-ready' | 'ready' | 'starting' | 'running' | 'stopped' | 'port-conflict' | 'error'
export type ProviderKind = 'mock' | 'openai-compatible' | 'anthropic' | 'gemini'
export type AnswerLanguage = 'zh' | 'en'
export type AnswerFramework = 'star' | 'direct'
export type LanguageMode = 'auto' | 'zh' | 'en'
export type OcrState = 'not-ready' | 'preparing' | 'ready' | 'error'
export type GroundingLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10
export type PromptModuleOrigin = 'system-default' | 'user-custom'
export type PromptModuleCategory = 'system' | 'grounding' | 'answer' | 'output' | 'context'
export type PromptWorkspaceMode = 'basic' | 'advanced'
export type PromptWarningSeverity = 'advisory' | 'high-risk'
export type KnowledgeDocumentType = 'resume' | 'job-description' | 'project' | 'portfolio' | 'other'
export type ResumeSectionKind = 'overview' | 'skills' | 'work' | 'internship' | 'projects' | 'education' | 'awards' | 'pending'
export type JobDescriptionSectionKind = 'company' | 'role' | 'responsibilities' | 'requirements' | 'bonus' | 'other'
export type DocumentSectionKind = ResumeSectionKind | JobDescriptionSectionKind

export interface TranscriptSegment {
  speechDeliveryMode?: 'read-aloud' | 'natural'
  speakerVerification?: 'separate-channel' | 'voiceprint' | 'unknown' | 'user-confirmed'
  participantId?: string
  utteranceId?: string
  speakerIdentity?: SpeakerIdentityStatus
  speakerSimilarity?: number
  speakerAssignment?: 'user' | 'automatic'
  speakerConfidence?: number
  audioDurationMs?: number
  voicedDurationMs?: number
  asrCorrectionFailed?: boolean
  id: string
  speaker: Speaker
  /** Physical input route, retained when local phone voiceprint resolves a
   * mixed microphone into a verified role. */
  sourceSpeaker?: Speaker
  text: string
  kind: TranscriptKind
  timestamp: number
  language?: AnswerLanguage
  languageConfidence?: number
  /** Persisted local classification for review; absent on records created before 0.5. */
  interactionMode?: InteractionMode
  dialogueAct?: DialogueAct
}

export interface DocumentStructuredBlock {
  id: string
  kind: DocumentSectionKind
  title: string
  text: string
  sourceStart: number
  sourceEnd: number
  sourcePages: number[]
  confidence: number
  needsReview: boolean
}

export interface DocumentStructure {
  /** Bumped when local structure rules change so stored documents are rebuilt safely. */
  schemaVersion: 2
  generatedAt: number
  classifier: 'local-rules'
  blocks: DocumentStructuredBlock[]
}

export interface JobDescriptionMetadata {
  companyName: string
  jobRequirements: string
  jobTitle?: string
  responsibilities?: string
  bonus?: string
  other?: string
  department?: string
  seniority?: string
  location?: string
  salary?: string
  source?: string
}

export interface DocumentMetadata {
  publicSource?: { url: string; title: string; retrievedAt: number; originalCharacters: number; importedCharacters: number }
  displayName?: string
  jobDescription?: JobDescriptionMetadata
  structure?: DocumentStructure
}

export interface KnowledgeDocument {
  id: string
  name: string
  type: KnowledgeDocumentType
  content: string
  path?: string
  createdAt: number
  /** Internal version chain. Optional only so pre-P3 local state remains readable before migration. */
  rootId?: string
  version?: number
  supersedesId?: string
  /** Short code shown to the user, for example CV-20260904-A8F3. */
  shortId?: string
  contentHash?: string
  metadata?: DocumentMetadata
  extraction?: {
    method: 'native' | 'ocr' | 'mixed'
    pageCount: number
    ocrPages: number[]
    cachedPages: number[]
    failedPages: number[]
    averageConfidence?: number
    engine?: 'PP-OCRv5-mobile'
  }
}

export type DocumentReadiness = 'ready' | 'attention' | 'needs-review'

export interface DocumentAssessment {
  readiness: DocumentReadiness
  label: string
  summary: string
  reasons: string[]
}

export type DocumentImportStatus = 'success' | 'warning' | 'error'

export interface DocumentImportFeedback {
  id: string
  fileName: string
  documentId?: string
  status: DocumentImportStatus
  summary: string
  details: string[]
  createdAt: number
}

export interface DocumentSourceStatus {
  state: 'available' | 'missing' | 'untracked'
  message: string
}

export interface DocumentOpenResult {
  opened: boolean
  message: string
}

export interface ProviderProfile {
  id: string
  name: string
  kind: ProviderKind
  endpoint: string
  model: string
  /** Connection-test/new-scheme default; never overrides a published scheme. */
  connectionModel?: string
  enabled: boolean
  temperature: number
  maxOutputTokens: number
  hasApiKey?: boolean
}

export interface PromptValidationWarning {
  code: string
  severity: PromptWarningSeverity
  message: string
  moduleId?: string
}

export interface PromptModule {
  /** AI-generated strategies are scoped to the selected interview sources, never silently reused for another role. */
  sourceScope?: { jobDescriptionId: string; resumeIds: string[]; materialIds: string[] }
  id: string
  key: string
  label: string
  technicalName: string
  description: string
  impact: string
  category: PromptModuleCategory
  content: string
  enabled: boolean
  editable: boolean
  origin: PromptModuleOrigin
  templateRevision: string
  order: number
  warnings: PromptValidationWarning[]
}

export interface GroundingPromptDimensions {
  materialPriority: number
  externalKnowledgeUsage: number
  inferenceLevel: number
  answerExpansion: number
  expressionFreedom: number
  exampleUsage: string
  personalFactProtection: string
}

export interface GroundingPromptPreset {
  level: GroundingLevel
  name: string
  shortName: string
  description: string
  prompt: string
  dimensions: GroundingPromptDimensions
  origin: PromptModuleOrigin
  templateRevision: string
}

export interface PromptModelConfig {
  providerId: string
  model: string
  temperature: number
  maxOutputTokens: number
}

export interface PromptSchemeSnapshot {
  /** Absent in <=0.5.7: legacy grounding semantics. Never reinterpret old versions. */
  naturalAnswer?: NaturalAnswerConfiguration
  groundingLevel: GroundingLevel
  answerLength: AnswerLength
  modules: PromptModule[]
  groundingPrompts: Record<GroundingLevel, GroundingPromptPreset>
  model: PromptModelConfig
}

export interface NaturalAnswerConfiguration {
  version: 1
  levelMeaning: 'specificity'
  supplementPolicy: 'anchored-actions-qualitative' | 'facts-only' | 'facts-first-inference'
  intentPolicyVersion?: 1 | 2 | 3 | 4 | 5 | 6
  styleMode: 'natural' | 'personal'
  preparationModel: PromptModelConfig
}

export interface SpeechSupplement {
  text: string
  anchor: string
  kind: 'action' | 'qualitative-result' | 'method'
  reason: string
  status: 'pending-confirmation'
  basis?: 'personal' | 'general'
  sourceId?: string
  start?: number
  end?: number
}

export interface SpeechAnswerSupport {
  verifiedBody?: { kind: 'known-quantity'; factId: string; sourceId: string; modelNeedsInput: string[] }
  gapType?: 'personal-fact' | 'permission'
  effectiveAnswerPolicy?: import('./answerPolicy').EffectiveAnswerPolicy
  optionalPreparation?: string[]
  sourceCheck?: import('./sourceQuoteStream').SourceQuoteCheck
  derivedFields?: Array<'citations' | 'supplements' | 'needsInput'>
  version: 1 | 2 | 3
  status: 'pending' | 'complete' | 'partial' | 'invalid'
  citations: number[]
  supplements: SpeechSupplement[]
  warnings: string[]
  needsInput?: string[]
  parts?: Record<'citations' | 'supplements' | 'intent' | 'needsInput', 'valid' | 'missing' | 'invalid'>
  repair?: { state: 'pending' | 'running' | 'complete' | 'failed' | 'cancelled'; message?: string; answerHash: string; requestId?: string; trace?: StructuredModelRequestTrace }
  /** A concise model interpretation, not ground truth or chain-of-thought. */
  intent?: { act: DialogueAct; focus: string; questionQuote: string }
}

export interface PromptSchemeDraft {
  baseVersionId: string
  updatedAt: number
  snapshot: PromptSchemeSnapshot
}

export interface PromptScheme {
  id: string
  name: string
  source: PromptModuleOrigin
  activeVersionId: string
  createdAt: number
  updatedAt: number
  draft?: PromptSchemeDraft
}

export interface PromptSchemeVersion {
  id: string
  schemeId: string
  version: number
  schemeName: string
  createdAt: number
  updatedAt: number
  notes: string
  templateRevision: string
  snapshot: PromptSchemeSnapshot
}

export interface PromptTemplateUpdate {
  fromRevision: string
  toRevision: string
  availableVersionId: string
  detectedAt: number
}

export interface PromptWorkspace {
  preparationBudgetUpgradeVersion?: 1
  intentUpgradeVersion?: 1 | 2 | 3 | 4 | 5 | 6
  configuration?: {
    schemaVersion: 1
    current: Record<string, string>
    revisions: PromptConfigurationRevision[]
    archivedDrafts: Array<{ schemeId: string; archivedAt: number; label: string; draft: PromptSchemeDraft }>
  }
  schemaVersion: 1
  templateRevision: string
  currentSchemeId: string
  mode: PromptWorkspaceMode
  /** When enabled, live final answers pause after local Prompt assembly and
   * require an explicit confirmation before any model request is sent. */
  reviewBeforeSend: boolean
  schemes: PromptScheme[]
  versions: PromptSchemeVersion[]
  templateUpdate?: PromptTemplateUpdate
  createdAt: number
  updatedAt: number
}

export interface PromptConfigurationRevision {
  id: string
  schemeId: string
  revision: number
  checkpointId: string
  createdAt: number
  notes: string
  snapshot: PromptSchemeSnapshot
}

export interface PromptResolvedModule {
  id: string
  label: string
  description: string
  category: PromptModuleCategory
  content: string
  origin: PromptModuleOrigin | 'runtime'
  editable: boolean
  included: boolean
  inclusionReason: string
  order: number
}

export interface PromptMessage {
  role: 'system' | 'user'
  content: string
}

export interface PromptProviderRequestSnapshot {
  providerId: string
  providerKind: ProviderKind
  model: string
  endpoint: string
  body: Record<string, unknown>
}

export type RuntimeLatencyStatus = 'running' | 'completed' | 'failed' | 'cancelled'

/** Renderer-observed stages before the model request. All values are Unix
 * timestamps so the main process can append provider stages without relying
 * on a second clock origin. */
export interface RuntimeLatencySeed {
  origin: 'live-answer' | 'prompt-test' | 'comparison'
  asrMode?: AsrMode
  audioStartedAt?: number
  /** Speech endpoint with explicit measurement source. Never ASR final arrival. */
  audioEndedAt?: number
  audioEndSource?: 'capture' | 'fixture' | 'capture-estimate'
  asrPartialAt?: number
  asrStableAt?: number
  questionFinalizedAt?: number
  contextReadyAt?: number
  contextPreparationIssue?: string
}

/** Secret-free, persisted timing evidence for one model request. */
export interface RuntimeLatencyTrace extends RuntimeLatencySeed {
  firstMeaningfulSentenceAt?: number
  /** Parsed speech, excluding provider metadata. Not proof of semantic quality. */
  firstBodyCharacterAt?: number
  lastBodyChunkAt?: number
  bodyChunkCount?: number
  maxBodyChunkGapMs?: number
  /** Renderer presentation acknowledgement, not IPC receive time. */
  firstBodyVisibleAt?: number
  presentationSurface?: 'main' | 'panel'
  requestId: string
  providerId: string
  model: string
  status: RuntimeLatencyStatus
  promptAssembledAt: number
  llmRequestAt: number
  firstTokenAt?: number
  fullResponseAt?: number
  failedAt?: number
  cancelledAt?: number
  error?: string
  contextPreparedBeforeQuestionFinalized: boolean
}

export interface ProviderTokenUsage {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
  cachedInputTokens?: number
  uncachedInputTokens?: number
  reasoningTokens?: number
}

export interface PromptExecutionTrace {
  spokenTaskContract?: import('./spokenTask').SpokenTaskContract
  conversationMemory?: import('./conversationMemory').ConversationMemory
  contextBudget?: import('./conversationMemory').ContextBudgetReport
  /** Provider-reported values only; absent means not reported, never an estimate. */
  tokenUsage?: ProviderTokenUsage
  responseModel?: string
  finishReason?: string
  levelMeaning?: 'specificity'
  supplementPolicy?: NaturalAnswerConfiguration['supplementPolicy']
  speechProtocol?: 1 | 2 | 3 | 4
  effectiveAnswerPolicy?: import('./answerPolicy').EffectiveAnswerPolicy
  styleVersionId?: string
  preparationVersionId?: string
  schemeId: string
  schemeName: string
  versionId: string
  version: number
  versionSource: 'published' | 'draft'
  groundingLevel: GroundingLevel
  answerLength: AnswerLength
  stage: GenerateAnswerRequest['stage']
  interactionMode: InteractionMode
  language: AnswerLanguage
  framework: AnswerFramework
  model: PromptModelConfig
  modules: PromptResolvedModule[]
  messages: PromptMessage[]
  providerRequest: PromptProviderRequestSnapshot
  assembledAt: number
  runtimeLatency?: RuntimeLatencyTrace
}

export interface AsrSettings {
  mode: AsrMode
  localEndpoint: string
  localDevice: LocalAsrDevice
  localAutoStart: boolean
  localAutoRestart: boolean
  cloudEndpoint: string
  cloudModel: string
  cloudProviderId: string
  cloudPresetId: CloudAsrPresetId
  realtimeEndpoint: string
  realtimeModel: string
  realtimeProtocol: StreamingAsrProtocol
  realtimePresetId: RealtimeAsrPresetId
  realtimeDelay: RealtimeAsrDelay
  realtimeVadSilenceMs: number
  /** External speakers are more prone to echo; source routing plus optional echo suppression keeps the channels distinct. */
  audioRouting: AudioRoutingMode
  /** Enables explicit, session-only candidate voiceprint verification for the phone single-microphone route. */
  phoneVoiceprintEnabled: boolean
  transcribeCandidate: boolean
  speakerEchoSuppression: boolean
  languageMode: LanguageMode
}

export interface RealtimeAsrOpenInput {
  providerId: string
  endpoint: string
  model: string
  protocol: StreamingAsrProtocol
  delay: RealtimeAsrDelay
  vadSilenceMs: number
  languages: string[]
  speaker: Speaker
}

export interface RealtimeAsrEvent {
  sessionId: string
  type: 'status' | 'partial' | 'final' | 'error'
  status?: 'connecting' | 'connected' | 'reconnecting' | 'closed'
  speaker?: Speaker
  text?: string
  itemId?: string
  message?: string
  reconnectAttempt?: number
  language?: AnswerLanguage
  languageConfidence?: number
}

export interface LocalAsrStatus {
  state: LocalAsrState
  installed: boolean
  managed: boolean
  endpoint: string
  device: LocalAsrDevice
  pid?: number
  message: string
  progress?: LocalAsrProgress
  updatedAt: number
}

export type LocalAsrProgressPhase =
  | 'idle'
  | 'checking-service'
  | 'checking-runtime'
  | 'checking-device'
  | 'preparing-environment'
  | 'installing-dependencies'
  | 'installing-pytorch'
  | 'verifying-runtime'
  | 'preparing-models'
  | 'loading-models'
  | 'complete'
  | 'error'

export interface LocalAsrProgress {
  phase: LocalAsrProgressPhase
  current: number
  total: number
}

export interface OcrStatus {
  state: OcrState
  installed: boolean
  message: string
  updatedAt: number
}

export interface OcrProgress {
  fileName: string
  stage: 'detecting' | 'native-text' | 'cache' | 'ocr' | 'complete' | 'error'
  current: number
  total: number
  message: string
}

export interface AppSettings {
  uiTheme: import('./uiTheme').UiTheme
  rolePreparation?: import('./rolePreparation').RolePreparationSettings
  modelBindings?: import('./modelCatalog').ModelBindings
  groupInterview?: GroupInterviewConfig
  activeProviderId: string
  answerLength: AnswerLength
  triggerMode: TriggerMode
  /**
   * Merge adjacent final ASR fragments before deciding that the interviewer
   * has completed one turn. This prevents short endpoint pauses and ASR
   * revisions from turning one follow-up into several incomplete questions.
   */
  turnMergeGapMs: number
  alwaysOnTop: boolean
  captureProtection: boolean
  compactMode: boolean
  panelOpacity: number
  customInstructions: string
  /** 1 means evidence-only; 10 means generic practice guidance without invented first-person claims. */
  groundingLevel: GroundingLevel
  asr: AsrSettings
}

export interface InterviewBinding {
  supplementaryMaterialIds?: string[]
  primaryResumeId: string
  supplementaryResumeIds: string[]
  jobDescriptionId: string
  status: 'not-started' | 'analyzing' | 'ready' | 'blocked'
  analyzedAt?: number
  issues?: string[]
  analysis?: InterviewContextAnalysis
}

export interface InterviewContextAnalysis {
  engine: 'local-structured-v1'
  sourceFingerprint: string
  readyAt: number
  /** Exact name extracted from bound resume text when the source labels it. */
  candidateName?: string
  /** Compact, traceable facts prepared from all bound resumes before the interview starts. */
  candidateFacts: string[]
  resumeSkills: string[]
  resumeProjects: string[]
  resumeHighlights: string[]
  jobCompany: string
  jobTitle?: string
  jobKeywords: string[]
  pendingItems: string[]
  notes: string[]
}

export interface DocumentSessionSnapshot {
  id: string
  rootId: string
  shortId: string
  version: number
  name: string
  type: KnowledgeDocumentType
  contentHash: string
  content: string
  metadata?: KnowledgeDocument['metadata']
}

export interface InterviewBindingSnapshot {
  supplementaryMaterials?: DocumentSessionSnapshot[]
  primaryResume: DocumentSessionSnapshot
  supplementaryResumes: DocumentSessionSnapshot[]
  jobDescription: DocumentSessionSnapshot
  capturedAt: number
}

export type InterviewProjectStatus = 'draft' | 'ready' | 'blocked' | 'needs-reanalysis'

export interface InterviewProjectDocumentSnapshot {
  id: string
  revision: number
  reason: 'created' | 'binding-changed' | 'reanalyzed'
  primaryResume: DocumentSessionSnapshot
  supplementaryResumes: DocumentSessionSnapshot[]
  jobDescription: DocumentSessionSnapshot
  workMaterials: DocumentSessionSnapshot[]
  capturedAt: number
}

export interface InterviewProjectLinks {
  capabilityCardIds: string[]
  jobMatrixIds: string[]
  preparationTaskIds: string[]
  practiceSessionIds: string[]
  simulationPlanIds: string[]
  simulationSessionIds: string[]
  formalSessionIds: string[]
}

/** Shared aggregate root for every preparation and interview artifact. */
export interface InterviewProject {
  id: string
  name: string
  companyName: string
  targetRole: string
  round: string
  interviewDate?: number
  binding: InterviewBinding
  workMaterialIds: string[]
  status: InterviewProjectStatus
  issues: string[]
  currentSnapshotId: string
  snapshots: InterviewProjectDocumentSnapshot[]
  links: InterviewProjectLinks
  createdAt: number
  updatedAt: number
}

export interface InterviewProjectSessionSnapshot {
  projectId: string
  projectName: string
  companyName: string
  targetRole: string
  round: string
  documentSnapshot: InterviewProjectDocumentSnapshot
  capturedAt: number
}

export type CapabilityCardStatus = 'pending' | 'confirmed' | 'partial' | 'rejected' | 'source-stale'
export type CapabilityFactStatus = 'pending' | 'confirmed' | 'rejected' | 'source-stale'
export type CapabilityFactKind = 'role' | 'action' | 'result' | 'metric' | 'tool' | 'time' | 'team'

export interface SourceAnchor {
  documentId: string
  documentRootId: string
  documentName: string
  documentVersion: number
  contentHash: string
  page?: number
  range: { start: number; end: number }
  quote: string
}

export interface CapabilityFact {
  id: string
  kind: CapabilityFactKind
  /** Exact model/local candidate before any user edit. */
  originalText: string
  /** User-approved wording; never overwrites originalText or source.quote. */
  confirmedText?: string
  status: CapabilityFactStatus
  source: SourceAnchor
}

export interface CapabilityMetric extends CapabilityFact {
  kind: 'metric'
  value: string
  unit: string
}

/** Project-scoped personal evidence card. It is not a free-form profile summary. */
export interface CapabilityCard {
  id: string
  projectId: string
  projectSnapshotId: string
  name: string
  status: CapabilityCardStatus
  confirmedRoles: CapabilityFact[]
  pendingRoles: CapabilityFact[]
  confirmedActions: CapabilityFact[]
  confirmedResults: CapabilityFact[]
  confirmedMetrics: CapabilityMetric[]
  toolsAndMethods: CapabilityFact[]
  timeInfo?: CapabilityFact
  teamInfo?: CapabilityFact
  unknowns: string[]
  capabilityDirections: string[]
  questionTypes: string[]
  sourceAnchors: SourceAnchor[]
  completeness: number
  extractionSource: 'local-rules' | 'model-assisted'
  extractionWarnings: string[]
  createdAt: number
  updatedAt: number
}

/** Immutable evidence at plan creation; never reconstructed from today's cards. */
export interface PracticeCardSnapshot {
  version: 1
  projectId: string
  projectSnapshotId: string
  capturedAt: number
  cardIds: string[]
  missingCardIds: string[]
  cards: Array<{ id: string; name: string; status: CapabilityCardStatus; updatedAt: number; facts: CapabilityFact[]; unknowns: string[] }>
}

export interface PracticeCardChanges {
  status: 'recorded' | 'unrecorded'
  previousCapturedAt?: number
  currentCapturedAt?: number
  changes: Array<{
    cardId: string; cardName: string; factId: string; kind: CapabilityFactKind
    change: 'added' | 'confirmed' | 'edited' | 'removed' | 'status-changed' | 'source-changed'
    previous?: CapabilityFact
    current?: CapabilityFact
  }>
  unavailableCardIds: string[]
  note: string
}

/** Common read-only presentation, with no model-generated progress verdict. */
export interface PracticeRecordComparison {
  previous: { sessionId: string; endedAt: number }
  current: { sessionId: string; endedAt: number }
  directionComparisons: SimulationDirectionComparison[]
  cardChanges: PracticeCardChanges
  openTasks: { id: string; title: string; reason: string; status: PreparationTaskStatus; questionIds: string[]; question?: string }[]
  unavailableTaskIds: string[]
  note: string
}

export interface CapabilityExtractionInput {
  projectId: string
  useModel?: boolean
  requestId?: string
}

export interface PreparationAnalysisProgress {
  requestId: string
  projectId: string
  completed: number
  total: number
  message: string
  cards?: CapabilityCard[]
  operation?: 'capability-extraction' | 'job-analysis'
}

export interface CapabilityExtractionResult {
  projectId: string
  cards: CapabilityCard[]
  warnings: string[]
  providerId: string
  usedModel: boolean
  processedBlocks: number
  totalBlocks?: number
  cancelled?: boolean
}

export type JobCapabilitySourceLevel = 'jd-explicit' | 'jd-inferred' | 'general-framework'
export type JobCapabilityImportance = 'high' | 'medium' | 'low'
export type EvidenceStrength = 'strong' | 'medium' | 'weak' | 'gap' | 'pending'

export interface JobCapabilityLink {
  cardId: string
  reason: string
  factIds: string[]
}

/** Deterministic, project-scoped JD-to-evidence matrix row. */
export interface JobCapability {
  id: string
  projectId: string
  projectSnapshotId: string
  name: string
  sourceLevel: JobCapabilitySourceLevel
  sourceLabel: string
  sourceAnchor?: SourceAnchor
  importance: JobCapabilityImportance
  links: JobCapabilityLink[]
  evidenceStrength: EvidenceStrength
  missingFields: string[]
  questionDirections: string[]
  createdAt: number
  updatedAt: number
  definition?: string
  observationCriteria?: string[]
  analysisSource?: 'local-rules' | 'model-assisted'
}

export interface JobAnalysisInput { projectId: string; requestId: string }
export interface JobAnalysisResult { capabilities: JobCapability[]; warnings: string[]; usedModel: boolean }

export type PreparationTaskType = 'fact-completion' | 'answer-preparation' | 'expression-practice' | 'environment-check'
export type PreparationTaskStatus = 'pending' | 'in-progress' | 'completed' | 'dismissed'
export type PreparationTaskOriginType = 'job-capability' | 'capability-card' | 'simulation-review' | 'formal-review' | 'user'
export type PreparationArtifactType = 'fact-confirmation' | 'no-information' | 'answer-material' | 'practice-session' | 'environment-check'

export interface PreparationTaskOrigin {
  type: PreparationTaskOriginType
  sourceId: string
  sourceLabel: string
  reason: string
  createdAt: number
}

export interface PreparationTaskOccurrence {
  id: string
  originType: 'simulation-review' | 'formal-review'
  sourceId: string
  sourceLabel: string
  questionId?: string
  reason: string
  occurredAt: number
}

export interface PreparationTaskArtifact {
  id: string
  type: PreparationArtifactType
  title: string
  content: string
  cardId?: string
  factId?: string
  practiceSessionId?: string
  questionReview?: string
  /** Explicit user confirmation; ordinary task notes never become personal facts. */
  useAsPersonalFact?: boolean
  environmentChecks?: {
    systemAudio: boolean
    microphone: boolean
    asr: boolean
    model: boolean
  }
  createdAt: number
}

/** Project-scoped preparation work item with an explainable origin and completion artifact. */
export interface PreparationTask {
  id: string
  projectId: string
  projectSnapshotId: string
  dedupeKey: string
  title: string
  type: PreparationTaskType
  reason: string
  jobCapabilityId?: string
  capabilityCardId?: string
  capabilityFactId?: string
  unknownField?: string
  historicalQuestionId?: string
  question?: string
  targetAnswerLength?: AnswerLength
  /** Locked observation that this review task asks the user to improve, not a new personal fact. */
  answerCriterion?: {
    rubricVersion: AnswerDimensionRubric['version']
    dimensionId: string
    dimensionLabel: string
    criterionId: string
    description: string
  }
  completionCriteria: string
  status: PreparationTaskStatus
  artifact?: PreparationTaskArtifact
  origin: PreparationTaskOrigin
  /** Repeated review hits for the same gap are appended here instead of creating duplicate unfinished tasks. */
  occurrences: PreparationTaskOccurrence[]
  priority: number
  createdAt: number
  updatedAt: number
  completedAt?: number
}

export type PracticeQuestionCount = 3 | 4 | 5
export type PracticeInputMode = 'manual' | 'voice'
export type PracticeSessionStatus = 'planned' | 'running' | 'completed' | 'cancelled'
export type PracticeQuestionSourceType = 'jd-explicit' | 'capability-card' | 'evidence-gap' | 'historical-gap' | 'general-intent'

export interface PracticeQuestionSource {
  type: PracticeQuestionSourceType
  label: string
  sourceId: string
  detail: string
  quote?: string
}

export interface PracticeQuestion {
  id: string
  order: number
  text: string
  mainDirection: string
  auxiliaryDirection?: string
  sources: PracticeQuestionSource[]
  capabilityCardIds: string[]
  evaluationDimensions: string[]
  /** Locked at planning time. Older plans have no grading standard, not a retroactive grade. */
  evaluationRubrics?: AnswerDimensionRubric[]
  followUp?: string
  questionType?: SimulationQuestionType
  bankEntryId?: string
}

/** Immutable, locally generated question plan shown before directed practice starts. */
export interface PracticePlan {
  id: string
  projectId: string
  projectSnapshotId: string
  primaryDirection: string
  primaryJobCapabilityId?: string
  recommendedCardIds: string[]
  confirmedCardIds: string[]
  questionCount: PracticeQuestionCount
  answerLength: AnswerLength
  usePreviousWeakQuestions: boolean
  previousWeakDimensions: Array<{ dimension: string; sourceSessionId: string; sourceQuestionId: string }>
  questions: PracticeQuestion[]
  cardSnapshot?: PracticeCardSnapshot
  questionGeneration?: QuestionGenerationMetadata
  createdAt: number
}

export interface PracticeResponse {
  questionId: string
  actualAnswer: string
  inputMode: PracticeInputMode
  voiceRecorded: boolean
  durationMs?: number
  timing?: SimulationAnswerTurn['timing']
  followUpAnswer?: string
  followUpAsked?: boolean
  completedAt: number
}

export interface PracticeQuestionReview {
  id: string
  questionId: string
  question: string
  actualAnswer: string
  strengths: string[]
  improvements: string[]
  coveredDimensions: string[]
  uncoveredDimensions: string[]
  preparationTaskIds: string[]
  sourceIds: string[]
  aiCoach?: PracticeAiCoachResult
  evaluationFailures?: AnswerEvaluationFailure[]
  /** Review summaries/tasks were derived from cumulative quality observations, not legacy keyword coverage. */
  qualityApplied?: true
  createdAt: number
}

/** Model suggestions plus separately validated quality observations of submitted answers.
 * Legacy coverage remains distinct from quality grades; no generated personal facts are confirmed here. */
export interface PracticeAiCoachResult {
  providerId: string
  model: string
  strengths: Array<{ point: string; evidenceQuote: string }>
  improvements: Array<{ point: string; evidenceQuote?: string }>
  sourceCardIds: string[]
  qualityAssessments?: AnswerDimensionAssessment[]
  evaluationTrace?: AnswerEvaluationTrace
  /** Reject a delayed response if the question, answer or locked standards changed. */
  answerContextKey?: string
  createdAt: number
}

export interface PracticeAiCoachInput {
  sessionId: string
  questionId: string
}

/** Project-scoped directed practice. It is intentionally separate from formal interview sessions. */
export interface PracticeSession {
  id: string
  projectId: string
  projectSnapshotId: string
  plan: PracticePlan
  status: PracticeSessionStatus
  currentQuestionIndex: number
  responses: PracticeResponse[]
  reviews: PracticeQuestionReview[]
  /** Saved answer activity, not acoustic speaking duration or total session time. */
  answerTiming?: SimulationAnswerTiming
  answerDraft?: AnswerDraft
  startedAt?: number
  endedAt?: number
  createdAt: number
  updatedAt: number
}

export type SimulationRound = 'hr' | 'business' | 'professional' | 'supervisor'
export type SimulationDifficulty = 'beginner' | 'standard' | 'deep' | 'stress'
export type SimulationDirectionImportance = 'high' | 'medium' | 'low'
export type SimulationDirectionSourceType = 'jd-explicit' | 'jd-inferred' | 'general-framework' | 'user-added'
export type SimulationQuestionSourceType = 'jd-requirement' | 'capability-card' | 'historical-weakness' | 'resume-risk' | 'user-direction'
export type SimulationQuestionType = 'motivation' | 'behavioral' | 'business-case' | 'professional-depth' | 'leadership' | 'reflection'

export type SimulationGeneralDimension =
  | 'relevance'
  | 'role-clarity'
  | 'action-specificity'
  | 'decision-reasoning'
  | 'collaboration'
  | 'result-evidence'
  | 'reflection'
  | 'fact-consistency'
  | 'expression-quality'

export interface SimulationDirection {
  id: string
  name: string
  enabled: boolean
  importance: SimulationDirectionImportance
  sourceType: SimulationDirectionSourceType
  sourceId: string
  sourceLabel: string
  sourceQuote?: string
  jobCapabilityId?: string
  historicalWeaknesses: Array<{ dimension: string; sourceSessionId: string; sourceQuestionId: string }>
}

export interface SimulationAdvancedSettings {
  prioritizeCapabilityGaps: boolean
  includeResumeRiskQuestions: boolean
  repeatHistoricalWeaknesses: boolean
  enablePressureFollowUps: boolean
  maxQuestionMinutes: number
  evaluateExpression: boolean
  verifyCapabilityCardConsistency: boolean
}

export interface SimulationPlanSettings {
  projectId: string
  round: SimulationRound
  durationMinutes: number
  durationPreset: 10 | 20 | 30 | 45 | 60 | 'custom'
  difficulty: SimulationDifficulty
  directions: SimulationDirection[]
  advanced: SimulationAdvancedSettings
}

export interface SimulationDirectionWeight {
  directionId: string
  directionName: string
  role: 'main' | 'auxiliary'
  weight: number
}

export interface SimulationEvaluationDimension {
  id: string
  label: string
  type: 'general' | 'professional'
  weight: number
  required: boolean
  sourceId?: string
  sourceLabel?: string
  definition?: string
  observationCriteria?: string[]
  evaluationRubric?: AnswerDimensionRubric
}

export type AnswerQualitativeLevel = 'insufficient' | 'emerging' | 'basic' | 'proficient' | 'strong'
export type AnswerCriterionStatus = 'fulfilled' | 'partial' | 'not-observed' | 'requires-review'

/** A versioned practice reference, never a company's hiring standard. */
export interface AnswerDimensionRubric {
  version: 'sparkcue-answer-rubric-v1'
  dimensionId: string
  label: string
  definition: string
  source: 'practice-reference'
  criteria: Array<{ id: string; description: string; tier: 'core' | 'advanced' }>
  levels: Array<{ level: AnswerQualitativeLevel; label: string; description: string }>
}

export interface AnswerEvidenceQuote {
  answerTurnId: string
  quote: string
}

/** Untrusted semantic observations. The model does not directly award a grade. */
export interface AnswerCriterionCandidate {
  criterionId: string
  status: AnswerCriterionStatus
  evidence: AnswerEvidenceQuote[]
  reason: string
  improvement: string
}

export interface AnswerCriterionAssessment extends AnswerCriterionCandidate {
  quoteValid: boolean
  validationNote?: string
}

export interface AnswerDimensionAssessment {
  dimensionId: string
  rubric: AnswerDimensionRubric
  level: AnswerQualitativeLevel
  reason: string
  criteria: AnswerCriterionAssessment[]
  improvements: string[]
  source: 'model' | 'local-unassessed'
  answerTurnIds: string[]
  createdAt: number
}

export interface AnswerDimensionObservation {
  dimensionId: string
  criteria: AnswerCriterionCandidate[]
}

export interface StructuredModelRequestTrace {
  purpose: string
  messages: PromptMessage[]
  providerRequest: {
    providerId: string
    providerKind: ProviderProfile['kind']
    model: string
    endpoint: string
    body: Record<string, unknown>
  }
  preparedAt: number
}

export interface AnswerEvaluationTrace {
  version: 'sparkcue-answer-evaluation-v1'
  kind: 'directed' | 'simulation'
  questionId: string
  answerTurnIds: string[]
  answerContextKey: string
  /** Empty for local/Mock; preview is not evidence of a model call. */
  requests: StructuredModelRequestTrace[]
  preview: StructuredModelRequestTrace
  status: 'model' | 'local-unassessed' | 'failed'
}

/** Failed attempts are not evaluations or grades; retain at most five per question. */
export interface AnswerEvaluationFailure {
  message: string
  createdAt: number
  trace?: AnswerEvaluationTrace
}

export type AnswerEvaluationReply<T> = { ok: true; result: T } | { ok: false; failure: AnswerEvaluationFailure }

export interface SimulationQuestionSource {
  type: SimulationQuestionSourceType
  sourceId: string
  label: string
  detail: string
  quote?: string
}

export interface SimulationQuestionTimeBudget {
  mainQuestionMs: number
  answerMs: number
  followUpMs: number
  totalMs: number
}

export interface SimulationFollowUpRule {
  maxRounds: number
  triggers: string[]
  stopConditions: string[]
}

export interface PlannedSimulationQuestion {
  id: string
  order: number
  question: string
  questionType: SimulationQuestionType
  mainDirectionId: string
  mainDirectionName: string
  auxiliaryDirectionIds: string[]
  directionWeights: SimulationDirectionWeight[]
  evaluationDimensions: SimulationEvaluationDimension[]
  sources: SimulationQuestionSource[]
  capabilityCardIds: string[]
  difficulty: SimulationDifficulty
  timeBudget: SimulationQuestionTimeBudget
  followUpRule: SimulationFollowUpRule
  coveredDimensionIds: string[]
  uncoveredDimensionIds: string[]
  status: 'planned' | 'cancelled'
  cancellationReason?: 'time-insufficient' | 'low-priority'
  bankEntryId?: string
}

export interface SimulationPlanPreview {
  durationMinutes: number
  openingReserveMs: number
  closingReserveMs: number
  difficulty: SimulationDifficulty
  round: SimulationRound
  directions: Array<{ id: string; name: string; importance: SimulationDirectionImportance; questionCount: number }>
  mainQuestionRange: { min: number; max: number }
  followUpRange: { min: number; max: number }
  sourceCounts: { jdRequirements: number; capabilityCards: number; historicalWeaknesses: number }
  warnings: string[]
  blockingIssues: string[]
}

/** Deterministic, project-scoped plan. Runtime state is introduced separately in Phase 8. */
export interface SimulationPlan {
  id: string
  projectId: string
  projectSnapshotId: string
  settings: SimulationPlanSettings
  questions: PlannedSimulationQuestion[]
  cardSnapshot?: PracticeCardSnapshot
  questionGeneration?: QuestionGenerationMetadata
  preview: SimulationPlanPreview
  confirmedAt?: number
  createdAt: number
  updatedAt: number
}

export type SimulationRuntimeState =
  | 'PLANNED'
  | 'READY'
  | 'ASKING'
  | 'ANSWERING'
  | 'EVALUATING'
  | 'FOLLOW_UP'
  | 'NEXT_QUESTION'
  | 'PAUSED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'ERROR'

export type SimulationCoverageLevel = 'sufficient' | 'partial' | 'missing'
export type SimulationInputMode = 'manual' | 'voice'

/** Unsubmitted input, separate from completed answers and review evidence. */
export interface AnswerDraftContent {
  text: string
  partialText: string
  inputMode: PracticeInputMode
  voiceRecorded: boolean
  requiresReview: boolean
}

export interface AnswerDraft extends AnswerDraftContent {
  version: 1
  questionId: string
  turnIndex: number
  savedAt: number
}
export type SimulationFollowUpTrigger =
  | 'role-unclear'
  | 'action-abstract'
  | 'result-missing'
  | 'decision-missing'
  | 'card-inconsistency'
  | 'difficulty-reflection-risk'

export interface SimulationDimensionCandidate {
  dimensionId: string
  coverage: SimulationCoverageLevel
  evidenceQuote: string
  missingContent: string
  followUpSuggestion: string
  followUpIntent: string
}

export interface SimulationNewFactCandidate {
  statement: string
  evidenceQuote: string
  relatedCardId?: string
}

/** Untrusted model output. Local validation decides whether it may affect runtime state. */
export interface SimulationCoverageCandidate {
  id: string
  sessionId: string
  questionId: string
  answerTurnId: string
  providerId: string
  model: string
  source: 'mock' | 'model'
  dimensions: SimulationDimensionCandidate[]
  newFacts: SimulationNewFactCandidate[]
  qualityObservations?: AnswerDimensionObservation[]
  evaluationTrace?: AnswerEvaluationTrace
  answerContextKey?: string
  createdAt: number
}

export interface SimulationDimensionEvaluation extends SimulationDimensionCandidate {
  candidateId: string
  answerTurnId: string
  quoteValid: boolean
  validationNote?: string
}

/** Optional on old records; measures answer activity, not acoustic speaking time. */
export interface SimulationAnswerTiming {
  version: 1
  questionId: string
  startedAt: number
  elapsedMs: number
  runningSince?: number
  stoppedAt?: number
  /** An interrupted session can only account for time saved at its last checkpoint. */
  recoveredFromCheckpoint?: boolean
}

export interface SimulationAnswerTurn {
  id: string
  questionId: string
  kind: 'main' | 'follow-up'
  prompt: string
  actualAnswer: string
  inputMode: SimulationInputMode
  voiceRecorded: boolean
  startedAt: number
  completedAt: number
  durationMs: number
  timing?: {
    version: 1
    source: 'active-answer-clock'
    stoppedAt: number
    recoveredFromCheckpoint: boolean
  }
}

export interface SimulationFollowUpDecision {
  id: string
  questionId: string
  round: number
  decision: 'ask' | 'stop'
  trigger?: SimulationFollowUpTrigger
  targetDimensionId?: string
  evidenceQuote?: string
  reason: string
  prompt?: string
  candidateId: string
  createdAt: number
}

export interface SimulationPendingFact {
  id: string
  questionId: string
  answerTurnId: string
  statement: string
  evidenceQuote: string
  relatedCardId?: string
  status: 'pending-confirmation'
  createdAt: number
}

export interface SimulationQuestionRun {
  questionId: string
  status: 'pending' | 'active' | 'completed' | 'cancelled'
  cancellationReason?: 'time-insufficient' | 'low-priority' | 'user-skipped' | 'user-ended'
  answerTurns: SimulationAnswerTurn[]
  modelCandidates: SimulationCoverageCandidate[]
  evaluations: SimulationDimensionEvaluation[]
  followUpDecisions: SimulationFollowUpDecision[]
  followUpCount: number
  availableUnusedCardFactIds: string[]
  pendingFactIds: string[]
  /** Latest cumulative assessment, not the highest grade picked from old turns. */
  qualityAssessments?: AnswerDimensionAssessment[]
  startedAt?: number
  evaluationFailures?: AnswerEvaluationFailure[]
  completedAt?: number
  elapsedMs: number
}

export interface SimulationDimensionReview {
  dimensionId: string
  label: string
  type: 'general' | 'professional'
  required: boolean
  coverage: SimulationCoverageLevel
  evidenceQuote: string
  missingContent: string
  answerTurnId?: string
  quoteValid: boolean
}

export interface SimulationFollowUpReview {
  decisionId: string
  prompt: string
  round: number
  trigger?: SimulationFollowUpTrigger
  targetDimensionId?: string
  evidenceQuote?: string
  reason: string
  answerTurnId?: string
  actualAnswer?: string
}

export interface SimulationCardFactReview {
  cardId: string
  cardName: string
  factId: string
  kind: CapabilityFactKind
  text: string
  status: CapabilityFactStatus
  sourceLabel: string
  sourceQuote: string
}

export interface SimulationQuestionReview {
  id: string
  questionId: string
  order: number
  status: SimulationQuestionRun['status']
  cancellationReason?: SimulationQuestionRun['cancellationReason']
  mainQuestion: string
  mainDirectionName: string
  auxiliaryDirectionNames: string[]
  sources: SimulationQuestionSource[]
  answerTurns: SimulationAnswerTurn[]
  actualAnswerTranscript: string
  followUps: SimulationFollowUpReview[]
  dimensions: SimulationDimensionReview[]
  /** Latest cumulative assessment of this question's submitted main/follow-up answers. Absent on legacy reviews. */
  qualityAssessments?: AnswerDimensionAssessment[]
  cardFacts: {
    used: SimulationCardFactReview[]
    availableUnused: SimulationCardFactReview[]
    needsClarification: SimulationCardFactReview[]
  }
  pendingFactIds: string[]
  preparationTaskIds: string[]
  durationMs: number
  followUpCount: number
  createdAt: number
}

/** Deterministic review built only from the persisted plan, transcript and validated rule decisions. */
export interface StructuredSimulationReview {
  id: string
  version: 1
  sessionId: string
  projectId: string
  projectSnapshotId: string
  questionCount: number
  completedQuestionCount: number
  disclaimer: string
  questions: SimulationQuestionReview[]
  createdAt: number
}

export interface SimulationPracticeComparisonSnapshot {
  sessionId: string
  endedAt: number
  answeredQuestionCount: number
  sufficientDimensionCount: number
  partialDimensionCount: number
  missingDimensionCount: number
  durationMs: number
  followUpCount: number
  usedCardFactIds: string[]
  unfinishedTaskIds: string[]
}

/** Factual comparison of two real simulation records; it deliberately contains no progress verdict. */
export interface SimulationDimensionComparison {
  dimensionId: string
  label: string
  previousCoverage: SimulationCoverageLevel
  previousQuestionId: string
  previousQuestion: string
  previousAnswer: string
  previousEvidenceQuote: string
  currentCoverage: SimulationCoverageLevel | 'mixed' | 'unassessed' | 'unverifiable'
  currentQuestionIds: string[]
  currentAnswers: {
    questionId: string
    question: string
    actualAnswer: string
    coverage: SimulationCoverageLevel | 'unassessed' | 'unverifiable'
    evidenceQuote: string
    answerTurnId?: string
  }[]
}

export interface SimulationDirectionComparison {
  directionName: string
  previousQuestionIds: string[]
  currentQuestionIds: string[]
  dimensions: SimulationDimensionComparison[]
  /** Undefined means timing was not recorded; never substitute whole-session elapsed time. */
  previousAnswerDurationMs?: number
  currentAnswerDurationMs?: number
  previousFollowUpCount?: number
  currentFollowUpCount?: number
}

export interface SimulationPracticeComparison extends PracticeRecordComparison {
  previous: SimulationPracticeComparisonSnapshot
  current: SimulationPracticeComparisonSnapshot
  differences: {
    sufficientDimensions: number
    durationMs: number
    followUps: number
    usedCardFacts: number
    unfinishedTasks: number
  }
  directionComparisons: SimulationDirectionComparison[]
  /** These are current task statuses, not reconstructed historical statuses. */
  openTasks: { id: string; title: string; reason: string; status: PreparationTaskStatus; questionIds: string[]; question?: string }[]
  unavailableTaskIds: string[]
  note: string
}

export interface SimulationRecoverableError {
  code: 'model-failed' | 'invalid-model-output' | 'persistence-failed' | 'runtime-invalid'
  message: string
  retryState: 'EVALUATING' | 'ASKING' | 'FOLLOW_UP'
  occurredAt: number
}

/** Persisted, restart-safe runtime aggregate for one structured simulation. */
export interface SimulationSession {
  id: string
  projectId: string
  projectSnapshotId: string
  planId: string
  planSnapshot: SimulationPlan
  state: SimulationRuntimeState
  resumeState?: 'ASKING' | 'ANSWERING' | 'FOLLOW_UP' | 'NEXT_QUESTION'
  currentQuestionIndex: number
  questionRuns: SimulationQuestionRun[]
  pendingFacts: SimulationPendingFact[]
  elapsedMs: number
  currentQuestionElapsedMs: number
  runningSince?: number
  questionRunningSince?: number
  answerTiming?: SimulationAnswerTiming
  answerDraft?: AnswerDraft
  startedAt?: number
  pausedAt?: number
  endedAt?: number
  error?: SimulationRecoverableError
  review?: StructuredSimulationReview
  createdAt: number
  updatedAt: number
}

export interface SimulationEvaluationInput {
  sessionId: string
  answerTurnId: string
}

export interface SimulationEvaluationResult {
  candidate: SimulationCoverageCandidate
}

export interface InterviewSession {
  /** Explicit typed facts for this session; never treated as spoken transcript. */
  confirmedAnswerFacts?: Array<{ id: string; text: string; createdAt: number }>
  intentReview?: import('./intentReview').IntentReview
  groupInterview?: GroupInterviewState
  /** AI text that was displayed before cancellation; excluded from original-wording learning. */
  styleExcludedAiDrafts?: string[]
  speechDeliveryMode?: 'read-aloud' | 'natural'
  styleLearningEnabledAtStart?: boolean
  id: string
  title: string
  targetRole: string
  documentIds: string[]
  binding?: InterviewBinding
  bindingSnapshot?: InterviewBindingSnapshot
  /** Optional for legacy/direct sessions; always set when launched from a project. */
  projectId?: string
  projectSnapshot?: InterviewProjectSessionSnapshot
  groundingSummary?: {
    answerCount: number
    latestLevel: GroundingLevel
    latestPolicy: 'evidence-required' | 'evidence-priority' | 'generic-marked'
    evidencePercent: number
    generalPercent: number
  }
  transcripts: TranscriptSegment[]
  answers: AnswerRecord[]
  startedAt: number
  endedAt?: number
  asrMode?: AsrMode
  providerId?: string
  providerName?: string
  modelName?: string
}

export interface EvidenceItem {
  documentId: string
  documentName: string
  documentType?: KnowledgeDocumentType
  quote: string
  score: number
}

export interface AnswerRecord {
  readingTurnId?: string
  readingRevisionId?: string
  groupNode?: import('./groupAssistance').GroupAdviceNode
  /** Candidate suggestions remain unconfirmed; never import these as personal facts. */
  speechSupport?: SpeechAnswerSupport
  /** Missing on legacy/manual answers. A provisional suggestion is never silently treated as stable ASR. */
  asrConfirmation?: 'confirmed' | 'unconfirmed'
  id: string
  question: string
  /** Question flow or transparent chat-assistance flow that produced this suggestion. */
  interactionMode?: InteractionMode
  dialogueAct?: DialogueAct
  outline: string
  answer: string
  answerLength: AnswerLength
  evidence: EvidenceItem[]
  evidenceScore: number
  confidenceScore: number
  basis: 'documents' | 'general' | 'mixed'
  language?: AnswerLanguage
  questionConfidence?: number
  framework?: AnswerFramework
  citations?: AnswerCitation[]
  followUpQuestions?: string[]
  comparisons?: AnswerComparison[]
  important?: boolean
  groundingLevel?: GroundingLevel
  groundingPolicy?: 'evidence-required' | 'evidence-priority' | 'generic-marked'
  sourceMix?: { evidencePercent: number; generalPercent: number }
  /** Exact, secret-free AI request context used to explain a generated answer. */
  promptTrace?: PromptExecutionTrace
  /** Full audio-to-answer stage timings for this saved answer. */
  runtimeLatency?: RuntimeLatencyTrace
  /** Capability cards selected for this answer from the active project's immutable snapshot. */
  capabilityCardIds?: string[]
  createdAt: number
}

export interface SessionReview {
  overallScore: number
  coverageScore: number
  evidenceScore: number
  structureScore: number
  transcriptionScore: number
  /** Each conclusion is tied to one recorded interview turn, never a vague session-only claim. */
  rounds: SessionRoundReview[]
  strengths: string[]
  improvements: string[]
  preparationItems: string[]
  lowEvidenceQuestions: string[]
  disclaimer: string
}

export interface SessionRoundReview {
  roundId: string
  question: string
  strengths: string[]
  improvements: string[]
  preparationItems: string[]
}

export interface ProfileFact {
  id: string
  text: string
  category: 'skills' | 'experience' | 'project' | 'education' | 'other'
  sourceDocumentId: string
  sourceShortId: string
  sourceVersion: number
  sourceRange: { start: number; end: number }
}

export interface ProfileInference {
  id: string
  text: string
  basis: string[]
}

export interface ProfileRevisionSnapshot {
  revision: number
  updatedAt: number
  documentedFacts: ProfileFact[]
  inferences: ProfileInference[]
  trainingSignals: string[]
  manualNotes: string[]
  reason: 'resume' | 'review' | 'manual' | 'restore'
}

export interface UserProfile {
  id: string
  revision: number
  updatedAt: number
  autoUpdateFromResumes: boolean
  autoUpdateFromReviews: boolean
  documentedFacts: ProfileFact[]
  inferences: ProfileInference[]
  trainingSignals: string[]
  manualNotes: string[]
  revisions: ProfileRevisionSnapshot[]
}

export interface SessionExportResult {
  canceled: boolean
  path?: string
}

export interface AnswerCitation {
  marker: string
  evidenceIndex: number
  documentId: string
  documentName: string
  documentType?: KnowledgeDocument['type']
  quote: string
}

export interface AnswerComparison {
  speechSupport?: SpeechAnswerSupport
  providerId: string
  providerName: string
  model: string
  answer: string
  latencyMs: number
  citations: AnswerCitation[]
  promptTrace?: PromptExecutionTrace
  error?: string
}

export interface PersistedState {
  schemaVersion: number
  settings: AppSettings
  providers: ProviderProfile[]
  documents: KnowledgeDocument[]
  importFeedback: DocumentImportFeedback[]
  projects: InterviewProject[]
  capabilityCards: CapabilityCard[]
  jobCapabilities: JobCapability[]
  preparationTasks: PreparationTask[]
  practiceSessions: PracticeSession[]
  simulationPlans: SimulationPlan[]
  simulationSessions: SimulationSession[]
  sessions: InterviewSession[]
  userProfile: UserProfile
}

export interface StateMigrationResult {
  state: PersistedState
  sourceVersion: number
  targetVersion: number
  migrated: boolean
}

export interface StateBackupEntry {
  id: string
  createdAt: number
  fileName: string
  schemaVersion: number
}

export interface DataRecoveryState {
  status: 'healthy' | 'recovery-required'
  schemaVersion: number
  backupCount: number
  backups: StateBackupEntry[]
  latestBackupAt?: number
  errorCode?: 'parse-failed' | 'migration-failed' | 'validation-failed' | 'write-failed'
  message?: string
  corruptFileName?: string
  canRestore: boolean
  canExportCorrupt: boolean
}

export interface BackupManifest {
  kind: 'sparkcue-full-backup'
  formatVersion: 1
  createdAt: number
  appVersion: string
  stateSchemaVersion: number
  promptSchemaVersion: number
  questionBankSchemaVersion?: number
  counts: {
    documents: number
    documentVersions: number
    projects: number
    capabilityCards: number
    jobCapabilities: number
    preparationTasks: number
    practiceSessions: number
    simulationPlans: number
    simulationSessions: number
    sessions: number
    promptSchemes: number
    promptVersions: number
    profileRevisions: number
    questionBankEntries?: number
    questionGenerationBatches?: number
    speechSamples?: number
    speechStyleVersions?: number
    preparationDrafts?: number
    preparationRuns?: number
  }
  excluded: string[]
}

export interface SparkCueDataBackup {
  manifest: BackupManifest
  state: PersistedState
  promptWorkspace: PromptWorkspace
  /** Absent in pre-question-bank archives; omission must not erase a new bank. */
  questionBank?: QuestionBankWorkspace
  speechStyle?: SpeechStyleWorkspace
  preparationWorkspace?: import('./preparationWorkbench').PreparationWorkspace
}

export interface DataOperationResult {
  ok: boolean
  cancelled?: boolean
  message: string
  filePath?: string
  recovery: DataRecoveryState
}

export interface GenerateAnswerRequest {
  /** Explicit practice task, shown as a runtime module in the actual request trace. */
  practiceReference?: boolean
  /** Main-process resolved, company/JD-scoped user corrections; never trust renderer text. */
  resolvedIntentCorrections?: { content: string }
  /** Request-time snapshot of final transcript records; excludes assistant suggestions. */
  actualDialogue?: import('./conversationMemory').ActualDialogueSnapshot
  materialContext?: { documentIds: string[]; jobDescriptionId: string; preparationId?: string }
  /** Main-process hydrated from identifiers; renderer content is discarded. */
  resolvedMaterials?: { content: string }
  /** Model identity only; parameters and credentials are resolved in main. */
  modelSelection?: import('./modelCatalog').ModelRef
  groupContext?: import('./groupAssistance').GroupPromptContext
  speakingStyleMode?: SpeechStyleMode
  /** Hydrated by main process only; raw renderer content is discarded. */
  resolvedSpeakingStyle?: { versionId?: string; content: string; available: boolean; notice: string }
  preparationRef?: { id: string; documentIds: string[] }
  /** Main-process hydrated only; renderer values are discarded. */
  resolvedPreparation?: { id: string; content: string }
  requestId: string
  providerId: string
  stage: 'outline' | 'final'
  interactionMode?: InteractionMode
  dialogueAct?: DialogueAct
  question: string
  role: string
  answerLength: AnswerLength
  groundingLevel: GroundingLevel
  /** Previous draft supplied only when the user intentionally changes a live answer strategy. */
  priorAnswer?: string
  transcriptContext: string
  evidence: EvidenceItem[]
  /** Local pre-interview facts from the exact resume versions bound to this session. */
  candidateContext?: {
    name?: string
    facts: string[]
    sourceDocumentIds: string[]
  }
  /** Compact, user-confirmed capability cards selected for this turn. */
  capabilityContext?: Array<{
    cardId: string
    name: string
    payload: string
    sourceDocumentIds: string[]
  }>
  customInstructions: string
  language: AnswerLanguage
  framework: AnswerFramework
  /** Required by the live UI; optional only for legacy callers migrated at main-process validation. */
  promptScheme?: {
    configurationRevision?: string
    schemeId: string
    versionId: string
    useDraft?: boolean
  }
  /** Optional pre-model stages. Main-process provider timing is appended and
   * cannot be supplied by the renderer. */
  latencyContext?: RuntimeLatencySeed
}

export interface ProviderTestResult {
  ok: boolean
  latencyMs: number
  message: string
}

export interface StreamChunk {
  requestId: string
  text: string
  done: boolean
  error?: string
  promptTrace?: PromptExecutionTrace
  speechSupport?: SpeechAnswerSupport
  runtimeLatency?: RuntimeLatencyTrace
  supportUpdate?: { answerHash: string; configurationRevision: string }
}

export interface PromptPreviewInput {
  request: GenerateAnswerRequest
  source: 'published' | 'draft'
}

/**
 * Explicit sandbox request used by the Prompt test workbench. Unlike the live
 * interview path, it may resolve an unpublished draft, but it never writes an
 * AnswerRecord or mutates an interview session.
 */
export interface PromptTestInput {
  request: GenerateAnswerRequest
  source: 'published' | 'draft'
}

export interface IngestResult {
  documents: KnowledgeDocument[]
  errors: Array<{ path: string; message: string }>
  warnings: Array<{ path: string; message: string; pages?: number[] }>
  importFeedback: DocumentImportFeedback[]
}

export interface AppApi {
  desktopIdentity: {
    status(): Promise<import('./desktopIdentity').DesktopIdentityStatus>
    save(options: import('./desktopIdentity').DesktopIdentityOptions): Promise<import('./desktopIdentity').DesktopIdentityStatus>
    pickIcon(): Promise<string | undefined>
    create(options: import('./desktopIdentity').DesktopIdentityOptions): Promise<import('./desktopIdentity').DesktopIdentityStatus>
    restart(): Promise<void>
    showCopy(): Promise<void>
  }
  preparation: {
    forInterview(input: import('./preparationWorkbench').PreparationInterviewInput): Promise<import('./preparationWorkbench').PreparationInterviewStatus | undefined>
    load(): Promise<import('./preparationWorkbench').PreparationWorkspace>
    save(draft: import('./preparationWorkbench').PreparationDraft, options: import('./preparationWorkbench').PreparationOptions): Promise<import('./preparationWorkbench').PreparationWorkspace>
    start(input: import('./preparationWorkbench').PreparationStart): Promise<import('./preparationWorkbench').PreparationRun>
    status(id: string): Promise<import('./preparationWorkbench').PreparationRun | undefined>
    cancel(id: string): Promise<void>
    retrySearch(id: string): Promise<import('./preparationWorkbench').PreparationRun>
    changeQuestion(input: import('./preparationWorkbench').PreparationQuestionChange): Promise<import('./preparationWorkbench').PreparationRun>
    questionStatus(runId: string): Promise<import('./preparationWorkbench').PreparationQuestionStatus | undefined>
    cancelQuestion(requestId: string): Promise<void>
    savePracticeDraft(input: import('./preparationPractice').PreparationPracticeDraft): Promise<void>
    startPractice(input: import('./preparationPractice').PreparationPracticeStart): Promise<import('./preparationPractice').PreparationPracticeAttempt>
    retryPractice(input: import('./preparationPractice').PreparationPracticeRetry): Promise<import('./preparationPractice').PreparationPracticeAttempt>
    cancelPractice(id: string): Promise<void>
    onPracticeUpdate(callback: (attempt: import('./preparationPractice').PreparationPracticeAttempt) => void): () => void
    onPracticeText(callback: (value: { attemptId: string; text: string }) => void): () => void
  }
  reading: {
    status(): Promise<import('./reading').ReadingStatus>
    configure(settings: import('./reading').ReadingSettings): Promise<import('./reading').ReadingStatus>
    suspend(value: boolean): Promise<void>
    onStatus(callback: (status: import('./reading').ReadingStatus) => void): () => void
    onAction(callback: (action: import('./reading').ReadingAction) => void): () => void
    select(id: string): Promise<void>
    anchor(id: string, anchor: import('./reading').ReadingAnchor): Promise<void>
  }
  transparent: {
    publish(state: import('./transparentPanel').TransparentPanelState): Promise<void>
    current(): Promise<import('./transparentPanel').TransparentPanelState | null>
    command(command: import('./transparentPanel').TransparentPanelCommand): Promise<void>
    onState(callback: (state: import('./transparentPanel').TransparentPanelState) => void): () => void
    onCommand(callback: (command: import('./transparentPanel').TransparentPanelCommand) => void): () => void
  }
  materials: {
    importPublicSource(url: string): Promise<KnowledgeDocument>
    start(input: import('./materialPreparation').MaterialPreparationInput): Promise<import('./materialPreparation').MaterialPreparationStatus>
    status(input: import('./materialPreparation').MaterialPreparationInput): Promise<import('./materialPreparation').MaterialPreparationStatus>
    cancel(requestId: string): Promise<void>
  }
  aiTasks: {
    list(): Promise<import('./aiTasks').AiTaskRecord[]>
    onUpdate(callback: (task: import('./aiTasks').AiTaskRecord) => void): () => void
  }
  models: {
    catalog(providerId: string): Promise<import('./modelCatalog').ModelCatalog>
    refresh(providerId: string): Promise<import('./modelCatalog').ModelCatalog>
  }
  state: {
    load(): Promise<PersistedState>
    save(state: PersistedState): Promise<void>
    recoveryStatus(): Promise<DataRecoveryState>
  }
  data: {
    exportBackup(): Promise<DataOperationResult>
    importBackup(): Promise<DataOperationResult>
    restoreLatest(): Promise<DataOperationResult>
    exportCorrupt(): Promise<DataOperationResult>
    deleteAll(): Promise<DataOperationResult>
  }
  prompts: {
    design(input: import('./promptDesign').PromptDesignInput): Promise<import('./promptDesign').PromptDesignStatus>
    designStatus(requestId: string): Promise<import('./promptDesign').PromptDesignStatus>
    cancelDesign(requestId: string): Promise<void>
    applyDesign(input: import('./promptDesign').PromptDesignInput): Promise<{ workspace: PromptWorkspace; settings: AppSettings }>
    configure(input: { schemeId: string; baseRevision?: string; snapshot?: PromptSchemeSnapshot; inferencePolicy?: NaturalAnswerConfiguration['supplementPolicy']; notes?: string }): Promise<{ workspace: PromptWorkspace; settings: AppSettings }>
    load(): Promise<PromptWorkspace>
    save(workspace: PromptWorkspace): Promise<void>
  }
  secrets: {
    set(providerId: string, value: string): Promise<void>
    has(providerId: string): Promise<boolean>
    remove(providerId: string): Promise<void>
  }
  documents: {
    pickAndIngest(): Promise<IngestResult>
    ocrStatus(): Promise<OcrStatus>
    prepareOcr(update?: boolean): Promise<OcrStatus>
    sourceStatus(path?: string): Promise<DocumentSourceStatus>
    openOriginal(path?: string): Promise<DocumentOpenResult>
    onOcrStatus(callback: (status: OcrStatus) => void): () => void
    onProgress(callback: (progress: OcrProgress) => void): () => void
  }
  llm: {
    generate(request: GenerateAnswerRequest): Promise<void>
    preview(input: PromptPreviewInput): Promise<PromptExecutionTrace>
    promptTest(input: PromptTestInput): Promise<void>
    cancel(requestId: string): Promise<void>
    retrySupport(requestId: string): Promise<void>
    supportUpdates(): Promise<StreamChunk[]>
    test(provider: ProviderProfile): Promise<ProviderTestResult>
    presented(requestId: string, at: number): Promise<void>
    onChunk(callback: (chunk: StreamChunk) => void): () => void
  }
  naturalPreparation: {
    start(input: NaturalPreparationInput): Promise<NaturalPreparationStatus>
    status(requestId: string): Promise<NaturalPreparationStatus>
    cancel(requestId: string): Promise<void>
  }
  intentReview: {
    generate(sessionId: string): Promise<import('./intentReview').IntentReview>
    cancel(sessionId: string): Promise<void>
  }
  speechStyle: {
    load(): Promise<SpeechStyleWorkspace>
    previewHistory(sessionIds: string[]): Promise<SpeechHistoryItem[]>
    importHistory(input: SpeechHistoryImportInput): Promise<SpeechStyleWorkspace>
    configure(patch: Partial<Pick<SpeechStyleWorkspace, 'mode' | 'autoLearn' | 'deliveryMode' | 'analysisPrompt'>>): Promise<SpeechStyleWorkspace>
    previewAnalysis(versionId: string): Promise<SpeechAnalysisPreview>
    analyze(input: SpeechAnalysisInput): Promise<SpeechStyleWorkspace>
    cancelAnalysis(requestId: string): Promise<void>
    editAnalysis(versionId: string, content: SpeechAnalysisContent): Promise<SpeechStyleWorkspace>
    addSample(input: SpeechSampleInput): Promise<SpeechStyleWorkspace>
    includeSample(id: string, included: boolean): Promise<SpeechStyleWorkspace>
    learn(): Promise<SpeechStyleWorkspace>
    activateVersion(id: string): Promise<SpeechStyleWorkspace>
    clear(): Promise<SpeechStyleWorkspace>
    onUpdate(callback: (workspace: SpeechStyleWorkspace) => void): () => void
  }
  capabilities: {
    extract(input: CapabilityExtractionInput): Promise<CapabilityExtractionResult>
    cancel(requestId: string): Promise<void>
    onProgress(callback: (progress: PreparationAnalysisProgress) => void): () => void
    analyzeJob(input: JobAnalysisInput): Promise<JobAnalysisResult>
  }
  practice: {
    coach(input: PracticeAiCoachInput): Promise<PracticeAiCoachResult>
    coachAttempt(input: PracticeAiCoachInput): Promise<AnswerEvaluationReply<PracticeAiCoachResult>>
  }
  questionBank: {
    load(): Promise<QuestionBankWorkspace>
    favorite(id: string, favorite: boolean): Promise<void>
    remove(id: string): Promise<void>
    history(): Promise<HistoryBankQuestion[]>
    enroll(refs: HistoryQuestionRef[]): Promise<string[]>
  }
  questions: {
    preview(input: QuestionGenerationInput): Promise<QuestionGenerationTrace>
    generate(input: QuestionGenerationInput): Promise<QuestionGenerationResult>
    cancel(requestId: string): Promise<void>
    onProgress(callback: (progress: QuestionGenerationProgress) => void): () => void
  }
  simulation: {
    evaluate(input: SimulationEvaluationInput): Promise<SimulationEvaluationResult>
    evaluateAttempt(input: SimulationEvaluationInput): Promise<AnswerEvaluationReply<SimulationEvaluationResult>>
  }
  sessions: {
    export(session: InterviewSession, format: 'markdown' | 'text'): Promise<SessionExportResult>
  }
  media: {
    selectSystemSource(): Promise<{ id: string; name: string } | null>
    setAlwaysOnTop(value: boolean): Promise<void>
    setOpacity(value: number): Promise<void>
    setCompactMode(value: boolean): Promise<void>
    setCompactInterview(value: boolean): Promise<void>
  }
  display: {
    isLargeSurface(): Promise<boolean>
    onLargeSurface(callback: (large: boolean) => void): () => void
  }
  window: {
    quit(): Promise<void>
    onBeforeQuit(callback: () => Promise<void>): () => void
    minimize(): Promise<void>
    toggleMaximize(): Promise<boolean>
    close(): Promise<void>
    isMaximized(): Promise<boolean>
    onMaximizedChange(callback: (maximized: boolean) => void): () => void
  }
  captureProtection: {
    status(): Promise<import('./captureProtection').CaptureProtectionStatus>
    retry(): Promise<import('./captureProtection').CaptureProtectionStatus>
    onStatus(callback: (status: import('./captureProtection').CaptureProtectionStatus) => void): () => void
  }
  windowPrivacy: {
    status(): Promise<import('./windowPrivacy').WindowPrivacyStatus>
    configure(patch: Partial<import('./windowPrivacy').WindowPrivacySettings>): Promise<import('./windowPrivacy').WindowPrivacyStatus>
    retryShortcut(): Promise<import('./windowPrivacy').WindowPrivacyStatus>
    onStatus(callback: (status: import('./windowPrivacy').WindowPrivacyStatus) => void): () => void
  }
  asr: {
    transcribeCloud(input: {
      providerId: string
      endpoint: string
      model: string
      mimeType: string
      data: ArrayBuffer
      languageMode: LanguageMode
    }): Promise<{ text: string; language?: AnswerLanguage; languageConfidence?: number }>
    openRealtime(input: RealtimeAsrOpenInput): Promise<{ sessionId: string }>
    sendRealtime(sessionId: string, data: ArrayBuffer): void
    setRealtimePaused(sessionId: string, paused: boolean): Promise<void>
    closeRealtime(sessionId: string): Promise<void>
    onRealtimeEvent(callback: (event: RealtimeAsrEvent) => void): () => void
  }
  localAsr: {
    status(endpoint: string, device: LocalAsrDevice): Promise<LocalAsrStatus>
    check(input: { endpoint: string; device: LocalAsrDevice }): Promise<LocalAsrStatus>
    prepare(input: { endpoint: string; device: LocalAsrDevice; update?: boolean }): Promise<LocalAsrStatus>
    prewarm(input: { endpoint: string; device: LocalAsrDevice; autoRestart: boolean }): Promise<LocalAsrStatus>
    start(input: { endpoint: string; device: LocalAsrDevice; autoRestart: boolean }): Promise<LocalAsrStatus>
    stop(): Promise<LocalAsrStatus>
    onStatus(callback: (status: LocalAsrStatus) => void): () => void
  }
}

declare global {
  interface Window {
    interviewApi: AppApi
  }
}
