import { app, BrowserWindow, desktopCapturer, ipcMain, session, shell } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { appendFile, mkdir } from 'node:fs/promises'
import type { GenerateAnswerRequest, PersistedState, PromptPreviewInput, PromptTestInput, PromptWorkspace } from '../shared/types'
import { transcribeCloud } from './services/asr'
import { DocumentService } from './services/documents'
import { LocalAsrManager } from './services/localAsrManager'
import { OcrManager } from './services/ocrManager'
import { cancelAnswer, generateAnswer, generatePromptTest, previewPrompt, testProvider } from './services/llm'
import { startNaturalPreparation, naturalPreparationStatus, cancelNaturalPreparation } from './services/naturalPreparation'
import { loadSpeechStyle, configureSpeechStyle, saveSpeechSample, includeSpeechSample, relearnSpeechStyle, useSpeechStyleVersion, clearSpeechStyle, learnSpeechFromState, onSpeechStyleSaved, previewHistorySpeech, importHistorySpeech, editSpeechAnalysis } from './services/speechStyle'
import { previewSpeechAnalysis, analyzeSpeechStyle, cancelSpeechAnalysis } from './services/speechAnalysis'
import { cancelPreparationAnalysis, extractCapabilityCandidates } from './services/capabilityExtraction'
import { analyzeProjectJob } from './services/jobAnalysis'
import { coachPracticeQuestion } from './services/practiceCoach'
import { answerEvaluationReply } from '../shared/answerEvaluationFailure'
import { evaluateSimulationAnswer } from './services/simulationEvaluation'
import { registerQuestionGenerationIpc } from './services/questionGenerationIpc'
import { registerQuestionBankIpc } from './services/questionBankIpc'
import { CompactWindowController } from './services/compactWindow'
import { TransparentPanelController } from './services/transparentPanel'
import { CaptureProtectionController } from './services/captureProtection'
import { createDisplayAffinityBackend } from './services/windowsDisplayAffinity'
import { exportSession } from './services/sessionExport'
import {
  deleteAllBusinessData,
  exportCorruptData,
  exportFullDataBackup,
  importFullDataBackup,
  restoreLatestBackup
} from './services/dataManagement'
import { RealtimeAsrManager } from './services/realtimeAsr'
import { sendWindowEvent } from './services/windowEvents'
import { configurePromptSnapshot, ensurePromptWorkspace, loadPromptWorkspace, savePromptWorkspace } from './services/promptStorage'
import { invalidateModelCatalog, loadModelCatalog, refreshModelCatalog } from './services/modelCatalog'
import { listAiTasks, onAiTaskUpdated, runAiOperation } from './services/aiTasks'
import { cancelMaterialPreparation, materialPreparationStatus, startMaterialPreparation } from './services/materialPreparation'
import {
  hasSecret,
  getDataRecoveryState,
  loadState,
  onStateSaved,
  removeSecret,
  saveState,
  setSecret
} from './services/storage'

const currentDirectory = path.dirname(fileURLToPath(import.meta.url))
// Keep the pre-SparkCue data directory stable so an in-place portable update
// never makes the user prepare local models or import materials again.
if (process.env.INTERVIEW_COPILOT_USER_DATA) {
  app.setPath('userData', process.env.INTERVIEW_COPILOT_USER_DATA)
} else {
  app.setPath('userData', path.join(app.getPath('appData'), 'interview-copilot-mvp'))
}

function applicationIconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'assets', 'sparkcue.png')
    : path.join(currentDirectory, '../../assets/sparkcue.png')
}
let mainWindow: BrowserWindow | null = null
let selectedSourceId = ''
let compactWindow: CompactWindowController | null = null
let transparentPanel: TransparentPanelController | null = null
const realtimeAsr = new RealtimeAsrManager((event) => sendWindowEvent(mainWindow, 'asr:realtimeEvent', event))
const localAsr = new LocalAsrManager((status) => sendWindowEvent(mainWindow, 'localAsr:statusEvent', status))
const ocr = new OcrManager((status) => sendWindowEvent(mainWindow, 'documents:ocrStatusEvent', status))
const documents = new DocumentService(ocr, (progress) => sendWindowEvent(mainWindow, 'documents:progressEvent', progress))
function logCaptureProtection(message: string): void {
  console.error(message)
  const directory = app.getPath('userData')
  void mkdir(directory, { recursive: true })
    .then(() => appendFile(path.join(directory, 'capture-protection.log'), `${new Date().toISOString()} ${message}\n`))
    .catch(() => undefined) // Logging failure must not stop the application.
}
const captureProtection = new CaptureProtectionController(createDisplayAffinityBackend(), (status) => {
  for (const window of BrowserWindow.getAllWindows()) sendWindowEvent(window, 'capture-protection:status', status)
}, logCaptureProtection)
// Register before constructing any window, so its HWND is protected before show.
app.on('browser-window-created', (_event, window) => captureProtection.track(window))
const unsubscribeCaptureSettings = onStateSaved((state) => captureProtection.setEnabled(state.settings.captureProtection))
const unsubscribeSpeechLearning = onStateSaved((state) => { void learnSpeechFromState(state).catch((error) => console.error('Personal expression learning failed without changing interview data:', error instanceof Error ? error.name : 'unavailable')) })
const unsubscribeSpeechEvents = onSpeechStyleSaved((workspace) => { for (const window of BrowserWindow.getAllWindows()) sendWindowEvent(window, 'speech-style:updated', workspace) })

function isLargeSurface(): boolean {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && (mainWindow.isMaximized() || mainWindow.isFullScreen()))
}

function publishLargeSurface(): void {
  sendWindowEvent(mainWindow, 'display:largeSurfaceEvent', isLargeSurface())
}

function publishWindowState(): void {
  sendWindowEvent(mainWindow, 'window:maximizedEvent', Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized()))
}

async function prewarmLocalAsrOnLaunch(): Promise<void> {
  const saved = await loadState()
  const asr = saved.settings.asr
  // Cloud and demo users should not receive a large local runtime download.
  // When local FunASR is selected, preparation and first model loading begin
  // immediately after application startup, without blocking the first view.
  if (asr.mode !== 'local-funasr') return
  void localAsr.prewarm({
    endpoint: asr.localEndpoint,
    device: asr.localDevice,
    autoRestart: asr.localAutoRestart
  }).catch((error) => console.error('Local FunASR prewarm failed:', error))
}

async function configureDisplayCapture(): Promise<void> {
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] })
    const source = sources.find((item) => item.id === selectedSourceId) ?? sources[0]
    if (!source) {
      callback({})
      return
    }
    callback({ video: source, audio: 'loopback' })
  })
}

