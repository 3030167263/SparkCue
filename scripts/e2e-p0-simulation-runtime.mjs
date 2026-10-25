import { captureDesktop } from './lib/capture-desktop.mjs'
import { _electron as electron } from 'playwright-core'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { WebSocketServer } from 'ws'
import { checkPendingVoiceCancellation, checkLongAnswerScroll } from './answer-workbench-checks.mjs'
import { checkAnswerFullscreen, captureAnswerWindow } from './answer-fullscreen-check.mjs'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-simulation-runtime-e2e-'))
const realProvider = process.env.SPARKCUE_REAL_PROVIDER === 'deepseek' || process.argv.includes('--real-deepseek')
const sourceProfile = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR?.trim() || path.join(process.env.APPDATA || '', 'interview-copilot-mvp'))
const artifactDir = process.env.SPARKCUE_E2E_ARTIFACT_DIR?.trim() ? path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR) : path.join(projectDir, 'work', 'p0', 'phase-8')
let application
const voiceTimeoutTest = process.argv.includes('--voice-timeout')
const answerTimingTest = process.argv.includes('--answer-timing')
const draftRecoveryTest = process.argv.includes('--draft-recovery')
const uiChecks = process.argv.includes('--ui-checks')
const errorRecoveryTest = process.argv.includes('--error-recovery')
let errorRecoveryEvidence
const uiEvidence = []
let fullscreenEvidence
const voiceStartCancelTest = process.argv.includes('--voice-start-cancel')
let voiceStartEvidence
if (draftRecoveryTest && process.env.E2E_EXECUTABLE?.trim()) throw new Error('草稿专项目前只验证当前源码，不使用旧展开版。')
const diagnosticTest = process.argv.includes('--diagnostic')
const checkpoint = (message) => { if (diagnosticTest) process.stderr.write(`[simulation checkpoint] ${message}\n`) }
if ((answerTimingTest || draftRecoveryTest || errorRecoveryTest) && realProvider) throw new Error('专项只使用受控本地识别与 Mock，不调用云端模型。')
const voiceFlushTest = process.argv.includes('--voice-flush') || voiceTimeoutTest || answerTimingTest || voiceStartCancelTest
const answerTimingEvidence = []
let answerPauseChecked = false
const voiceServer = voiceFlushTest ? new WebSocketServer({ host: '127.0.0.1', port: 0 }) : undefined
if (voiceServer) await new Promise((resolve) => voiceServer.once('listening', resolve))
let voiceAnswer = ''
voiceServer?.on('connection', (socket) => socket.on('message', (data, binary) => {
  if (binary) return
  const payload = JSON.parse(data.toString())
  if (payload.mode) {
    socket.send(JSON.stringify({ text: voiceAnswer, mode: '2pass-offline', is_final: true }))
    socket.send(JSON.stringify({ text: '尚未完成的临时文字', mode: '2pass-online' }))
  } else if (payload.is_speaking === false && !voiceTimeoutTest) setTimeout(() => {
    if (socket.readyState === 1) socket.send(JSON.stringify({ text: '这是停止录音后返回的最后一句。', mode: '2pass-offline', is_final: true }))
  }, answerTimingTest ? 750 : 300)
}))

