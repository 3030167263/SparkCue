import type { PersistedState, ProviderProfile } from './types'
import { createEmptyUserProfile } from './userProfile'

export const PERSISTED_STATE_SCHEMA_VERSION = 10

export const DEFAULT_PROVIDERS: ProviderProfile[] = [
  {
    id: 'mock',
    name: '演示模型（无需密钥）',
    kind: 'mock',
    endpoint: '',
    model: 'demo-interview-model',
    enabled: true,
    temperature: 0.25,
    maxOutputTokens: 900
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    kind: 'openai-compatible',
    endpoint: 'https://api.deepseek.com/chat/completions',
    model: 'deepseek-v4-flash',
    enabled: true,
    temperature: 0.25,
    maxOutputTokens: 900
  },
  {
    id: 'openai',
    name: 'OpenAI',
    kind: 'openai-compatible',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-5.4-mini',
    enabled: true,
    temperature: 0.25,
    maxOutputTokens: 900
  },
  {
    id: 'zhipu',
    name: '智谱 GLM',
    kind: 'openai-compatible',
    endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    model: 'glm-4.7-flashx',
    enabled: true,
    temperature: 0.25,
    maxOutputTokens: 900
  },
  {
    id: 'qwen',
    name: '通义千问',
    kind: 'openai-compatible',
    endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    model: 'qwen3.8-flash',
    enabled: true,
    temperature: 0.25,
    maxOutputTokens: 900
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    kind: 'openai-compatible',
    endpoint: 'https://api.minimaxi.com/v1/chat/completions',
    model: 'MiniMax-M3',
    enabled: true,
    temperature: 0.25,
    maxOutputTokens: 900
  },
  {
    id: 'kimi',
    name: 'Moonshot Kimi',
    kind: 'openai-compatible',
    endpoint: 'https://api.moonshot.cn/v1/chat/completions',
    model: 'kimi-k2.6',
    enabled: true,
    temperature: 0.25,
    maxOutputTokens: 900
  },
  {
    id: 'claude',
    name: 'Anthropic Claude',
    kind: 'anthropic',
    endpoint: 'https://api.anthropic.com/v1/messages',
    model: 'claude-haiku-4-5-20251001',
    enabled: true,
    temperature: 0.25,
    maxOutputTokens: 900
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    kind: 'gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-3.7-flash',
    enabled: true,
    temperature: 0.25,
    maxOutputTokens: 900
  },
  {
    id: 'custom-openai',
    name: '自定义 OpenAI 兼容接口',
    kind: 'openai-compatible',
    endpoint: 'https://example.com/v1/chat/completions',
    model: 'your-model-name',
    enabled: true,
    temperature: 0.25,
    maxOutputTokens: 900
  }
]

export const createDefaultState = (): PersistedState => ({
  schemaVersion: PERSISTED_STATE_SCHEMA_VERSION,
  settings: {
    uiTheme: 'clear',
    activeProviderId: 'mock',
    answerLength: 'detailed',
    triggerMode: 'balanced',
    turnMergeGapMs: 600,
    alwaysOnTop: true,
    captureProtection: true,
    compactMode: false,
    panelOpacity: 1,
    customInstructions: '',
    groundingLevel: 4,
    asr: {
      mode: 'demo',
      localEndpoint: 'ws://127.0.0.1:10095',
      localDevice: 'gpu',
      localAutoStart: true,
      localAutoRestart: true,
      cloudEndpoint: 'https://api.openai.com/v1/audio/transcriptions',
      cloudModel: 'gpt-4o-mini-transcribe',
      cloudProviderId: 'openai',
      cloudPresetId: 'openai-fast',
      realtimeEndpoint: 'wss://api.openai.com/v1/realtime?model=gpt-live-transcribe',
      realtimeModel: 'gpt-live-transcribe',
      realtimeProtocol: 'openai-realtime',
      realtimePresetId: 'openai-live',
      realtimeDelay: 'low',
      realtimeVadSilenceMs: 800,
      audioRouting: 'speakers',
      phoneVoiceprintEnabled: false,
      transcribeCandidate: true,
      speakerEchoSuppression: true,
      languageMode: 'auto'
    }
  },
  providers: DEFAULT_PROVIDERS.map((provider) => ({ ...provider })),
  documents: [],
  importFeedback: [],
  projects: [],
  capabilityCards: [],
  jobCapabilities: [],
  preparationTasks: [],
  practiceSessions: [],
  simulationPlans: [],
  simulationSessions: [],
  sessions: [],
  userProfile: createEmptyUserProfile()
})
