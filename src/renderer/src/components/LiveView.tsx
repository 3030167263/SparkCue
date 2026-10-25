import {
  AlertCircle,
  BadgeCheck,
  BriefcaseBusiness,
  BrainCircuit,
  CheckCircle2,
  ChevronsDown,
  ChevronsUp,
  CircleStop,
  Columns3,
  FileSearch,
  Eye,
  LoaderCircle,
  Languages,
  Mic,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  MessageCircleQuestion,
  Quote,
  Send,
  Sparkles,
  Volume2,
  UsersRound,
  X
} from 'lucide-react'
import { useModalFocus } from '../services/useModalFocus'
import { useNavigationField, useDismissOnRouteLeave } from '../services/navigationHistory'
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react'
import { NaturalPreparationCard } from './NaturalPreparationCard'
import { useAnswerPresentation } from '../services/useAnswerPresentation'
import { captureActualDialogue, type ActualDialogueSnapshot } from '../../../shared/conversationMemory'
import { GroupSetupDialog, GroupParticipantsDialog } from './GroupInterviewControls'
import { DEFAULT_GROUP_CONFIG, createGroupInterview, participantLabel, participantSpeaker, resolvedParticipant, type GroupIdentityEvent } from '../../../shared/groupInterview'
import { buildGroupPromptContext, detectDiscussionNode, groupAdviceNode, shouldRetractGroupAdvice, GROUP_NODE_LABELS, type GroupAdviceNode } from '../../../shared/groupAssistance'
import { preparationSignature, type NaturalPreparationStatus } from '../../../shared/naturalPreparation'
import { fingerprintContent } from '../../../shared/documentIdentity'
import type { SpeechStyleWorkspace } from '../../../shared/speechStyle'
import { createPortal } from 'react-dom'
import type {
  AnswerCitation,
  AnswerComparison,
  AnswerFramework,
  AnswerLength,
  AnswerLanguage,
  AnswerRecord,
  DialogueAct,
  EvidenceItem,
  GenerateAnswerRequest,
  GroundingLevel,
  InterviewBinding,
  InteractionMode,
  ProviderProfile,
  PromptExecutionTrace,
  PromptSchemeSnapshot,
  SpeechAnswerSupport,
  RuntimeLatencySeed,
  StreamChunk,
  TranscriptSegment
} from '../../../shared/types'
import {
  detectAnswerFramework,
  extractAnswerCitations,
  frameworkLabel,
  predictFollowUpQuestions
} from '../../../shared/answerEnhancements'
import { groundingGuidance } from '../../../shared/grounding'
import { answerControlGuidance } from '../../../shared/answerControl'
import { speechCitations, pendingSpeechSupport } from '../../../shared/speechAnswer'
import { SpeechSupportCard } from './SpeechSupportCard'
import { AnswerInferenceControl } from './AnswerInferenceControl'
import { saveInferencePolicy } from '../services/promptControls'
import { buildAsrHotwordList } from '../../../shared/asrHotwords'
import { analyzeInterviewBinding, bindingDocumentIds, findDocumentByReference, validateInterviewBinding } from '../../../shared/interviewBinding'
import { createProjectSessionSnapshot } from '../../../shared/interviewProjects'
import { compactCapabilityPayload, selectCapabilityCards } from '../../../shared/capabilityCards'
import { speakerRouteLabel } from '../../../shared/audioRouting'
import { GlassSelect } from './GlassSelect'
import {
  captureMicrophone,
  captureSystemAudio,
  clearLocalVoiceprint,
  createDemoAudioFrame,
  enrollLocalVoiceprint,
  observeAudioSignal,
  startCloudAsr,
  startDemoAsr,
  startFunAsr,
  startRealtimeCloudAsr,
  warmLocalVoiceprint,
  type AsrMessage,
  type AudioVisualFrame,
  type LocalAsrDiagnostic,
  type LocalVoiceprintEnrollment,
  type LocalVoiceprintEvent,
  type AsrRuntime
} from '../services/audio'
import { LiquidAudioSignal } from './LiquidAudioSignal'
import { PromptTraceDialog, PromptTraceViewer } from './PromptTraceDialog'
import { rankEvidence, scoreAnswerBasis } from '../services/knowledge'
import { LanguageTracker, languageDecisionLabel, realtimeLanguages } from '../services/language'
import { QuestionMachine, sameQuestionWording, questionConfidence as calculateQuestionConfidence, type QuestionState, type QuestionTurn } from '../services/questionMachine'
import { LiveAsrTurns } from '../services/liveAsrTurns'
import { classifyInterviewerTurn, type DialogueClassification, type DialogueContext } from '../services/dialogueState'
import { isLikelyCrossChannelEcho, retainRecentSpeech, type FinalSpeechSource } from '../services/speakerGuard'
import { currentSession, useAppStore } from '../store/appStore'
import { confirmedPreparationFacts } from '../../../shared/preparationTasks'

const STATUS_LABELS: Record<QuestionState, string> = {
  idle: '尚未开始',
  listening: '正在听取面试官',
  'possible-question': '识别到可能的问题',
  preparing: '正在检索资料',
  chatting: '正在识别聊天交流',
  'candidate-pause': '正在准备答案骨架',
  finalizing: '正在确认问题结束',
  'awaiting-review': '等待确认后发送',
  generating: '正在生成完整回答',
  updating: '面试官继续讲话，正在更新',
  'transcription-paused': '转写已暂停',
  'generation-paused': '自动生成已暂停'
}

interface RequestMeta {
  readingTurnId?: string
  groupNode?: GroupAdviceNode
  explicitRefresh?: boolean
  buffer: string
  sessionId?: string
  turn?: QuestionTurn
  background?: boolean
  question: string
  interactionMode: InteractionMode
  dialogueAct?: DialogueAct
  evidence: EvidenceItem[]
  answerLength: AnswerLength
  language: AnswerLanguage
  questionConfidence: number
  framework: AnswerFramework
  providerId: string
  groundingLevel: GroundingLevel
  capabilityCardIds: string[]
  refreshKind?: 'grounding' | 'answer-length'
}

interface ComparisonView extends AnswerComparison {
  requestId: string
  status: 'pending' | 'streaming' | 'done' | 'error'
}

interface ComparisonRequestMeta {
  turnId?: string
  provider: ProviderProfile
  evidence: EvidenceItem[]
  buffer: string
  startedAt: number
}

interface GroundingFeedback {
  level: GroundingLevel
  state: 'ready' | 'refreshing'
  message: string
}

interface AnswerLengthFeedback {
  answerLength: AnswerLength
  state: 'ready' | 'refreshing'
  message: string
}

interface GenerateOptions {
  groupNode?: GroupAdviceNode
  explicitRefresh?: boolean
  turn?: QuestionTurn
  background?: boolean
  latencySeed?: RuntimeLatencySeed
  priorAnswer?: string
  refreshKind?: 'grounding' | 'answer-length'
}

interface PendingPromptReview {
  request: GenerateAnswerRequest
  trace: PromptExecutionTrace
}

const makeId = (prefix: string): string => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
type SignalMode = 'ready' | 'listening' | 'capturing' | 'generating' | 'paused'
type AsrServiceState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error'
type AudioInputState = 'disabled' | 'waiting' | 'receiving' | 'no-signal' | 'unavailable'
type AudioChannel = 'interviewer' | 'candidate' | 'phone'
const EMPTY_AUDIO_FRAME: AudioVisualFrame = { level: 0, spectrum: Array.from({ length: 28 }, () => 0) }
const EMPTY_AUDIO_INPUTS: Record<AudioChannel, AudioInputState> = { interviewer: 'disabled', candidate: 'disabled', phone: 'disabled' }
type LocalAsrDiagnostics = Partial<Record<AudioChannel, LocalAsrDiagnostic>>
type LocalAsrLatency = Partial<Record<AudioChannel, { partialMs?: number; finalMs?: number }>>
type PhoneVoiceprintStage = 'idle' | 'connecting' | LocalVoiceprintEvent['status']

interface PhoneVoiceprintState {
  stage: PhoneVoiceprintStage
  detail: string
  collectedMs?: number
  requiredMs?: number
  similarity?: number
  speaker?: AsrMessage['speaker']
}

const INITIAL_PHONE_VOICEPRINT: PhoneVoiceprintState = {
  stage: 'idle',
  detail: '尚未注册本人声纹'
}

function settleCleanup(task: Promise<void>, timeoutMs = 750): Promise<void> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      resolve()
    }
    const timer = window.setTimeout(finish, timeoutMs)
    void task.then(finish, finish)
  })
}

function signalModeFor(
  running: boolean,
  status: QuestionState,
  transcriptionPaused: boolean,
  autoGeneratePaused: boolean
): SignalMode {
  if (!running) return 'ready'
  if (transcriptionPaused || autoGeneratePaused) return 'paused'
  if (status === 'possible-question' || status === 'finalizing') return 'capturing'
  if (status === 'preparing' || status === 'candidate-pause' || status === 'awaiting-review' || status === 'generating' || status === 'updating') return 'generating'
  if (status === 'chatting') return 'capturing'
  return 'listening'
}

function sourceMixFor(answer: string): { evidencePercent: number; generalPercent: number } {
  const units = answer.split(/[。！？!?\n]+/u).map((item) => item.trim()).filter(Boolean)
  if (!units.length) return { evidencePercent: 0, generalPercent: 100 }
  const sourced = units.filter((unit) => /\[资料\d+\]/u.test(unit)).length
  const evidencePercent = Math.round(sourced / units.length * 100)
  return { evidencePercent, generalPercent: 100 - evidencePercent }
}

function hasRecognizableTranscript(text: string): boolean {
  // FunASR can emit punctuation-only placeholders when an input stream is
  // silent or at the wrong sample rate. They must not appear as a transcript
  // or wake the answer generator.
  return /[\p{L}\p{N}]/u.test(text)
}

function audioInputLabel(channel: AudioChannel, state: AudioInputState): string {
  const source = channel === 'interviewer' ? '系统音频' : channel === 'candidate' ? '麦克风' : '手机通话音频'
  if (state === 'receiving') return `${source}：已检测到声音`
  if (state === 'waiting') return `${source}：已连接，等待声音`
  if (state === 'no-signal') return `${source}：未检测到声音`
  if (state === 'unavailable') return `${source}：不可用`
  return channel === 'candidate' ? '麦克风：未启用' : channel === 'phone' ? '手机通话音频：未启动' : `${source}：未启动`
}

function localVadLabel(channel: AudioChannel, diagnostic?: LocalAsrDiagnostic): string {
  const source = channel === 'interviewer' ? '系统音频' : channel === 'candidate' ? '麦克风' : '手机通话音频'
  if (!diagnostic) return `${source} VAD：等待本地服务诊断`
  const state = diagnostic.vadState === 'speech' ? '有效语音' : '未越过语音门限'
  return `${source} VAD：${state} · RMS ${Math.round(diagnostic.rms)} / 门限 ${Math.round(diagnostic.threshold)}`
}

function localRuntimeLabel(diagnostic?: LocalAsrDiagnostic): string {
  if (!diagnostic?.runtimeDevice) return '本地运行设备：等待服务确认'
  return diagnostic.runtimeDevice === 'gpu' ? '本地运行设备：GPU · CUDA 已启用' : '本地运行设备：CPU · 兼容模式'
}

function localLatencyLabel(channel: AudioChannel, latency?: { partialMs?: number; finalMs?: number }): string {
  const source = channel === 'interviewer' ? '系统音频' : channel === 'candidate' ? '麦克风' : '手机通话音频'
  if (latency?.partialMs !== undefined) return `${source} 首次增量文字：${latency.partialMs} ms`
  if (latency?.finalMs !== undefined) return `${source} 终稿回传：${latency.finalMs} ms`
  return `${source} 时延：等待首段文字`
}

interface LiveViewProps {
  isForeground?: boolean
}

