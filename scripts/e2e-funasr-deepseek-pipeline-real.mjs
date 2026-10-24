import { _electron as electron } from 'playwright-core'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import WebSocket from 'ws'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { startFunAsrForwarder } from './lib/funasr-passthrough.mjs'
import { build } from 'esbuild'

// Real cached FunASR + real DeepSeek, driven only by recorded WAV audio.
// Web Audio supplies PCM to the normal application capture path. This is NOT
// physical-microphone, human-speaker accuracy, or population P95 acceptance.
const projectDir = path.resolve(import.meta.dirname, '..')
const intentCampaign = process.argv.includes('--intent-campaign')
const fastTrigger = process.argv.includes('--fast-trigger')
if (fastTrigger && !intentCampaign) throw new Error('快速触发对比仅用于意图验收隔离配置。')
if (intentCampaign && (!process.argv.includes('--real') || process.argv.some((arg) => ['--soak-60m', '--soak-smoke', '--late-final'].includes(arg)))) throw new Error('意图验收仅允许 --intent-campaign --real 单次实测。')
const ledger = path.resolve(projectDir, '../../outputs/0.5.15-意图与回答/evaluation-calls.jsonl')
let campaignApi
if (intentCampaign) {
  if (process.env.SPARKCUE_EVALUATION_LEDGER && path.resolve(process.env.SPARKCUE_EVALUATION_LEDGER) !== ledger) throw new Error('不能更换验收账本')
  const compiled = await build({ stdin: { contents: "export {createDefaultState} from './src/shared/defaults'; export {createPromptWorkspaceFromState} from './src/shared/promptWorkspace'; export {installNaturalAnswerScheme,NATURAL_SCHEME_ID} from './src/shared/prompts/naturalAnswerPrompts'; export {migratePromptConfiguration} from './src/shared/promptConfiguration'; export {evaluationBudgetStatus} from './src/main/services/evaluationBudget';", resolveDir: projectDir, loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node' })
  campaignApi = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
}
const require = createRequire(import.meta.url)
const packaged = process.env.E2E_EXECUTABLE?.trim()
const executable = packaged || require('electron')
const sourceProfile = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR?.trim() || path.join(process.env.APPDATA || '', 'interview-copilot-mvp'))
let endpoint = process.env.SPARKCUE_ASR_RECOVERY_ENDPOINT || 'ws://127.0.0.1:10196'
const fixtureAudioPath = path.join(projectDir, 'work', 'phase10-tts-question.wav')
const audioPath = path.resolve(process.env.SPARKCUE_ASR_RECOVERY_AUDIO || fixtureAudioPath)
const soak60m = process.argv.includes('--soak-60m')
const soakSmoke = process.argv.includes('--soak-smoke')
const lateFinal = process.argv.includes('--late-final')
if (soak60m && soakSmoke) throw new Error('长时验收与短程自检不能同时指定')
if (lateFinal && (soak60m || soakSmoke)) throw new Error('受控final延迟诊断不能混入正常长时或测速证据')
const soak = soak60m || soakSmoke
const roundCount = soak60m ? 12 : soakSmoke ? 2 : 1
const roundIntervalMs = soak60m ? 5 * 60_000 : 20_000
const requiredDurationMs = soak60m ? 60 * 60_000 : soakSmoke ? 30_000 : 0
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-funasr-deepseek-pipeline-'))
const reportDir = intentCampaign ? path.resolve(projectDir, '../../outputs/0.5.16-事实与语音', `audio-${new Date().toISOString().replace(/[:.]/gu, '-')}`) : path.join(projectDir, 'work', 'p0', 'phase-10')
const evidence = {
  passed: false, build: packaged ? 'win-unpacked' : 'source',
  startedAt: new Date().toISOString(), syntheticAudio: audioPath === fixtureAudioPath,
  audioSourceKind: audioPath === fixtureAudioPath ? 'synthetic-fixture' : 'unclassified-recording',
  physicalMicrophoneValidated: false, humanAccuracyValidated: false,
  latencyThresholdAccepted: false, manualQuestionSubmitted: false,
  audioSource: path.basename(audioPath), errors: [],
  stageTimings: {}, missingStages: [], orderingIssues: [], rendererErrors: []
}
if (soak) Object.assign(evidence, {
  executionKind: soak60m ? 'real-audio-model-60m-soak' : 'short-soak-script-check',
  requiredDurationMs, iterations: [], checks: 0, elapsedMs: 0, sixtyMinuteSoakCompleted: false
})
if (lateFinal) Object.assign(evidence, {
  executionKind: 'controlled-final-delivery-real-backend-diagnostic',
  finalAcceptance: false, controlledFinalDelayMs: 8_000,
  seededIsolatedBusinessFixtures: true
})
const evidenceFile = path.join(reportDir, `${lateFinal ? 'funasr-deepseek-late-final' : soak ? 'funasr-deepseek-soak' : 'funasr-deepseek-pipeline'}-${soakSmoke ? 'smoke-' : ''}${packaged ? 'win-unpacked' : 'source'}.json`)
async function saveProgress() {
  await writeFile(evidenceFile, JSON.stringify({ ...evidence, updatedAt: new Date().toISOString() }, null, 2), 'utf8')
}
let application
let delayedForwarder
let sourceHashes
const protectedFiles = ['interview-state.json', 'prompt-workspace.json', 'provider-secrets.json', 'Local State']
function assert(condition, message) { if (!condition) throw new Error(message) }
async function profileHashes() {
  return Promise.all(protectedFiles.map(async (file) => createHash('sha256').update(await readFile(path.join(sourceProfile, file))).digest('hex')))
}
async function verifyLocalService() {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(endpoint, 'binary', { handshakeTimeout: 8_000 })
    let settled = false
    const finish = (error, diagnostic) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.terminate()
      if (error) reject(error)
      else resolve(diagnostic)
    }
    const timer = setTimeout(() => finish(new Error('本机 FunASR 未就绪；请启动现有 CPU 服务。本测试不安装或下载组件。')), 8_000)
    socket.on('open', () => socket.send(JSON.stringify({ diagnostics: true })))
    socket.on('error', () => finish(new Error('无法连接现有本机 FunASR；请先启动 CPU 服务。本测试不自动安装组件。')))
    socket.on('close', () => finish(new Error('FunASR 预检在返回诊断前关闭')))
    socket.on('message', (data) => {
      try {
        const message = JSON.parse(data.toString())
        if (message.type === 'diagnostic' && typeof message.runtime_revision === 'string') {
          finish(undefined, { runtimeRevision: message.runtime_revision, runtimeDevice: message.runtime_device })
        }
      } catch { /* Non-diagnostic transport messages do not prove readiness. */ }
    })
  })
}
const stageKeys = ['audioStartedAt', 'asrPartialAt', 'asrStableAt', 'questionFinalizedAt', 'contextReadyAt', 'promptAssembledAt', 'llmRequestAt', 'firstTokenAt', 'fullResponseAt']
const orderedPairs = [
  ['audioStartedAt', 'asrPartialAt'], ['asrPartialAt', 'asrStableAt'],
  ['asrPartialAt', 'questionFinalizedAt'], ['audioStartedAt', 'contextReadyAt'],
  ['questionFinalizedAt', 'promptAssembledAt'], ['contextReadyAt', 'promptAssembledAt'],
  ['promptAssembledAt', 'llmRequestAt'], ['llmRequestAt', 'firstTokenAt'], ['firstTokenAt', 'fullResponseAt']
]