function registerIpc(): void {
  registerQuestionGenerationIpc(ipcMain)
  registerQuestionBankIpc(ipcMain)
  ipcMain.handle('state:load', () => loadState())
  ipcMain.handle('state:save', (_event, state: PersistedState) => saveState(state))
  ipcMain.handle('state:recoveryStatus', () => getDataRecoveryState())
  ipcMain.handle('capture-protection:status', () => captureProtection.refresh())
  ipcMain.handle('capture-protection:retry', () => captureProtection.refresh(true))
  ipcMain.handle('data:exportBackup', () => {
    if (!mainWindow) throw new Error('应用窗口尚未准备完成')
    return exportFullDataBackup(mainWindow)
  })
  ipcMain.handle('data:importBackup', () => {
    if (!mainWindow) throw new Error('应用窗口尚未准备完成')
    return importFullDataBackup(mainWindow)
  })
  ipcMain.handle('data:restoreLatest', () => restoreLatestBackup())
  ipcMain.handle('data:exportCorrupt', () => {
    if (!mainWindow) throw new Error('应用窗口尚未准备完成')
    return exportCorruptData(mainWindow)
  })
  ipcMain.handle('data:deleteAll', () => deleteAllBusinessData())
  ipcMain.handle('prompts:load', () => loadPromptWorkspace())
  ipcMain.handle('prompts:design', (_event, input) => startPromptDesign(input))
  ipcMain.handle('prompts:design-status', (_event, id: string) => promptDesignStatus(id))
  ipcMain.handle('prompts:cancel-design', (_event, id: string) => cancelPromptDesign(id))
  ipcMain.handle('prompts:apply-design', (_event, input) => applyPromptDesign(input))
  ipcMain.handle('prompts:configure', (_event, input) => configurePromptSnapshot(input))
  ipcMain.handle('prompts:save', (_event, workspace: PromptWorkspace) => savePromptWorkspace(workspace))
  ipcMain.handle('models:catalog', (_event, id: string) => loadModelCatalog(id))
  ipcMain.handle('ai-tasks:list', () => listAiTasks())
  ipcMain.handle('materials:start', (_event, input) => startMaterialPreparation(input))
  ipcMain.handle('materials:status', (_event, input) => materialPreparationStatus(input))
  ipcMain.handle('materials:cancel', (_event, id: string) => cancelMaterialPreparation(id))
  onAiTaskUpdated((task) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('ai-tasks:update', task) })
  ipcMain.handle('models:refresh', (_event, id: string) => refreshModelCatalog(id))
  ipcMain.handle('secrets:set', async (_event, providerId: string, value: string) => { await setSecret(providerId, value); if ((await loadState()).providers.some((item) => item.id === providerId)) await invalidateModelCatalog(providerId) })
  ipcMain.handle('secrets:has', (_event, providerId: string) => hasSecret(providerId))
  ipcMain.handle('secrets:remove', async (_event, providerId: string) => { await removeSecret(providerId); if ((await loadState()).providers.some((item) => item.id === providerId)) await invalidateModelCatalog(providerId) })
  ipcMain.handle('documents:pickAndIngest', () => documents.pickAndIngest())
  ipcMain.handle('documents:ocrStatus', () => ocr.status())
  ipcMain.handle('documents:prepareOcr', (_event, update: boolean) => ocr.prepare(update))
  ipcMain.handle('documents:sourceStatus', (_event, filePath?: string) => documents.sourceStatus(filePath))
  ipcMain.handle('documents:openOriginal', (_event, filePath?: string) => documents.openOriginal(filePath))
  ipcMain.handle('llm:generate', (_event, request: GenerateAnswerRequest) => {
    if (!mainWindow) throw new Error('应用窗口尚未准备好')
    const window = mainWindow
    void runAiOperation('answer', () => generateAnswer(window, request), request.requestId).catch(() => undefined)
  })
  ipcMain.handle('llm:preview', (_event, input: PromptPreviewInput) => previewPrompt(input))
  ipcMain.handle('llm:promptTest', (_event, input: PromptTestInput) => {
    if (!mainWindow) throw new Error('应用窗口尚未准备好')
    const window = mainWindow
    void runAiOperation('prompt-test', () => generatePromptTest(window, input), input.request.requestId).catch(() => undefined)
  })
  ipcMain.handle('llm:cancel', (_event, requestId: string) => cancelAnswer(requestId))
  ipcMain.handle('llm:test', (_event, provider) => testProvider(provider))
  ipcMain.handle('natural-preparation:start', (_event, input) => runAiOperation('preparation', () => startNaturalPreparation(input), input.requestId))
  ipcMain.handle('natural-preparation:status', (_event, id: string) => naturalPreparationStatus(id))
  ipcMain.handle('natural-preparation:cancel', (_event, id: string) => cancelNaturalPreparation(id))
  ipcMain.handle('speech-style:load', () => loadSpeechStyle())
  ipcMain.handle('speech-style:preview-history', (_event, ids) => previewHistorySpeech(ids))
  ipcMain.handle('speech-style:import-history', (_event, input) => importHistorySpeech(input))
  ipcMain.handle('speech-style:preview-analysis', (_event, id) => previewSpeechAnalysis(id))
  ipcMain.handle('speech-style:analyze', (_event, input) => runAiOperation('speech-style', () => analyzeSpeechStyle(input), input.requestId))
  ipcMain.handle('speech-style:cancel-analysis', (_event, id) => cancelSpeechAnalysis(id))
  ipcMain.handle('speech-style:edit-analysis', (_event, id, content) => editSpeechAnalysis(id, content))
  ipcMain.handle('speech-style:configure', (_event, patch) => configureSpeechStyle(patch))
  ipcMain.handle('speech-style:add', (_event, input) => saveSpeechSample(input))
  ipcMain.handle('speech-style:include', (_event, id: string, included: boolean) => includeSpeechSample(id, included))
  ipcMain.handle('speech-style:learn', () => relearnSpeechStyle())
  ipcMain.handle('speech-style:activate', (_event, id: string) => useSpeechStyleVersion(id))
  ipcMain.handle('speech-style:clear', () => clearSpeechStyle())
  ipcMain.handle('capabilities:extract', (event, input) => runAiOperation('capabilities', () => extractCapabilityCandidates(input, (progress) => { if (!event.sender.isDestroyed()) event.sender.send('capabilities:progress', progress) }), input.requestId))
  ipcMain.handle('capabilities:cancel', (_event, requestId: string) => cancelPreparationAnalysis(requestId))
  ipcMain.handle('capabilities:analyzeJob', (event, input) => runAiOperation('job-analysis', () => analyzeProjectJob(input, (progress) => { if (!event.sender.isDestroyed()) event.sender.send('capabilities:progress', progress) }), input.requestId, input.projectId))
  ipcMain.handle('practice:coach', (_event, input) => answerEvaluationReply(() => runAiOperation('practice', () => coachPracticeQuestion(input))))
  ipcMain.handle('simulation:evaluate', (_event, input) => answerEvaluationReply(() => runAiOperation('simulation', () => evaluateSimulationAnswer(input))))
  ipcMain.handle('media:selectSystemSource', async () => {
    const sources = await desktopCapturer.getSources({ types: ['screen'] })
    const source = sources[0]
    if (!source) return null
    selectedSourceId = source.id
    return { id: source.id, name: source.name }
  })
  ipcMain.handle('media:setAlwaysOnTop', (_event, value: boolean) => {
    mainWindow?.setAlwaysOnTop(value, 'floating')
    transparentPanel?.setAlwaysOnTop(value)
  })
  ipcMain.handle('media:setOpacity', (_event, value: number) => {
    // SparkCue uses an opaque white canvas so text never becomes washed out by
    // a translucent native window. Keep the legacy IPC entry point for
    // compatibility with existing settings state, but normalize every request.
    mainWindow?.setOpacity(1)
  })
  ipcMain.handle('media:setCompactMode', (_event, value: boolean) => {
    return compactWindow?.setCompact(Boolean(value))
  })
  ipcMain.handle('media:setCompactInterview', (event, value: boolean) => { if (event.sender.id === mainWindow?.webContents.id) transparentPanel?.show(Boolean(value)) })
  ipcMain.handle('transparent:publish', (event, state) => { if (event.sender.id === mainWindow?.webContents.id) transparentPanel?.update(state) })
  ipcMain.handle('transparent:current', (event) => transparentPanel?.isPanel(event.sender.id) ? transparentPanel.current() : null)
  ipcMain.handle('transparent:command', (event, command) => { if (transparentPanel?.isPanel(event.sender.id)) transparentPanel.command(command) })
  ipcMain.handle('display:isLargeSurface', () => isLargeSurface())
  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize()
  })
  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
    publishWindowState()
    publishLargeSurface()
    return mainWindow.isMaximized()
  })
  ipcMain.handle('window:close', () => {
    mainWindow?.close()
  })
  ipcMain.handle('window:isMaximized', () => Boolean(mainWindow?.isMaximized()))
  ipcMain.handle('asr:transcribeCloud', (_event, input) => transcribeCloud(input))
  ipcMain.handle('sessions:export', (_event, sessionData, format) => {
    if (!mainWindow) throw new Error('应用窗口尚未准备完成')
    return exportSession(mainWindow, sessionData, format)
  })
  ipcMain.handle('asr:realtimeOpen', (_event, input) => realtimeAsr.open(input))
  ipcMain.on('asr:realtimeSend', (_event, sessionId: string, data: ArrayBuffer) => realtimeAsr.sendAudio(sessionId, data))
  ipcMain.handle('asr:realtimePause', (_event, sessionId: string, paused: boolean) => realtimeAsr.setPaused(sessionId, paused))
  ipcMain.handle('asr:realtimeClose', (_event, sessionId: string) => realtimeAsr.close(sessionId))
  ipcMain.handle('localAsr:status', (_event, endpoint, device) => localAsr.status(endpoint, device))
  ipcMain.handle('localAsr:check', (_event, input) => localAsr.check(input))
  ipcMain.handle('localAsr:prepare', (_event, input) => localAsr.prepare(input))
  ipcMain.handle('localAsr:prewarm', (_event, input) => localAsr.prewarm(input))
  ipcMain.handle('localAsr:start', (_event, input) => localAsr.start(input))
  ipcMain.handle('localAsr:stop', () => localAsr.stop())
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: '#ffffff',
    title: 'SparkCue · 面试思路助手',
    icon: applicationIconPath(),
    frame: false,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(currentDirectory, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // The display-only overlay hides this window; audio and live generation
      // must keep their existing timing rather than background-tab throttling.
      backgroundThrottling: false
    }
  })

  compactWindow = new CompactWindowController(mainWindow)
  transparentPanel = new TransparentPanelController(mainWindow, path.join(currentDirectory, '../preload/index.cjs'), (window) => {
    if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}?surface=overlay`).catch(() => window.destroy())
    else void window.loadFile(path.join(currentDirectory, '../renderer/index.html'), { query: { surface: 'overlay' } }).catch(() => window.destroy())
  })
  mainWindow.on('closed', () => { transparentPanel?.dispose(); transparentPanel = null })
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
    publishWindowState()
  })
  mainWindow.on('maximize', () => {
    publishLargeSurface()
    publishWindowState()
  })
  mainWindow.on('unmaximize', () => {
    publishLargeSurface()
    publishWindowState()
  })
  mainWindow.on('enter-full-screen', publishLargeSurface)
  mainWindow.on('leave-full-screen', publishLargeSurface)
  // Some Windows display drivers do not consistently surface the native
  // fullscreen events. Resize is emitted for those transitions, so publish
  // the same small state update as a second signal.
  mainWindow.on('resize', publishLargeSurface)
  mainWindow.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.error('Preload failed:', preloadPath, error)
  })
  mainWindow.webContents.on('console-message', (_event, level, message) => {
    if (level >= 2) console.error('Renderer:', message)
  })
  mainWindow.setAlwaysOnTop(true, 'floating')
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://') && !url.startsWith('http://localhost')) event.preventDefault()
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(path.join(currentDirectory, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  try { captureProtection.setEnabled((await loadState()).settings.captureProtection) }
  catch (error) { console.error('Unable to read capture setting; using enabled default:', error) }
  captureProtection.start()
  await configureDisplayCapture()
  registerIpc()
  try {
    await ensurePromptWorkspace()
  } catch (error) {
    // The new Prompt workspace must never prevent the existing interview
    // workflow from opening. The prompts IPC will surface the same actionable
    // storage error when the user enters the future editor.
    console.error('Unable to initialize Prompt workspace:', error)
  }
  createWindow()
  void prewarmLocalAsrOnLaunch().catch((error) => console.error('Unable to schedule Local FunASR prewarm:', error))
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  transparentPanel?.dispose()
  unsubscribeCaptureSettings()
  unsubscribeSpeechLearning()
  unsubscribeSpeechEvents()
  captureProtection.dispose()
  void realtimeAsr.closeAll()
  void localAsr.stop()
})
import { startPromptDesign, promptDesignStatus, cancelPromptDesign, applyPromptDesign } from './services/promptDesign'