export function LiveView({ isForeground = true }: LiveViewProps): JSX.Element {
  const store = useAppStore()
  const setInterviewRuntime = useAppStore((state) => state.setInterviewRuntime)
  const session = currentSession(store)
  const documents = store.documents
  const settings = store.settings
  const providers = store.providers
  const answerModel = purposeModel(store, 'answer')
  const preparationModel = purposeModel(store, 'preparation')
  const activeProvider = { ...(providers.find((item) => item.id === answerModel.providerId) ?? providers[0]), id: answerModel.providerId, model: answerModel.modelId }
  const [modelPickerOpen, setModelPickerOpen] = useState(false)
  const [comparisonCandidate, setComparisonCandidate] = useState<ModelRef>({ providerId: activeProvider.id, modelId: activeProvider.model })
  const livePromptScheme = store.promptWorkspace?.schemes.find((item) => item.id === store.promptWorkspace?.currentSchemeId)
  const livePromptVersion = useMemo(() => {
    if (!store.promptWorkspace || !livePromptScheme) return undefined
    const baseline = store.promptWorkspace.versions.find((item) => item.id === livePromptScheme.activeVersionId && item.schemeId === livePromptScheme.id)
    const current = currentPromptConfiguration(store.promptWorkspace)
    return baseline && current ? { ...baseline, id: current.id, snapshot: current.snapshot } : baseline
  }, [store.promptWorkspace, livePromptScheme])
  const [role, setRole] = useState('')
  const [selectedDocumentIds, setSelectedDocumentIds] = useState<string[]>(documents.map((item) => item.id))
  const [primaryResumeReference, setPrimaryResumeReference] = useState('')
  const [jobDescriptionReference, setJobDescriptionReference] = useState('')
  const [supplementaryResumeIds, setSupplementaryResumeIds] = useState<string[]>([])
  const [supplementaryMaterialIds, setSupplementaryMaterialIds] = useState<string[]>([])
  const [materialPreparation, setMaterialPreparation] = useState<MaterialPreparationStatus>()
  const [analyzedBinding, setAnalyzedBinding] = useState<InterviewBinding | null>(null)
  const [activeProjectId, setActiveProjectId] = useState('')
  const [analyzingBinding, setAnalyzingBinding] = useState(false)
  const [running, setRunning] = useState(false)
  const [groupParticipantsOpen, setGroupParticipantsOpen] = useState(false)
  const [groupSetupOpen, setGroupSetupOpen] = useState(false)
  const [groupPreparationStatus, setGroupPreparationStatus] = useState('关闭多人时不加载声音分组模型。')
  const groupIdentitiesRef = useRef(new Map<string, GroupIdentityEvent>())
  const [status, setStatus] = useState<QuestionState>('idle')
  const [outline, setOutline] = useState('')
  const [answer, setAnswer] = useState('')
  const [speechSupport, setSpeechSupport] = useState<SpeechAnswerSupport>()
  const [currentQuestion, setCurrentQuestion] = useState('')
  const [panelGeneration, setPanelGeneration] = useState<import('../../../shared/transparentPanel').TransparentPanelState['generation']>()
  const presentedAnswer = useAnswerPresentation(panelGeneration?.stage === 'final' ? panelGeneration.revisionId : undefined, answer)
  const panelGenerationRef = useRef<typeof panelGeneration>()
  useEffect(() => { panelGenerationRef.current = panelGeneration }, [panelGeneration])
  const panelTurnIds = useRef(new Map<string, string>())
  const [activeInteractionMode, setActiveInteractionMode] = useState<InteractionMode>('question')
  const [activeDialogue, setActiveDialogue] = useState<DialogueClassification | null>(null)
  const [evidence, setEvidence] = useState<EvidenceItem[]>([])
  const [scores, setScores] = useState({ evidenceScore: 0, confidenceScore: 0 })
  const [error, setError] = useState('')
  const [manualQuestion, setManualQuestion] = useState('')
  const [questionLanguageStatus, setQuestionLanguageStatus] = useState('自动 · 中文')
  const [answerLanguage, setAnswerLanguage] = useState<AnswerLanguage>('zh')
  const [detectedQuestionConfidence, setDetectedQuestionConfidence] = useState(0)
  const [transcriptionPaused, setTranscriptionPaused] = useState(false)
  const [autoGeneratePaused, setAutoGeneratePaused] = useState(false)
  const [detailsCollapsed, setDetailsCollapsed] = useState(false)
  const [answerFramework, setAnswerFramework] = useState<AnswerFramework>('direct')
  const [citations, setCitations] = useState<AnswerCitation[]>([])
  const [followUpQuestions, setFollowUpQuestions] = useState<string[]>([])
  const [comparisonOpen, setComparisonOpen] = useState(false)
  const [selectedComparisonProviderIds, setSelectedComparisonProviderIds] = useState<string[]>([])
  const [comparisonResults, setComparisonResults] = useState<ComparisonView[]>([])
  const [currentAnswerProviderId, setCurrentAnswerProviderId] = useState(settings.activeProviderId)
  const [asrServiceState, setAsrServiceState] = useState<AsrServiceState>('idle')
  const [asrConnectionNotice, setAsrConnectionNotice] = useState('')
  const [audioInputs, setAudioInputs] = useState<Record<AudioChannel, AudioInputState>>(EMPTY_AUDIO_INPUTS)
  const [localAsrDiagnostics, setLocalAsrDiagnostics] = useState<LocalAsrDiagnostics>({})
  const [localAsrLatency, setLocalAsrLatency] = useState<LocalAsrLatency>({})
  const [phoneVoiceprint, setPhoneVoiceprint] = useState<PhoneVoiceprintState>(INITIAL_PHONE_VOICEPRINT)
  const [phoneVoiceprintProfile, setPhoneVoiceprintProfile] = useState<LocalVoiceprintEnrollment | null>(null)
  const voiceprintEnrollment = useRef<AbortController>()
  const voiceprintActionEpoch = useRef(0)
  useEffect(() => () => voiceprintEnrollment.current?.abort(), [])
  const [audioFrame, setAudioFrame] = useState<AudioVisualFrame>(EMPTY_AUDIO_FRAME)
  const [groundingFeedback, setGroundingFeedback] = useState<GroundingFeedback | null>(null)
  const [setupSection, setSetupSection] = useNavigationField<'binding' | 'materials' | 'preparation'>('live', 'section', 'binding')
  const [answerLengthFeedback, setAnswerLengthFeedback] = useState<AnswerLengthFeedback | null>(null)
  const [groundingDetailsOpen, setGroundingDetailsOpen] = useState(false)
  const [activePromptTrace, setActivePromptTrace] = useState<PromptExecutionTrace>()
  const [promptTraceDialogOpen, setPromptTraceDialogOpen] = useState(false)
  useDismissOnRouteLeave('live', () => { setModelPickerOpen(false); setGroupParticipantsOpen(false); setGroupSetupOpen(false); setComparisonOpen(false); setGroundingDetailsOpen(false); setPromptTraceDialogOpen(false) })
  const [pendingPromptReview, setPendingPromptReview] = useState<PendingPromptReview>()
  const [sendingReviewedPrompt, setSendingReviewedPrompt] = useState(false)
  const pendingPromptReviewRef = useRef<PendingPromptReview>()
  const runtimesRef = useRef<AsrRuntime[]>([])
  const localConnectionStatesRef = useRef<Record<string, 'connected' | 'reconnecting' | 'failed'>>({})
  const transcriptionPausedRef = useRef(false)
  const autoGeneratePausedRef = useRef(false)
  const machineRef = useRef<QuestionMachine | null>(null)
  const immediateAnswerPendingRef = useRef(false)
  const immediateAnswerTimerRef = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => { if (immediateAnswerTimerRef.current) clearTimeout(immediateAnswerTimerRef.current) }, [])
  const groupMachinesRef = useRef(new Map<string, QuestionMachine>())
  const groupRoutingRef = useRef(new Map<string, string>())
  const groupLastNodeRef = useRef<GroupAdviceNode>()
  const outlineRequestRef = useRef('')
  const finalRequestRef = useRef('')
  const requestMetaRef = useRef<Record<string, RequestMeta>>({})
  const asrTurnsRef = useRef(new LiveAsrTurns())
  const activeTurnRef = useRef<QuestionTurn>()
  const turnContextRef = useRef(new Map<string, ActualDialogueSnapshot | undefined>())
  const [asrConfirmationNotice, setAsrConfirmationNotice] = useState('')
  const turnLatencyRef = useRef<RuntimeLatencySeed>({ origin: 'live-answer', asrMode: settings.asr.mode })
  const comparisonRequestsRef = useRef<Record<string, ComparisonRequestMeta>>({})
  const currentAnswerIdRef = useRef('')
  const languageTrackerRef = useRef(new LanguageTracker(settings.asr.languageMode))
  const exitTimerRef = useRef<number>()
  const audioMeterStopRef = useRef<(() => void)>()
  const demoSignalTimerRef = useRef<number>()
  const recentFinalSpeechRef = useRef<FinalSpeechSource[]>([])
  const candidateDelayTimersRef = useRef<number[]>([])
  const audioInputWatchRef = useRef<number>()
  const audioInputStartedAtRef = useRef<Record<AudioChannel, number>>({ interviewer: 0, candidate: 0, phone: 0 })
  const audioInputLastSignalAtRef = useRef<Record<AudioChannel, number>>({ interviewer: 0, candidate: 0, phone: 0 })
  const stoppingRef = useRef(false)
  const groundingRefreshTimerRef = useRef<number>()
  const answerLengthRefreshTimerRef = useRef<number>()
  const previousGroundingLevelRef = useRef(settings.groundingLevel)
  const previousAnswerLengthRef = useRef(settings.answerLength)
  const signalMode = signalModeFor(running, status, transcriptionPaused, autoGeneratePaused)
  const resumes = useMemo(() => documents.filter((document) => document.type === 'resume'), [documents])
  const jobDescriptions = useMemo(() => documents.filter((document) => document.type === 'job-description'), [documents])
  const primaryResume = useMemo(() => findDocumentByReference(documents, primaryResumeReference), [documents, primaryResumeReference])
  const jobDescription = useMemo(() => findDocumentByReference(documents, jobDescriptionReference), [documents, jobDescriptionReference])
  const bindingDraft = useMemo<InterviewBinding>(() => ({
    primaryResumeId: primaryResume?.id || primaryResumeReference.trim(),
    supplementaryResumeIds,
    supplementaryMaterialIds,
    jobDescriptionId: jobDescription?.id || jobDescriptionReference.trim(),
    status: 'not-started'
  }), [jobDescription?.id, jobDescriptionReference, primaryResume?.id, primaryResumeReference, supplementaryResumeIds, supplementaryMaterialIds])
  const bindingValidation = useMemo(() => validateInterviewBinding(documents, bindingDraft), [bindingDraft, documents])
  const bindingSignature = useMemo(() => [
    bindingDraft.primaryResumeId,
    ...bindingDraft.supplementaryResumeIds,
    bindingDraft.jobDescriptionId,
    ...documents.map((document) => `${document.id}:${document.contentHash || document.content.length}:${document.metadata?.jobDescription?.companyName || ''}:${document.metadata?.jobDescription?.jobRequirements || ''}`)
  ].join('|'), [bindingDraft, documents])
  const bindingReady = Boolean(analyzedBinding?.status === 'ready'
    && analyzedBinding.primaryResumeId === bindingDraft.primaryResumeId
    && analyzedBinding.jobDescriptionId === bindingDraft.jobDescriptionId
    && analyzedBinding.supplementaryResumeIds.join('|') === bindingDraft.supplementaryResumeIds.join('|'))
  const naturalMode = Boolean(livePromptVersion?.snapshot.naturalAnswer)
  const [naturalPreparation, setNaturalPreparation] = useState<NaturalPreparationStatus>()
  const [speechStyles, setSpeechStyles] = useState<SpeechStyleWorkspace>()
  const [retainedSpeech, setRetainedSpeech] = useState<{ text: string; question: string }>()
  const speechStylesRef = useRef<SpeechStyleWorkspace>()
  useEffect(() => {
    if (!naturalMode) return
    let mounted = true
    const update = (workspace: SpeechStyleWorkspace): void => { if (mounted) { speechStylesRef.current = workspace; setSpeechStyles(workspace) } }
    const unsubscribe = window.interviewApi.speechStyle.onUpdate(update)
    void window.interviewApi.speechStyle.load().then(update).catch(() => { /* A missing style cannot block live answers. */ })
    return () => { mounted = false; unsubscribe() }
  }, [naturalMode])
  const grounding = answerControlGuidance(settings.groundingLevel, livePromptVersion?.snapshot)
  const phoneAudioMode = settings.asr.audioRouting === 'phone'
  const groupConfig = settings.groupInterview ?? DEFAULT_GROUP_CONFIG
  const groupActive = running ? Boolean(session?.groupInterview) : groupConfig.enabled
  useEffect(() => {
    if (!session?.groupInterview || !running) return
    const blockedSources = session.transcripts.filter((segment) => segment.speaker === 'candidate' || session.groupInterview!.config.mode === 'panel' && resolvedParticipant(session.groupInterview!, segment.participantId)?.role === 'peer')
    for (const segment of blockedSources) {
      const routing = segment.utteranceId && groupRoutingRef.current.get(segment.utteranceId)
      if (routing) groupMachinesRef.current.get(routing)?.stop()
    }
    let retracted = false
    for (const [requestId, meta] of Object.entries(requestMetaRef.current)) if (meta.groupNode && shouldRetractGroupAdvice(session, meta.groupNode)) {
      void window.interviewApi.llm.cancel(requestId)
      delete requestMetaRef.current[requestId]
      if (requestId === finalRequestRef.current) { finalRequestRef.current = ''; retracted = true }
    }
    if (retracted) { setStatus('listening'); setAsrConfirmationNotice('归属已更正：停止把本人或其他候选人的发言当作面试官问题。历史请求快照仍保留。') }
  }, [session?.groupInterview, session?.transcripts, running])
  const phoneVoiceprintRequired = phoneAudioMode && settings.asr.mode === 'local-funasr' && (settings.asr.phoneVoiceprintEnabled || groupActive)
  useEffect(() => {
    if (!groupActive || phoneAudioMode || settings.asr.mode !== 'local-funasr' || running) return
    let cancelled = false
    const prepare = async (): Promise<void> => {
      setGroupPreparationStatus('后台准备本地声音分组模型；文字转写不会等待声纹。')
      try {
        let local = await window.interviewApi.localAsr.status(settings.asr.localEndpoint, settings.asr.localDevice)
        if (local.state !== 'running' && settings.asr.localAutoStart) local = await window.interviewApi.localAsr.start({ endpoint: settings.asr.localEndpoint, device: settings.asr.localDevice, autoRestart: settings.asr.localAutoRestart })
        if (local.state !== 'running') { if (!cancelled) setGroupPreparationStatus('请先启动本地识别服务，再准备匿名声音分组。'); return }
        await warmLocalVoiceprint(settings.asr.localEndpoint)
        if (!cancelled) setGroupPreparationStatus('本地声纹模型已预热；本场只保存匿名分组，角色需要你确认。')
      } catch (error) { if (!cancelled) setGroupPreparationStatus(`声音分组尚未就绪：${error instanceof Error ? error.message : '请检查本地服务'}；文字仍可先显示。`) }
    }
    void prepare()
    return () => { cancelled = true }
  }, [groupActive, phoneAudioMode, running, settings.asr.mode, settings.asr.localEndpoint, settings.asr.localDevice, settings.asr.localAutoStart, settings.asr.localAutoRestart])
  const isChatAssistance = activeInteractionMode === 'chat'
  const activeProject = store.projects.find((project) => project.id === activeProjectId)

  const setAudioInputState = (channel: AudioChannel, next: AudioInputState): void => {
    setAudioInputs((current) => current[channel] === next ? current : { ...current, [channel]: next })
  }

  const clearAudioInputWatch = (): void => {
    if (audioInputWatchRef.current) window.clearInterval(audioInputWatchRef.current)
    audioInputWatchRef.current = undefined
  }

  const beginAudioInputWatch = (enabledChannels: Partial<Record<AudioChannel, boolean>>): void => {
    clearAudioInputWatch()
    const startedAt = Date.now()
    audioInputStartedAtRef.current = {
      interviewer: enabledChannels.interviewer ? startedAt : 0,
      candidate: enabledChannels.candidate ? startedAt : 0,
      phone: enabledChannels.phone ? startedAt : 0
    }
    audioInputLastSignalAtRef.current = { interviewer: 0, candidate: 0, phone: 0 }
    setAudioInputs({
      interviewer: enabledChannels.interviewer ? 'waiting' : 'disabled',
      candidate: enabledChannels.candidate ? 'waiting' : 'disabled',
      phone: enabledChannels.phone ? 'waiting' : 'disabled'
    })
    audioInputWatchRef.current = window.setInterval(() => {
      const now = Date.now()
      for (const channel of (['interviewer', 'candidate', 'phone'] as AudioChannel[])) {
        if (!audioInputStartedAtRef.current[channel]) continue
        const lastSignalAt = audioInputLastSignalAtRef.current[channel]
        const waitingLongEnough = now - audioInputStartedAtRef.current[channel] >= 4_000
        if (lastSignalAt && now - lastSignalAt < 2_600) setAudioInputState(channel, 'receiving')
        else if (waitingLongEnough) setAudioInputState(channel, 'no-signal')
        else setAudioInputState(channel, 'waiting')
      }
    }, 450)
  }

  const reportAudioInput = (channel: AudioChannel, level: number): void => {
    // Keep this intentionally above browser dither/noise while accepting a
    // quiet remote meeting stream.
    if (level < .004) return
    audioInputLastSignalAtRef.current[channel] = Date.now()
    setAudioInputState(channel, 'receiving')
  }

  const reportLocalAsrDiagnostic = (channel: AudioChannel, diagnostic: LocalAsrDiagnostic): void => {
    setLocalAsrDiagnostics((current) => ({ ...current, [channel]: diagnostic }))
    if (groupActive && diagnostic.runtimeRevision && !diagnostic.runtimeRevision.includes('group')) setAsrConnectionNotice('当前本地服务未声明支持多人声音分组。文字仍会转写，身份可手动更正；使用旧外部服务时，请自行升级后重连，工具不会替换正在运行的外部服务。')
  }

  const reportLocalAsrLatency = (message: AsrMessage): void => {
    if (settings.asr.mode !== 'local-funasr' || message.processingLatencyMs === undefined) return
    const sourceSpeaker = message.sourceSpeaker ?? message.speaker
    const channel: AudioChannel = sourceSpeaker === 'mixed' ? 'phone' : sourceSpeaker
    setLocalAsrLatency((current) => ({
      ...current,
      [channel]: { ...current[channel], [message.final ? 'finalMs' : 'partialMs']: Math.max(0, Math.round(message.processingLatencyMs ?? 0)) }
    }))
  }

  useEffect(() => {
    setSelectedDocumentIds((current) => {
      const valid = current.filter((id) => documents.some((document) => document.id === id))
      return valid.length || !documents.length ? valid : documents.map((document) => document.id)
    })
  }, [documents])

  useEffect(() => {
    const project = store.projects.find((item) => item.id === activeProjectId)
    const matchesProject = project
      && project.binding.primaryResumeId === bindingDraft.primaryResumeId
      && project.binding.jobDescriptionId === bindingDraft.jobDescriptionId
      && project.binding.supplementaryResumeIds.join('|') === bindingDraft.supplementaryResumeIds.join('|')
    setAnalyzedBinding(matchesProject ? project.binding : null)
  }, [activeProjectId, bindingDraft.jobDescriptionId, bindingDraft.primaryResumeId, bindingDraft.supplementaryResumeIds, bindingSignature, store.projects])

  useEffect(() => {
    const prepareProject = (event: Event): void => {
      if (running) {
        setError('当前面试正在进行，请先结束当前会话再切换项目。')
        return
      }
      const projectId = (event as CustomEvent<{ projectId?: string }>).detail?.projectId
      const project = store.projects.find((item) => item.id === projectId)
      if (!project) {
        setError('未找到要启动的面试项目。')
        return
      }
      if (project.status !== 'ready') {
        setError(project.issues.join(' ') || '项目资料尚未准备就绪。')
        return
      }
      setActiveProjectId(project.id)
      setRole(project.targetRole)
      setPrimaryResumeReference(project.binding.primaryResumeId)
      setJobDescriptionReference(project.binding.jobDescriptionId)
      setSupplementaryResumeIds(project.binding.supplementaryResumeIds)
      setSupplementaryMaterialIds(project.workMaterialIds)
      setSelectedDocumentIds([project.binding.primaryResumeId, ...project.binding.supplementaryResumeIds, project.binding.jobDescriptionId, ...project.workMaterialIds])
      setAnalyzedBinding(project.binding)
      setError('')
    }
    window.addEventListener('prepare-project-interview', prepareProject)
    return () => window.removeEventListener('prepare-project-interview', prepareProject)
  }, [running, store.projects])

  useEffect(() => window.interviewApi.llm.onChunk((chunk) => handleChunk(chunk)), [])

  useEffect(() => {
    document.body.classList.toggle('interview-in-progress', running)
    return () => document.body.classList.remove('interview-in-progress')
  }, [running])

  useEffect(() => {
    setInterviewRuntime({
      isRunning: running,
      status,
      transcriptionPaused,
      autoGeneratePaused,
      audioLevel: audioFrame.level,
      audioSpectrum: audioFrame.spectrum
    })
  }, [audioFrame, autoGeneratePaused, running, setInterviewRuntime, status, transcriptionPaused])

  useEffect(() => () => {
    if (exitTimerRef.current) window.clearTimeout(exitTimerRef.current)
    if (demoSignalTimerRef.current) window.clearInterval(demoSignalTimerRef.current)
    candidateDelayTimersRef.current.forEach((timer) => window.clearTimeout(timer))
    if (groundingRefreshTimerRef.current) window.clearTimeout(groundingRefreshTimerRef.current)
    if (answerLengthRefreshTimerRef.current) window.clearTimeout(answerLengthRefreshTimerRef.current)
    clearAudioInputWatch()
    audioMeterStopRef.current?.()
    for (const record of asrTurnsRef.current.drainUnconfirmed()) useAppStore.getState().addAnswer(record)
    for (const requestId of Object.keys(requestMetaRef.current)) void window.interviewApi.llm.cancel(requestId)
    requestMetaRef.current = {}
    machineRef.current?.stop()
    for (const machine of groupMachinesRef.current.values()) machine.stop()
  }, [])

  useEffect(() => {
    languageTrackerRef.current.setMode(settings.asr.languageMode)
  }, [settings.asr.languageMode])

  // Hot controls apply to the next request, never cancel an in-flight answer.
  useEffect(() => {
    const previous = previousGroundingLevelRef.current
    if (previous === settings.groundingLevel) return
    previousGroundingLevelRef.current = settings.groundingLevel
    if (groundingRefreshTimerRef.current) window.clearTimeout(groundingRefreshTimerRef.current)

      setGroundingFeedback({
        level: settings.groundingLevel,
        state: 'ready',
        message: autoGeneratePausedRef.current
          ? 'AI 建议已暂停；恢复后或下一次生成会使用此策略。'
          : '已切换，下一次回答使用；当前答案保持不变。可点击“按新设置重写”。'
      })
  }, [settings.groundingLevel])

  // Length changes follow the same next-request rule.
  useEffect(() => {
    const previous = previousAnswerLengthRef.current
    if (previous === settings.answerLength) return
    previousAnswerLengthRef.current = settings.answerLength
    if (answerLengthRefreshTimerRef.current) window.clearTimeout(answerLengthRefreshTimerRef.current)
    const label = answerLengthLabel(settings.answerLength)

      setAnswerLengthFeedback({
        answerLength: settings.answerLength,
        state: 'ready',
        message: autoGeneratePausedRef.current
          ? `AI 建议已暂停；恢复后或下一次生成将使用${label}。`
          : `下一次回答使用${label}；当前答案保持不变。`
      })
  }, [settings.answerLength])

  useEffect(() => {
    if (phoneVoiceprintRequired) return
    voiceprintEnrollment.current?.abort()
    voiceprintActionEpoch.current++
    if (phoneVoiceprintProfile) void clearLocalVoiceprint(settings.asr.localEndpoint, phoneVoiceprintProfile.profileId)
    setPhoneVoiceprintProfile(null)
    setPhoneVoiceprint(INITIAL_PHONE_VOICEPRINT)
  }, [phoneVoiceprintProfile, phoneVoiceprintRequired, settings.asr.localEndpoint])

  useEffect(() => {
    if (!phoneVoiceprintRequired || phoneVoiceprintProfile) return
    let cancelled = false
    const epoch = ++voiceprintActionEpoch.current
    const prewarm = async (): Promise<void> => {
      setPhoneVoiceprint({ stage: 'connecting', detail: '正在后台准备本地声纹模型…' })
      try {
        const localStatus = await window.interviewApi.localAsr.start({
          endpoint: settings.asr.localEndpoint,
          device: settings.asr.localDevice,
          autoRestart: settings.asr.localAutoRestart
        })
        if (cancelled || epoch !== voiceprintActionEpoch.current) return
        if (localStatus.device !== settings.asr.localDevice) useAppStore.getState().setAsrSettings({ localDevice: localStatus.device })
        if (localStatus.state !== 'running') throw new Error(localStatus.message)
        await warmLocalVoiceprint(settings.asr.localEndpoint, (event) => {
          if (cancelled || epoch !== voiceprintActionEpoch.current) return
          setPhoneVoiceprint({
            stage: event.status,
            detail: event.message || (event.status === 'ready' ? '本地声纹模型已预热，等待注册本人声音。' : '正在后台准备本地声纹模型…')
          })
        })
      } catch (prewarmError) {
        if (cancelled || epoch !== voiceprintActionEpoch.current) return
        setPhoneVoiceprint({ stage: 'error', detail: prewarmError instanceof Error ? prewarmError.message : '无法预热本地声纹模型' })
      }
    }
    void prewarm()
    return () => { cancelled = true }
  }, [phoneVoiceprintProfile, phoneVoiceprintRequired, settings.asr.localAutoRestart, settings.asr.localDevice, settings.asr.localEndpoint])

  const selectedDocuments = useMemo(
    () => documents.filter((document) => selectedDocumentIds.includes(document.id)),
    [documents, selectedDocumentIds]
  )
  // Answers must use the exact resume/JD set that passed the pre-interview
  // analysis, never whichever documents happened to be open in the library.
  const boundDocuments = useMemo(() => {
    const ids = new Set(bindingDocumentIds(bindingDraft))
    return documents.filter((document) => ids.has(document.id))
  }, [bindingDraft, documents])
  const candidateContext = useMemo(() => {
    const analysis = analyzedBinding?.analysis
    if (!analysis) return undefined
    return {
      ...(analysis.candidateName ? { name: analysis.candidateName } : {}),
      facts: analysis.candidateFacts ?? [],
      sourceDocumentIds: boundDocuments.filter((document) => document.type === 'resume').map((document) => document.id)
    }
  }, [analyzedBinding?.analysis, boundDocuments])
  const naturalPreparationInput = useMemo(() => {
    if (!bindingReady || !naturalMode || !livePromptScheme || !livePromptVersion) return undefined
    const documentIds = [...new Set([...boundDocuments.filter((document) => ['resume', 'job-description'].includes(document.type)).map((document) => document.id), ...supplementaryMaterialIds])]
    const targetRole = role.trim() || analyzedBinding?.analysis?.jobTitle || jobDescription?.metadata?.jobDescription?.jobTitle || '未命名岗位'
    const signature = fingerprintContent(JSON.stringify({ documentIds, content: documents.filter((document) => documentIds.includes(document.id)).map((document) => [document.content, document.metadata?.publicSource, document.metadata?.jobDescription?.companyName]), rules: preparationSignature(livePromptVersion.snapshot), research: settings.rolePreparation, role: targetRole, preparationModel, preparationEndpoint: providers.find((item) => item.id === preparationModel.providerId)?.endpoint }))
    return { requestId: `natural-prepare-${signature}`, schemeId: livePromptScheme.id, versionId: livePromptVersion.id, documentIds, role: targetRole }
  }, [bindingReady, naturalMode, livePromptScheme, livePromptVersion, boundDocuments, documents, supplementaryMaterialIds, settings.rolePreparation, role, analyzedBinding, jobDescription, preparationModel.providerId, preparationModel.modelId, providers])
  const preparationRef = naturalPreparation?.phase === 'ready' && naturalPreparation.plan && naturalPreparation.requestId === naturalPreparationInput?.requestId
    ? { id: naturalPreparation.plan.id, documentIds: naturalPreparation.plan.documentIds } : undefined
  const candidateContextFor = (hasCapabilityContext: boolean): GenerateAnswerRequest['candidateContext'] => {
    if (!candidateContext) return undefined
    const state = useAppStore.getState()
    const verifiedFacts = confirmedPreparationFacts(state.projects.find((project) => project.id === activeProjectId), state.preparationTasks)
    // Selected capability facts replace the broad resume scan, but not the
    // user's explicitly verified, current-project preparation supplements.
    const sessionFacts = [...(currentSession(state)?.confirmedAnswerFacts ?? [])].reverse().map((item) => `本场用户于${new Date(item.createdAt).toISOString()}书面确认（并非语音转写）：${item.text}`)
    return { ...candidateContext, facts: [...sessionFacts, ...verifiedFacts, ...(hasCapabilityContext && !naturalMode ? [] : candidateContext.facts)] }
  }
  const capabilityContextFor = (question: string): NonNullable<GenerateAnswerRequest['capabilityContext']> => {
    if (!activeProjectId) return []
    return selectCapabilityCards(useAppStore.getState().capabilityCards, activeProjectId, question, 4).map((card) => ({
      cardId: card.id,
      name: card.name,
      payload: compactCapabilityPayload(card),
      sourceDocumentIds: [...new Set(card.sourceAnchors.map((anchor) => anchor.documentId))]
    }))
  }
  // Keep the bounded hotword set visible and deterministic for the whole
  // interview. It comes only from the exact resume/JD analysis that unlocked
  // the Start button, never from arbitrary open documents.
  const localAsrHotwords = useMemo(
    () => buildAsrHotwordList(analyzedBinding?.analysis),
    [analyzedBinding?.analysis]
  )

  const analyzeBinding = async (): Promise<void> => {
    setError('')
    stoppingRef.current = false
    setAnalyzingBinding(true)
    try {
      // Yield once so the user sees that the required pre-interview recognition is running.
      await new Promise<void>((resolve) => window.setTimeout(resolve, 80))
      const result = analyzeInterviewBinding(documents, bindingDraft)
      setAnalyzedBinding(result.binding)
      if (!result.validation.ok) setError(result.validation.issues.join(' '))
      else if (!role.trim() && result.binding.analysis?.jobTitle) setRole(result.binding.analysis.jobTitle)
    } finally {
      setAnalyzingBinding(false)
    }
  }

  const toggleSupplementaryResume = (id: string): void => {
    setSupplementaryResumeIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  }

  const actualDialogue = (): ActualDialogueSnapshot | undefined => captureActualDialogue(currentSession(useAppStore.getState()))

  const dialogueContext = (): DialogueContext => {
    const active = currentSession(useAppStore.getState())
    return {
      recentTurns: (active?.transcripts ?? [])
        .filter((item) => item.kind === 'final')
        .slice(-12)
        .map((item) => ({ speaker: item.speaker, text: item.text }))
    }
  }

  function handleChunk(chunk: StreamChunk): void {
    if (chunk.supportUpdate) {
      if (panelGenerationRef.current?.revisionId === chunk.requestId && fingerprintContent(answerBufferRef.current.trim()) === chunk.supportUpdate.answerHash) setSpeechSupport(chunk.speechSupport)
      return
    }
    if (chunk.runtimeLatency?.firstBodyVisibleAt) {
      useAppStore.getState().recordAnswerPresentation(chunk.requestId, chunk.runtimeLatency.firstBodyVisibleAt, chunk.runtimeLatency.presentationSurface ?? 'main')
      setActivePromptTrace((current) => current?.runtimeLatency?.requestId === chunk.requestId ? { ...current, runtimeLatency: { ...current.runtimeLatency, firstBodyVisibleAt: chunk.runtimeLatency!.firstBodyVisibleAt, presentationSurface: chunk.runtimeLatency!.presentationSurface } } : current)
    }
    const comparisonMeta = comparisonRequestsRef.current[chunk.requestId]
    if (comparisonMeta) {
      if (chunk.text) comparisonMeta.buffer += chunk.text
      setComparisonResults((items) => items.map((item) => item.requestId === chunk.requestId
        ? {
            ...item,
            answer: comparisonMeta.buffer,
            status: chunk.error ? 'error' : chunk.done ? 'done' : 'streaming',
            error: chunk.error,
            latencyMs: chunk.done ? Date.now() - comparisonMeta.startedAt : item.latencyMs,
            citations: chunk.done ? chunk.speechSupport ? speechCitations(chunk.speechSupport, comparisonMeta.evidence) : extractAnswerCitations(comparisonMeta.buffer, comparisonMeta.evidence) : item.citations,
            ...(chunk.speechSupport ? { speechSupport: chunk.speechSupport } : {}),
            ...(chunk.promptTrace ? { promptTrace: chunk.promptTrace } : {})
          }
        : item))
      if (chunk.done) {
        const comparison: AnswerComparison = {
          providerId: comparisonMeta.provider.id,
          providerName: comparisonMeta.provider.name,
          model: comparisonMeta.provider.model,
          answer: comparisonMeta.buffer,
          latencyMs: Date.now() - comparisonMeta.startedAt,
          citations: chunk.speechSupport ? speechCitations(chunk.speechSupport, comparisonMeta.evidence) : extractAnswerCitations(comparisonMeta.buffer, comparisonMeta.evidence),
          ...(chunk.speechSupport ? { speechSupport: chunk.speechSupport } : {}),
          ...(chunk.promptTrace ? { promptTrace: chunk.promptTrace } : {}),
          ...(chunk.error ? { error: chunk.error } : {})
        }
        if (currentAnswerIdRef.current) useAppStore.getState().updateAnswerComparison(currentAnswerIdRef.current, comparison)
        else if (comparisonMeta.turnId) asrTurnsRef.current.addComparison(comparisonMeta.turnId, comparison)
        delete comparisonRequestsRef.current[chunk.requestId]
      }
      return
    }
    if (chunk.requestId === outlineRequestRef.current) {
      if (chunk.error) setError(chunk.error)
      else if (chunk.text) {
        outlineBufferRef.current += chunk.text
        setOutline(outlineBufferRef.current)
      }
      if (chunk.done) { outlineRequestRef.current = ''; setPanelGeneration((current) => current?.revisionId === chunk.requestId ? { ...current, phase: chunk.error ? 'error' : 'complete' } : current) }
    }
    const finalMeta = requestMetaRef.current[chunk.requestId]
    if (finalMeta) {
      const visible = chunk.requestId === finalRequestRef.current
      if (chunk.promptTrace && visible) setActivePromptTrace(chunk.promptTrace)
      if (chunk.speechSupport && visible) setSpeechSupport(chunk.speechSupport)
      if (chunk.error) setError(finalMeta.background ? `上一轮校正回答未完成：${chunk.error}` : chunk.error)
      else if (chunk.text) {
        finalMeta.buffer += chunk.text
        if (visible) {
          setRetainedSpeech(undefined)
          answerBufferRef.current = finalMeta.buffer
          setAnswer(answerBufferRef.current)
        }
      }
      if (chunk.done) {
        const meta = requestMetaRef.current[chunk.requestId]
        const completedAnswer = useAppStore.getState()
        if (meta && !chunk.error) {
          const latestSession = currentSession(completedAnswer)
          const finalText = meta.buffer
          const answerCitations = chunk.speechSupport ? speechCitations(chunk.speechSupport, meta.evidence) : extractAnswerCitations(finalText, meta.evidence)
          const predictedFollowUps = meta.interactionMode === 'question'
            ? predictFollowUpQuestions({
                question: meta.question,
                answer: finalText,
                language: meta.language,
                framework: meta.framework,
                evidence: meta.evidence
              })
            : []
          if (visible) {
            setCitations(answerCitations)
            setFollowUpQuestions(predictedFollowUps)
          }
          const basis = meta.evidence.length ? (meta.evidence[0].score > 0.45 ? 'documents' : 'mixed') : 'general'
          const score = scoreAnswerBasis(meta.evidence)
          const answerId = makeId('answer')
          const record: AnswerRecord = {
            readingTurnId: meta.readingTurnId,
            readingRevisionId: chunk.requestId,
            ...(meta.groupNode ? { groupNode: meta.groupNode } : {}),
            id: answerId,
            question: meta.question,
            interactionMode: meta.interactionMode,
            dialogueAct: meta.dialogueAct,
            outline: outlineBufferRef.current,
            answer: finalText,
            answerLength: meta.answerLength,
            evidence: meta.evidence,
            evidenceScore: score.evidenceScore,
            confidenceScore: score.confidenceScore,
            basis,
            language: meta.language,
            questionConfidence: meta.questionConfidence,
            framework: meta.framework,
            citations: answerCitations,
            followUpQuestions: predictedFollowUps,
            groundingLevel: meta.groundingLevel,
            ...(chunk.speechSupport ? { speechSupport: chunk.speechSupport } : { groundingPolicy: groundingGuidance(meta.groundingLevel).policy }),
            sourceMix: sourceMixFor(finalText),
            ...(chunk.promptTrace ? { promptTrace: chunk.promptTrace } : {}),
            ...(chunk.promptTrace?.runtimeLatency ? { runtimeLatency: chunk.promptTrace.runtimeLatency } : {}),
            capabilityCardIds: meta.capabilityCardIds,
            createdAt: Date.now()
          }
          if (latestSession?.id === meta.sessionId && (finalText.trim() || chunk.speechSupport?.needsInput?.length)) {
            const confirmed = meta.turn
              ? asrTurnsRef.current.complete(meta.turn, record, Boolean(meta.refreshKind || meta.explicitRefresh))
              : record
            if (confirmed) {
              if (visible) currentAnswerIdRef.current = confirmed.id
              completedAnswer.addAnswer(confirmed)
              if (visible) {
                setAsrConfirmationNotice('语音校正已确认，回答已保存。')
                if (confirmed.promptTrace) setActivePromptTrace(confirmed.promptTrace)
              }
            } else if (visible) {
              setAsrConfirmationNotice('建议已显示；等待本轮语音校正，确认后保存到复盘。')
            }
          }
          if (visible) setGroundingFeedback((current) => current?.level === meta.groundingLevel && current.state === 'refreshing'
            ? {
                ...current,
                state: 'ready',
                message: chunk.promptTrace?.levelMeaning === 'specificity' ? '当前建议已按表达档位更新；事实补充权限未随档位改变。' : '当前建议已按此资料约束更新完成；后续生成会继续沿用。'
              }
            : current)
          if (visible && meta.refreshKind === 'answer-length') {
            setAnswerLengthFeedback((current) => current?.answerLength === meta.answerLength && current.state === 'refreshing'
              ? {
                  ...current,
                  state: 'ready',
                  message: `${answerLengthLabel(meta.answerLength)}已更新完成；后续生成会继续沿用。`
                }
              : current)
          }
        }
        delete requestMetaRef.current[chunk.requestId]
        if (visible) {
          setPanelGeneration((current) => current?.revisionId === chunk.requestId ? { ...current, phase: chunk.error ? 'error' : 'complete' } : current)
          finalRequestRef.current = ''
          machineRef.current?.markGenerationSettled()
          setStatus('listening')
        }
      }
    }
  }

  const outlineBufferRef = useRef('')
  const outlineForRef = useRef('')
  const outlineInteractionModeRef = useRef<InteractionMode>('question')
  const answerBufferRef = useRef('')

  const publishedPromptSelection = (): GenerateAnswerRequest['promptScheme'] | undefined => {
    const workspace = useAppStore.getState().promptWorkspace
    if (!workspace) return undefined
    const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)
    if (!scheme) return undefined
    return { schemeId: scheme.id, versionId: scheme.activeVersionId, configurationRevision: currentPromptConfiguration(workspace)?.id }
  }

  const prepare = (
    question: string,
    interactionMode: InteractionMode = 'question',
    dialogue?: DialogueClassification,
    background = false,
    latencySeed = turnLatencyRef.current
  ): { ranked: EvidenceItem[]; language: AnswerLanguage; confidence: number; framework: AnswerFramework } => {
    const settings = useAppStore.getState().settings
    languageTrackerRef.current.setMode(settings.asr.languageMode)
    if (!background) {
      setCurrentQuestion(question)
      setActiveInteractionMode(interactionMode)
      if (dialogue) setActiveDialogue(dialogue)
    }
    const sourceDocuments = boundDocuments.length ? boundDocuments : selectedDocuments
    const ranked = rankEvidence(
      question,
      activeProjectId ? sourceDocuments.filter((document) => document.type === 'job-description' || supplementaryMaterialIds.includes(document.id)) : sourceDocuments
    )
    const languageDecision = languageTrackerRef.current.decideQuestion(question)
    const language = languageDecision.language
    const confidence = interactionMode === 'question'
      ? Math.max(calculateQuestionConfidence(question), dialogue?.confidence ?? 0)
      : dialogue?.confidence ?? .58
    const framework = interactionMode === 'question' ? detectAnswerFramework(question) : 'direct'
    if (!background) {
      setEvidence(ranked)
      setScores(scoreAnswerBasis(ranked))
      setQuestionLanguageStatus(languageDecisionLabel(languageDecision, settings.asr.languageMode))
      setAnswerLanguage(language)
      setDetectedQuestionConfidence(confidence)
      setAnswerFramework(framework)
    }
    if (!latencySeed.contextReadyAt) latencySeed.contextReadyAt = Date.now()
    return { ranked, language, confidence, framework }
  }

  const generate = async (
    stage: 'outline' | 'final',
    question: string,
    interactionMode: InteractionMode = 'question',
    dialogue?: DialogueClassification,
    options: GenerateOptions = {}
  ): Promise<void> => {
    // QuestionMachine callbacks outlive their creating render. Snapshot live
    // controls for this request, rather than the settings captured at start.
    const settings = useAppStore.getState().settings
    const promptScheme = publishedPromptSelection()
    if (!promptScheme) {
      setError('AI 方案尚未加载完成，请稍后重试。')
      return
    }
    const fallbackTurn = activeTurnRef.current
    const turn = options.turn ?? (!options.groupNode && stage === 'final' && fallbackTurn && machineRef.current?.isCurrentTurn(fallbackTurn.id)
      && sameQuestionWording(question, asrTurnsRef.current.question(fallbackTurn.id) ?? '')
      ? asrTurnsRef.current.current(fallbackTurn.id) : undefined)
    const latencySeed = options.latencySeed ?? (turn ? asrTurnsRef.current.seedFor(turn, turnLatencyRef.current) : turnLatencyRef.current)
    const prepared = prepare(question, interactionMode, dialogue, options.background, latencySeed)
    const ranked = prepared.ranked
    const capabilityContext = capabilityContextFor(question)
    const requestCandidateContext = candidateContextFor(capabilityContext.length > 0)
    const reviewBeforeSend = useAppStore.getState().promptWorkspace?.reviewBeforeSend === true
    if (stage === 'outline' && reviewBeforeSend) {
      if (outlineRequestRef.current) void window.interviewApi.llm.cancel(outlineRequestRef.current)
      outlineRequestRef.current = ''
      setOutline('')
      outlineBufferRef.current = ''
      outlineForRef.current = question
      outlineInteractionModeRef.current = interactionMode
      return
    }
    const requestId = makeId(stage)
    const priorPanel = panelGenerationRef.current
    const readingTurnId = (turn && panelTurnIds.current.get(turn.id))
      || ((!options.background && (options.explicitRefresh || options.refreshKind || stage === 'final' && priorPanel?.stage === 'outline')) ? priorPanel?.turnId : undefined)
      || makeId('reading-turn')
    if (turn) panelTurnIds.current.set(turn.id, readingTurnId)
    if (!options.background) {
      const next = { turnId: readingTurnId, revisionId: requestId, question, stage, phase: 'generating' as const }
      panelGenerationRef.current = next; setPanelGeneration(next)
    }
    if (stage === 'outline') {
      if (outlineRequestRef.current) void window.interviewApi.llm.cancel(outlineRequestRef.current)
      outlineRequestRef.current = requestId
      setOutline('')
      outlineBufferRef.current = ''
      outlineForRef.current = question
      outlineInteractionModeRef.current = interactionMode
    } else if (!options.background) {
      if (outlineRequestRef.current) void window.interviewApi.llm.cancel(outlineRequestRef.current)
      outlineRequestRef.current = ''
      if (outlineForRef.current !== question || outlineInteractionModeRef.current !== interactionMode) {
        setOutline('')
        outlineBufferRef.current = ''
        outlineForRef.current = ''
      }
      if (finalRequestRef.current) {
        const previous = requestMetaRef.current[finalRequestRef.current]
        if (previous?.groupNode && options.groupNode && previous.groupNode.participantId !== options.groupNode.participantId) previous.background = true
        else {
          void window.interviewApi.llm.cancel(finalRequestRef.current)
          delete requestMetaRef.current[finalRequestRef.current]
        }
      }
      if (pendingPromptReviewRef.current) {
        pendingPromptReviewRef.current = undefined
        setPendingPromptReview(undefined)
      }
      finalRequestRef.current = requestId
      setAnswer('')
      setSpeechSupport(naturalMode ? pendingSpeechSupport() : undefined)
      setCitations([])
      setFollowUpQuestions([])
      setComparisonOpen(false)
      setComparisonResults([])
      setSelectedComparisonProviderIds([])
      currentAnswerIdRef.current = ''
      setActivePromptTrace(undefined)
      setPromptTraceDialogOpen(false)
      setCurrentAnswerProviderId(settings.activeProviderId)
      answerBufferRef.current = ''
    }
    if (stage === 'final') {
      requestMetaRef.current[requestId] = {
        readingTurnId,
        groupNode: options.groupNode,
        buffer: '', sessionId: currentSession(useAppStore.getState())?.id,
        turn, background: options.background,
        question,
        interactionMode,
        dialogueAct: dialogue?.act,
        evidence: ranked,
        answerLength: settings.answerLength,
        language: prepared.language,
        questionConfidence: prepared.confidence,
        framework: prepared.framework,
        providerId: settings.activeProviderId,
        groundingLevel: settings.groundingLevel,
        capabilityCardIds: capabilityContext.map((item) => item.cardId),
        refreshKind: options.refreshKind,
        explicitRefresh: options.explicitRefresh
      }
    }
    const request: GenerateAnswerRequest = {
      materialContext: { documentIds: supplementaryMaterialIds, jobDescriptionId: jobDescription?.id ?? '', preparationId: materialPreparation?.plan?.id },
      requestId,
      providerId: settings.activeProviderId,
      stage,
      interactionMode,
      dialogueAct: dialogue?.act,
      question,
      role,
      answerLength: settings.answerLength,
      groundingLevel: settings.groundingLevel,
      priorAnswer: options.priorAnswer,
      transcriptContext: '',
      actualDialogue: turn && turnContextRef.current.has(turn.id) ? turnContextRef.current.get(turn.id) : actualDialogue(),
      evidence: ranked,
      candidateContext: requestCandidateContext,
      capabilityContext,
      customInstructions: settings.customInstructions,
      language: prepared.language,
      framework: prepared.framework,
      promptScheme,
      preparationRef,
      speakingStyleMode: naturalMode ? speechStylesRef.current?.mode : undefined,
      latencyContext: { ...latencySeed, origin: 'live-answer', asrMode: settings.asr.mode }
    }
    const activeGroupSession = currentSession(useAppStore.getState())
    const activeGroupNode = options.groupNode ?? (groupLastNodeRef.current?.question === question ? groupLastNodeRef.current : undefined)
    if (activeGroupSession?.groupInterview && activeGroupNode) {
      request.groupContext = buildGroupPromptContext(activeGroupSession, activeGroupNode, activeGroupNode.triggeredAt, Boolean(request.actualDialogue))
      if (stage === 'final') requestMetaRef.current[requestId].groupNode = activeGroupNode
    }
    if (stage === 'final' && reviewBeforeSend) {
      if (options.background) {
        delete requestMetaRef.current[requestId]
        setError('上一轮语音已校正，但“发送前审阅”已开启，未自动发送旧轮次请求。请在复盘对照最终转写核实；当前轮次不受影响。')
        return
      }
      try {
        const trace = await window.interviewApi.llm.preview({ request, source: 'published' })
        if (finalRequestRef.current !== requestId) return
        const pending = { request, trace }
        pendingPromptReviewRef.current = pending
        setPendingPromptReview(pending)
        setStatus('awaiting-review')
      } catch (previewError) {
        setPanelGeneration((current) => current?.revisionId === requestId ? { ...current, phase: 'error' } : current)
        delete requestMetaRef.current[requestId]
        if (finalRequestRef.current === requestId) finalRequestRef.current = ''
        setStatus('listening')
        setError(previewError instanceof Error ? previewError.message : '发送前审阅准备失败。')
      }
      return
    }
    try {
      await window.interviewApi.llm.generate(request)
    } catch (generationError) {
      setPanelGeneration((current) => current?.revisionId === requestId ? { ...current, phase: 'error' } : current)
      delete requestMetaRef.current[requestId]
      if (finalRequestRef.current === requestId) {
        finalRequestRef.current = ''
        machineRef.current?.markGenerationSettled()
        setStatus('listening')
      }
      setError(generationError instanceof Error ? generationError.message : 'AI 回答未完成，请重试。')
    }
  }

  const confirmPromptReview = async (): Promise<void> => {
    const pending = pendingPromptReviewRef.current
    if (!pending || sendingReviewedPrompt) return
    setSendingReviewedPrompt(true)
    pendingPromptReviewRef.current = undefined
    setPendingPromptReview(undefined)
    setStatus('generating')
    try {
      await window.interviewApi.llm.generate(pending.request)
    } catch (sendError) {
      setPanelGeneration((current) => current?.revisionId === pending.request.requestId ? { ...current, phase: 'error' } : current)
      delete requestMetaRef.current[pending.request.requestId]
      if (finalRequestRef.current === pending.request.requestId) finalRequestRef.current = ''
      setStatus('listening')
      setError(sendError instanceof Error ? sendError.message : '确认后的模型请求发送失败。')
    } finally {
      setSendingReviewedPrompt(false)
    }
  }

  const cancelPromptReview = (): void => {
    const pending = pendingPromptReviewRef.current
    if (!pending) return
    setPanelGeneration((current) => current?.revisionId === pending.request.requestId ? { ...current, phase: 'cancelled' } : current)
    delete requestMetaRef.current[pending.request.requestId]
    if (finalRequestRef.current === pending.request.requestId) finalRequestRef.current = ''
    pendingPromptReviewRef.current = undefined
    setPendingPromptReview(undefined)
    setStatus('listening')
  }

  const cancelActiveGeneration = (clearInterruptedAnswer = false): void => {
    setPanelGeneration((current) => current?.phase === 'generating' ? { ...current, phase: 'cancelled' } : current)
    if (naturalMode && answerBufferRef.current.trim()) {
      useAppStore.getState().rememberAiDraft(answerBufferRef.current)
      const priorQuestion = requestMetaRef.current[finalRequestRef.current]?.question
        ?? currentSession(useAppStore.getState())?.answers.find((record) => record.id === currentAnswerIdRef.current)?.question
        ?? currentQuestion
      setRetainedSpeech({ text: answerBufferRef.current, question: priorQuestion })
    }
    machineRef.current?.markGenerationSettled()
    if (outlineRequestRef.current) void window.interviewApi.llm.cancel(outlineRequestRef.current)
    if (finalRequestRef.current) void window.interviewApi.llm.cancel(finalRequestRef.current)
    if (finalRequestRef.current) delete requestMetaRef.current[finalRequestRef.current]
    outlineRequestRef.current = ''
    finalRequestRef.current = ''
    if (clearInterruptedAnswer) {
      answerBufferRef.current = ''
      setAnswer('')
      setCitations([])
      setFollowUpQuestions([])
      setActivePromptTrace(undefined)
    }
    const pendingReview = pendingPromptReviewRef.current
    if (pendingReview) {
      delete requestMetaRef.current[pendingReview.request.requestId]
      pendingPromptReviewRef.current = undefined
      setPendingPromptReview(undefined)
    }
    for (const requestId of Object.keys(comparisonRequestsRef.current)) {
      void window.interviewApi.llm.cancel(requestId)
      delete comparisonRequestsRef.current[requestId]
    }
    setComparisonResults((items) => items.map((item) => item.status === 'pending' || item.status === 'streaming'
      ? { ...item, status: 'error', error: '问题已更新，对比生成已停止' }
      : item))
    setStatus('updating')
  }

  const openComparison = (): void => {
    const fallback = providers.find((provider) => provider.id !== currentAnswerProviderId)
    setSelectedComparisonProviderIds([modelRefKey({ providerId: currentAnswerProviderId, modelId: activePromptTrace?.model.model ?? activeProvider.model }), ...(fallback ? [modelRefKey({ providerId: fallback.id, modelId: fallback.model })] : [])])
    setComparisonResults([])
    setComparisonOpen(true)
  }

  const toggleComparisonProvider = (providerId: string): void => {
    setSelectedComparisonProviderIds((current) => current.includes(providerId)
      ? current.filter((id) => id !== providerId)
      : current.length < 3 ? [...current, providerId] : current)
  }

  const runComparison = (): void => {
    if (!currentQuestion || !answer || selectedComparisonProviderIds.length < 2) return
    const promptScheme = publishedPromptSelection()
    if (!promptScheme) {
      setError('AI 方案尚未加载完成，暂时无法进行多模型对比。')
      return
    }
    for (const requestId of Object.keys(comparisonRequestsRef.current)) {
      void window.interviewApi.llm.cancel(requestId)
      delete comparisonRequestsRef.current[requestId]
    }
    const prepared = prepare(currentQuestion, activeInteractionMode, activeDialogue ?? undefined)
    const capabilityContext = capabilityContextFor(currentQuestion)
    const requestCandidateContext = candidateContextFor(capabilityContext.length > 0)
    const sourceProvider = providers.find((provider) => provider.id === currentAnswerProviderId)
    const rows: ComparisonView[] = selectedComparisonProviderIds.flatMap((key) => {
      const [providerId, model] = JSON.parse(key) as [string, string]
      const connection = providers.find((item) => item.id === providerId)
      const provider = connection ? { ...connection, model } : undefined
      if (!provider) return []
      const sourceAnswer = providerId === currentAnswerProviderId && model === (activePromptTrace?.model.model ?? activeProvider.model)
      return [{
        requestId: sourceAnswer ? 'current-answer' : makeId(`compare-${providerId}`),
        providerId,
        providerName: provider.name,
        model: provider.model,
        answer: sourceAnswer ? answer : '',
        latencyMs: 0,
        citations: sourceAnswer ? citations : [],
        status: sourceAnswer ? 'done' : 'pending'
      }]
    })
    setComparisonResults(rows)

    if (sourceProvider && currentAnswerIdRef.current) {
      const currentRecord = currentSession(useAppStore.getState())?.answers.find((item) => item.id === currentAnswerIdRef.current)
      store.updateAnswerComparison(currentAnswerIdRef.current, {
        providerId: sourceProvider.id,
        providerName: sourceProvider.name,
        model: activePromptTrace?.model.model ?? sourceProvider.model,
        answer,
        latencyMs: 0,
        citations,
        ...(currentRecord?.promptTrace ? { promptTrace: currentRecord.promptTrace } : {})
      })
    }

    for (const row of rows.filter((item) => item.requestId !== 'current-answer')) {
      const connection = providers.find((item) => item.id === row.providerId)
      const provider = connection ? { ...connection, model: row.model } : undefined
      if (!provider) continue
      comparisonRequestsRef.current[row.requestId] = {
        turnId: activeTurnRef.current?.id,
        provider,
        evidence: prepared.ranked,
        buffer: '',
        startedAt: Date.now()
      }
      const request: GenerateAnswerRequest = {
        materialContext: { documentIds: supplementaryMaterialIds, jobDescriptionId: jobDescription?.id ?? '', preparationId: materialPreparation?.plan?.id },
        requestId: row.requestId,
        providerId: provider.id,
        modelSelection: { providerId: provider.id, modelId: provider.model },
        stage: 'final',
        interactionMode: activeInteractionMode,
        dialogueAct: activeDialogue?.act,
        question: currentQuestion,
        role,
        answerLength: settings.answerLength,
        groundingLevel: settings.groundingLevel,
        transcriptContext: '',
        actualDialogue: actualDialogue(),
        evidence: prepared.ranked,
        candidateContext: requestCandidateContext,
        capabilityContext,
        customInstructions: settings.customInstructions,
        language: prepared.language,
        framework: prepared.framework,
        promptScheme,
        preparationRef,
        speakingStyleMode: naturalMode ? speechStylesRef.current?.mode : undefined,
        latencyContext: {
          origin: 'comparison',
          asrMode: settings.asr.mode,
          questionFinalizedAt: Date.now(),
          contextReadyAt: Date.now(),
          contextPreparationIssue: '对比请求复用已完成的问题识别与资料检索。'
        }
      }
      const active = currentSession(useAppStore.getState())
      if (active?.groupInterview && groupLastNodeRef.current) request.groupContext = buildGroupPromptContext(active, groupLastNodeRef.current, groupLastNodeRef.current.triggeredAt, Boolean(request.actualDialogue))
      void window.interviewApi.llm.generate(request)
    }
  }

  const onGroupIdentity = (event: GroupIdentityEvent): void => {
    const current = useAppStore.getState()
    if (current.activeSessionId !== event.sessionId) return
    if (event.utteranceId) groupIdentitiesRef.current.set(event.utteranceId, event)
    if (groupIdentitiesRef.current.size > 100) groupIdentitiesRef.current.delete(groupIdentitiesRef.current.keys().next().value!)
    current.registerGroupIdentity(event, phoneAudioMode ? 'mixed' : 'system')
    const updated = currentSession(useAppStore.getState())
    const segment = updated?.transcripts.find((item) => item.utteranceId === event.utteranceId)
    if (updated?.groupInterview && segment && (segment.speaker === 'candidate' || updated.groupInterview.config.mode === 'panel' && resolvedParticipant(updated.groupInterview, segment.participantId)?.role === 'peer')) {
      const key = groupRoutingRef.current.get(event.utteranceId)
      if (key) groupMachinesRef.current.get(key)?.stop()
      for (const [requestId, meta] of Object.entries(requestMetaRef.current)) if (meta.groupNode && shouldRetractGroupAdvice(updated, meta.groupNode)) {
        void window.interviewApi.llm.cancel(requestId)
        delete requestMetaRef.current[requestId]
        if (finalRequestRef.current === requestId) { finalRequestRef.current = ''; setStatus('listening'); setAsrConfirmationNotice('身份更新：这段属于本人或其他候选人，已停止把它作为面试问题继续生成。已保存请求仍保留当时快照。') }
      }
    }
  }

  const commitAsrMessage = (message: AsrMessage): void => {
    if (transcriptionPausedRef.current) return
    const activeSession = currentSession(useAppStore.getState())
    if (activeSession?.groupInterview) {
      message = { ...message, speakerAssignment: 'automatic' }
      const source = message.sourceSpeaker ?? message.speaker
      if (settings.asr.mode === 'demo' && source === 'interviewer') message = { ...message, participantId: 'demo-interviewer' }
      if (source === 'candidate') {
        const ownId = activeSession.groupInterview.participants.find((participant) => participant.role === 'self' && !participant.mergedIntoId)?.id ?? `${activeSession.id}:self`
        const own = { sessionId: activeSession.id, utteranceId: message.utteranceId ?? `own-${Date.now()}`, participantId: ownId, identityStatus: 'confirmed' as const, isSelf: true }
        useAppStore.getState().registerGroupIdentity(own, 'microphone')
        message = { ...message, participantId: own.participantId, speakerIdentity: 'confirmed' }
      } else {
        const identity = message.utteranceId && groupIdentitiesRef.current.get(message.utteranceId)
        const participant = resolvedParticipant(activeSession.groupInterview, identity ? identity.participantId : message.participantId)
        message = { ...message, speaker: participant ? participantSpeaker(participant.role) : 'mixed', participantId: participant?.id, speakerIdentity: participant?.confirmedBy === 'user' ? 'confirmed' : identity ? identity.identityStatus : 'unknown', ...(identity && identity.isSelf ? { speakerConfidence: identity.similarity } : {}) }
      }
      const corrected = [...activeSession.transcripts].reverse().find((segment) => segment.utteranceId && segment.utteranceId === message.utteranceId && segment.speakerAssignment === 'user')
      if (corrected) message = { ...message, speaker: corrected.speaker, participantId: corrected.participantId, speakerIdentity: corrected.speakerIdentity, speakerAssignment: 'user' }
    }
    const text = message.text.replace(/\s+/gu, ' ').trim()
    if (!hasRecognizableTranscript(text)) {
      if (message.final) setError('语音模型没有返回有效文字。请查看“音频链路”状态，确认系统音频或麦克风已有声音输入。')
      return
    }
    message = { ...message, text }
    reportLocalAsrLatency(message)
    const now = Date.now()
    if (message.speaker === 'interviewer' || activeSession?.groupInterview) {
      const knownTurn = message.utteranceId && asrTurnsRef.current.hasTurnForUtterance(message.utteranceId)
      asrTurnsRef.current.observe(message, now)
      if (!knownTurn && turnLatencyRef.current.questionFinalizedAt) {
        turnLatencyRef.current = { origin: 'live-answer', asrMode: settings.asr.mode }
      }
      if (!knownTurn && !turnLatencyRef.current.audioStartedAt) {
        turnLatencyRef.current.audioStartedAt = message.audioStartedAt
          ?? (message.processingLatencyMs !== undefined ? now - message.processingLatencyMs : now)
      }
      if (!knownTurn && !turnLatencyRef.current.asrPartialAt) turnLatencyRef.current.asrPartialAt = now
      if (!knownTurn && message.final) turnLatencyRef.current.asrStableAt = now
    }
    if (message.final && settings.asr.speakerEchoSuppression && !(groupActive && phoneAudioMode)) {
      const source = { speaker: message.sourceSpeaker ?? message.speaker, text: message.text, timestamp: now }
      const recent = retainRecentSpeech(recentFinalSpeechRef.current, now)
      if (isLikelyCrossChannelEcho(source, recent, now)) {
        recentFinalSpeechRef.current = recent
        return
      }
      recentFinalSpeechRef.current = [...recent, source]
    }
    const currentDialogue = message.speaker === 'interviewer'
      ? classifyInterviewerTurn(message.text, dialogueContext())
      : undefined
    const languageDecision = message.speaker === 'interviewer'
      ? languageTrackerRef.current.observe(message.text, {
          hint: message.languageHint,
          hintConfidence: message.languageConfidence,
          final: message.final
        })
      : undefined
    const segment: TranscriptSegment = {
      id: message.final ? makeId(message.speaker) : `partial-${message.speaker}`,
      speaker: message.speaker,
      participantId: message.participantId,
      utteranceId: message.utteranceId,
      speakerIdentity: message.speakerIdentity,
      speakerAssignment: message.speakerAssignment,
      speechDeliveryMode: message.speechDeliveryMode,
      speakerVerification: settings.asr.mode === 'demo' ? 'unknown' : activeSession?.groupInterview && resolvedParticipant(activeSession.groupInterview, message.participantId)?.confirmedBy === 'user' && message.speaker === 'candidate' ? 'user-confirmed' : message.sourceSpeaker === 'mixed'
        ? phoneVoiceprintRequired && message.speaker === 'candidate' && (message.speakerConfidence ?? 0) >= .7 ? 'voiceprint' : 'unknown'
        : settings.asr.audioRouting !== 'phone' && message.speaker === 'candidate' ? 'separate-channel' : 'unknown',
      speakerConfidence: message.speakerConfidence,
      audioDurationMs: message.audioDurationMs,
      voicedDurationMs: message.voicedDurationMs,
      asrCorrectionFailed: message.asrCorrectionFailed,
      sourceSpeaker: message.sourceSpeaker,
      text: message.text,
      kind: message.final ? 'final' : 'partial',
      timestamp: now,
      language: languageDecision?.language,
      languageConfidence: languageDecision?.confidence,
      interactionMode: currentDialogue?.mode,
      dialogueAct: currentDialogue?.act
    }
    if (message.final) store.appendTranscript(segment)
    else store.upsertPartialTranscript(segment)
    if (activeSession?.groupInterview && !autoGeneratePausedRef.current) {
      routeGroupSegment(segment)
    } else if (message.speaker === 'interviewer' && !autoGeneratePausedRef.current) {
      machineRef.current?.push(message.text, message.final, dialogueContext(), message.utteranceId, message.audioEndedAt)
      if (immediateAnswerPendingRef.current && machineRef.current?.answerNow()) { immediateAnswerPendingRef.current = false; setAsrConnectionNotice('已使用当前提问开始生成。') }
    }
  }

  const onAsrMessage = (message: AsrMessage): void => {
    message = { ...message, speechDeliveryMode: speechStylesRef.current?.deliveryMode }
    // Candidate final records wait briefly so the system-audio interviewer
    // result can arrive first. That makes cross-channel echo suppression
    // deterministic without delaying interviewer questions or answer output.
    if (!groupActive && settings.asr.mode === 'local-funasr' && settings.asr.audioRouting !== 'phone' && message.speaker === 'candidate' && message.final) {
      const timer = window.setTimeout(() => {
        candidateDelayTimersRef.current = candidateDelayTimersRef.current.filter((item) => item !== timer)
        commitAsrMessage(message)
      }, 1_200)
      candidateDelayTimersRef.current.push(timer)
      return
    }
    commitAsrMessage(message)
  }

  const groupNodeForTurn = (question: string, turn: QuestionTurn): GroupAdviceNode | undefined => {
    const active = currentSession(useAppStore.getState())
    if (!active?.groupInterview) return undefined
    const segments = active.transcripts.filter((segment) => segment.utteranceId && turn.utteranceIds.includes(segment.utteranceId))
    const node = groupAdviceNode(active, segments[0], 'panel-question')
    return { ...node, question, segmentIds: segments.map((segment) => segment.id), utteranceIds: turn.utteranceIds }
  }
  const createMachine = (groupKey?: string): QuestionMachine => new QuestionMachine(settings.triggerMode, {
    onState: (state) => { if (!groupKey || groupMachinesRef.current.get(groupKey) === machineRef.current) setStatus(state) },
    onPrepare: (question, dialogue) => {
      if (panelGenerationRef.current?.phase === 'complete') void window.interviewApi.llm.cancel(panelGenerationRef.current.revisionId)
      prepare(question, dialogue.mode, dialogue)
    },
    onOutline: (question, dialogue) => {
      const active = currentSession(useAppStore.getState())
      const segment = active?.transcripts.find((item) => item.text === question)
      const groupNode = active?.groupInterview ? { ...groupAdviceNode(active, segment, 'panel-question'), question } : undefined
      void generate('outline', question, dialogue.mode, dialogue, { groupNode })
    },
    onFinal: (question, dialogue, turn) => {
      activeTurnRef.current = turn
      turnLatencyRef.current.questionFinalizedAt = Date.now()
      if (!turnLatencyRef.current.contextReadyAt) {
        turnLatencyRef.current.contextPreparationIssue = '问题确认前未完成资料预选，已在发送请求前同步补齐。'
      }
      asrTurnsRef.current.register(turn, question, turnLatencyRef.current)
      turnContextRef.current.set(turn.id, actualDialogue())
      setAsrConfirmationNotice(turn.stable ? '' : '基于实时文字准备建议；语音校正后再确认保存。')
      const groupNode = groupNodeForTurn(question, turn)
      if (groupNode) groupLastNodeRef.current = groupNode
      void generate('final', question, dialogue.mode, dialogue, { turn, groupNode })
    },
    onRevision: (question, dialogue, turn, changed) => {
      const confirmed = asrTurnsRef.current.revise(turn, question, changed)
      const visible = (!groupKey || activeTurnRef.current?.id === turn.id) && (groupKey ? groupMachinesRef.current.get(groupKey) : machineRef.current)?.isCurrentTurn(turn.id) === true
      if (confirmed) {
        useAppStore.getState().addAnswer(confirmed)
        if (visible) {
          currentAnswerIdRef.current = confirmed.id
          setCurrentQuestion(question)
          setAsrConfirmationNotice('语音校正已确认，回答已保存。')
          if (confirmed.promptTrace) setActivePromptTrace(confirmed.promptTrace)
        }
      }
      if (!changed) return
      for (const [requestId, meta] of Object.entries(requestMetaRef.current)) {
        if (meta.turn?.id !== turn.id) continue
        void window.interviewApi.llm.cancel(requestId)
        delete requestMetaRef.current[requestId]
        if (finalRequestRef.current === requestId) finalRequestRef.current = ''
      }
      const latencySeed = asrTurnsRef.current.seedFor(turn)
      latencySeed.questionFinalizedAt = Date.now()
      delete latencySeed.contextReadyAt
      latencySeed.contextPreparationIssue = '最终语音修正了问题文字，发送校正请求前重新检索资料。'
      if (visible) {
        cancelActiveGeneration(true)
        activeTurnRef.current = turn
        turnLatencyRef.current = latencySeed
        setStatus('generating')
        setAsrConfirmationNotice('语音文字已校正，正在更新同一轮回答，不会重复保存。')
      }
      if (!dialogue.shouldGenerate) {
        if (visible) {
          setStatus('listening')
          setCurrentQuestion(question)
          setAsrConfirmationNotice('最终语音是无需回应的反馈，已撤回临时建议；转写仍会保留。')
        }
        return
      }
      void generate('final', question, dialogue.mode, dialogue, { turn, background: !visible, latencySeed, groupNode: groupNodeForTurn(question, turn) })
    },
    onConfidence: (_question, confidence) => setDetectedQuestionConfidence(confidence),
    onDialogue: (dialogue) => {
      setActiveInteractionMode(dialogue.mode)
      setActiveDialogue(dialogue)
    },
    onSpeechResumed: () => {
      if (!groupKey || requestMetaRef.current[finalRequestRef.current]?.turn && groupMachinesRef.current.get(groupKey)?.isCurrentTurn(requestMetaRef.current[finalRequestRef.current].turn!.id)) cancelActiveGeneration(true)
    }
  }, { mergeGapMs: settings.turnMergeGapMs, ...(groupKey ? { turnPrefix: groupKey } : {}) })

  const routeGroupSegment = (segment: TranscriptSegment): void => {
    const active = currentSession(useAppStore.getState())
    if (!active?.groupInterview || segment.speaker === 'candidate') return
    if (active.groupInterview.config.mode === 'discussion') {
      const node = detectDiscussionNode(active, segment, groupLastNodeRef.current)
      if (node) {
        groupLastNodeRef.current = node
        setActiveInteractionMode('chat')
        setStatus('generating')
        void generate('final', node.question, 'chat', undefined, { groupNode: node })
      }
      return
    }
    const participant = resolvedParticipant(active.groupInterview, segment.participantId)
    if (participant?.role === 'peer' || participant?.role === 'self') return
    const classification = classifyInterviewerTurn(segment.text, dialogueContext())
    if (participant?.role !== 'interviewer' && participant?.role !== 'facilitator' && (classification.mode === 'chat' || !classification.shouldGenerate)) return
    const routingId = segment.utteranceId ?? segment.id
    const key = groupRoutingRef.current.get(routingId) ?? participant?.id ?? routingId
    groupRoutingRef.current.set(routingId, key)
    if (groupRoutingRef.current.size > 200) groupRoutingRef.current.delete(groupRoutingRef.current.keys().next().value!)
    let machine = groupMachinesRef.current.get(key)
    if (!machine) {
      if (groupMachinesRef.current.size >= 64) { const oldest = groupMachinesRef.current.keys().next().value!; groupMachinesRef.current.get(oldest)?.stop(); groupMachinesRef.current.delete(oldest) }
      machine = createMachine(key); groupMachinesRef.current.set(key, machine); machine.start()
    }
    machineRef.current = machine
    machine.push(segment.text, segment.kind === 'final', dialogueContext(), segment.utteranceId)
  }

  const requestGroupAdvice = (segment?: TranscriptSegment, explicitQuestion?: string): void => {
    const active = currentSession(useAppStore.getState())
    if (!active?.groupInterview) return
    const node = { ...groupAdviceNode(active, segment, 'manual'), ...(explicitQuestion || segment ? { question: explicitQuestion || segment!.text } : {}) }
    groupLastNodeRef.current = node
    setActiveInteractionMode('chat'); setStatus('generating')
    void generate('final', node.question, 'chat', undefined, { groupNode: node })
  }

  const applyPauseState = (pauseTranscription: boolean, pauseGeneration: boolean): void => {
    if (!running) return
    if (pauseTranscription || pauseGeneration) {
      for (const record of asrTurnsRef.current.drainUnconfirmed()) useAppStore.getState().addAnswer(record)
      setAsrConfirmationNotice('已暂停；未收到最终语音的建议会在复盘中标为“语音未确认”。')
      machineRef.current?.stop()
      for (const machine of groupMachinesRef.current.values()) machine.stop()
      for (const requestId of Object.keys(requestMetaRef.current)) {
        void window.interviewApi.llm.cancel(requestId)
        delete requestMetaRef.current[requestId]
      }
      cancelActiveGeneration()
      setStatus(pauseTranscription ? 'transcription-paused' : 'generation-paused')
    } else {
      machineRef.current?.start()
      for (const machine of groupMachinesRef.current.values()) machine.start()
    }
  }

  const toggleTranscriptionPause = async (): Promise<void> => {
    const next = !transcriptionPausedRef.current
    transcriptionPausedRef.current = next
    setTranscriptionPaused(next)
    for (const runtime of runtimesRef.current) {
      if (next) await runtime.pause()
      else await runtime.resume()
    }
    applyPauseState(next, autoGeneratePausedRef.current)
  }

  const toggleAutoGeneratePause = (): void => {
    const next = !autoGeneratePausedRef.current
    autoGeneratePausedRef.current = next
    setAutoGeneratePaused(next)
    applyPauseState(transcriptionPausedRef.current, next)
  }

  const toggleCompactMode = (): void => {
    const next = !settings.compactMode
    void window.interviewApi.media.setCompactMode(next).then(() => {
      store.setSettings({ compactMode: next })
    }).catch((switchError: unknown) => {
      setError(switchError instanceof Error ? switchError.message : '窗口模式未能切换，请稍后重试。')
    })
  }

  const stopAudioVisual = (): void => {
    if (demoSignalTimerRef.current) {
      window.clearInterval(demoSignalTimerRef.current)
      demoSignalTimerRef.current = undefined
    }
    audioMeterStopRef.current?.()
    audioMeterStopRef.current = undefined
    setAudioFrame(EMPTY_AUDIO_FRAME)
  }

  const startDemoAudioVisual = (): void => {
    const startedAt = performance.now()
    const update = (): void => setAudioFrame(createDemoAudioFrame(performance.now() - startedAt))
    update()
    demoSignalTimerRef.current = window.setInterval(update, 74)
  }

  const updatePhoneVoiceprint = (event: LocalVoiceprintEvent): void => {
    const similarity = event.confidence
    const progress = event.collectedMs !== undefined && event.requiredMs !== undefined
      ? `已采集 ${Math.min(event.collectedMs, event.requiredMs)} / ${event.requiredMs} ms 有效人声`
      : undefined
    const classified = event.status === 'classified'
      ? event.speaker === 'candidate'
        ? `本人声纹匹配${similarity !== undefined ? ` · 相似度 ${similarity.toFixed(2)}` : ''}`
        : event.speaker === 'interviewer'
          ? `非本人声纹，标记为面试官${similarity !== undefined ? ` · 相似度 ${similarity.toFixed(2)}` : ''}`
          : `声纹不确定，保留待确认${similarity !== undefined ? ` · 相似度 ${similarity.toFixed(2)}` : ''}`
      : undefined
    setPhoneVoiceprint({
      stage: event.status,
      detail: classified ?? progress ?? event.message ?? (event.status === 'ready' ? '声纹验证已就绪，等待有效语音。' : '正在处理本机声纹。'),
      collectedMs: event.collectedMs,
      requiredMs: event.requiredMs,
      similarity,
      speaker: event.speaker
    })
    if (event.status === 'missing') {
      setPhoneVoiceprintProfile(null)
      setError('本机声纹资料已失效（服务可能重启）。请在开始面试前重新注册本人声纹。')
    }
    if (event.status === 'error') setError(event.message || '本机声纹判定失败；为避免误判，当前语句不会自动触发回答。')
  }

  const registerPhoneVoiceprint = async (): Promise<void> => {
    if (settings.asr.mode !== 'local-funasr' || settings.asr.audioRouting !== 'phone') {
      setError('本人声纹验证仅支持“本地 FunASR + 手机/电话单麦克风”模式。')
      return
    }
    voiceprintEnrollment.current?.abort()
    voiceprintActionEpoch.current++
    const controller = new AbortController()
    voiceprintEnrollment.current = controller
    setError('')
    if (phoneVoiceprintProfile) await clearLocalVoiceprint(settings.asr.localEndpoint, phoneVoiceprintProfile.profileId)
    setPhoneVoiceprintProfile(null)
    setPhoneVoiceprint({ stage: 'connecting', detail: '正在确认本地 FunASR 与声纹模型环境…' })
    try {
      const localStatus = await window.interviewApi.localAsr.start({
        endpoint: settings.asr.localEndpoint,
        device: settings.asr.localDevice,
        autoRestart: settings.asr.localAutoRestart
      })
      if (controller.signal.aborted) return
      if (localStatus.device !== settings.asr.localDevice) store.setAsrSettings({ localDevice: localStatus.device })
      if (localStatus.state !== 'running') throw new Error(localStatus.message)
      setPhoneVoiceprint({ stage: 'recording', detail: '请保持与面试时相近的距离，连续朗读约 11 秒。' })
      const profile = await enrollLocalVoiceprint(settings.asr.localEndpoint, updatePhoneVoiceprint, 11_000, controller.signal)
      if (controller.signal.aborted) { await clearLocalVoiceprint(settings.asr.localEndpoint, profile.profileId); return }
      setPhoneVoiceprintProfile(profile)
      setPhoneVoiceprint({
        stage: 'enrolled',
        detail: `本人声纹已就绪 · 样本一致度 ${Math.round(profile.confidence * 100)}% · 仅本次面试有效`,
        similarity: profile.confidence
      })
    } catch (registrationError) {
      if (controller.signal.aborted) return
      const detail = registrationError instanceof Error ? registrationError.message : '无法注册本人声纹'
      setPhoneVoiceprintProfile(null)
      setPhoneVoiceprint({ stage: 'error', detail })
      setError(`声纹注册未完成：${detail}`)
    } finally {
      if (voiceprintEnrollment.current === controller) voiceprintEnrollment.current = undefined
    }
  }

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent): void => {
      if (!event.ctrlKey || !event.shiftKey) return
      if (event.code === 'KeyM') {
        event.preventDefault()
        toggleCompactMode()
      } else if (event.code === 'Space' && running) {
        event.preventDefault()
        toggleAutoGeneratePause()
      }
    }
    window.addEventListener('keydown', onShortcut)
    return () => window.removeEventListener('keydown', onShortcut)
  }, [running, settings.compactMode])

  const start = async (): Promise<void> => {
    // LiveView stays mounted while the user visits history/settings. A
    // completed prior interview must not leave the next session in the old
    // stop guard state.
    stoppingRef.current = false
    if (!bindingReady || !analyzedBinding) {
      setError(bindingValidation.ok ? '请先点击“识别并校验资料”，确认绑定资料准备就绪后再开始面试。' : bindingValidation.issues.join(' '))
      return
    }
    const latestBindingValidation = activeProject
      ? { ok: activeProject.status === 'ready', issues: activeProject.issues }
      : validateInterviewBinding(documents, analyzedBinding)
    if (!latestBindingValidation.ok) {
      setAnalyzedBinding(null)
      setError(latestBindingValidation.issues.join(' '))
      return
    }
    if (phoneVoiceprintRequired && !phoneVoiceprintProfile) {
      setError('手机单麦克风已开启本人声纹验证。请先完成声纹注册；未通过验证的混合音频不会自动生成回答。')
      return
    }
    setError('')
    setAsrServiceState('connecting')
    localConnectionStatesRef.current = {}
    setAsrConnectionNotice('')
    clearAudioInputWatch()
    setAudioInputs(EMPTY_AUDIO_INPUTS)
    setLocalAsrDiagnostics({})
    setLocalAsrLatency({})
    setOutline('')
    setAnswer('')
    setSpeechSupport(undefined)
    setRetainedSpeech(undefined)
    setCurrentQuestion('')
    setPanelGeneration(undefined); panelGenerationRef.current = undefined; panelTurnIds.current.clear()
    turnLatencyRef.current = { origin: 'live-answer', asrMode: settings.asr.mode }
    asrTurnsRef.current.reset()
    groupIdentitiesRef.current.clear()
    for (const machine of groupMachinesRef.current.values()) machine.stop()
    groupMachinesRef.current.clear(); groupRoutingRef.current.clear(); groupLastNodeRef.current = undefined
    activeTurnRef.current = undefined
    turnContextRef.current.clear()
    setAsrConfirmationNotice('')
    setCitations([])
    setFollowUpQuestions([])
    setAnswerFramework('direct')
    setComparisonOpen(false)
    setComparisonResults([])
    setSelectedComparisonProviderIds([])
    currentAnswerIdRef.current = ''
    languageTrackerRef.current.setMode(settings.asr.languageMode)
    languageTrackerRef.current.reset()
    recentFinalSpeechRef.current = []
    candidateDelayTimersRef.current.forEach((timer) => window.clearTimeout(timer))
    candidateDelayTimersRef.current = []
    const initialLanguage = settings.asr.languageMode === 'en' ? 'en' : 'zh'
    setAnswerLanguage(initialLanguage)
    setQuestionLanguageStatus(settings.asr.languageMode === 'auto' ? '自动 · 中文' : `锁定 · ${initialLanguage === 'en' ? 'English' : '中文'}`)
    setDetectedQuestionConfidence(0)
    setGroundingFeedback(null)
    setAnswerLengthFeedback(null)
    transcriptionPausedRef.current = false
    autoGeneratePausedRef.current = false
    setTranscriptionPaused(false)
    setAutoGeneratePaused(false)
    stopAudioVisual()
    const resolvedRole = role.trim() || analyzedBinding.analysis?.jobTitle || jobDescription?.metadata?.jobDescription?.jobTitle || '未命名岗位'
    if (!role.trim()) setRole(resolvedRole)
    setSelectedDocumentIds(bindingDocumentIds(analyzedBinding))
    store.startSession(resolvedRole, { ...analyzedBinding, supplementaryMaterialIds }, {
      asrMode: settings.asr.mode,
      providerId: activeProvider.id,
      providerName: activeProvider.name,
      modelName: activeProvider.model,
      speechDeliveryMode: naturalMode ? speechStylesRef.current?.deliveryMode : undefined,
      styleLearningEnabledAtStart: Boolean(naturalMode && speechStylesRef.current?.autoLearn),
      ...(groupConfig.enabled ? { groupInterview: { ...createGroupInterview(groupConfig), ...(settings.asr.mode === 'demo' ? { participants: [{ id: 'demo-interviewer', name: '演示面试官', role: 'interviewer' as const, source: 'system' as const, confirmedBy: 'simulation' as const, createdAt: Date.now() }] } : {}) } } : {})
    }, activeProject ? { projectId: activeProject.id, snapshot: createProjectSessionSnapshot(activeProject) } : undefined)
    const machine = createMachine()
    machineRef.current = machine
    machine.start()
    setRunning(true)

    try {
      if (settings.asr.mode === 'demo') {
        startDemoAudioVisual()
        runtimesRef.current = [startDemoAsr(onAsrMessage)]
        setAsrServiceState('connected')
        return
      }
      if (settings.asr.mode === 'local-funasr') {
        const localStatus = settings.asr.localAutoStart
          ? await window.interviewApi.localAsr.start({
              endpoint: settings.asr.localEndpoint,
              device: settings.asr.localDevice,
              autoRestart: settings.asr.localAutoRestart
            })
          : await window.interviewApi.localAsr.status(settings.asr.localEndpoint, settings.asr.localDevice)
        if (localStatus.device !== settings.asr.localDevice) store.setAsrSettings({ localDevice: localStatus.device })
        if (localStatus.state !== 'running') throw new Error(localStatus.message)
      }
      const startRuntime = settings.asr.mode === 'local-funasr'
        ? (stream: MediaStream, speaker: AsrMessage['speaker']) => startFunAsr(
            stream,
            settings.asr.localEndpoint,
            speaker,
            onAsrMessage,
            (asrError) => {
              setAsrServiceState('error')
              setError(asrError.message)
            },
            settings.asr.languageMode,
            (input) => reportAudioInput(speaker === 'mixed' ? 'phone' : speaker, input.level),
            (diagnostic) => reportLocalAsrDiagnostic(speaker === 'mixed' ? 'phone' : speaker, diagnostic),
            speaker === 'mixed' && phoneVoiceprintRequired && phoneVoiceprintProfile
              ? { profileId: phoneVoiceprintProfile.profileId, onEvent: updatePhoneVoiceprint }
              : undefined,
            localAsrHotwords,
            (event) => {
              if (stoppingRef.current) return
              localConnectionStatesRef.current[speaker] = event.state
              const states = Object.values(localConnectionStatesRef.current)
              setAsrServiceState(states.includes('failed') ? 'error' : states.includes('reconnecting') ? 'reconnecting' : 'connected')
              if (event.state !== 'connected' || /重新连接/u.test(event.message)) setAsrConnectionNotice(event.message)
              if (event.state === 'reconnecting') {
                // Incomplete speech before an outage cannot be completed by
                // the next decoder connection. Retain saved turns only.
                if (speaker === 'interviewer' || speaker === 'mixed') machineRef.current?.beginNewTurn()
                setError(`${speaker === 'candidate' ? '麦克风' : speaker === 'mixed' ? '手机通话音频' : '系统音频'}：${event.message}`)
              } else if (event.state === 'connected') {
                setError((current) => /本地 FunASR 连接中断/u.test(current) ? (states.includes('reconnecting') ? current : '') : current)
              }
            },
            groupConfig.enabled ? { sessionId: useAppStore.getState().activeSessionId!, onIdentity: onGroupIdentity } : undefined,
            (event) => {
              if (!groupConfig.enabled && event.speaker === 'interviewer' && !autoGeneratePausedRef.current) machineRef.current?.observeEndpoint(event)
            }
          )
        : settings.asr.mode === 'cloud-realtime'
          ? (stream: MediaStream, speaker: AsrMessage['speaker']) => startRealtimeCloudAsr(stream, speaker, {
              providerId: settings.asr.cloudProviderId,
              endpoint: settings.asr.realtimeEndpoint,
              model: settings.asr.realtimeModel,
              protocol: settings.asr.realtimeProtocol,
              delay: settings.asr.realtimeDelay,
              vadSilenceMs: settings.asr.realtimeVadSilenceMs,
              languages: realtimeLanguages(settings.asr.languageMode)
            }, onAsrMessage, (asrError) => setError(asrError.message))
          : (stream: MediaStream, speaker: AsrMessage['speaker']) => startCloudAsr(stream, speaker, {
            providerId: settings.asr.cloudProviderId,
            endpoint: settings.asr.cloudEndpoint,
            model: settings.asr.cloudModel,
            languageMode: settings.asr.languageMode
          }, onAsrMessage, (asrError) => setError(asrError.message))
      if (settings.asr.audioRouting === 'phone') {
        // A phone on speaker reaches this computer through one microphone.
        // With opt-in local voiceprint, only a high-confidence match is tagged
        // as the candidate; uncertain audio remains mixed instead of guessed.
        try {
          const phoneStream = await captureMicrophone()
          audioMeterStopRef.current = observeAudioSignal(phoneStream, (frame) => {
            setAudioFrame(frame)
            reportAudioInput('phone', frame.level)
          })
          runtimesRef.current.push(await startRuntime(phoneStream, 'mixed'))
          beginAudioInputWatch({ phone: true })
        } catch (phoneError) {
          setAudioInputState('phone', 'unavailable')
          throw new Error(`手机通话音频未接入：${phoneError instanceof Error ? phoneError.message : '未知错误'}`)
        }
      } else {
        const systemStream = await captureSystemAudio()
        audioMeterStopRef.current = observeAudioSignal(systemStream, (frame) => {
          setAudioFrame(frame)
          reportAudioInput('interviewer', frame.level)
        })
        runtimesRef.current.push(await startRuntime(systemStream, 'interviewer'))
        const captureCandidate = settings.asr.transcribeCandidate
        let candidateStarted = false
        if (captureCandidate) {
          try {
            runtimesRef.current.push(await startRuntime(await captureMicrophone(), 'candidate'))
            candidateStarted = true
          } catch (candidateError) {
            setAudioInputState('candidate', 'unavailable')
            setError(`面试官声音已开始转写，但麦克风不可用：${candidateError instanceof Error ? candidateError.message : '未知错误'}`)
          }
        }
        beginAudioInputWatch({ interviewer: true, candidate: candidateStarted })
        if (captureCandidate && !candidateStarted) setAudioInputState('candidate', 'unavailable')
      }
      const localStates = Object.values(localConnectionStatesRef.current)
      setAsrServiceState(localStates.includes('failed') ? 'error' : localStates.includes('reconnecting') ? 'reconnecting' : 'connected')
    } catch (startError) {
      setAsrServiceState('error')
      setError(startError instanceof Error ? startError.message : '无法启动实时转写')
      await stop(false)
    }
  }

  const stop = async (openReview = true): Promise<void> => {
    if (stoppingRef.current) return
    stoppingRef.current = true
    if (exitTimerRef.current) window.clearTimeout(exitTimerRef.current)
    exitTimerRef.current = undefined
    // Persist the local session immediately. Browser capture streams may take
    // time to close, but they must never keep the user behind a blocking
    // "organizing interview" layer.
    stopAudioVisual()
    clearAudioInputWatch()
    setAudioInputs(EMPTY_AUDIO_INPUTS)
    setLocalAsrDiagnostics({})
    setLocalAsrLatency({})
    if (phoneVoiceprintProfile) {
      void clearLocalVoiceprint(settings.asr.localEndpoint, phoneVoiceprintProfile.profileId)
      setPhoneVoiceprintProfile(null)
      setPhoneVoiceprint(INITIAL_PHONE_VOICEPRINT)
    }
    setAsrServiceState('idle')
    localConnectionStatesRef.current = {}
    setAsrConnectionNotice('')
    // Browser audio shutdown can occasionally stall while a conferencing app
    // releases its capture stream. Start all cleanup immediately, cap each
    // wait, and never make the review handoff depend on it.
    const cleanupTasks = runtimesRef.current.splice(0).map((runtime) => settleCleanup(runtime.stop()))
    immediateAnswerPendingRef.current = false
    if (immediateAnswerTimerRef.current) clearTimeout(immediateAnswerTimerRef.current)
    machineRef.current?.stop()
    machineRef.current = null
    for (const machine of groupMachinesRef.current.values()) machine.stop()
    groupMachinesRef.current.clear(); groupRoutingRef.current.clear()
    for (const record of asrTurnsRef.current.drainUnconfirmed()) useAppStore.getState().addAnswer(record)
    for (const requestId of Object.keys(requestMetaRef.current)) {
      void window.interviewApi.llm.cancel(requestId)
      delete requestMetaRef.current[requestId]
    }
    cancelActiveGeneration()
    recentFinalSpeechRef.current = []
    candidateDelayTimersRef.current.forEach((timer) => window.clearTimeout(timer))
    candidateDelayTimersRef.current = []
    store.endSession()
    setRunning(false)
    transcriptionPausedRef.current = false
    autoGeneratePausedRef.current = false
    setTranscriptionPaused(false)
    setAutoGeneratePaused(false)
    setStatus('idle')
    void Promise.all(cleanupTasks).catch(() => undefined)
    if (openReview) {
      exitTimerRef.current = window.setTimeout(() => {
        exitTimerRef.current = undefined
        stoppingRef.current = false
        window.dispatchEvent(new Event('interview-ended'))
      }, 0)
    } else {
      stoppingRef.current = false
    }
  }

  const submitManual = (): void => {
    const question = manualQuestion.trim()
    if (question && running && currentSession(useAppStore.getState())?.groupInterview) {
      if (!autoGeneratePausedRef.current) requestGroupAdvice(undefined, question)
      setManualQuestion('')
      return
    }
    if (!question) return
    if (!running) {
      setError('请先开始一场面试，再输入测试问题。')
      return
    }
    if (transcriptionPausedRef.current) {
      setError('当前实时转写已暂停，请先恢复转写后再提交测试问题。')
      return
    }
    // In demo mode the prerecorded interviewer loops indefinitely. Once the
    // user starts typing questions, end that feed for this session so a later
    // transcription pause/resume cannot revive it and cancel a manual turn.
    if (settings.asr.mode === 'demo') {
      for (const runtime of runtimesRef.current) void runtime.stop()
    }
    // A manually submitted test question is a deliberate new turn. It must
    // not be concatenated with an unfinished ASR fragment from the demo feed.
    // Supersede immediately, not after the stitching/turn-finalization delay:
    // a fast old stream can otherwise finish and be saved during that gap.
    cancelActiveGeneration(true)
    machineRef.current?.beginNewTurn()
    onAsrMessage({ speaker: 'interviewer', text: question, final: true })
    setManualQuestion('')
  }

  const answerImmediately = (): void => {
    if (!running) return
    if (autoGeneratePausedRef.current) { setAsrConnectionNotice('AI生成已暂停，请先恢复生成。'); return }
    if (groupActive) { requestGroupAdvice(); return }
    if (machineRef.current?.answerNow()) { immediateAnswerPendingRef.current = false; setAsrConnectionNotice('已使用当前提问开始生成。'); return }
    immediateAnswerPendingRef.current = true
    setAsrConnectionNotice('正在请求当前语音的文字；没有可用提问时不会生成答案。')
    for (const runtime of runtimesRef.current) runtime.flushOnline?.()
    if (immediateAnswerTimerRef.current) clearTimeout(immediateAnswerTimerRef.current)
    immediateAnswerTimerRef.current = setTimeout(() => {
      if (immediateAnswerPendingRef.current) setAsrConnectionNotice('尚未收到可用的面试官文字。请检查音源、说话人身份，或手动输入问题。')
      immediateAnswerPendingRef.current = false
    }, 2500)
  }

  const markMixedAsInterviewerQuestion = (text: string): void => {
    if (!running || autoGeneratePausedRef.current) return
    // Phone/speakerphone audio is deliberately not diarized. The user makes
    // the one decision the microphone cannot truthfully make, then the same
    // question pipeline is used without duplicating the transcript.
    machineRef.current?.push(text, true)
  }

  const transcripts = session?.transcripts ?? []
  const asrEngineLabel = settings.asr.mode === 'local-funasr' ? 'FunASR' : settings.asr.mode === 'cloud-realtime' ? '实时 ASR' : '云端 ASR'
  const interviewerInputNeedsAttention = (phoneAudioMode ? audioInputs.phone : audioInputs.interviewer) === 'no-signal'
  const candidateInputEnabled = !phoneAudioMode && settings.asr.transcribeCandidate

  const overlayHandler = useRef<(command: import("../../../shared/transparentPanel").TransparentPanelCommand) => void>(() => {})
  const [inferenceFeedback, setInferenceFeedback] = useState('独立于十档；只影响下一次回答')
  const [inferenceSaving, setInferenceSaving] = useState(false)
  const inferenceBusy = useRef(false)
  overlayHandler.current = (command) => {
    if (!running || !settings.compactMode) return
    if (command.action === "restore") toggleCompactMode()
    else if (command.action === "model") { toggleCompactMode(); setModelPickerOpen(true) }
    else if (command.action === "stop") void stop()
    else if (command.action === "transcription") void toggleTranscriptionPause()
    else if (command.action === "generation") toggleAutoGeneratePause()
    else if (command.action === 'answer-now') answerImmediately()
    else if (command.action === "detail") store.setSettings({ answerLength: command.value })
    else if (command.action === "level") store.setSettings({ groundingLevel: command.value })
    else if (command.action === 'inference' && !inferenceBusy.current) {
      inferenceBusy.current = true; setInferenceSaving(true); setInferenceFeedback('正在保存；当前答案保持不变')
      void saveInferencePolicy(command.value).then(() => setInferenceFeedback('已保存，下一次回答使用；当前答案不变'))
        .catch((error) => setInferenceFeedback(`保存失败，原设置保留：${String(error)}`))
        .finally(() => { inferenceBusy.current = false; setInferenceSaving(false) })
    }
    else if (command.action === "rewrite" && currentQuestion) void generate("final", currentQuestion, activeInteractionMode, activeDialogue ?? undefined, { explicitRefresh: true, priorAnswer: answer })
  }
  useEffect(() => window.interviewApi.transparent.onCommand((command) => overlayHandler.current(command)), [])
  useEffect(() => {
    if (!running) return
    void window.interviewApi.transparent.publish({ sessionId: session?.id, generation: panelGeneration, speechSupport, transcripts, records: (session?.answers ?? []).map((record) => ({ ...record, promptTrace: undefined, comparisons: undefined })), question: currentQuestion, answer, outline, status: STATUS_LABELS[status], error,
      answerLength: settings.answerLength, groundingLevel: settings.groundingLevel, transcriptionPaused, generationPaused: autoGeneratePaused,
      inferencePolicy: livePromptVersion?.snapshot.naturalAnswer?.supplementPolicy, inferenceFeedback, inferenceSaving, actionFeedback: asrConnectionNotice }).catch((error) => setError(String(error)))
  }, [running, settings.compactMode, transcripts, session?.id, session?.answers, panelGeneration, speechSupport, currentQuestion, answer, outline, status, error, settings.answerLength, settings.groundingLevel, transcriptionPaused, autoGeneratePaused, livePromptVersion?.snapshot.naturalAnswer?.supplementPolicy, inferenceFeedback, inferenceSaving, asrConnectionNotice])

  return (
    <div className={`live-page ${running ? 'live-running' : 'live-ready'} ${naturalMode ? 'natural-answer' : ''} ${!isForeground ? 'live-backgrounded' : ''}`} data-signal={signalMode}>
      <header className="live-toolbar">
        {!running ? <>
          <div className="live-scheme-pill" title="使用已自动保存的当前设置；本次请求冻结修订"><span>AI 方案</span><strong>{livePromptScheme?.name ?? '正在加载'} · {livePromptVersion?.id.startsWith('configuration:') ? 'R' : 'V'}{livePromptVersion?.version ?? '—'}</strong></div>
          <label className="role-input"><span>目标岗位</span><input aria-label="目标岗位" value={role} placeholder="例如：产品经理" onChange={(event) => setRole(event.target.value)} /></label>
          <button className="compact-toggle mini-control" aria-label="回答模型" onClick={() => setModelPickerOpen(true)}>{activeProvider.name} · {activeProvider.model}</button>
          <AnswerLengthControl value={settings.answerLength} onChange={(answerLength) => store.setSettings({ answerLength })} />
          <GroundingControl snapshot={livePromptVersion?.snapshot} level={settings.groundingLevel} onChange={(groundingLevel) => store.setSettings({ groundingLevel })} onOpenDetails={() => setGroundingDetailsOpen(true)} />
          <AnswerInferenceControl />
          <button className="compact-toggle mini-control" title="Ctrl+Shift+M" onClick={toggleCompactMode}>{settings.compactMode ? <Maximize2 size={14} /> : <Minimize2 size={14} />}{settings.compactMode ? '完整面板' : '极简面板'}</button>
          <button className="compact-toggle mini-control" aria-label="本场面试形式" onClick={() => setGroupSetupOpen(true)}><UsersRound size={14} />{groupConfig.enabled ? groupConfig.mode === 'discussion' ? '小组讨论' : '多人面试' : '单人面试'}</button>
          <button className="primary-button" disabled={!bindingReady || analyzingBinding || (phoneVoiceprintRequired && !phoneVoiceprintProfile)} title={!bindingReady ? '需先绑定简历和 JD，并完成资料识别' : phoneVoiceprintRequired && !phoneVoiceprintProfile ? '手机声纹验证已开启，请先注册本人声纹' : '资料与声纹（如启用）已准备就绪'} onClick={() => void start()}><Play size={17} />开始面试</button>
        </> : <>
          <div className="live-presence">
            <span className="listening-mark"><Volume2 size={15} /></span>
            <div>
              <strong>{transcriptionPaused ? '实时转写已暂停' : autoGeneratePaused ? 'AI 建议已暂停' : session?.groupInterview ? '正在聆听多人发言' : '正在聆听面试官'}</strong>
              <div className="presence-detail"><SignalFlow mode={signalMode} level={audioFrame.level} spectrum={audioFrame.spectrum} /><small>{settings.asr.mode === 'demo' ? '演示音轨正在驱动信号；真实面试会读取系统音频' : interviewerInputNeedsAttention ? `未检测到${phoneAudioMode ? '手机通话音频' : '系统音频'}，请查看音频链路提示` : audioInputLabel(phoneAudioMode ? 'phone' : 'interviewer', phoneAudioMode ? audioInputs.phone : audioInputs.interviewer)}</small></div>
            </div>
          </div>
          <div className="live-model-meta">
            <button className="text-button live-runtime-identity" aria-label="更换下一次回答模型" onClick={() => setModelPickerOpen(true)}><strong>{activeProvider.name} · {activeProvider.model}</strong><small>{livePromptScheme?.name ?? 'AI 方案加载中'} · {livePromptVersion?.id.startsWith('configuration:') ? 'R' : 'V'}{livePromptVersion?.version ?? '—'}</small></button>
            {answer && <button className="icon-button" title="多模型回答对比" onClick={openComparison}><Columns3 size={14} /></button>}
            <button className="icon-button" title={detailsCollapsed ? '展开回答详情' : '收起回答详情'} onClick={() => setDetailsCollapsed((value) => !value)}>{detailsCollapsed ? <ChevronsDown size={14} /> : <ChevronsUp size={14} />}</button>
          </div>
          <AnswerLengthControl value={settings.answerLength} onChange={(answerLength) => store.setSettings({ answerLength })} compact />
          <GroundingControl snapshot={livePromptVersion?.snapshot} level={settings.groundingLevel} onChange={(groundingLevel) => store.setSettings({ groundingLevel })} compact onOpenDetails={() => setGroundingDetailsOpen(true)} />
          <AnswerInferenceControl />
          <button className="compact-toggle mini-control" title="Ctrl+Shift+M" onClick={toggleCompactMode}>{settings.compactMode ? <Maximize2 size={14} /> : <Minimize2 size={14} />}{settings.compactMode ? '完整面板' : '极简面板'}</button>
        </>}
      </header>
      {modelPickerOpen && createPortal(<div className="document-preview-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModelPickerOpen(false) }}><aside className="profile-revision-dialog" role="dialog" aria-modal="true" aria-label="选择面试回答模型"><header><h2>下一次回答使用的模型</h2><button autoFocus className="text-button" onClick={() => setModelPickerOpen(false)}>关闭</button></header><AiTaskPanel purpose="answer" /><p>不会停止或重写当前答案。需要时请点击“按新设置重写”。</p></aside></div>, document.body)}

      {!running && <nav className="live-setup-tabs" aria-label="本场准备分区"><button className={setupSection === 'binding' ? 'selected' : ''} onClick={() => setSetupSection('binding')}>简历与 JD · {bindingReady ? '已校验' : '必填'}</button><button className={setupSection === 'materials' ? 'selected' : ''} onClick={() => setSetupSection('materials')}>补充材料 · {supplementaryMaterialIds.length} 份</button><button className={setupSection === 'preparation' ? 'selected' : ''} onClick={() => setSetupSection('preparation')}>声音与后台准备{phoneVoiceprintRequired && !phoneVoiceprintProfile ? ' · 需注册声纹' : ''}</button></nav>}
      <div className={running ? 'live-runtime-context' : 'live-setup-body'} data-testid={running ? 'live-runtime-context' : 'live-setup-body'}>
      {!running && activeProject && <div className="project-live-context"><BriefcaseBusiness size={15} /><div><strong>来自面试项目：{activeProject.name}</strong><span>本场会保存项目 ID 和当前资料快照，后续复盘不会与其他岗位混合。</span></div><button className="text-button" onClick={() => setActiveProjectId('')}>改为独立面试</button></div>}
      {!running && <div className="live-setup-section" hidden={setupSection !== 'binding'}><InterviewBindingSetup
        resumes={resumes}
        jobDescriptions={jobDescriptions}
        primaryReference={primaryResumeReference}
        jobDescriptionReference={jobDescriptionReference}
        primaryResume={primaryResume}
        jobDescription={jobDescription}
        supplementaryResumeIds={supplementaryResumeIds}
        validationIssues={bindingValidation.issues}
        analyzedBinding={analyzedBinding}
        analyzing={analyzingBinding}
        grounding={grounding}
        onPrimaryReferenceChange={(value) => {
          setActiveProjectId('')
          setPrimaryResumeReference(value)
          const selected = findDocumentByReference(documents, value)
          if (selected) setSupplementaryResumeIds((current) => current.filter((id) => id !== selected.id))
        }}
        onJobDescriptionReferenceChange={(value) => { setActiveProjectId(''); setJobDescriptionReference(value) }}
        onToggleSupplementary={(id) => { setActiveProjectId(''); toggleSupplementaryResume(id) }}
        onAnalyze={() => void analyzeBinding()}
      /></div>}

      {(!running || supplementaryMaterialIds.length > 0) && <div className="live-setup-section" hidden={!running && setupSection !== 'materials'}><SupplementaryMaterials documents={documents} appliedIds={supplementaryMaterialIds} jobDescriptionId={jobDescription?.id ?? ''} role={role} compact={running} onApply={setSupplementaryMaterialIds} onStatus={setMaterialPreparation} /></div>}

      {running && session?.groupInterview && <div className="live-speaking-controls"><strong><UsersRound size={15} />{session.groupInterview.config.mode === 'discussion' ? '无领导小组讨论' : '多人面试我'}</strong><span>{groupLastNodeRef.current ? `当前节点：${GROUP_NODE_LABELS[groupLastNodeRef.current.kind]}` : '文字先显示，身份稍后更新'}</span><button className="secondary-button" onClick={() => setGroupParticipantsOpen(true)}>参与者与发言归属</button><button className="secondary-button" disabled={autoGeneratePaused || transcriptionPaused} onClick={() => requestGroupAdvice()}>给我一条建议</button></div>}
      <div className="live-setup-section" hidden={!running && setupSection !== 'preparation'}>
      {!running && phoneVoiceprintRequired && <PhoneVoiceprintSetup
        state={phoneVoiceprint}
        registered={Boolean(phoneVoiceprintProfile)}
        onRegister={() => void registerPhoneVoiceprint()}
        onCancel={() => { voiceprintActionEpoch.current++; voiceprintEnrollment.current?.abort(); setPhoneVoiceprint({ stage: 'idle', detail: '注册已取消。可以重新注册。' }); setError('') }}
      />}
      {naturalPreparationInput && <NaturalPreparationCard input={naturalPreparationInput} compact={running} onStatus={setNaturalPreparation} />}
      {naturalMode && speechStyles && <div className="live-speaking-controls">
        <label><span>回答口语</span><select aria-label="实时口语模式" value={speechStyles.mode} onChange={(event) => { void window.interviewApi.speechStyle.configure({ mode: event.target.value as 'natural' | 'personal' }).catch((error) => setError(String(error))) }}><option value="natural">通用自然口语</option><option value="personal">本人表达偏好</option></select></label>
        <label><span>本人当前表达</span><select aria-label="本轮表达来源" value={speechStyles.deliveryMode} onChange={(event) => { void window.interviewApi.speechStyle.configure({ deliveryMode: event.target.value as 'natural' | 'read-aloud' }).catch((error) => setError(String(error))) }}><option value="natural">自由表达／本人改写</option><option value="read-aloud">朗读AI稿（只学节奏）</option></select></label>
        <small role="status">{speechStyles.mode === 'personal' ? answerLanguage !== 'zh' ? '本轮为外语，不套用中文风格；使用通用口语。' : speechStyles.activeVersionId ? '个人版本已选择，下一次生成采用；不会重做后台准备。' : '本人样本不足，回退通用口语。' : '通用口语已生效。'} {speechStyles.autoLearn ? '仅学习开启后开始的非演示会话。' : '自动学习关闭。'}</small>
      </div>}

      {!running && !phoneVoiceprintRequired && !naturalPreparationInput && <p className="notice">本场无需声纹注册或后台准备；完成简历与 JD 校验后可直接开始。</p>}
      </div>
      </div>

      {error && <div className="error-banner"><AlertCircle size={16} />{error}<button onClick={() => setError('')}>关闭</button></div>}
      {running && settings.asr.mode === 'demo' && asrConnectionNotice && <p role="status" className="asr-health-strip">{asrConnectionNotice}</p>}

      {running && <div className="live-grid">
        <section className="transcript-panel panel">
          <div className="panel-header"><div><span className={`live-dot ${running ? 'on' : ''}`} />实时转写</div><span>{settings.asr.mode === 'demo' ? '演示' : settings.asr.mode === 'local-funasr' ? '本地 FunASR' : settings.asr.mode === 'cloud-realtime' ? '云端实时流' : '云端分片兼容'}{running && settings.asr.mode !== 'demo' ? ` · ${phoneAudioMode ? phoneVoiceprintRequired ? '手机单麦克风 · 本人声纹验证' : '手机单麦克风 · 手动分人' : candidateInputEnabled ? '系统音频 + 麦克风' : '仅系统音频'}` : ''}</span></div>
          <div className="transcript-list">
            {running && settings.asr.mode !== 'demo' && <div className="asr-health-strip" role="status" aria-live="polite">
              <span className={`asr-health-chip ${asrServiceState}`}>{asrEngineLabel}：{asrServiceState === 'connected' ? '已连接' : asrServiceState === 'connecting' ? '连接中' : asrServiceState === 'reconnecting' ? '正在重连' : asrServiceState === 'error' ? '连接异常' : '未启动'}</span>
              {asrConnectionNotice && <p>{asrConnectionNotice}</p>}
              {phoneAudioMode
                ? <span className={`asr-health-chip ${audioInputs.phone}`}>{audioInputLabel('phone', audioInputs.phone)}</span>
                : <><span className={`asr-health-chip ${audioInputs.interviewer}`}>{audioInputLabel('interviewer', audioInputs.interviewer)}</span><span className={`asr-health-chip ${audioInputs.candidate}`}>{audioInputLabel('candidate', audioInputs.candidate)}</span></>}
              {settings.asr.mode === 'local-funasr' && (phoneAudioMode
                ? <span className={`asr-health-chip ${localAsrDiagnostics.phone?.vadState === 'speech' ? 'vad-speech' : 'vad-silence'}`}>{localVadLabel('phone', localAsrDiagnostics.phone)}</span>
                : <><span className={`asr-health-chip ${localAsrDiagnostics.interviewer?.vadState === 'speech' ? 'vad-speech' : 'vad-silence'}`}>{localVadLabel('interviewer', localAsrDiagnostics.interviewer)}</span>{candidateInputEnabled && <span className={`asr-health-chip ${localAsrDiagnostics.candidate?.vadState === 'speech' ? 'vad-speech' : 'vad-silence'}`}>{localVadLabel('candidate', localAsrDiagnostics.candidate)}</span>}</>)}
              {settings.asr.mode === 'local-funasr' && <span className={`asr-health-chip ${phoneAudioMode ? localAsrDiagnostics.phone?.runtimeDevice ?? 'runtime-pending' : localAsrDiagnostics.interviewer?.runtimeDevice ?? 'runtime-pending'}`}>{localRuntimeLabel(phoneAudioMode ? localAsrDiagnostics.phone : localAsrDiagnostics.interviewer)}</span>}
              {settings.asr.mode === 'local-funasr' && (phoneAudioMode
                ? <span className="asr-health-chip latency">{localLatencyLabel('phone', localAsrLatency.phone)}</span>
                : <><span className="asr-health-chip latency">{localLatencyLabel('interviewer', localAsrLatency.interviewer)}</span>{candidateInputEnabled && <span className="asr-health-chip latency">{localLatencyLabel('candidate', localAsrLatency.candidate)}</span>}</>)}
              {settings.asr.mode === 'local-funasr' && <span className="asr-health-chip hotwords" title={localAsrHotwords.join('、') || '未从绑定资料中提取到可用术语'}>本场术语热词：{localAsrHotwords.length} 个</span>}
              {phoneVoiceprintRequired && <span className={`asr-health-chip voiceprint ${phoneVoiceprint.stage}`}>本人声纹：{phoneVoiceprint.detail}</span>}
              {phoneAudioMode && !phoneVoiceprintRequired && <p>手机外放与本人声音进入同一支麦克风，工具不会猜测说话人。点击某段“作为面试官问题”后才会生成建议。</p>}
              {phoneVoiceprintRequired && <p>{groupActive ? '群面声纹用于本人匹配与匿名分组；其他候选人不等于面试官。姓名与角色由你确认，重叠或短句保留待核对。' : '声纹只在本地服务内存中用于本场验证：高相似度才标为“我”，低相似度标为面试官，中间区间保持待确认且不自动生成回答。'}</p>}
              {!phoneAudioMode && <p>{groupActive ? '群面路由：系统音频包含多人，先按匿名发言者分组；麦克风来自本人。参与者角色可随时确认和纠正。' : '本场路由：系统音频固定标记为面试官；麦克风（如已启用）固定标记为本人。该区分来自输入通道，不依赖音色猜测。'}</p>}
              {settings.asr.mode === 'local-funasr' && <p>“已检测到声音”表示浏览器采到音频；VAD 才表示本地模型已把该音频判为有效语音。若两者长期不一致，请将 RMS/门限信息连同本地运行日志反馈。</p>}
              {interviewerInputNeedsAttention && <p>{phoneAudioMode ? '请确认手机正外放且靠近电脑麦克风；若持续无声音，请检查 Windows 麦克风权限与输入设备。' : '请确认会议声音正从本机默认输出设备播放；若持续无声音，可结束后重新开始以重建系统音频通道。'}</p>}
            </div>}
            {!transcripts.length && <div className="panel-placeholder"><Volume2 size={27} /><p>{interviewerInputNeedsAttention ? `尚未收到${phoneAudioMode ? '手机通话音频' : '系统音频'}，FunASR 不会在无声音时生成文字。` : '开始后，这里会边说边显示文字。'}</p><small>{settings.asr.mode === 'demo' ? '演示模式无需麦克风或模型服务。' : '“已连接”只表示服务可用；“已检测到声音”才表示音频已送入识别链路。'}</small></div>}
            {transcripts.map((segment) => {
              return (
                <div className={`transcript-item ${segment.speaker} ${segment.kind}`} key={segment.id}>
                  <span className="speaker-badge">{segment.speaker === 'interviewer' ? <Volume2 size={13} /> : <Mic size={13} />}{session?.groupInterview ? participantLabel(session, segment) : phoneVoiceprintRequired && segment.sourceSpeaker === 'mixed'
                    ? segment.speaker === 'candidate' ? '我 · 声纹匹配' : segment.speaker === 'interviewer' ? '面试官 · 声纹排除' : '待确认 · 声纹不足'
                    : speakerRouteLabel(segment.speaker)}</span>
                  <p>{segment.text}{segment.kind === 'partial' && <span className="typing-caret" />}</p>
                  {segment.speaker === 'mixed' && segment.kind === 'final' && <button className="mixed-question-button" disabled={autoGeneratePaused || transcriptionPaused} onClick={() => session?.groupInterview ? requestGroupAdvice(segment) : markMixedAsInterviewerQuestion(segment.text)}><MessageCircleQuestion size={13} />{session?.groupInterview ? '围绕此发言给建议' : '作为面试官问题'}</button>}
                </div>
              )
            })}
          </div>
          <div className="manual-question"><input value={manualQuestion} placeholder="输入测试问题…" onKeyDown={(event) => { if (event.key === 'Enter') submitManual() }} onChange={(event) => setManualQuestion(event.target.value)} /><button onClick={submitManual} title="提交测试问题"><Send size={16} /></button></div>
        </section>

        <section className="answer-panel panel">
          <div className="panel-header"><div><BrainCircuit size={16} />{isChatAssistance ? 'AI 聊天辅助' : 'AI 回答建议'}</div><div className="panel-actions">{(naturalMode || speechSupport) && <span className="speech-candidate-badge">候选稿 · 待核实</span>}{activePromptTrace && <button className="icon-button" title="查看 AI 实际收到的内容" onClick={() => setPromptTraceDialogOpen(true)}><Eye size={14} /></button>}{!running && <><span className="model-badge">{activeProvider.name}</span><button className="icon-button" title={detailsCollapsed ? '展开回答详情' : '收起回答详情'} onClick={() => setDetailsCollapsed((value) => !value)}>{detailsCollapsed ? <ChevronsDown size={14} /> : <ChevronsUp size={14} />}</button></>}</div></div>
          <div className="status-strip" data-signal={signalMode}><span className={`status-icon ${running ? 'active' : ''}`}>{status === 'generating' || status === 'preparing' ? <LoaderCircle size={14} className="spin" /> : status === 'listening' || status === 'chatting' ? <Mic size={14} /> : <CheckCircle2 size={14} />}</span><span>{session?.groupInterview && status === 'listening' ? '正在聆听多人发言，等待建议节点' : STATUS_LABELS[status]}</span></div>
          <div className="answer-content">
            {running && asrConfirmationNotice && <div className="notice" role="status" aria-live="polite">{asrConfirmationNotice}</div>}
            {running && groundingFeedback && <div className={`grounding-live-feedback ${groundingFeedback?.state ?? 'ready'}`} role="status" aria-live="polite">
              <strong>{naturalMode ? '表达档位' : '资料约束'}已生效：{settings.groundingLevel}/10 · {grounding.shortLabel}</strong>
              <span>{groundingFeedback?.message ?? grounding.description}</span>
            </div>}
            {running && answerLengthFeedback && <div className={`answer-length-live-feedback ${answerLengthFeedback?.state ?? 'ready'}`} role="status" aria-live="polite">
              <strong>回答种类已生效：{answerLengthLabel(settings.answerLength)}</strong>
              <span>{answerLengthFeedback?.message ?? `可在顶部切换${answerLengthLabel(settings.answerLength)}。`}</span>
            </div>}
            {!currentQuestion && <div className="panel-placeholder"><Sparkles size={28} /><p>识别到问题后会提前检索资料并准备回答；聊天交流会给出需本人核实的表达建议。</p></div>}
{currentQuestion && <div className="question-card"><div className="question-meta"><span>{isChatAssistance ? '当前聊天话题' : '当前问题 · 实时更新'}</span><span><Languages size={12} />{questionLanguageStatus}</span><span>{session?.groupInterview ? GROUP_NODE_LABELS[groupLastNodeRef.current?.kind ?? 'manual'] : <>{activeDialogue?.label ?? (isChatAssistance ? '聊天交流' : '问题判断')} {Math.round(detectedQuestionConfidence * 100)}%</>}</span></div><strong aria-live="polite">{currentQuestion}</strong>{isChatAssistance && <p className="chat-assistance-notice"><AlertCircle size={14} />聊天辅助仅组织可由已绑定简历和 JD 支持的表达建议；不会发送、播放或代替你发言。</p>}{(answer || outline) && <div className="answer-badges"><div className={`basis-badge ${evidence.length ? 'documents' : 'general'}`}>{evidence.length ? evidenceSourceLabel(evidence[0].documentType) : isChatAssistance ? '需本人核实的通用表达' : '通用参考答案'}</div><div className={`framework-badge ${answerFramework}`}><BadgeCheck size={12} />{frameworkLabel(answerFramework, answerLanguage)}</div></div>}</div>}
            {(answer || outline) && !currentQuestion && <div className="answer-badges"><div className={`basis-badge ${evidence.length ? 'documents' : 'general'}`}>{evidence.length ? evidenceSourceLabel(evidence[0].documentType) : '通用参考答案'}</div><div className={`framework-badge ${answerFramework}`}><BadgeCheck size={12} />{frameworkLabel(answerFramework, answerLanguage)}</div></div>}
            {outline && !speechSupport?.needsInput?.length && !detailsCollapsed && (!naturalMode || !answer) && <div className="outline-card"><div className="content-label"><FileSearch size={14} />{isChatAssistance ? '聊天表达要点' : '回答骨架'}</div><div className="generated-text">{outline}</div></div>}
            {answer && <div className="final-answer"><div className="content-label"><Sparkles size={14} />{isChatAssistance ? '聊天辅助建议（请核实后自行表达）' : '完整回答'}</div><div ref={presentedAnswer} className="generated-text answer-text">{answer}</div></div>}
            {!answer && !speechSupport?.needsInput?.length && retainedSpeech && <div className="final-answer retained-speech" data-testid="retained-speech"><div className="content-label">上一版候选稿 · 新建议尚未到达</div><small>对应：{retainedSpeech.question}</small><div className="generated-text answer-text">{retainedSpeech.text}</div></div>}
            {speechSupport && <SpeechSupportCard support={speechSupport} onConfirmFact={running ? async (text) => { const turnId = panelGenerationRef.current?.turnId; await useAppStore.getState().confirmAnswerFact(text); if (currentQuestion && turnId === panelGenerationRef.current?.turnId) await generate('final', currentQuestion, activeInteractionMode, activeDialogue ?? undefined, { explicitRefresh: true, priorAnswer: answer }) } : undefined} />}
            {citations.length > 0 && !detailsCollapsed && <div className="citation-card"><div className="content-label"><Quote size={14} />{speechSupport ? '辅助资料来源' : '回答中的资料标记'}</div><div className="citation-chips">{citations.map((citation) => <button key={citation.marker} className="citation-chip" title={`查看 ${citation.documentName} 中的引用原文`} onClick={() => window.dispatchEvent(new CustomEvent('open-document-preview', { detail: { documentId: citation.documentId, quote: citation.quote } }))}><b>{citation.marker}</b>{citation.documentName}</button>)}</div></div>}
            {followUpQuestions.length > 0 && !detailsCollapsed && <div className="follow-up-card"><div className="content-label"><MessageCircleQuestion size={14} />面试官可能继续追问</div><ol>{followUpQuestions.map((question) => <li key={question}>{question}</li>)}</ol></div>}
            {comparisonOpen && !detailsCollapsed && <div className="comparison-panel">
              <div className="comparison-header"><div><Columns3 size={15} /><strong>多模型回答对比</strong><span>最多 3 个，支持同厂商不同模型；失败不影响其他答案。</span></div><button className="icon-button" title="关闭模型对比" onClick={() => setComparisonOpen(false)}><X size={14} /></button></div>
              <ModelPicker label="添加对比模型" providers={providers} value={comparisonCandidate} onChange={setComparisonCandidate} />
              <button className="secondary-button" disabled={selectedComparisonProviderIds.length >= 3 || selectedComparisonProviderIds.includes(modelRefKey(comparisonCandidate))} onClick={() => toggleComparisonProvider(modelRefKey(comparisonCandidate))}>加入对比</button>
              <div className="comparison-provider-list">{selectedComparisonProviderIds.map((key) => { const [providerId, model] = JSON.parse(key) as [string, string]; return <label key={key} className="selected"><input type="checkbox" checked onChange={() => toggleComparisonProvider(key)} /><span><strong>{providers.find((item) => item.id === providerId)?.name ?? providerId}</strong><small>{model}</small></span></label> })}</div>
              <button className="secondary-button compare-run" disabled={selectedComparisonProviderIds.length < 2} onClick={runComparison}><Play size={13} />开始对比</button>
              {comparisonResults.length > 0 && <div className="comparison-grid">{comparisonResults.map((result) => <article key={result.requestId} className={`comparison-result ${result.status}`}><header><div><strong>{result.providerName}</strong><span>{result.model}</span></div><small>{result.status === 'pending' ? '等待中' : result.status === 'streaming' ? '生成中…' : result.status === 'error' ? '失败' : result.latencyMs ? `${result.latencyMs} ms` : '当前答案'}</small></header>{result.error ? <p className="comparison-error">{result.error}</p> : <div className="comparison-answer">{result.answer || '正在等待模型返回…'}</div>}</article>)}</div>}
            </div>}
            {(answer || outline) && !detailsCollapsed && (
              <div className="score-row">
                <Score label={speechSupport ? '检索相关度' : '资料依据'} value={scores.evidenceScore} />
                {!speechSupport && <Score label="可信度" value={scores.confidenceScore} />}
                <button className="secondary-button" title="按新设置重写" onClick={() => currentQuestion && void generate('final', currentQuestion, activeInteractionMode, activeDialogue ?? undefined, { explicitRefresh: true, priorAnswer: answer })}><RefreshCw size={15} />按新设置重写</button>
              </div>
            )}
            {evidence.length > 0 && !detailsCollapsed && <details className="evidence-list"><summary>查看 {evidence.length} 条资料依据</summary>{evidence.map((item) => <blockquote key={item.documentId}><strong>{evidenceSourceLabel(item.documentType)} · {item.documentName}</strong><span>{item.quote}</span></blockquote>)}</details>}
            {currentQuestion && !evidence.length && <div className="general-warning"><AlertCircle size={14} />资料中没有直接依据，{isChatAssistance ? '当前聊天建议仅供核实后自行组织，不会补写为你的真实经历。' : '当前回答为通用参考，请按真实经历修改。'}</div>}
          </div>
        </section>
      </div>}
      {running && <footer className="live-action-dock" data-signal={signalMode}>
        <div className="dock-status"><span className={`live-dot ${!transcriptionPaused && !autoGeneratePaused ? 'on' : ''}`} /><div><strong>{transcriptionPaused ? '转写已暂停，可随时恢复' : autoGeneratePaused ? 'AI 建议已暂停，可随时恢复' : '实时面试进行中'}</strong><small>当前会话仅在本机保存</small></div></div>
        <div className="dock-actions">
          <button className="mini-control dock-control" onClick={answerImmediately} title="立即使用已识别的提问；未出文字时请求刷新语音片段"><span className="dock-button-copy"><b>立即回答</b><small>无需等待自动结束判断</small></span></button>
          <button className={`mini-control dock-control ${transcriptionPaused ? 'paused' : ''}`} onClick={() => void toggleTranscriptionPause()}>
            {transcriptionPaused ? <Play size={18} /> : <Pause size={18} />}
            <span className="dock-button-copy"><b>{transcriptionPaused ? '恢复转写' : '暂停转写'}</b><small aria-hidden="true">{transcriptionPaused ? '语音识别已暂停' : '点击后暂停语音识别'}</small></span>
          </button>
          <button className={`mini-control dock-control ${autoGeneratePaused ? 'paused' : ''}`} title="Ctrl+Shift+Space" onClick={toggleAutoGeneratePause}>
            {autoGeneratePaused ? <Play size={18} /> : <Pause size={18} />}
            <span className="dock-button-copy"><b>{autoGeneratePaused ? '恢复生成' : '暂停生成'}</b><small aria-hidden="true">{autoGeneratePaused ? 'AI 生成已暂停' : '点击后暂停 AI 生成'}</small></span>
          </button>
          <button className="stop-button dock-control" onClick={() => void stop()}>
            <CircleStop size={19} /><span className="dock-button-copy"><b>结束面试</b><small aria-hidden="true">结束后保存至本地复盘</small></span>
          </button>
        </div>
      </footer>}
      {groundingDetailsOpen && <GroundingStrategyDialog snapshot={livePromptVersion?.snapshot} currentLevel={settings.groundingLevel} onClose={() => setGroundingDetailsOpen(false)} />}
      {groupParticipantsOpen && session && <GroupParticipantsDialog sessionId={session.id} onClose={() => setGroupParticipantsOpen(false)} />}
      {groupSetupOpen && !running && <GroupSetupDialog config={groupConfig} preparationStatus={phoneAudioMode ? '手机 / 单麦克风需在开始前注册本人声纹；注册同时预热模型。' : groupPreparationStatus} onChange={(groupInterview) => store.setSettings({ groupInterview })} onClose={() => setGroupSetupOpen(false)} />}
      {activePromptTrace && promptTraceDialogOpen && <PromptTraceDialog trace={activePromptTrace} title={currentQuestion || '当前 AI 回答'} onClose={() => setPromptTraceDialogOpen(false)} />}
      {pendingPromptReview && <PromptSendReviewDialog pending={pendingPromptReview} busy={sendingReviewedPrompt} onCancel={cancelPromptReview} onConfirm={() => void confirmPromptReview()} />}
    </div>
  )
}

function PromptSendReviewDialog({
  pending,
  busy,
  onCancel,
  onConfirm
}: {
  pending: PendingPromptReview
  busy: boolean
  onCancel(): void
  onConfirm(): void
}): JSX.Element {
  return createPortal(
    <div className="document-preview-layer prompt-trace-dialog-layer prompt-send-review-layer" role="dialog" aria-modal="true" aria-label="确认发送 AI 请求">
      <section className="prompt-trace-dialog prompt-send-review-dialog">
        <header>
          <div><span className="eyebrow">发送前审阅 · 尚未调用模型</span><h2>确认本次 AI 请求</h2><p>请检查问题、资料与规则。点击确认后才会把下列脱敏结构对应的请求发送给 {pending.trace.providerRequest.providerId}。</p></div>
          <button className="icon-button" aria-label="取消本次 AI 请求" disabled={busy} onClick={onCancel}><X size={18} /></button>
        </header>
        <PromptTraceViewer trace={pending.trace} />
        <footer>
          <div><Eye size={14} /><span>问题：{pending.request.question}</span></div>
          <span className="prompt-send-review-actions">
            <button className="secondary-button" disabled={busy} onClick={onCancel}>取消本次回答</button>
            <button className="primary-button" disabled={busy} onClick={onConfirm}>{busy ? <LoaderCircle className="spin" size={14} /> : <CheckCircle2 size={14} />}{busy ? '正在发送…' : '确认发送并生成'}</button>
          </span>
        </footer>
      </section>
    </div>,
    globalThis.document.body
  )
}

const ANSWER_LENGTH_OPTIONS = ANSWER_DETAIL_OPTIONS

function answerLengthLabel(value: AnswerLength): string {
  return ANSWER_LENGTH_OPTIONS.find((item) => item.value === value)?.label ?? '详细 · 60 秒'
}

function AnswerLengthControl({ value, onChange, compact = false }: { value: AnswerLength; onChange: (value: AnswerLength) => void; compact?: boolean }): JSX.Element {
  return <GlassSelect
    className={`answer-length-control ${compact ? 'compact' : ''}`}
    label="回答"
    ariaLabel={compact ? '实时回答种类' : '回答种类'}
    value={value}
    options={ANSWER_LENGTH_OPTIONS}
    onChange={onChange}
    title={ANSWER_DETAIL[value].description + ' 切换只影响下一次请求，不中断当前答案；可点击按新设置重写。'}
  />
}

function GroundingControl({ level, onChange, compact = false, onOpenDetails, snapshot }: { level: GroundingLevel; onChange: (level: GroundingLevel) => void; compact?: boolean; onOpenDetails?: () => void; snapshot?: PromptSchemeSnapshot }): JSX.Element {
  const guidance = answerControlGuidance(level, snapshot)
  const natural = Boolean(snapshot?.naturalAnswer)
  return <div className={`grounding-control ${compact ? 'compact' : ''}`} title={guidance.description}>
    <label><span>{natural ? '表达档位' : '资料约束'}</span><b>{level}/10 · {guidance.shortLabel}</b><input aria-label={natural ? '表达具体程度' : '资料约束强度'} type="range" min="1" max="10" step="1" value={level} onChange={(event) => onChange(Number(event.target.value) as GroundingLevel)} /></label>
    {onOpenDetails && <button type="button" className="grounding-details-button" aria-label={natural ? '查看 10 档表达策略' : '查看 10 档资料约束策略'} title="查看十档策略" onClick={onOpenDetails}>10档说明</button>}
  </div>
}

function GroundingStrategyDialog({ currentLevel, onClose, snapshot }: { currentLevel: GroundingLevel; onClose: () => void; snapshot?: PromptSchemeSnapshot }): JSX.Element {
  const modal = useModalFocus(onClose)
  const natural = Boolean(snapshot?.naturalAnswer)
  const strategies = Array.from({ length: 10 }, (_, index) => {
    const level = (index + 1) as GroundingLevel
    return { level, guidance: answerControlGuidance(level, snapshot) }
  })
  return createPortal(
    <div className="document-preview-layer grounding-strategy-layer" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose() }}>
      <aside ref={modal} className="profile-revision-dialog grounding-strategy-dialog" role="dialog" aria-modal="true" aria-label={natural ? '10 档表达策略' : '10 档资料约束策略'}>
        <header><div><span className="eyebrow">回答策略透明说明</span><h2>{natural ? '10 档表达：具体→发散' : '10 档资料约束'}</h2><p>{natural ? '十档仅改变表达范围；事实补充权限独立。新增行动与定性结果始终待核实，不自动成为个人事实。' : '这里展示每档实际影响回答的预设生成策略。它会随本场请求传给模型；无论哪一档，都不会把没有资料依据的内容伪装成真实经历。'}</p></div><button className="icon-button" title="关闭资料约束策略" aria-label="关闭资料约束策略" onClick={onClose}><X size={17} /></button></header>
        <div className="grounding-strategy-list">
          {strategies.map(({ level, guidance }) => <article className={level === currentLevel ? 'active' : ''} key={level}>
            <div className="grounding-strategy-heading"><span>{level}/10</span><strong>{guidance.label}</strong><small>{natural ? '补充权限独立' : guidance.policy === 'evidence-required' ? '资料必需' : guidance.policy === 'evidence-priority' ? '资料优先' : '通用表达需标记'}</small>{level === currentLevel && <b>当前使用</b>}</div>
            <p>{guidance.description}</p>
            <div><span>预设生成策略</span><strong>{guidance.answerDirective}</strong></div>
          </article>)}
        </div>
      </aside>
    </div>,
    globalThis.document.body
  )
}

