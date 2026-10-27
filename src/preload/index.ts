import { contextBridge, ipcRenderer } from 'electron'
import { unwrapAnswerEvaluationReply } from '../shared/answerEvaluationFailure'
import type {
  AppApi,
  GenerateAnswerRequest,
  PersistedState,
  PromptPreviewInput,
  PromptTestInput,
  PromptWorkspace,
  StreamChunk
} from '../shared/types'

const api: AppApi = {
  reading: {
    status: () => ipcRenderer.invoke('reading:status'),
    configure: (settings) => ipcRenderer.invoke('reading:configure', settings),
    suspend: (value) => ipcRenderer.invoke('reading:suspend', value),
    select: (id) => ipcRenderer.invoke('reading:select', id),
    anchor: (id, anchor) => ipcRenderer.invoke('reading:anchor', id, anchor),
    onStatus: (callback) => { const listener = (_: Electron.IpcRendererEvent, value: Parameters<typeof callback>[0]) => callback(value); ipcRenderer.on('reading:status', listener); return () => ipcRenderer.removeListener('reading:status', listener) },
    onAction: (callback) => { const listener = (_: Electron.IpcRendererEvent, value: Parameters<typeof callback>[0]) => callback(value); ipcRenderer.on('reading:action', listener); return () => ipcRenderer.removeListener('reading:action', listener) }
  },
  windowPrivacy: {
    status: () => ipcRenderer.invoke('window-privacy:status'),
    configure: (patch) => ipcRenderer.invoke('window-privacy:configure', patch),
    retryShortcut: () => ipcRenderer.invoke('window-privacy:retry'),
    onStatus: (callback) => { const listener = (_event: Electron.IpcRendererEvent, status: Parameters<typeof callback>[0]): void => callback(status); ipcRenderer.on('window-privacy:status', listener); return () => ipcRenderer.removeListener('window-privacy:status', listener) }
  },
  transparent: {
    publish: (state) => ipcRenderer.invoke('transparent:publish', state),
    current: () => ipcRenderer.invoke('transparent:current'),
    command: (command) => ipcRenderer.invoke('transparent:command', command),
    onState: (callback) => { const listener = (_event: Electron.IpcRendererEvent, value: Parameters<typeof callback>[0]) => callback(value); ipcRenderer.on('transparent:state', listener); return () => ipcRenderer.removeListener('transparent:state', listener) },
    onCommand: (callback) => { const listener = (_event: Electron.IpcRendererEvent, value: Parameters<typeof callback>[0]) => callback(value); ipcRenderer.on('transparent:command', listener); return () => ipcRenderer.removeListener('transparent:command', listener) }
  },
  materials: {
    importPublicSource: (url) => ipcRenderer.invoke('materials:public-source', url),
    start: (input) => ipcRenderer.invoke('materials:start', input),
    status: (input) => ipcRenderer.invoke('materials:status', input),
    cancel: (id) => ipcRenderer.invoke('materials:cancel', id)
  },
  aiTasks: {
    list: () => ipcRenderer.invoke('ai-tasks:list'),
    onUpdate: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, task: Parameters<typeof callback>[0]): void => callback(task)
      ipcRenderer.on('ai-tasks:update', listener)
      return () => ipcRenderer.removeListener('ai-tasks:update', listener)
    }
  },
  models: {
    catalog: (id) => ipcRenderer.invoke('models:catalog', id),
    refresh: (id) => ipcRenderer.invoke('models:refresh', id)
  },
  speechStyle: {
    load: () => ipcRenderer.invoke('speech-style:load'),
    previewHistory: (ids) => ipcRenderer.invoke('speech-style:preview-history', ids),
    importHistory: (input) => ipcRenderer.invoke('speech-style:import-history', input),
    previewAnalysis: (id) => ipcRenderer.invoke('speech-style:preview-analysis', id),
    analyze: (input) => ipcRenderer.invoke('speech-style:analyze', input),
    cancelAnalysis: (id) => ipcRenderer.invoke('speech-style:cancel-analysis', id),
    editAnalysis: (id, content) => ipcRenderer.invoke('speech-style:edit-analysis', id, content),
    configure: (patch) => ipcRenderer.invoke('speech-style:configure', patch),
    addSample: (input) => ipcRenderer.invoke('speech-style:add', input),
    includeSample: (id, included) => ipcRenderer.invoke('speech-style:include', id, included),
    learn: () => ipcRenderer.invoke('speech-style:learn'),
    activateVersion: (id) => ipcRenderer.invoke('speech-style:activate', id),
    clear: () => ipcRenderer.invoke('speech-style:clear'),
    onUpdate: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, workspace: Parameters<typeof callback>[0]): void => callback(workspace)
      ipcRenderer.on('speech-style:updated', listener)
      return () => ipcRenderer.removeListener('speech-style:updated', listener)
    }
  },
  desktopIdentity: {
    status: () => ipcRenderer.invoke('desktop-identity:status'),
    save: (options) => ipcRenderer.invoke('desktop-identity:save', options),
    pickIcon: () => ipcRenderer.invoke('desktop-identity:pick-icon'),
    create: (options) => ipcRenderer.invoke('desktop-identity:create', options),
    restart: () => ipcRenderer.invoke('desktop-identity:restart'),
    showCopy: () => ipcRenderer.invoke('desktop-identity:show-copy')
  },
  preparation: {
    load: () => ipcRenderer.invoke('preparation:load'),
    forInterview: (input) => ipcRenderer.invoke('preparation:for-interview', input),
    save: (draft, options) => ipcRenderer.invoke('preparation:save', draft, options),
    start: (input) => ipcRenderer.invoke('preparation:start', input),
    status: (id) => ipcRenderer.invoke('preparation:status', id),
    cancel: (id) => ipcRenderer.invoke('preparation:cancel', id),
    retrySearch: (id) => ipcRenderer.invoke('preparation:retry-search', id),
    changeQuestion: (input) => ipcRenderer.invoke('preparation:change-question', input),
    questionStatus: (id) => ipcRenderer.invoke('preparation:question-status', id),
    cancelQuestion: (id) => ipcRenderer.invoke('preparation:cancel-question', id),
    savePracticeDraft: (input) => ipcRenderer.invoke('preparation:practice-draft', input),
    startPractice: (input) => ipcRenderer.invoke('preparation:practice-start', input),
    retryPractice: (input) => ipcRenderer.invoke('preparation:practice-retry', input),
    cancelPractice: (id) => ipcRenderer.invoke('preparation:practice-cancel', id),
    onPracticeUpdate: (callback) => { const listener = (_event: Electron.IpcRendererEvent, value: Parameters<typeof callback>[0]): void => callback(value); ipcRenderer.on('preparation:practice-update', listener); return () => ipcRenderer.removeListener('preparation:practice-update', listener) },
    onPracticeText: (callback) => { const listener = (_event: Electron.IpcRendererEvent, value: Parameters<typeof callback>[0]): void => callback(value); ipcRenderer.on('preparation:practice-text', listener); return () => ipcRenderer.removeListener('preparation:practice-text', listener) }
  },
  naturalPreparation: {
    start: (input) => ipcRenderer.invoke('natural-preparation:start', input),
    status: (id) => ipcRenderer.invoke('natural-preparation:status', id),
    cancel: (id) => ipcRenderer.invoke('natural-preparation:cancel', id)
  },
  intentReview: {
    generate: (id) => ipcRenderer.invoke('intent-review:generate', id),
    cancel: (id) => ipcRenderer.invoke('intent-review:cancel', id)
  },
  captureProtection: {
    status: () => ipcRenderer.invoke('capture-protection:status'),
    retry: () => ipcRenderer.invoke('capture-protection:retry'),
    onStatus: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, status: Parameters<typeof callback>[0]): void => callback(status)
      ipcRenderer.on('capture-protection:status', listener)
      return () => ipcRenderer.removeListener('capture-protection:status', listener)
    }
  },
  state: {
    load: () => ipcRenderer.invoke('state:load'),
    save: (state: PersistedState) => ipcRenderer.invoke('state:save', state),
    recoveryStatus: () => ipcRenderer.invoke('state:recoveryStatus')
  },
  data: {
    exportBackup: () => ipcRenderer.invoke('data:exportBackup'),
    importBackup: () => ipcRenderer.invoke('data:importBackup'),
    restoreLatest: () => ipcRenderer.invoke('data:restoreLatest'),
    exportCorrupt: () => ipcRenderer.invoke('data:exportCorrupt'),
    deleteAll: () => ipcRenderer.invoke('data:deleteAll')
  },
  prompts: {
    design: (input) => ipcRenderer.invoke('prompts:design', input),
    designStatus: (id) => ipcRenderer.invoke('prompts:design-status', id),
    cancelDesign: (id) => ipcRenderer.invoke('prompts:cancel-design', id),
    applyDesign: (input) => ipcRenderer.invoke('prompts:apply-design', input),
    configure: (input) => ipcRenderer.invoke('prompts:configure', input),
    load: () => ipcRenderer.invoke('prompts:load'),
    save: (workspace: PromptWorkspace) => ipcRenderer.invoke('prompts:save', workspace)
  },
  secrets: {
    set: (providerId, value) => ipcRenderer.invoke('secrets:set', providerId, value),
    has: (providerId) => ipcRenderer.invoke('secrets:has', providerId),
    remove: (providerId) => ipcRenderer.invoke('secrets:remove', providerId)
  },
  documents: {
    pickAndIngest: () => ipcRenderer.invoke('documents:pickAndIngest'),
    ocrStatus: () => ipcRenderer.invoke('documents:ocrStatus'),
    prepareOcr: (update) => ipcRenderer.invoke('documents:prepareOcr', update),
    sourceStatus: (filePath) => ipcRenderer.invoke('documents:sourceStatus', filePath),
    openOriginal: (filePath) => ipcRenderer.invoke('documents:openOriginal', filePath),
    onOcrStatus: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: Parameters<typeof callback>[0]): void => callback(payload)
      ipcRenderer.on('documents:ocrStatusEvent', listener)
      return () => ipcRenderer.removeListener('documents:ocrStatusEvent', listener)
    },
    onProgress: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: Parameters<typeof callback>[0]): void => callback(payload)
      ipcRenderer.on('documents:progressEvent', listener)
      return () => ipcRenderer.removeListener('documents:progressEvent', listener)
    }
  },
  llm: {
    generate: (request: GenerateAnswerRequest) => ipcRenderer.invoke('llm:generate', request),
    preview: (input: PromptPreviewInput) => ipcRenderer.invoke('llm:preview', input),
    promptTest: (input: PromptTestInput) => ipcRenderer.invoke('llm:promptTest', input),
    cancel: (requestId) => ipcRenderer.invoke('llm:cancel', requestId),
    retrySupport: (requestId) => ipcRenderer.invoke('llm:retrySupport', requestId),
    supportUpdates: () => ipcRenderer.invoke('llm:supportUpdates'),
    test: (provider) => ipcRenderer.invoke('llm:test', provider),
    presented: (requestId, at) => ipcRenderer.invoke('llm:presented', requestId, at),
    onChunk: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, chunk: StreamChunk): void => callback(chunk)
      ipcRenderer.on('llm:chunk', listener)
      return () => ipcRenderer.removeListener('llm:chunk', listener)
    }
  },
  capabilities: {
    extract: (input) => ipcRenderer.invoke('capabilities:extract', input),
    cancel: (requestId) => ipcRenderer.invoke('capabilities:cancel', requestId),
    analyzeJob: (input) => ipcRenderer.invoke('capabilities:analyzeJob', input),
    onProgress: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: Parameters<typeof callback>[0]): void => callback(payload)
      ipcRenderer.on('capabilities:progress', listener)
      return () => ipcRenderer.removeListener('capabilities:progress', listener)
    }
  },
  practice: {
    coach: async (input) => unwrapAnswerEvaluationReply(await ipcRenderer.invoke('practice:coach', input)),
    coachAttempt: (input) => ipcRenderer.invoke('practice:coach', input)
  },
  questionBank: {
    load: () => ipcRenderer.invoke('question-bank:load'),
    favorite: (id, favorite) => ipcRenderer.invoke('question-bank:favorite', id, favorite),
    remove: (id) => ipcRenderer.invoke('question-bank:remove', id),
    history: () => ipcRenderer.invoke('question-bank:history'),
    enroll: (refs) => ipcRenderer.invoke('question-bank:enroll', refs)
  },
  questions: {
    preview: (input) => ipcRenderer.invoke('questions:preview', input),
    generate: (input) => ipcRenderer.invoke('questions:generate', input),
    cancel: (requestId) => ipcRenderer.invoke('questions:cancel', requestId),
    onProgress: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: Parameters<typeof callback>[0]): void => callback(payload)
      ipcRenderer.on('questions:progress', listener)
      return () => ipcRenderer.removeListener('questions:progress', listener)
    }
  },
  simulation: {
    evaluate: async (input) => unwrapAnswerEvaluationReply(await ipcRenderer.invoke('simulation:evaluate', input)),
    evaluateAttempt: (input) => ipcRenderer.invoke('simulation:evaluate', input)
  },
  sessions: {
    export: (session, format) => ipcRenderer.invoke('sessions:export', session, format)
  },
  media: {
    selectSystemSource: () => ipcRenderer.invoke('media:selectSystemSource'),
    setAlwaysOnTop: (value) => ipcRenderer.invoke('media:setAlwaysOnTop', value),
    setOpacity: (value) => ipcRenderer.invoke('media:setOpacity', value),
    setCompactMode: (value) => ipcRenderer.invoke('media:setCompactMode', value),
    setCompactInterview: (value) => ipcRenderer.invoke('media:setCompactInterview', value)
  },
  display: {
    isLargeSurface: () => ipcRenderer.invoke('display:isLargeSurface'),
    onLargeSurface: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, large: boolean): void => callback(large)
      ipcRenderer.on('display:largeSurfaceEvent', listener)
      return () => ipcRenderer.removeListener('display:largeSurfaceEvent', listener)
    }
  },
  window: {
    quit: () => ipcRenderer.invoke('window:quit'),
    onBeforeQuit: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, id: string): void => { void callback().then(() => ipcRenderer.send('window:flush-receipt', id, true), () => ipcRenderer.send('window:flush-receipt', id, false)) }
      ipcRenderer.on('window:prepare-quit', listener)
      return () => ipcRenderer.removeListener('window:prepare-quit', listener)
    },
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    onMaximizedChange: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, maximized: boolean): void => callback(maximized)
      ipcRenderer.on('window:maximizedEvent', listener)
      return () => ipcRenderer.removeListener('window:maximizedEvent', listener)
    }
  },
  asr: {
    transcribeCloud: (input) => ipcRenderer.invoke('asr:transcribeCloud', input),
    openRealtime: (input) => ipcRenderer.invoke('asr:realtimeOpen', input),
    sendRealtime: (sessionId, data) => ipcRenderer.send('asr:realtimeSend', sessionId, data),
    setRealtimePaused: (sessionId, paused) => ipcRenderer.invoke('asr:realtimePause', sessionId, paused),
    closeRealtime: (sessionId) => ipcRenderer.invoke('asr:realtimeClose', sessionId),
    onRealtimeEvent: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: Parameters<typeof callback>[0]): void => callback(payload)
      ipcRenderer.on('asr:realtimeEvent', listener)
      return () => ipcRenderer.removeListener('asr:realtimeEvent', listener)
    }
  },
  localAsr: {
    status: (endpoint, device) => ipcRenderer.invoke('localAsr:status', endpoint, device),
    check: (input) => ipcRenderer.invoke('localAsr:check', input),
    prepare: (input) => ipcRenderer.invoke('localAsr:prepare', input),
    prewarm: (input) => ipcRenderer.invoke('localAsr:prewarm', input),
    start: (input) => ipcRenderer.invoke('localAsr:start', input),
    stop: () => ipcRenderer.invoke('localAsr:stop'),
    onStatus: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: Parameters<typeof callback>[0]): void => callback(payload)
      ipcRenderer.on('localAsr:statusEvent', listener)
      return () => ipcRenderer.removeListener('localAsr:statusEvent', listener)
    }
  }
}

contextBridge.exposeInMainWorld('interviewApi', api)
// The native surface remains alpha-capable; opaque page styles are restored outside live compact mode.