try {
  if (intentCampaign) {
    evidence.budgetBefore = await campaignApi.evaluationBudgetStatus(ledger)
    assert(evidence.budgetBefore.remaining >= 4, '真实调用余量不足，未发送')
  }
  await mkdir(reportDir, { recursive: true })
  const backend = new URL(endpoint)
  assert(backend.protocol === 'ws:' && ['127.0.0.1', 'localhost', '[::1]'].includes(backend.hostname)
    && !backend.username && !backend.password && !backend.search, '本专项只允许无凭据的本机 FunASR 地址')
  evidence.backend = backend.toString()
  evidence.backendPreflight = await verifyLocalService()
  if (lateFinal) {
    delayedForwarder = await startFunAsrForwarder({ backend: endpoint, port: 0, finalDelayMs: 8_000 })
    endpoint = delayedForwarder.endpoint
    evidence.controlledDeliveryEndpoint = endpoint
  }
  const audio = await readFile(audioPath)
  evidence.audioSha256 = createHash('sha256').update(audio).digest('hex')
  evidence.executableSha256 = createHash('sha256').update(await readFile(executable)).digest('hex')
  if (packaged) evidence.appAsarSha256 = createHash('sha256').update(await readFile(path.join(path.dirname(executable), 'resources', 'app.asar'))).digest('hex')
  sourceHashes = await profileHashes()
  for (const file of ['provider-secrets.json', 'Local State', 'prompt-workspace.json']) await copyFile(path.join(sourceProfile, file), path.join(profile, file))
  const source = JSON.parse(await readFile(path.join(sourceProfile, 'interview-state.json'), 'utf8'))
  const provider = source.providers.find((item) => item.id === 'deepseek')
  assert(provider, '缺少真实 DeepSeek 提供商配置；不可使用 Mock 替代')
  if (intentCampaign) {
    assert(provider.enabled && /flash/iu.test(provider.model) && !/pro/iu.test(provider.model), '意图验收只使用已配置快速模型')
    assert(new URL(provider.endpoint).origin === 'https://api.deepseek.com', '本轮只允许已指定官方端点')
    const isolated = campaignApi.createDefaultState()
    isolated.providers = [provider]
    const model = { providerId: provider.id, model: provider.model, temperature: provider.temperature, maxOutputTokens: provider.maxOutputTokens }
    let workspace = campaignApi.installNaturalAnswerScheme(campaignApi.createPromptWorkspaceFromState(isolated), model, model)
    workspace.currentSchemeId = campaignApi.NATURAL_SCHEME_ID
    workspace = campaignApi.migratePromptConfiguration(workspace).workspace
    await writeFile(path.join(profile, 'prompt-workspace.json'), JSON.stringify(workspace))
  }
  evidence.model = provider.model
  const now = Date.now()
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({
    documents: [
      { id: 'pipeline-cv', rootId: 'pipeline-cv', version: 1, shortId: 'CV-PIPELINE', contentHash: 'pipeline-cv-hash', name: '联动测试简历.md', type: 'resume', createdAt: now - 2000,
        content: '项目经历\n我担任智能客服产品负责人，访谈 26 位客服，梳理 42 个高频意图，推动自动解决率从 50% 提升到 78%。' },
      { id: 'pipeline-jd', rootId: 'pipeline-jd', version: 1, shortId: 'JD-PIPELINE', contentHash: 'pipeline-jd-hash', name: '联动测试JD.md', type: 'job-description', createdAt: now - 1000,
        content: '公司：验收科技\n岗位：AI 产品经理\n职责：用户研究、智能产品设计和跨团队交付。', metadata: { jobDescription: { companyName: '验收科技', jobTitle: 'AI 产品经理' } } }
    ], importFeedback: [], sessions: [], providers: [provider],
    settings: { ...source.settings, activeProviderId: 'deepseek', compactMode: false,
      ...(intentCampaign ? { modelBindings: { answer: { providerId: provider.id, modelId: provider.model }, preparation: { providerId: provider.id, modelId: provider.model } } } : {}),
      ...(fastTrigger ? { triggerMode: 'fast' } : {}),
      asr: { ...source.settings.asr, mode: 'local-funasr', localEndpoint: endpoint,
        localDevice: process.env.SPARKCUE_TEST_ASR_DEVICE === 'gpu' ? 'gpu' : 'cpu', localAutoStart: false, audioRouting: 'headphones',
        transcribeCandidate: false, phoneVoiceprintEnabled: false } }
  }), 'utf8')
  application = await electron.launch({ executablePath: executable,
    args: packaged ? [`--user-data-dir=${profile}`] : [projectDir], cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile,
      ...(intentCampaign ? { SPARKCUE_EVALUATION_LEDGER: ledger } : {}),
      INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }, timeout: 90_000 })
  const page = await application.firstWindow()
  evidence.triggerMode = fastTrigger ? 'fast' : source.settings.triggerMode
  evidence.turnMergeGapMs = source.settings.turnMergeGapMs
  page.on('pageerror', (error) => evidence.rendererErrors.push(error.message))
  page.on('crash', () => evidence.rendererErrors.push('renderer-crash'))
  await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
  if (intentCampaign) await page.evaluate(() => {
    window.pipelineRequests = {}
    window.interviewApi.llm.onChunk((chunk) => {
      const row = window.pipelineRequests[chunk.requestId] ??= { requestId: chunk.requestId, text: '', receivedAt: Date.now() }
      if (chunk.text) row.text += chunk.text
      if (chunk.runtimeLatency) row.timing = { ...row.timing, ...chunk.runtimeLatency }
      if (chunk.done) { row.done = true; row.error = chunk.error }
    })
  })
  assert(await page.evaluate(() => window.interviewApi.secrets.has('deepseek')), '隔离目录中的 DeepSeek 密钥无法解密')
  const selectedProvider = await page.evaluate(async () => {
    const workspace = await window.interviewApi.prompts.load()
    const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)
    return workspace.versions.find((item) => item.id === scheme?.activeVersionId)?.snapshot.model.providerId
  })
  assert(selectedProvider === 'deepseek', '已发布方案并非 DeepSeek，禁止静默替换模型')
  await page.evaluate(async (base64) => {
    const context = new AudioContext({ sampleRate: 16000 })
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
    const buffer = await context.decodeAudioData(bytes.buffer)
    const destination = context.createMediaStreamDestination()
    navigator.mediaDevices.getDisplayMedia = async () => destination.stream
    Object.defineProperty(window, '__sparkcuePipelineAudio', { value: {
      async play() {
        await context.resume()
        const source = context.createBufferSource()
        source.buffer = buffer
        source.connect(destination)
        const startedAt = Date.now()
        source.start()
        return { startedAt, durationMs: buffer.duration * 1000 }
      }
    } })
  }, audio.toString('base64'))
  await page.getByPlaceholder('例如：产品经理').fill('AI 产品经理')
  await page.getByLabel('主简历编号').fill('CV-PIPELINE')
  await page.getByLabel('JD 编号').fill('JD-PIPELINE')
  await page.getByRole('button', { name: '识别并校验资料' }).click()
  await page.getByText('资料已准备就绪', { exact: true }).waitFor({ timeout: 10_000 })
  await page.getByRole('button', { name: '开始面试', exact: true }).click()
  await page.getByText('FunASR：已连接', { exact: true }).waitFor({ timeout: 30_000 })
  const runningStarted = Date.now()
  if (soak) evidence.runningStartedAt = new Date(runningStarted).toISOString()
  async function waitUntil(target) {
    while (Date.now() < target) {
      await page.waitForTimeout(Math.max(1, Math.min(60_000, target - Date.now())))
      assert(!page.isClosed() && await page.getByRole('button', { name: '结束面试', exact: true }).isVisible(), '真实长时会话丢失运行状态')
      assert(!evidence.rendererErrors.length, '真实长时会话发生渲染错误')
      await page.getByText('FunASR：已连接', { exact: true }).waitFor({ timeout: 30_000 })
      if (soak) {
        evidence.elapsedMs = Date.now() - runningStarted
        evidence.checks += 1
        await saveProgress()
      }
    }
  }
  if (soak) await saveProgress()
  for (let roundIndex = 0; roundIndex < roundCount; roundIndex += 1) {
  await waitUntil(runningStarted + roundIndex * roundIntervalMs)
  const priorSession = (await page.evaluate(() => window.interviewApi.state.load())).sessions.at(-1)
  const priorAnswerCount = priorSession?.answers.length ?? 0
  const priorTranscriptCount = priorSession?.transcripts.length ?? 0
  evidence.audioPlayback = await page.evaluate(() => window.__sparkcuePipelineAudio.play())
  const deadline = Date.now() + 120_000
  let answerRecord
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => window.interviewApi.state.load())
    if (lateFinal && !evidence.provisionalVisibleAt) {
      const visible = await page.locator('.answer-panel .answer-text').textContent().catch(() => '')
      if (visible?.trim() && !delayedForwarder.delayedFinals.some((item) => item.deliveredAt)) {
        evidence.provisionalVisibleAt = Date.now()
        evidence.provisionalVisibleBeforeFinal = true
        evidence.provisionalSavedBeforeFinal = (state.sessions.at(-1)?.answers.length ?? 0) > priorAnswerCount
      }
    }
    answerRecord = state.sessions.at(-1)?.answers.slice(priorAnswerCount).find((item) => item.answer?.trim())
    if (answerRecord) break
    await page.waitForTimeout(200)
  }
  if (lateFinal) {
    assert(evidence.provisionalVisibleBeforeFinal, '晚到final之前未显示实时建议，不能以阻塞早期生成来掩盖重复保存问题')
    assert(evidence.provisionalSavedBeforeFinal === false, '临时建议在真实校正文到达前已被当成最终答案保存')
    const finalDeadline = Date.now() + 30_000
    let finalSaved = false
    while (Date.now() < finalDeadline) {
      const saved = (await page.evaluate(() => window.interviewApi.state.load())).sessions.at(-1)
      const delivered = delayedForwarder.delayedFinals.some((item) => item.deliveredAt)
      finalSaved = delivered && saved?.transcripts.slice(priorTranscriptCount).some((item) => item.kind === 'final' && item.speaker === 'interviewer')
      if (finalSaved) break
      await page.waitForTimeout(100)
    }
    evidence.controlledFinalDeliveries = delayedForwarder.delayedFinals
    assert(finalSaved, '真实ASR final受控晚到后未保存最终转写，不能仅以临时文字完成诊断')
    // Allow the normal merge window and any correction-triggered generation
    // to settle before checking for duplicate records or missing timing.
    await page.waitForTimeout(2_500)
    await page.locator('.answer-panel .status-strip .spin').waitFor({ state: 'hidden', timeout: 120_000 })
  }
  const beforeEnd = await page.evaluate(() => window.interviewApi.state.load())
  if (lateFinal) {
    const newAnswers = beforeEnd.sessions.at(-1)?.answers.slice(priorAnswerCount) ?? []
    evidence.savedAnswerCount = newAnswers.length
    evidence.savedAnswerDiagnostics = newAnswers.map((item) => ({
      question: item.question, requestId: item.promptTrace?.runtimeLatency?.requestId,
      stageTimings: Object.fromEntries(stageKeys.map((key) => [key, item.promptTrace?.runtimeLatency?.[key] ?? null]))
    }))
    answerRecord = newAnswers.find((item) => item.id === answerRecord?.id) ?? answerRecord
  }
  evidence.transcripts = beforeEnd.sessions.at(-1)?.transcripts.slice(priorTranscriptCount).map(({ speaker, kind, text }) => ({ speaker, kind, text })) ?? []
  assert((beforeEnd.sessions.at(-1)?.answers.length ?? 0) === priorAnswerCount + 1, '同一段真实音频发生重复回答或意外保存')
  assert(answerRecord, '真实音频问题未自动生成并持久化回答（120 秒），没有提交手动测试问题')
  assert(evidence.transcripts.some((item) => item.kind === 'final' && item.speaker === 'interviewer'), '真实 FunASR 未保存面试官最终转写')
  assert(answerRecord.promptTrace?.providerRequest?.providerId === 'deepseek', '未保存真实 DeepSeek 请求 Trace')
  assert(!/authorization|api[_-]?key|password|bearer\s+/iu.test(JSON.stringify(answerRecord.promptTrace)), '请求 Trace 包含敏感认证信息')
  const trace = answerRecord.promptTrace.runtimeLatency
  if (intentCampaign) {
    evidence.answer = answerRecord.answer
    evidence.promptTrace = answerRecord.promptTrace
    evidence.speechEndEstimateAt = trace?.audioEndedAt ?? null
    evidence.speechEndSource = trace?.audioEndSource ?? null
    evidence.firstBodyVisibleAt = trace?.firstBodyVisibleAt ?? null
    evidence.estimatedEndToVisibleMs = trace?.audioEndedAt && trace?.firstBodyVisibleAt ? trace.firstBodyVisibleAt - trace.audioEndedAt : null
    evidence.requestToVisibleMs = trace?.firstBodyVisibleAt ? trace.firstBodyVisibleAt - trace.llmRequestAt : null
    evidence.maxBodyChunkGapMs = trace?.maxBodyChunkGapMs ?? null
    evidence.measurementCaveat = '浏览器捕获帧/VAD估计语音结束；未校准物理设备缓冲。合成WAV不能证明真人语音1秒目标。'
    evidence.allRequests = await page.evaluate(() => Object.values(window.pipelineRequests))
    evidence.metricScope = 'final-corrected-answer; inspect allRequests separately for earlier provisional/outline text and relevance'
  }
  assert(trace?.status === 'completed' && trace.asrMode === 'local-funasr', '缺少完成的本地音频请求时序')
  evidence.stageTimings = Object.fromEntries(stageKeys.map((key) => [key, trace[key] ?? null]))
  evidence.missingStages = stageKeys.filter((key) => !Number.isFinite(trace[key]) || trace[key] <= 0)
  evidence.orderingIssues = orderedPairs.filter(([earlier, later]) => Number.isFinite(trace[earlier]) && Number.isFinite(trace[later]) && trace[later] < trace[earlier]).map(([earlier, later]) => `${later} 早于 ${earlier}`)
  evidence.contextPreparationIssue = trace.contextPreparationIssue ?? null
  evidence.contextPreparedBeforeQuestionFinalized = trace.contextPreparedBeforeQuestionFinalized
  evidence.question = answerRecord.question
  assert(/项目|负责|解决/u.test(answerRecord.question), '自动生成回答未对应播放的项目介绍音频')
  const normalizeQuestion = (text) => text.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
  const finalQuestion = evidence.transcripts.filter((item) => item.kind === 'final' && item.speaker === 'interviewer').map((item) => item.text).join('')
  evidence.finalQuestionMatches = normalizeQuestion(answerRecord.question) === normalizeQuestion(finalQuestion)
  assert(evidence.finalQuestionMatches, '正式问题与ASR最终校正文不一致，可能拼入了过期临时文字；时序齐全不代表内容验收通过')
  evidence.answerLength = answerRecord.answer.length
  evidence.audioToFirstPartialMs = trace.asrPartialAt - trace.audioStartedAt
  evidence.audioOnsetTimestampSource = intentCampaign ? 'capture-pcm-sample-map' : 'renderer-estimate-from-server-vad-latency'
  evidence.requestToFirstTokenMs = trace.firstTokenAt - trace.llmRequestAt
  evidence.audioToFirstTokenMs = trace.firstTokenAt - trace.audioStartedAt
  evidence.requestId = trace.requestId
  assert(!evidence.missingStages.length && !evidence.orderingIssues.length, `时序字段未齐全或顺序异常：${JSON.stringify({ missing: evidence.missingStages, ordering: evidence.orderingIssues })}`)
  assert(trace.contextPreparedBeforeQuestionFinalized || trace.contextPreparationIssue?.trim(), '未预选资料且没有明确记录补齐原因')
  if (soak) {
    evidence.iterations.push({
      round: roundIndex + 1, audioPlayback: evidence.audioPlayback, question: evidence.question,
      finalQuestionMatches: evidence.finalQuestionMatches, transcripts: evidence.transcripts,
      requestId: trace.requestId, answerLength: evidence.answerLength, stageTimings: evidence.stageTimings,
      missingStages: evidence.missingStages, orderingIssues: evidence.orderingIssues,
      contextPreparedBeforeQuestionFinalized: evidence.contextPreparedBeforeQuestionFinalized,
      contextPreparationIssue: evidence.contextPreparationIssue,
      audioToFirstPartialMs: evidence.audioToFirstPartialMs, requestToFirstTokenMs: evidence.requestToFirstTokenMs,
      audioToFirstTokenMs: evidence.audioToFirstTokenMs, completedAt: new Date().toISOString()
    })
    evidence.elapsedMs = Date.now() - runningStarted
    await saveProgress()
    console.log(`Real audio/model round ${roundIndex + 1}/${roundCount} passed (${evidence.elapsedMs}ms)`)
  }
  }
  await waitUntil(runningStarted + requiredDurationMs)
  await page.getByRole('button', { name: '结束面试', exact: true }).click()
  const savedDeadline = Date.now() + 15_000
  let savedSession
  while (Date.now() < savedDeadline) {
    savedSession = (await page.evaluate(() => window.interviewApi.state.load())).sessions.at(-1)
    if (savedSession?.endedAt) break
    await page.waitForTimeout(200)
  }
  assert(savedSession?.endedAt && savedSession.answers.some((item) => item.promptTrace?.runtimeLatency?.requestId === evidence.requestId), '结束面试后完整请求时序未保留')
  if (soak) {
    const savedIds = savedSession.answers.map((item) => item.promptTrace?.runtimeLatency?.requestId)
    assert(savedSession.answers.length === roundCount && new Set(savedIds).size === roundCount
      && evidence.iterations.every((item) => savedIds.includes(item.requestId)), '长时会话漏存、重复保存或请求时序丢失')
    evidence.elapsedMs = Date.now() - runningStarted
    assert(evidence.elapsedMs >= requiredDurationMs, '长时运行未达到规定时长')
    evidence.sixtyMinuteSoakCompleted = soak60m && evidence.elapsedMs >= 60 * 60_000
    evidence.savedAnswerCount = savedSession.answers.length
    evidence.savedTranscriptCount = savedSession.transcripts.length
  }
  assert(!evidence.rendererErrors.length, '页面发生渲染错误')
  evidence.savedSessionId = savedSession.id
  evidence.passed = true
} catch (error) {
  evidence.errors.push(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  if (application) await application.close().catch(() => undefined)
  if (intentCampaign) evidence.budgetAfter = await campaignApi.evaluationBudgetStatus(ledger)
  if (delayedForwarder) {
    evidence.controlledFinalDeliveries = delayedForwarder.delayedFinals
    await delayedForwarder.close()
  }
  await rm(profile, { recursive: true, force: true })
  if (sourceHashes) {
    try {
      evidence.sourceProfileUnmodified = JSON.stringify(sourceHashes) === JSON.stringify(await profileHashes())
      if (!evidence.sourceProfileUnmodified) throw new Error('原配置文件在测试期间发生变化，不能证明原目录未改变；本次验收无效')
    } catch (error) {
      evidence.passed = false
      evidence.errors.push(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    }
  }
  await mkdir(reportDir, { recursive: true })
  evidence.finishedAt = new Date().toISOString()
  await writeFile(evidenceFile, JSON.stringify(evidence, null, 2), 'utf8')
  console.log(JSON.stringify(evidence, null, 2))
}
