import { _electron as electron } from 'playwright-core'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import WebSocket from 'ws'
import { tmpdir } from 'node:os'
import path from 'node:path'

// Real cached FunASR + real DeepSeek, driven only by recorded WAV audio.
// Web Audio supplies PCM to the normal application capture path. This is NOT
// physical-microphone, human-speaker accuracy, or population P95 acceptance.
const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const packaged = process.env.E2E_EXECUTABLE?.trim()
const executable = packaged || require('electron')
const sourceProfile = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR?.trim() || path.join(process.env.APPDATA || '', 'interview-copilot-mvp'))
const endpoint = process.env.SPARKCUE_ASR_RECOVERY_ENDPOINT || 'ws://127.0.0.1:10196'
const fixtureAudioPath = path.join(projectDir, 'work', 'phase10-tts-question.wav')
const audioPath = path.resolve(process.env.SPARKCUE_ASR_RECOVERY_AUDIO || fixtureAudioPath)
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-funasr-deepseek-pipeline-'))
const reportDir = path.join(projectDir, 'work', 'p0', 'phase-10')
const evidence = {
  passed: false, build: packaged ? 'win-unpacked' : 'source',
  startedAt: new Date().toISOString(), syntheticAudio: audioPath === fixtureAudioPath,
  audioSourceKind: audioPath === fixtureAudioPath ? 'synthetic-fixture' : 'unclassified-recording',
  physicalMicrophoneValidated: false, humanAccuracyValidated: false,
  latencyThresholdAccepted: false, manualQuestionSubmitted: false,
  audioSource: path.basename(audioPath), errors: [],
  stageTimings: {}, missingStages: [], orderingIssues: [], rendererErrors: []
}
let application
let sourceHashes
const protectedFiles = ['interview-state.json', 'provider-secrets.json', 'Local State']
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
  await mkdir(reportDir, { recursive: true })
  const backend = new URL(endpoint)
  assert(backend.protocol === 'ws:' && ['127.0.0.1', 'localhost', '[::1]'].includes(backend.hostname)
    && !backend.username && !backend.password && !backend.search, '本专项只允许无凭据的本机 FunASR 地址')
  evidence.backend = backend.toString()
  evidence.backendPreflight = await verifyLocalService()
  const audio = await readFile(audioPath)
  evidence.audioSha256 = createHash('sha256').update(audio).digest('hex')
  evidence.executableSha256 = createHash('sha256').update(await readFile(executable)).digest('hex')
  if (packaged) evidence.appAsarSha256 = createHash('sha256').update(await readFile(path.join(path.dirname(executable), 'resources', 'app.asar'))).digest('hex')
  sourceHashes = await profileHashes()
  for (const file of ['provider-secrets.json', 'Local State']) await copyFile(path.join(sourceProfile, file), path.join(profile, file))
  const source = JSON.parse(await readFile(path.join(sourceProfile, 'interview-state.json'), 'utf8'))
  const provider = source.providers.find((item) => item.id === 'deepseek')
  assert(provider, '缺少真实 DeepSeek 提供商配置；不可使用 Mock 替代')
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
      asr: { ...source.settings.asr, mode: 'local-funasr', localEndpoint: endpoint,
        localDevice: 'cpu', localAutoStart: false, audioRouting: 'headphones',
        transcribeCandidate: false, phoneVoiceprintEnabled: false } }
  }), 'utf8')
  application = await electron.launch({ executablePath: executable,
    args: packaged ? [`--user-data-dir=${profile}`] : [projectDir], cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile,
      INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }, timeout: 90_000 })
  const page = await application.firstWindow()
  page.on('pageerror', (error) => evidence.rendererErrors.push(error.message))
  await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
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
  evidence.audioPlayback = await page.evaluate(() => window.__sparkcuePipelineAudio.play())
  const deadline = Date.now() + 120_000
  let answerRecord
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => window.interviewApi.state.load())
    answerRecord = state.sessions.at(-1)?.answers.find((item) => item.answer?.trim())
    if (answerRecord) break
    await page.waitForTimeout(200)
  }
  const beforeEnd = await page.evaluate(() => window.interviewApi.state.load())
  evidence.transcripts = beforeEnd.sessions.at(-1)?.transcripts.map(({ speaker, kind, text }) => ({ speaker, kind, text })) ?? []
  assert(answerRecord, '真实音频问题未自动生成并持久化回答（120 秒），没有提交手动测试问题')
  assert(evidence.transcripts.some((item) => item.kind === 'final' && item.speaker === 'interviewer'), '真实 FunASR 未保存面试官最终转写')
  assert(answerRecord.promptTrace?.providerRequest?.providerId === 'deepseek', '未保存真实 DeepSeek 请求 Trace')
  assert(!/authorization|api[_-]?key|password|bearer\s+/iu.test(JSON.stringify(answerRecord.promptTrace)), '请求 Trace 包含敏感认证信息')
  const trace = answerRecord.promptTrace.runtimeLatency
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
  evidence.audioOnsetTimestampSource = 'renderer-estimate-from-server-vad-latency'
  evidence.requestToFirstTokenMs = trace.firstTokenAt - trace.llmRequestAt
  evidence.audioToFirstTokenMs = trace.firstTokenAt - trace.audioStartedAt
  evidence.requestId = trace.requestId
  assert(!evidence.missingStages.length && !evidence.orderingIssues.length, `时序字段未齐全或顺序异常：${JSON.stringify({ missing: evidence.missingStages, ordering: evidence.orderingIssues })}`)
  assert(trace.contextPreparedBeforeQuestionFinalized || trace.contextPreparationIssue?.trim(), '未预选资料且没有明确记录补齐原因')
  await page.getByRole('button', { name: '结束面试', exact: true }).click()
  const savedDeadline = Date.now() + 15_000
  let savedSession
  while (Date.now() < savedDeadline) {
    savedSession = (await page.evaluate(() => window.interviewApi.state.load())).sessions.at(-1)
    if (savedSession?.endedAt) break
    await page.waitForTimeout(200)
  }
  assert(savedSession?.endedAt && savedSession.answers.some((item) => item.promptTrace?.runtimeLatency?.requestId === trace.requestId), '结束面试后完整请求时序未保留')
  assert(!evidence.rendererErrors.length, '页面发生渲染错误')
  evidence.savedSessionId = savedSession.id
  evidence.passed = true
} catch (error) {
  evidence.errors.push(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  if (application) await application.close().catch(() => undefined)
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
  await writeFile(path.join(reportDir, `funasr-deepseek-pipeline-${packaged ? 'win-unpacked' : 'source'}.json`), JSON.stringify(evidence, null, 2), 'utf8')
  console.log(JSON.stringify(evidence, null, 2))
}