function InterviewBindingSetup({
  resumes,
  jobDescriptions,
  primaryReference,
  jobDescriptionReference,
  primaryResume,
  jobDescription,
  supplementaryResumeIds,
  validationIssues,
  analyzedBinding,
  analyzing,
  grounding,
  onPrimaryReferenceChange,
  onJobDescriptionReferenceChange,
  onToggleSupplementary,
  onAnalyze
}: {
  resumes: import('../../../shared/types').KnowledgeDocument[]
  jobDescriptions: import('../../../shared/types').KnowledgeDocument[]
  primaryReference: string
  jobDescriptionReference: string
  primaryResume?: import('../../../shared/types').KnowledgeDocument
  jobDescription?: import('../../../shared/types').KnowledgeDocument
  supplementaryResumeIds: string[]
  validationIssues: string[]
  analyzedBinding: InterviewBinding | null
  analyzing: boolean
  grounding: ReturnType<typeof groundingGuidance>
  onPrimaryReferenceChange: (value: string) => void
  onJobDescriptionReferenceChange: (value: string) => void
  onToggleSupplementary: (id: string) => void
  onAnalyze: () => void
}): JSX.Element {
  const isReady = analyzedBinding?.status === 'ready'
  return (
    <section className="interview-binding-setup panel" data-testid="interview-binding-setup">
      <header><div><span className="eyebrow">开始前必须完成</span><h2>绑定本场简历与 JD</h2><p>绑定 1 份主简历与 1 份 JD；其他参考资料从“补充材料”选择，不自动认定为本人经历。</p></div><div className={`binding-ready-state ${isReady ? 'ready' : ''}`}><BadgeCheck size={16} /><span>{isReady ? '资料已准备就绪' : analyzing ? '正在识别资料…' : '等待绑定与识别'}</span></div></header>
      <div className="binding-fields">
        <label>主简历 <em>必填</em><input aria-label="主简历编号" list="resume-short-id-options" value={primaryReference} onChange={(event) => onPrimaryReferenceChange(event.target.value)} placeholder="例如：CV-20260904-A8F3" /><small>{primaryResume ? `${primaryResume.shortId} · V${primaryResume.version || 1} · ${primaryResume.name}` : '请输入或从建议中选择简历短编号'}</small></label>
        <label>本场 JD <em>必填</em><input aria-label="JD 编号" list="jd-short-id-options" value={jobDescriptionReference} onChange={(event) => onJobDescriptionReferenceChange(event.target.value)} placeholder="例如：JD-20260904-B2C8" /><small>{jobDescription ? `${jobDescription.shortId} · ${jobDescription.metadata?.jobDescription?.companyName || '待补充公司名称'} · ${jobDescription.metadata?.jobDescription?.jobTitle || '岗位名称选填'}` : '请输入或从建议中选择 JD 短编号'}</small></label>
        <datalist id="resume-short-id-options">{resumes.map((document) => <option key={document.id} value={document.shortId || document.id}>{document.name} · V{document.version || 1}</option>)}</datalist>
        <datalist id="jd-short-id-options">{jobDescriptions.map((document) => <option key={document.id} value={document.shortId || document.id}>{document.metadata?.jobDescription?.companyName || '待补充公司'} · {document.name}</option>)}</datalist>
      </div>
      {supplementaryResumeIds.length > 0 && <div className="supplementary-resumes"><strong>旧版补充简历绑定（仅保留与移除）</strong><div>{resumes.filter((document) => supplementaryResumeIds.includes(document.id)).map((document) => <label key={document.id}><input type="checkbox" checked onChange={() => onToggleSupplementary(document.id)} /><span><b>{document.shortId || document.id}</b>{document.name} · V{document.version || 1}</span></label>)}</div><p>新材料请使用下方“补充材料”入口，不会自动把旧简历转为参考材料。</p></div>}
      <div className="binding-analysis-row"><div><strong>{grounding.label} · {grounding.description}</strong>{grounding.needsWarning && <span className="grounding-warning">宽松模式只会显示带标记的通用练习表达，仍不会编造成你的经历。</span>}</div><button className="primary-button" disabled={analyzing} onClick={onAnalyze}>{analyzing ? <LoaderCircle className="spin" size={15} /> : <FileSearch size={15} />}{analyzing ? '正在识别…' : '识别并校验资料'}</button></div>
      {validationIssues.length > 0 && !isReady && <ul className="binding-issues">{validationIssues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
      {isReady && analyzedBinding.analysis && <div className="binding-analysis-result"><strong>本机资料识别完成</strong><span>{analyzedBinding.analysis.notes[0]}</span><span>技能线索 {analyzedBinding.analysis.resumeSkills.length} · 项目线索 {analyzedBinding.analysis.resumeProjects.length} · JD 关键词 {analyzedBinding.analysis.jobKeywords.length}</span>{analyzedBinding.analysis.pendingItems.length > 0 && <small>待确认：{analyzedBinding.analysis.pendingItems.slice(0, 3).join('；')}</small>}</div>}
    </section>
  )
}

function PhoneVoiceprintSetup({
  state,
  registered,
  onRegister,
  onCancel
}: {
  state: PhoneVoiceprintState
  registered: boolean
  onRegister: () => void
  onCancel: () => void
}): JSX.Element {
  const busy = state.stage === 'connecting' || state.stage === 'recording' || state.stage === 'analyzing'
  const progress = state.requiredMs && state.collectedMs !== undefined
    ? Math.max(0, Math.min(100, Math.round(state.collectedMs / state.requiredMs * 100)))
    : 0
  return (
    <section className={`phone-voiceprint-setup panel ${registered ? 'ready' : ''}`} data-testid="phone-voiceprint-setup">
      <div className="phone-voiceprint-copy">
        <span className="eyebrow">手机/电话单麦克风</span>
        <h2><Mic size={17} />注册本人声纹</h2>
        <p>请用面试时相近的设备、距离和音量连续朗读约 11 秒。音频特征只在本机服务内存保存，结束本场面试后自动清除。</p>
        <strong className={`phone-voiceprint-status ${state.stage}`}>{busy && <LoaderCircle className="spin" size={14} />}{registered ? '已就绪' : state.stage === 'error' ? '未完成' : busy ? '处理中' : '待注册'} · {state.detail}</strong>
        {state.stage === 'recording' && <div className="phone-voiceprint-progress"><span>有效人声采样</span><progress value={progress} max="100" /><b>{progress}%</b></div>}
      </div>
      <button className="primary-button" disabled={busy} onClick={onRegister}>{busy ? <LoaderCircle className="spin" size={15} /> : <Mic size={15} />}{registered ? '重新注册' : '开始注册'}</button>
      {busy && <button className="secondary-button" onClick={onCancel}>取消注册</button>}
    </section>
  )
}

function Score({ label, value }: { label: string; value: number }): JSX.Element {
  return <div className="score"><span>{label}</span><div><i style={{ width: `${value}%` }} /></div><strong>{value}</strong></div>
}

function SignalFlow({ mode, level, spectrum }: { mode: SignalMode; level: number; spectrum: number[] }): JSX.Element {
  return (
    <span className={`signal-flow ${mode}`} aria-label="声音状态信号">
      <LiquidAudioSignal mode={mode} level={level} spectrum={spectrum} />
    </span>
  )
}

function evidenceSourceLabel(type: EvidenceItem['documentType']): string {
  if (type === 'resume') return '来自我的简历'
  if (type === 'project') return '来自项目资料'
  if (type === 'job-description') return '来自职位描述'
  if (type === 'portfolio') return '来自作品集'
  return '来自补充资料'
}
import { modelRefKey, purposeModel, type ModelRef } from '../../../shared/modelCatalog'
import { ModelPicker } from './ModelPicker'
import { AiTaskPanel } from './AiTaskPanel'
import { currentPromptConfiguration } from '../../../shared/promptConfiguration'
import { SupplementaryMaterials } from './SupplementaryMaterials'
import type { MaterialPreparationStatus } from '../../../shared/materialPreparation'
import { ANSWER_DETAIL, ANSWER_DETAIL_OPTIONS } from '../../../shared/answerDetail'
import { TransparentInterviewPanel } from './TransparentInterviewPanel'