function assert(condition, message) { if (!condition) throw new Error(message) }
async function protectedProfileHashes() {
  const entries = await Promise.all(['interview-state.json', 'prompt-workspace.json', 'provider-secrets.json', 'Local State'].map(async (name) => {
    try { return [name, createHash('sha256').update(await readFile(path.join(sourceProfile, name))).digest('hex').toUpperCase()] }
    catch (error) { if (error.code === 'ENOENT') return [name, null]; throw error }
  }))
  return Object.fromEntries(entries)
}
let originalProfileHashes
async function fixture(name) { return readFile(path.join(projectDir, 'docs', 'p0', 'fixtures', name), 'utf8') }
async function launch() {
  return electron.launch({
    executablePath: executable,
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${profile}`] : [projectDir],
    cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    timeout: 45_000
  })
}
async function openProjects(page) {
  await page.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
}
async function createProject(page) {
  await page.locator('.projects-page .primary-button, .project-list-panel .icon-button').first().click()
  const wizard = page.getByTestId('project-wizard')
  await wizard.locator('.project-form-grid input').nth(0).fill('星云智研')
  await wizard.locator('.project-form-grid input').nth(1).fill('AI 产品经理')
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-form-grid input').nth(0).fill('专业二面')
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'CV-P0' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'JD-P0' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'MAT-P0' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.getByText('必需资料齐全且可读').waitFor()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.getByRole('button', { name: '确认创建项目' }).click()
  await wizard.waitFor({ state: 'detached' })
}
async function answerCurrent(page, text) {
  checkpoint('answer entered')
  const runtime = page.getByTestId('simulation-runtime')
  const before = await page.evaluate(async () => {
    const session = (await window.interviewApi.state.load()).simulationSessions[0]
    const run = session.questionRuns[session.currentQuestionIndex]
    return { count: run.answerTurns.length, questionId: run.questionId }
  })
  await runtime.getByRole('button', { name: '开始回答' }).click()
  if (voiceStartCancelTest && !voiceStartEvidence) voiceStartEvidence = await checkPendingVoiceCancellation(page, runtime, '模拟面试')
  let pausedMs = 0
  if (answerTimingTest && !answerPauseChecked) {
    await runtime.getByRole('button', { name: '暂停' }).click()
    await runtime.locator('h2').filter({ hasText: '模拟已暂停' }).waitFor()
    const paused = await page.evaluate(async () => (await window.interviewApi.state.load()).simulationSessions[0])
    assert(paused.answerTiming?.runningSince === undefined, '暂停后回答时钟仍在运行')
    await page.waitForTimeout(800)
    await runtime.getByRole('button', { name: '继续模拟' }).click()
    const resumed = await page.evaluate(async () => (await window.interviewApi.state.load()).simulationSessions[0])
    pausedMs = resumed.answerTiming.runningSince - paused.updatedAt
    assert(pausedMs >= 750 && resumed.answerTiming.elapsedMs === paused.answerTiming.elapsedMs, '恢复时把暂停时间计入了作答')
    answerPauseChecked = true
  }
  if (voiceFlushTest) {
    voiceAnswer = text
    await page.evaluate(() => {
      // Deterministic stop/submit regression, not an ASR quality substitute.
      navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream
    })
    await runtime.getByRole('button', { name: '语音', exact: true }).click()
    await runtime.getByRole('button', { name: '开始录音', exact: true }).click()
    checkpoint('voice capture started')
    await page.waitForFunction(() => document.querySelector('.simulation-runtime-answer-card textarea')?.value.includes('尚未完成的临时文字'))
  } else await runtime.locator('.simulation-runtime-answer-card textarea').fill(text)
  if (uiChecks) {
    if (!fullscreenEvidence) fullscreenEvidence = await checkAnswerFullscreen(application,page,runtime,'提交并判断覆盖')
    for (const [width, height, zoom] of [[1366,768,1],[1920,1080,1],[1366,768,1.25],[1366,768,1.5]]) {
      await application.evaluate(({ BrowserWindow }, { width, height, zoom }) => {
        const window = BrowserWindow.getAllWindows()[0]
        window.webContents.setZoomFactor(zoom); window.setContentSize(width, height)
      }, { width, height, zoom })
      await page.waitForTimeout(200)
      const geometry = await runtime.getByRole('button', { name: '提交并判断覆盖' }).evaluate((button) => {
        const rect = button.getBoundingClientRect()
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        const ancestors = []; let parent = button.parentElement
        while (parent && ancestors.length < 8) { ancestors.push({ name: parent.className, rect: parent.getBoundingClientRect().toJSON(), height: parent.clientHeight, overflow: getComputedStyle(parent).overflowY }); parent = parent.parentElement }
        const scroll = button.closest('section').querySelector('.answer-card-scroll')
        const chrome = ['.project-detail-header','.project-section-tabs','.preparation-page-guide','.simulation-runtime-header','.simulation-runtime-actions'].map((selector) => { const element = document.querySelector(selector); const style = getComputedStyle(element); return { selector, height: element.clientHeight, minHeight: style.minHeight, margin: style.margin, padding: style.padding, gap: style.gap } })
        return { visible: rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth && (hit === button || button.contains(hit)), inputHeight: scroll.clientHeight, rect: rect.toJSON(), width: innerWidth, height: innerHeight, rootOverflow: document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth, ancestors, chrome }
      })
      if (!geometry.visible || geometry.inputHeight < 50 || geometry.rootOverflow) await captureAnswerWindow(application, path.join(artifactDir, 'answer-layout-failure.png'))
      assert(geometry.visible && geometry.inputHeight >= 50 && !geometry.rootOverflow, `提交操作不可达：${JSON.stringify({ width, height, zoom, geometry })}`)
      const scrolling = await checkLongAnswerScroll(runtime)
      uiEvidence.push({ width, height, zoom, input: voiceFlushTest ? 'controlled-voice' : 'keyboard', ...geometry, ...scrolling })
      if (uiEvidence.length <= 4) await captureAnswerWindow(application, path.join(artifactDir, `answer-fixed-${width}-${zoom}.png`))
    }
    await application.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.webContents.setZoomFactor(1); window.setContentSize(1366,768) })
    await runtime.locator('textarea').press('Control+Enter')
  } else await runtime.getByRole('button', { name: '提交并判断覆盖' }).click()
  checkpoint('answer submit clicked')
  if (voiceTimeoutTest) {
    await runtime.getByRole('alert').filter({ hasText: '回答文字需要你核对' }).waitFor()
    assert(await runtime.getByRole('button', { name: '提交并判断覆盖' }).isDisabled(), '收尾超时后仍允许未经核对提交')
    const beforeReview = await page.evaluate(async (before) => {
      const session = (await window.interviewApi.state.load()).simulationSessions[0]
      return session.questionRuns.find((run) => run.questionId === before.questionId).answerTurns.length
    }, before)
    assert(beforeReview === before.count, '收尾超时被静默保存为模拟回答')
    assert((await runtime.locator('.simulation-runtime-answer-card textarea').inputValue()).includes('尚未完成的临时文字'), '临时文字未保留供人工核对')
    await runtime.locator('.simulation-runtime-answer-card textarea').fill(text)
    assert(await runtime.getByRole('button', { name: '提交并判断覆盖' }).isDisabled(), '修改文字误代替了明确确认')
    await runtime.getByRole('button', { name: '已核对文字，允许提交' }).click()
    await runtime.getByRole('button', { name: '提交并判断覆盖' }).click()
  }
  const saveDeadline = Date.now() + 15_000
  let savedTurn
  while (Date.now() < saveDeadline) {
    savedTurn = await page.evaluate(async (before) => {
      const session = (await window.interviewApi.state.load()).simulationSessions[0]
      const run = session.questionRuns.find((run) => run.questionId === before.questionId)
      return run && run.answerTurns.length > before.count ? run.answerTurns.at(-1) : undefined
    }, before)
    if (savedTurn) break
    await page.waitForTimeout(100)
  }
  assert(savedTurn, '回答未在15秒内保存')
  if (answerTimingTest) {
    const clock = savedTurn.timing
    assert(clock?.source === 'active-answer-clock', '没有持久化回答计时来源')
    const finalWaitMs = savedTurn.completedAt - clock.stoppedAt
    assert(finalWaitMs >= 650, '受控停止录音后转写等待未被独立记录')
    assert(savedTurn.durationMs <= clock.stoppedAt - savedTurn.startedAt - pausedMs, '回答时长包含暂停或转写收尾等待')
    answerTimingEvidence.push({ turnId: savedTurn.id, durationMs: savedTurn.durationMs, pausedMs, finalWaitMs, clock })
  }
  if (voiceTimeoutTest) {
    assert(savedTurn.actualAnswer === text && savedTurn.inputMode === 'manual', '模拟没有按手动来源保存核对后的文字')
  } else if (voiceFlushTest) {
    assert(savedTurn.actualAnswer.endsWith('这是停止录音后返回的最后一句。'), `模拟提交漏掉停止录音期间返回的最终文字：${savedTurn.actualAnswer}`)
  }
  return savedTurn.id
}
async function waitForEvaluation(page, turnId) {
  const deadline = Date.now() + 90_000
  let lastState = 'UNKNOWN'
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const session = state.simulationSessions[0]
    lastState = session?.state ?? 'MISSING'
    if (session?.state === 'ERROR') throw new Error(`真实模拟评估失败：${session.error?.message ?? '未知错误'}`)
    if (session && session.state !== 'EVALUATING' && session.questionRuns.some((run) => run.modelCandidates.some((candidate) => candidate.answerTurnId === turnId))) return session
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`等待真实模型评估超时：回答 ${turnId}，最后状态 ${lastState}`)
}

try {
  originalProfileHashes = realProvider ? await protectedProfileHashes() : undefined
  await mkdir(artifactDir, { recursive: true })
  const resume = await fixture('resume.md')
  const jd = await fixture('job-description.md')
  const material = await fixture('project-material.md')
  let modelState = {}
  if (realProvider) {
    for (const file of ['provider-secrets.json', 'Local State']) await copyFile(path.join(sourceProfile, file), path.join(profile, file))
    const source = JSON.parse(await readFile(path.join(sourceProfile, 'interview-state.json'), 'utf8'))
    const provider = source.providers.find((item) => item.id === 'deepseek')
    assert(provider, '缺少 DeepSeek 模型配置')
    modelState = { providers: [provider], settings: { ...source.settings, uiTheme: 'clear', activeProviderId: 'deepseek', asr: { ...source.settings.asr, mode: 'demo' } } }
  }
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({
    settings: { uiTheme: 'clear' },
    documents: [
      { id: 'resume-p0', rootId: 'resume-p0', version: 1, shortId: 'CV-P0', contentHash: 'resume-p0-hash', name: '林晓验收简历.md', type: 'resume', content: resume, createdAt: 1_800_000_000_000 },
      { id: 'jd-p0', rootId: 'jd-p0', version: 1, shortId: 'JD-P0', contentHash: 'jd-p0-hash', name: 'AI 产品经理 JD.md', type: 'job-description', content: jd, createdAt: 1_800_000_001_000, metadata: { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: jd } } },
      { id: 'material-p0', rootId: 'material-p0', version: 1, shortId: 'MAT-P0', contentHash: 'material-p0-hash', name: '客户服务智能体项目.md', type: 'project', content: material, createdAt: 1_800_000_002_000 }
    ], importFeedback: [], sessions: [], ...modelState,
    ...(voiceServer ? { settings: { ...modelState.settings, uiTheme: 'clear', asr: { ...modelState.settings?.asr, mode: 'local-funasr', localEndpoint: `ws://127.0.0.1:${voiceServer.address().port}`, localAutoStart: false } } } : {})
  }, null, 2), 'utf8')

  application = await launch()
  checkpoint('Electron launched')
  let page = await application.firstWindow()
  if (realProvider) assert(await page.evaluate(() => window.interviewApi.secrets.has('deepseek')), '隔离目录中的 DeepSeek 密钥无法解密')
  page.on('pageerror', (error) => console.error('[renderer error]', error.message))
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1366, 768))
  await openProjects(page)
  await createProject(page)
  checkpoint('project created')

  await page.locator('.project-section-tabs button').filter({ hasText: '能力卡片' }).click()
  const cards = page.getByTestId('capability-cards-workbench')
  await cards.getByRole('button', { name: '扫描并生成候选卡片' }).click()
  await cards.getByText(/张候选卡片/).waitFor({ timeout: 15_000 })
  await cards.getByRole('button', { name: '确认这张卡片' }).click()
  await cards.getByText('已保存用户确认内容', { exact: false }).waitFor()
  await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
  await page.getByTestId('job-capability-matrix').getByRole('button', { name: '生成岗位匹配矩阵' }).click()
  await page.getByTestId('job-capability-matrix').getByText(/明确要求 5 项、职责推断 4 项/).waitFor()

  await page.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()
  const setup = page.getByTestId('simulation-plan-setup')
  await setup.getByRole('button', { name: '10 分钟' }).click()
  const directionChecks = setup.locator('.simulation-direction-list input[type="checkbox"]')
  for (let index = 1; index < await directionChecks.count(); index += 1) await directionChecks.nth(index).uncheck()
  await setup.locator('.simulation-setup-footer > button').click()
  const preview = page.getByTestId('simulation-plan-preview')
  await preview.getByRole('button', { name: '确认并保存计划' }).click()
  await preview.getByRole('button', { name: '开始模拟' }).click()
  checkpoint('simulation started')

  let runtime = page.getByTestId('simulation-runtime')
  await runtime.getByRole('heading', { name: '面试官提问' }).waitFor({ timeout: 15_000 })
  await runtime.getByRole('button', { name: /模拟追问与评价/ }).click()
  const modelDialog = page.getByRole('dialog', { name: '模拟追问与评价与调用记录', exact: true })
  await modelDialog.waitFor()
  assert(await modelDialog.getByRole('button', { name: '模拟追问与评价厂商', exact: true }).isEnabled(), '运行中模型选择器被锁定')
  await modelDialog.getByRole('button', { name: '关闭', exact: true }).click()
  await modelDialog.waitFor({ state: 'detached' })
  if (uiChecks) {
    const question = (await page.evaluate(() => window.interviewApi.state.load())).simulationSessions[0].planSnapshot.questions[0]
    const standards = runtime.getByTestId('observation-standards')
    await standards.locator('summary').click()
    for (const dimension of question.evaluationDimensions) {
      assert(dimension.definition && dimension.observationCriteria?.length, '当前计划缺少定义或观察标准')
      assert((await standards.innerText()).includes(dimension.definition), '界面未展示锁定的观察维度定义')
      for (const criterion of dimension.observationCriteria) assert((await standards.innerText()).includes(criterion), '界面未展示锁定的观察细则')
    }
    await standards.locator('summary').click()
  }
  const geometry = await runtime.evaluate((root) => {
    const outer = root.querySelector('.simulation-runtime-question-card')
    const nested = root.querySelector('.simulation-runtime-source-note')
    return { outer: outer ? getComputedStyle(outer).borderRadius : '', nested: nested ? getComputedStyle(nested).borderRadius : '', rootOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth }
  })
  assert(geometry.outer === '10px' && geometry.nested === '14px', `运行页圆角不统一：${JSON.stringify(geometry)}`)
  assert(!geometry.rootOverflow, '1366×768 运行页产生根页面横向溢出')
  await captureDesktop(application, path.join(artifactDir, 'runtime-asking-1366x768.png'))

  if (draftRecoveryTest) {
    await runtime.getByRole('button', { name: '开始回答' }).click()
    const expected = '我们一起做了这个项目。\n整体效果还不错。'
    await runtime.locator('textarea').fill(expected)
    await runtime.getByTestId('answer-draft-status').getByText('草稿已保存到本机 · 尚未提交回答', { exact: true }).waitFor()
    const before = (await page.evaluate(() => window.interviewApi.state.load())).simulationSessions[0]
    await runtime.getByRole('button', { name: '暂停' }).click()
    await runtime.getByRole('button', { name: '继续模拟' }).click()
    assert(await runtime.locator('textarea').inputValue() === expected, '暂停恢复丢失或覆盖草稿')
    await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
    await page.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()
    assert(await runtime.locator('textarea').inputValue() === expected, '模拟切页草稿丢失')
    application.process().kill()
    await application.close().catch(() => undefined)
    application = await launch()
    page = await application.firstWindow()
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1920, 1080))
    await openProjects(page)
    await page.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()
    runtime = page.getByTestId('simulation-runtime')
    await runtime.getByRole('button', { name: '继续模拟' }).click()
    assert(await runtime.locator('textarea').inputValue() === expected, '重启后原题草稿丢失')
    const restored = (await page.evaluate(() => window.interviewApi.state.load())).simulationSessions[0]
    assert(restored.id === before.id && restored.currentQuestionIndex === before.currentQuestionIndex && restored.questionRuns[0].answerTurns.length === 0, '重启恢复伪造了完成回答或改变题目')
    await runtime.getByRole('button', { name: '提交并判断覆盖' }).click()
    await page.waitForFunction(async () => (await window.interviewApi.state.load()).simulationSessions[0]?.questionRuns[0]?.answerTurns.length === 1)
    const submitted = (await page.evaluate(() => window.interviewApi.state.load())).simulationSessions[0]
    assert(submitted.questionRuns[0].answerTurns[0].actualAnswer === expected && !submitted.answerDraft, '提交后原文/草稿清理错误')
    await runtime.getByRole('heading', { name: '进入追问' }).waitFor({ timeout: 15_000 })
    await runtime.getByRole('button', { name: '开始回答' }).click()
    assert(await runtime.locator('textarea').inputValue() === '', '主回答串入追问输入框')
    const followUpText = '追问未提交：我本人负责方案和灰度验证。'
    await runtime.locator('textarea').fill(followUpText)
    await runtime.getByTestId('answer-draft-status').getByText('草稿已保存到本机 · 尚未提交回答', { exact: true }).waitFor()
    const followUp = (await page.evaluate(() => window.interviewApi.state.load())).simulationSessions[0]
    assert(followUp.answerDraft?.turnIndex === 1 && followUp.questionRuns[0].answerTurns.length === 1, '追问草稿轮次错误或被当作完成回答')
    application.process().kill()
    await application.close().catch(() => undefined)
    application = await launch()
    page = await application.firstWindow()
    await openProjects(page)
    await page.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()
    runtime = page.getByTestId('simulation-runtime')
    await runtime.getByRole('button', { name: '继续模拟' }).click()
    assert(await runtime.locator('textarea').inputValue() === followUpText, '追问草稿重启后丢失')
    const recoveredFollowUp = (await page.evaluate(() => window.interviewApi.state.load())).simulationSessions[0]
    assert(recoveredFollowUp.answerDraft?.turnIndex === 1 && recoveredFollowUp.questionRuns[0].followUpCount === followUp.questionRuns[0].followUpCount, '重启改变了追问轮次')
    const target = path.join(projectDir, 'work', 'p0', 'phase-9', 'answer-draft-simulation-source.json')
    await mkdir(path.dirname(target), { recursive: true })
    const result = { passed: true, build: 'source', cloudCalled: false, physicalVoiceValidated: false,
      checked: ['可见本机保存状态', '暂停继续不覆盖草稿', '切页恢复', '测试进程异常退出后原题原文恢复', '草稿不算完成回答', '显式提交保存原文并清空草稿', '主回答不串入追问', '追问草稿/轮数异常退出后恢复'] }
    await writeFile(target, JSON.stringify(result, null, 2), 'utf8')
    process.stdout.write(JSON.stringify(result, null, 2))
  } else {
  await runtime.getByRole('button', { name: '暂停' }).click()
  await runtime.locator('h2').filter({ hasText: '模拟已暂停' }).waitFor()
  await runtime.getByRole('button', { name: '继续模拟' }).click()
  await runtime.getByRole('heading', { name: '面试官提问' }).waitFor()
  await answerCurrent(page, '我们一起做了这个项目，整体效果还不错。')
  await runtime.getByRole('heading', { name: '进入追问' }).waitFor({ timeout: 15_000 })
  if (errorRecoveryTest) {
    const original = (await page.evaluate(() => window.interviewApi.state.load())).simulationSessions[0]
    await page.evaluate(async () => {
      const state = await window.interviewApi.state.load()
      const session = state.simulationSessions[0]
      session.state = 'ERROR'
      session.error = { code: 'model-failed', message: '受控测试：等待重新评估已保存回答', retryState: 'EVALUATING', occurredAt: Date.now() }
      session.questionRuns[0].modelCandidates = []
      session.questionRuns[0].followUpDecisions = []
      session.questionRuns[0].followUpCount = 0
      state.settings.activeProviderId = 'deepseek'
      await window.interviewApi.state.save(state)
    })
    await page.reload(); await openProjects(page)
    await page.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()
    runtime = page.getByTestId('simulation-runtime')
    await runtime.getByRole('button', { name: '重新评估' }).click()
    await runtime.getByText('尚未配置 API Key', { exact: false }).first().waitFor()
    const failed = (await page.evaluate(() => window.interviewApi.state.load())).simulationSessions[0]
    assert(failed.state === 'ERROR' && failed.questionRuns[0].answerTurns[0].actualAnswer === original.questionRuns[0].answerTurns[0].actualAnswer && failed.questionRuns[0].status === 'active', '评估失败丢失原文或误标完成')
    await page.evaluate(async () => {
      const state = await window.interviewApi.state.load()
      state.settings.activeProviderId = state.providers.find((provider) => provider.kind === 'mock').id
      await window.interviewApi.state.save(state)
    })
    await page.reload(); await openProjects(page)
    await page.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()
    runtime = page.getByTestId('simulation-runtime')
    await runtime.getByRole('button', { name: '重新评估' }).click()
    await runtime.getByRole('heading', { name: '进入追问' }).waitFor({ timeout: 15_000 })
    const recovered = (await page.evaluate(() => window.interviewApi.state.load())).simulationSessions[0]
    assert(recovered.questionRuns[0].answerTurns.length === 1 && recovered.questionRuns[0].modelCandidates.length === 1 && recovered.questionRuns[0].followUpCount === 1, '重新评估重复保存回答或追问')
    errorRecoveryEvidence = { missingKeyRejectedBeforeNetwork: true, originalAnswerPreserved: true, retryWithMock: true, noDuplicateAnswer: true }
  }
  await runtime.getByText('角色不清').waitFor()
  const beforeRestart = await page.evaluate(() => window.interviewApi.state.load())
  const activeBeforeRestart = beforeRestart.simulationSessions[0]
  assert(activeBeforeRestart.state === 'FOLLOW_UP' && activeBeforeRestart.questionRuns[0].followUpCount === 1, '追问状态或追问轮数没有持久化')
  assert(activeBeforeRestart.questionRuns[0].followUpDecisions[0].targetDimensionId === 'role-clarity', '追问没有选择最高优先级角色缺口')
  if (realProvider) assert(activeBeforeRestart.questionRuns[0].modelCandidates[0]?.source === 'model' && activeBeforeRestart.questionRuns[0].modelCandidates[0]?.providerId === 'deepseek', '主问回答未经过真实 DeepSeek 评估后触发追问')

  await runtime.getByRole('button', { name: '暂停' }).click()
  await application.close()
  application = undefined

  application = await launch()
  page = await application.firstWindow()
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1920, 1080))
  await openProjects(page)
  await page.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()
  runtime = page.getByTestId('simulation-runtime')
  await runtime.locator('h2').filter({ hasText: '模拟已暂停' }).waitFor({ timeout: 15_000 })
  await runtime.getByRole('button', { name: '继续模拟' }).click()
  await runtime.getByRole('heading', { name: '进入追问' }).waitFor()
  const secondTurnId = await answerCurrent(page, '我担任客户服务智能体产品负责人，负责协调 8 人研发、算法、设计与运营团队。我先访谈 26 名一线客服，将高频问题拆成 42 个意图，再推动灰度发布和人工兜底流程，最终使自动解决率从 50% 提升到 78%，平均处理时长下降 32%。')
  if (realProvider) {
    let current = await waitForEvaluation(page, secondTurnId)
    for (let round = 0; current.state === 'FOLLOW_UP' && round < 4; round += 1) {
      const turnId = await answerCurrent(page, '我本人负责客户服务智能体的方案、优先级和落地验证。先比较直接自动回复与人工兜底两种方案，考虑误答风险后选择灰度上线，访谈一线客服并梳理高频意图，协调研发和算法完成实现。我用上线前后的自动解决率、处理时长与客服反馈核验结果；若重新做，会更早设定灰度退出条件和异常转人工预案。')
      current = await waitForEvaluation(page, turnId)
    }
    assert(['NEXT_QUESTION', 'COMPLETED'].includes(current.state), `真实模型评估后未结束本题：${current.state}；追问轮数 ${current.questionRuns[0].followUpCount}`)
  }
  await page.waitForFunction(async () => ['NEXT_QUESTION', 'COMPLETED'].includes((await window.interviewApi.state.load()).simulationSessions[0]?.state), undefined, { timeout: 15_000 })
  while (await page.getByTestId('simulation-runtime').count()) {
    runtime = page.getByTestId('simulation-runtime')
    const nextButton = runtime.getByRole('button', { name: '进入下一题' })
    if (await nextButton.count()) {
      await nextButton.click()
      await runtime.getByRole('heading', { name: '面试官提问' }).waitFor()
      await answerCurrent(page, '我负责该项目的方案与推进。我先分析用户反馈并拆解任务，再与团队协作完成上线，结果按计划交付并获得明确反馈。')
      await page.waitForTimeout(300)
      continue
    }
    const review = page.getByTestId('structured-simulation-review')
    if (await review.count()) break
    const followHeading = runtime.getByRole('heading', { name: '进入追问' })
    if (await followHeading.count()) {
      await answerCurrent(page, '我本人负责方案和结果验证，具体先拆解问题、再推动协作，最终按计划完成并获得明确反馈。')
      await page.waitForTimeout(300)
      continue
    }
    await page.waitForTimeout(300)
  }
  const review = page.getByTestId('structured-simulation-review')
  await review.getByRole('heading', { name: '本场模拟已完成' }).waitFor({ timeout: 20_000 })
  await page.waitForFunction(async () => (await window.interviewApi.state.load()).simulationSessions[0]?.review?.questions?.length > 0)
  await captureDesktop(application, path.join(artifactDir, 'runtime-review-1920x1080.png'))
  const saved = await page.evaluate(() => window.interviewApi.state.load())
  const session = saved.simulationSessions[0]
  assert(saved.schemaVersion === 10, '结构化模拟没有保存到 Schema V10')
  assert(session.state === 'COMPLETED', '模拟会话没有完成')
  assert(session.review?.questions.length === session.planSnapshot.questions.length, '逐题复盘没有覆盖全部计划问题')
  assert(session.questionRuns.some((run) => run.followUpCount > 0), '没有保存动态追问')
  assert(session.questionRuns.every((run) => run.status !== 'completed' || run.modelCandidates.length > 0), '完成题缺少模型候选追踪')
  if (realProvider) assert(session.questionRuns.every((run) => run.modelCandidates.every((candidate) => candidate.source === 'model' && candidate.providerId === 'deepseek')), '模拟追问中混入了 Mock 模型候选')
  assert(session.pendingFacts.every((fact) => fact.status === 'pending-confirmation'), '新事实被错误写成已确认')
  assert(saved.sessions.length === 0, '结构化模拟错误写入正式面试记录')
  const linked = saved.projects.find((project) => project.id === session.projectId)
  assert(linked?.links.simulationSessionIds.includes(session.id), '模拟会话没有回写项目聚合根')
  const reviewOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  assert(!reviewOverflow, '1920×1080 模拟复盘产生根页面横向溢出')

  const result = { passed: true, finalizationTimeout: voiceTimeoutTest, deterministicAsrFixture: voiceFlushTest, provider: realProvider ? 'DeepSeek' : 'Mock', build: process.env.E2E_EXECUTABLE?.trim() ? 'win-unpacked' : 'source', checked: [
    '确认计划启动真实运行状态机', '全场/单题/追问三类计时', '暂停与继续', '低信息回答触发唯一最高优先级追问',
    '应用重启恢复当前问题和追问状态', '丰富回答补足后停止追问', '模型候选与本地规则决策均持久化',
    '新事实仅进入待确认', '模拟与正式面试记录隔离', '项目聚合根关联', '10px/14px 圆角', '1366×768 与 1920×1080 无根页面横向溢出'
  ] }
  if (realProvider) {
    const afterProfileHashes = await protectedProfileHashes()
    assert(JSON.stringify(originalProfileHashes) === JSON.stringify(afterProfileHashes), '真实模拟检查期间原用户配置或密钥文件发生变化')
    result.originalProfileHashes = originalProfileHashes
    result.originalProfileUnchanged = true
    result.actualModelComparisonValidated = false
    result.physicalVoiceValidated = false
    result.buildFile = result.build === 'win-unpacked' ? path.join(path.dirname(executable), 'resources', 'app.asar') : path.join(projectDir, 'out', 'renderer', 'index.html')
    result.buildSha256 = createHash('sha256').update(await readFile(result.buildFile)).digest('hex').toUpperCase()
    const evidence = path.join(projectDir, 'work', 'p0', 'phase-10', `simulation-recovery-deepseek-${voiceTimeoutTest ? 'voice-timeout-' : voiceFlushTest ? 'voice-flush-' : ''}${result.build}.json`)
    await mkdir(path.dirname(evidence), { recursive: true })
    await writeFile(evidence, JSON.stringify(result, null, 2), 'utf8')
  }
  if (voiceFlushTest) {
    const evidence = path.join(projectDir, 'work', 'p0', 'phase-10', `simulation-voice-${voiceTimeoutTest ? 'timeout' : 'flush'}-${result.build}.json`)
    await mkdir(path.dirname(evidence), { recursive: true })
    await writeFile(evidence, JSON.stringify(result, null, 2), 'utf8')
  }
  if (uiChecks) {
    assert(uiEvidence.length >= 4, '未执行实际作答布局检查')
    result.uiEvidence = uiEvidence
    result.fullscreenEvidence = fullscreenEvidence
    if (voiceStartCancelTest) result.voiceStartCancellation = voiceStartEvidence
    result.physicalVoiceValidated = false
    await writeFile(path.join(artifactDir, `fixed-answer-${voiceFlushTest ? 'voice' : 'keyboard'}-${result.build}.json`), JSON.stringify(result, null, 2), 'utf8')
  }
  if (errorRecoveryTest) {
    assert(errorRecoveryEvidence, '未执行错误恢复检查')
    result.errorRecoveryEvidence = errorRecoveryEvidence
    await writeFile(path.join(artifactDir, `evaluation-error-recovery-${result.build}.json`), JSON.stringify(result, null, 2), 'utf8')
  }
  if (answerTimingTest) {
    result.answerTimingEvidence = answerTimingEvidence
    result.cloudModelCalled = false
    result.physicalVoiceValidated = false
    assert(answerPauseChecked && answerTimingEvidence.length > 1, '未覆盖暂停或后续回答的新计时')
    await mkdir(path.join(projectDir, 'work', 'p0', 'phase-9'), { recursive: true })
    await writeFile(path.join(projectDir, 'work', 'p0', 'phase-9', 'answer-timing-source.json'), JSON.stringify(result, null, 2), 'utf8')
  }
  process.stdout.write(JSON.stringify(result, null, 2))
  }
} catch (error) {
  const target = path.join(projectDir, 'work', 'p0', 'phase-9', `answer-draft-simulation-${draftRecoveryTest ? 'recovery' : 'voice-flush'}-failure.json`)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, JSON.stringify({ passed: false, errors: [String(error)], finishedAt: new Date().toISOString() }, null, 2), 'utf8')
  throw error
} finally {
  if (application) await application.close().catch(() => undefined)
  if (voiceServer) await new Promise((resolve) => voiceServer.close(resolve))
  await rm(profile, { recursive: true, force: true })
}
