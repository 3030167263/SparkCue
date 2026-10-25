import { captureDesktop } from './lib/capture-desktop.mjs'
import { assertTextContrast } from './lib/text-contrast.mjs'
import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { WebSocketServer } from 'ws'
import { checkPendingVoiceCancellation, checkLongAnswerScroll } from './answer-workbench-checks.mjs'
import { checkAnswerFullscreen, captureAnswerWindow } from './answer-fullscreen-check.mjs'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-directed-practice-e2e-'))
const comparisonTest = process.argv.includes('--comparison')
const uiChecks = process.argv.includes('--ui-checks')
const uiEvidence = []
let fullscreenEvidence
const voiceStartCancelTest = process.argv.includes('--voice-start-cancel')
let voiceStartEvidence
const answerTimingTest = process.argv.includes('--answer-timing')
const draftRecoveryTest = process.argv.includes('--draft-recovery')
if (draftRecoveryTest && process.env.E2E_EXECUTABLE?.trim()) throw new Error('草稿专项目前只验证当前源码，不使用旧展开版。')
const artifactDir = process.env.SPARKCUE_E2E_ARTIFACT_DIR?.trim() ? path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR) : path.join(projectDir, 'work', 'p0', comparisonTest || draftRecoveryTest ? 'phase-9' : 'phase-6')
let application
const voiceTimeoutTest = process.argv.includes('--voice-timeout')
const historyDirectionTest = process.argv.includes('--history-direction')
const voiceFlushTest = process.argv.includes('--voice-flush') || voiceTimeoutTest || voiceStartCancelTest
const voiceServer = voiceFlushTest ? new WebSocketServer({ host: '127.0.0.1', port: 0 }) : undefined
if (voiceServer) await new Promise((resolve) => voiceServer.once('listening', resolve))
let voiceAnswer = ''
voiceServer?.on('connection', (socket) => socket.on('message', (data, binary) => {
  if (binary) return
  const payload = JSON.parse(data.toString())
  if (payload.mode) {
    socket.send(JSON.stringify({ text: '已完成前半句。', mode: '2pass-offline', is_final: true }))
    socket.send(JSON.stringify({ text: '尚未完成的临时文字', mode: '2pass-online' }))
  }
  else if (payload.is_speaking === false && !voiceTimeoutTest) setTimeout(() => {
    if (socket.readyState === 1) socket.send(JSON.stringify({ text: voiceAnswer, mode: '2pass-offline', is_final: true }))
  }, answerTimingTest ? 800 : 300)
}))

function assert(condition, message) { if (!condition) throw new Error(message) }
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
  await wizard.locator('.project-form-grid input').nth(0).fill('一面')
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

async function submitWithLayoutChecks(page, running) {
  if (!uiChecks) return running.getByRole('button', { name: '保存并进入下一题' }).click()
  if (!fullscreenEvidence) fullscreenEvidence = await checkAnswerFullscreen(application,page,running,'保存并进入下一题')
  for (const [width,height,zoom] of [[1366,768,1],[1920,1080,1],[1366,768,1.25],[1366,768,1.5]]) {
    await application.evaluate(({ BrowserWindow }, size) => { const window = BrowserWindow.getAllWindows()[0]; window.webContents.setZoomFactor(size.zoom); window.setContentSize(size.width,size.height) }, {width,height,zoom})
    await page.waitForTimeout(200)
    const geometry = await running.getByRole('button', { name: '保存并进入下一题' }).evaluate((button) => {
      const rect = button.getBoundingClientRect(); const hit = document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)
      const scroll = button.closest('section').querySelector('.answer-card-scroll')
      return { visible: rect.top >= 0 && rect.left >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth && (hit === button || button.contains(hit)), inputHeight: scroll.clientHeight, rootOverflow: document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth }
    })
    if (!geometry.visible || geometry.inputHeight < 50 || geometry.rootOverflow) await captureAnswerWindow(application,path.join(artifactDir,'practice-layout-failure.png'))
    assert(geometry.visible && geometry.inputHeight >= 50 && !geometry.rootOverflow, `练习操作不可达：${JSON.stringify({width,height,zoom,geometry})}`)
    const scrolling = await checkLongAnswerScroll(running)
    uiEvidence.push({width,height,zoom,...geometry,...scrolling})
    if (uiEvidence.length <= 4) await captureAnswerWindow(application,path.join(artifactDir,`practice-fixed-${width}-${zoom}.png`))
  }
  await application.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.webContents.setZoomFactor(1); window.setContentSize(1366,768) })
  await running.locator('textarea').press('Control+Enter')
}

try {
  await mkdir(artifactDir, { recursive: true })
  const resume = await fixture('resume.md')
  const jd = await fixture('job-description.md')
  const material = await fixture('project-material.md')
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({
    settings: { uiTheme: 'clear' },
    documents: [
      { id: 'resume-p0', rootId: 'resume-p0', version: 1, shortId: 'CV-P0', contentHash: 'resume-p0-hash', name: '林晓验收简历.md', type: 'resume', content: resume, createdAt: 1_800_000_000_000 },
      { id: 'jd-p0', rootId: 'jd-p0', version: 1, shortId: 'JD-P0', contentHash: 'jd-p0-hash', name: 'AI 产品经理 JD.md', type: 'job-description', content: jd, createdAt: 1_800_000_001_000, metadata: { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: jd } } },
      { id: 'material-p0', rootId: 'material-p0', version: 1, shortId: 'MAT-P0', contentHash: 'material-p0-hash', name: '客户服务智能体项目.md', type: 'project', content: material, createdAt: 1_800_000_002_000 }
    ], importFeedback: [], sessions: [],
    ...(voiceServer ? { settings: { uiTheme: 'clear', asr: { mode: 'local-funasr', localEndpoint: `ws://127.0.0.1:${voiceServer.address().port}`, localAutoStart: false } } } : {})
  }, null, 2), 'utf8')

  application = await launch()
  let page = await application.firstWindow()
  if (voiceFlushTest) await page.evaluate(() => {
    // Deterministic renderer regression only; not a real ASR acceptance claim.
    navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream
  })
  page.on('pageerror', (error) => console.error('[renderer error]', error.message))
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1366, 768))
  await openProjects(page)
  await createProject(page)

  await page.locator('.project-section-tabs button').filter({ hasText: '能力卡片' }).click()
  const cards = page.getByTestId('capability-cards-workbench')
  await cards.getByRole('button', { name: '扫描并生成候选卡片' }).click()
  await cards.getByText(/张候选卡片/).waitFor({ timeout: 15_000 })
  if (!comparisonTest) {
    await cards.getByRole('button', { name: '确认这张卡片' }).click()
    await cards.getByText('已保存用户确认内容', { exact: false }).waitFor()
  }

  await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
  const matrix = page.getByTestId('job-capability-matrix')
  await matrix.getByRole('button', { name: '生成岗位匹配矩阵' }).click()
  await matrix.getByText(/明确要求 5 项、职责推断 4 项/).waitFor()

  await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
  const setup = page.getByTestId('directed-practice-setup')
  if (comparisonTest) await setup.locator('.practice-card-choices input').first().check()
  await setup.getByRole('button', { name: '3 题' }).click()
  await setup.getByRole('button', { name: '约 30 秒' }).click()
  await setup.locator('.practice-setup-footer > button').click()
  const plan = page.getByTestId('directed-practice-plan')
  await plan.waitFor()
  assert(await plan.locator('.practice-plan-question').count() === 3, '选择 3 题后没有生成严格 3 道主问题')
  assert(await plan.getByText('主方向', { exact: true }).count() === 3, '结构化计划没有逐题展示主方向')
  assert(await plan.getByText(/JD 原句|证据缺口|能力卡片|限定通用意图/).count() > 0, '结构化计划没有展示题目来源')
  await captureDesktop(application, path.join(artifactDir, 'directed-practice-plan-1366x768.png'))
  await plan.getByRole('button', { name: '确认并开始' }).click()

  if (draftRecoveryTest) {
    let running = page.getByTestId('directed-practice-running')
    const manual = '我负责需求拆解。\n随后逐项核验上线结果，提升 20%。'
    const expected = voiceFlushTest ? '已完成前半句。 尚未完成的临时文字' : manual
    if (voiceFlushTest) {
      await running.getByRole('button', { name: '语音', exact: true }).click()
      await running.getByRole('button', { name: '开始录音', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('[data-testid="directed-practice-running"] textarea')?.value.includes('尚未完成的临时文字'))
    } else {
      // Make the test-owned state-file target temporarily unwritable, without touching the real profile.
      const stateFile = path.join(profile, 'interview-state.json')
      const preserved = path.join(profile, 'draft-test-preserved.json')
      await rename(stateFile, preserved)
      await mkdir(stateFile)
      try {
        await running.locator('textarea').fill(manual)
        await running.getByTestId('answer-draft-status').getByRole('button', { name: '重试保存草稿' }).waitFor()
        assert(await running.locator('textarea').inputValue() === manual, '保存失败后输入文字丢失')
      } finally {
        await rmdir(stateFile)
        await rename(preserved, stateFile)
      }
      await running.getByRole('button', { name: '重试保存草稿' }).click()
    }
    await running.getByTestId('answer-draft-status').getByText('草稿已保存到本机 · 尚未提交回答', { exact: true }).waitFor()
    const before = (await page.evaluate(() => window.interviewApi.state.load())).practiceSessions[0]
    assert(before.responses.length === 0 && before.answerDraft?.text, '未提交草稿被当成完成回答或未保存')
    if (!voiceFlushTest) {
      await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
      await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
      assert(await running.locator('textarea').inputValue() === expected, '切页后草稿原文丢失')
    }
    // Kill only this test-owned Electron process after the visible disk-save checkpoint.
    application.process().kill()
    await application.close().catch(() => undefined)
    application = await launch()
    page = await application.firstWindow()
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1920, 1080))
    await openProjects(page)
    await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
    running = page.getByTestId('directed-practice-running')
    await running.locator('textarea').waitFor()
    assert(await running.locator('textarea').inputValue() === expected, '重启后草稿原文/临时尾句丢失')
    const restored = (await page.evaluate(() => window.interviewApi.state.load())).practiceSessions[0]
    assert(restored.id === before.id && restored.currentQuestionIndex === before.currentQuestionIndex && restored.responses.length === 0, '草稿恢复改变了题目或完成记录')
    if (voiceFlushTest) {
      assert(await running.getByRole('button', { name: '保存并进入下一题' }).isDisabled(), '恢复语音未经核对就可提交')
      await running.getByRole('button', { name: '已核对文字，允许提交' }).click()
    }
    await submitWithLayoutChecks(page, running)
    await running.locator('.practice-workbench-header p').filter({ hasText: '第 2/3 题' }).waitFor()
    assert(await running.locator('textarea').inputValue() === '', '上一题草稿串入下一题')
    const submitted = (await page.evaluate(() => window.interviewApi.state.load())).practiceSessions[0]
    assert(submitted.responses.length === 1 && submitted.responses[0].actualAnswer === expected && !submitted.answerDraft, '显式提交没有保存原文或未清空草稿')
    assert(submitted.responses[0].inputMode === 'manual', '恢复草稿被误当作重新录音')
    await running.locator('textarea').fill('未完成的第二题，不应进入复盘')
    await running.getByTestId('answer-draft-status').getByText('草稿已保存到本机 · 尚未提交回答', { exact: true }).waitFor()
    await running.getByRole('button', { name: '取消练习' }).click()
    await page.getByTestId('directed-practice-review').waitFor()
    const cancelled = (await page.evaluate(() => window.interviewApi.state.load())).practiceSessions[0]
    assert(cancelled.responses.length === 1 && !cancelled.answerDraft, '取消时把未提交草稿计为完成')
    const result = { passed: true, build: 'source', cloudCalled: false, physicalVoiceValidated: false, deterministicAsrFixture: voiceFlushTest,
      checked: ['可见本机保存状态', '未提交不计完成', ...(!voiceFlushTest ? ['保存失败文字仍保留、修复后重试保存', '切页恢复原文'] : ['恢复临时语音必须核对并按手动来源提交']), '测试进程异常退出后原题恢复', '提交清空防串题', '取消仅保留完成回答'], questionId: before.answerDraft.questionId }
    await writeFile(path.join(artifactDir, `answer-draft-directed-${voiceFlushTest ? 'voice' : 'manual'}-source.json`), JSON.stringify(result, null, 2), 'utf8')
    process.stdout.write(JSON.stringify(result, null, 2))
  } else {
  for (let index = 0; index < 3; index += 1) {
    const running = page.getByTestId('directed-practice-running')
    if (voiceStartCancelTest && !voiceStartEvidence) voiceStartEvidence = await checkPendingVoiceCancellation(page, running, '定向练习')
    await running.locator('.practice-workbench-header p').filter({ hasText: `第 ${index + 1}/3 题` }).waitFor()
    await running.getByRole('button', { name: '保存并进入下一题' }).waitFor({ state: 'visible' })
    voiceAnswer = comparisonTest ? `第 ${index + 1} 题：暂时没有更多信息。` : `第 ${index + 1} 题：我负责梳理问题、推动团队执行，并通过指标验证结果提升 20%。`
    if (voiceFlushTest) {
      await running.getByRole('button', { name: '语音', exact: true }).click()
      await running.getByRole('button', { name: '开始录音', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('[data-testid="directed-practice-running"] textarea')?.value.includes('尚未完成的临时文字'))
    } else await running.locator('textarea').fill(voiceAnswer)
    await submitWithLayoutChecks(page, running)
    if (voiceTimeoutTest) {
      await running.getByRole('alert').filter({ hasText: '回答文字需要你核对' }).waitFor()
      if (index === 0) await captureDesktop(application, path.join(artifactDir, `practice-voice-timeout-${process.env.E2E_EXECUTABLE?.trim() ? 'win-unpacked' : 'source'}-1366x768.png`))
      assert(await running.getByRole('button', { name: '保存并进入下一题' }).isDisabled(), '收尾超时后仍允许未经核对提交')
      const beforeReview = await page.evaluate(() => window.interviewApi.state.load())
      assert(beforeReview.practiceSessions[0].responses.length === index, '收尾超时被静默保存为完成回答')
      assert((await running.locator('textarea').inputValue()).includes('尚未完成的临时文字'), '收尾超时没有保留临时文字供核对')
      await running.locator('textarea').fill(voiceAnswer)
      assert(await running.getByRole('button', { name: '保存并进入下一题' }).isDisabled(), '修改文字误代替了明确确认')
      await running.getByRole('button', { name: '已核对文字，允许提交' }).click()
      await running.getByRole('button', { name: '保存并进入下一题' }).click()
    }
  }
  const review = page.getByTestId('directed-practice-review')
  await review.getByRole('heading', { name: '定向练习已完成' }).waitFor()
  assert(await review.locator('.practice-review-list > article').count() === 3, '练习结束没有生成严格 3 份逐题复盘')
  assert(await review.locator('.answer-review-turns').count() === 3, '逐题复盘缺少用户实际回答区')
  const submittedState = await page.evaluate(() => window.interviewApi.state.load())
  for (const [index, response] of submittedState.practiceSessions[0].responses.entries()) {
    const answerSection = review.locator('.practice-review-list > article').nth(index).locator('.answer-review-turns')
    assert(await answerSection.getByText(response.actualAnswer, { exact: true }).count() === 1, `第 ${index + 1} 题实际主答没有原样展示`)
    if (response.followUpAnswer) assert(await answerSection.getByText(response.followUpAnswer, { exact: true }).count() === 1, `第 ${index + 1} 题实际追答没有原样展示`)
  }
  const geometry = await page.evaluate(() => {
    const primary = document.querySelector('.practice-review-list > article')
    const nested = document.querySelector('.practice-review-list > article > section')
    return {
      primary: primary ? getComputedStyle(primary).borderRadius : '',
      nested: nested ? getComputedStyle(nested).borderRadius : '',
      headingColor: primary?.querySelector('h3') ? getComputedStyle(primary.querySelector('h3')).color : '',
      answerColor: primary?.querySelector('section p') ? getComputedStyle(primary.querySelector('section p')).color : '',
      headerCopyColor: document.querySelector('.answer-review-session-info') ? getComputedStyle(document.querySelector('.answer-review-session-info')).color : '',
      rootOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
    }
  })
  assert(geometry.primary === '20px' && geometry.nested === '14px', `定向练习圆角不统一：${JSON.stringify(geometry)}`)
  await assertTextContrast(review.locator('.practice-review-list > article h3,.practice-review-list > article section p'))
  await assertTextContrast(page.locator('.answer-review-session-info'))
  assert(!geometry.rootOverflow, '定向练习产生根页面横向溢出')
  await captureDesktop(application, path.join(artifactDir, 'directed-practice-review-1366x768.png'))
  const savedState = await page.evaluate(() => window.interviewApi.state.load())
  assert(savedState.practiceSessions.length === 1 && savedState.practiceSessions[0].status === 'completed', '定向练习没有独立持久化')
  assert(savedState.sessions.length === 0, '定向练习错误写入正式面试记录')
  assert(savedState.practiceSessions[0].responses.length === 3 && savedState.practiceSessions[0].reviews.length === 3, '定向练习回答或逐题复盘不完整')
  assert(savedState.practiceSessions[0].plan.questions.every((question) => question.evaluationRubrics?.length === question.evaluationDimensions.length && question.evaluationRubrics.every((rubric, index) => rubric.dimensionId === question.evaluationDimensions[index] && rubric.levels.length === 5)), '新定向计划没有逐维度锁定等级标准')
  if (answerTimingTest) {
    for (const response of savedState.practiceSessions[0].responses) {
      assert(Number.isFinite(response.durationMs) && response.durationMs >= 0 && response.timing?.source === 'active-answer-clock', '手动/语音实际作答计时未保存')
      if (voiceFlushTest && !voiceTimeoutTest) assert(response.completedAt - response.timing.stoppedAt >= 750, '语音final等待未从计时排除')
    }
  }
  if (voiceTimeoutTest) assert(savedState.practiceSessions[0].responses.every((response, index) => response.actualAnswer.startsWith(`第 ${index + 1} 题：`) && response.inputMode === 'manual' && !response.actualAnswer.includes('临时文字')), '人工核对后的文字或来源保存错误')
  else if (voiceFlushTest) assert(savedState.practiceSessions[0].responses.every((response, index) => response.actualAnswer.startsWith(`已完成前半句。 第 ${index + 1} 题：`) && !response.actualAnswer.includes('临时文字')), '停止录音期间返回的最终文字未正确保存')
  await application.close()
  application = undefined

  application = await launch()
  page = await application.firstWindow()
  await openProjects(page)
  await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
  const restoredReview = page.getByTestId('directed-practice-review')
  await restoredReview.getByRole('heading', { name: '定向练习已完成' }).waitFor()
  if (answerTimingTest) {
    const restoredState = await page.evaluate(() => window.interviewApi.state.load())
    assert(JSON.stringify(restoredState.practiceSessions[0].responses) === JSON.stringify(savedState.practiceSessions[0].responses), '重启改变实际作答用时或原文')
  }
  await restoredReview.getByRole('button', { name: '再次练习' }).click()
  const restarted = page.getByTestId('directed-practice-setup')
  await restarted.getByText('上次薄弱方向').waitFor()
  const restoredPractice = (await page.evaluate(() => window.interviewApi.state.load())).practiceSessions[0]
  assert(JSON.stringify(restoredPractice.plan.questions.map((question) => question.evaluationRubrics)) === JSON.stringify(savedState.practiceSessions[0].plan.questions.map((question) => question.evaluationRubrics)), '重启改变了定向计划锁定的等级标准')
  assert(await restarted.getByText(/来源：/).isVisible(), '再次练习没有展示上次薄弱项来源')

  let historyEvidence
  let comparisonEvidence
  if (comparisonTest) {
    const original = savedState.practiceSessions[0]
    const originalSnapshot = JSON.stringify(original.plan.cardSnapshot)
    assert(original.plan.cardSnapshot?.cards.length > 0, '首次计划没有保存所选卡片字段快照')
    await page.locator('.project-section-tabs button').filter({ hasText: '能力卡片' }).click()
    const cardWorkbench = page.getByTestId('capability-cards-workbench')
    await cardWorkbench.getByRole('button', { name: '确认这张卡片' }).click()
    await cardWorkbench.getByText('已保存用户确认内容', { exact: false }).waitFor()
    await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
    await page.getByTestId('directed-practice-review').getByRole('button', { name: '再次练习' }).click()
    const repeatSetup = page.getByTestId('directed-practice-setup')
    await repeatSetup.getByLabel('岗位能力方向').selectOption('')
    await repeatSetup.getByLabel('本次主方向').fill(original.plan.primaryDirection)
    await repeatSetup.locator('.practice-card-choices input').first().check()
    await repeatSetup.locator('.practice-setup-footer > button').click()
    await page.getByTestId('directed-practice-plan').getByRole('button', { name: '确认并开始' }).click()
    for (let index = 0; index < 3; index++) {
      const running = page.getByTestId('directed-practice-running')
      await running.locator('.practice-workbench-header p').filter({ hasText: `第 ${index + 1}/3 题` }).waitFor()
      await running.locator('textarea').fill(`第${index + 1}题：我负责梳理真实用户需求。我先访谈用户并拆解问题，再推动团队验证；结果按期上线。如果重来，我会先定义验收规则。`)
      await running.getByRole('button', { name: '保存并进入下一题' }).click()
    }
    const comparison = page.getByTestId('directed-practice-comparison')
    await comparison.getByText('再次练习真实记录比较', { exact: true }).waitFor()
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const repeated = state.practiceSessions.find((session) => session.id !== original.id && session.status === 'completed')
    assert(repeated && await comparison.getAttribute('data-previous-id') === original.id && await comparison.getAttribute('data-current-id') === repeated.id, '比较不是同方向两条真实记录')
    assert(JSON.stringify(state.practiceSessions.find((session) => session.id === original.id)?.plan.cardSnapshot) === originalSnapshot, '卡片确认改写了过去的快照')
    assert(await comparison.getByTestId('comparison-dimension').count() > 0, '没有逐项比较上次薄弱维度')
    assert((await comparison.getByTestId('comparison-card-changes').innerText()).includes('完成确认'), '没有显示实际卡片确认前后变化')
    const layouts = []
    for (const width of [1366, 1920]) {
      await application.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height), { width, height: width === 1366 ? 768 : 1080 })
      const firstDetail = comparison.getByTestId('comparison-dimension').first().locator('details')
      if (await firstDetail.getAttribute('open') === null) await firstDetail.locator('summary').click()
      const changes = comparison.getByTestId('comparison-card-changes')
      const fieldDetail = changes.locator('details').first()
      if (await fieldDetail.getAttribute('open') === null) await fieldDetail.locator('summary').click()
      assert(await fieldDetail.getByText('上次：待确认', { exact: true }).isVisible() && await fieldDetail.getByText('本次：已确认', { exact: true }).isVisible(), '无法正常展开原文确认状态')
      await captureDesktop(application, path.join(artifactDir, `directed-comparison-${width}.png`))
      const layout = await comparison.evaluate((element) => ({
        width: innerWidth, outerRadius: getComputedStyle(element).borderRadius,
        innerRadius: getComputedStyle(element.querySelector('.comparison-dimension')).borderRadius,
        minFont: Math.min(...[...element.querySelectorAll('p,small,strong,summary')].map((node) => parseFloat(getComputedStyle(node).fontSize))),
        quoteInk: getComputedStyle(element.querySelector('blockquote')).webkitTextFillColor,
        rootOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        scrollable: getComputedStyle(element.closest('.practice-review-list')).overflowY
      }))
      assert(layout.outerRadius === '20px' && layout.innerRadius === '14px' && layout.minFont >= 13 && !layout.rootOverflow && ['auto', 'scroll'].includes(layout.scrollable), `比较页面样式异常：${JSON.stringify(layout)}`)
      await assertTextContrast(page.getByTestId('directed-practice-comparison').locator('blockquote'))
      layouts.push(layout)
      await page.getByTestId('directed-practice-review').locator('.practice-review-list > article').last().scrollIntoViewIfNeeded()
      assert(await page.getByTestId('directed-practice-review').locator('.practice-review-list > article').last().isVisible(), '展开比较后遮挡逐题复盘')
    }
    await application.close()
    application = await launch()
    page = await application.firstWindow()
    await openProjects(page)
    await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
    await page.getByTestId('directed-practice-comparison').waitFor()
    const restored = await page.evaluate(() => window.interviewApi.state.load())
    assert(JSON.stringify(restored.practiceSessions.find((session) => session.id === original.id)?.plan.cardSnapshot) === originalSnapshot, '重启后历史快照改变')
    assert(restored.practiceSessions.length === 2 && restored.sessions.length === 0, '比较污染正式面试记录')
    comparisonEvidence = { previousId: original.id, currentId: repeated.id, direction: original.plan.primaryDirection, layouts,
      actualCloudModelValidated: false, physicalAsrValidated: false, originalProfileAccessed: false }
  }
  if (historyDirectionTest) {
    const original = savedState.practiceSessions[0]
    const direction = original.plan.primaryDirection
    const otherDirection = '独立的历史隔离验收方向'
    assert((await restarted.locator('.practice-previous-card').innerText()).includes(original.id), '摘要没有显示实际前次练习ID')
    await restarted.getByLabel('岗位能力方向').selectOption('')
    await restarted.getByLabel('本次主方向').fill(otherDirection)
    assert(await restarted.locator('.practice-previous-card').count() === 0, '未练习方向错误展示其他方向的历史薄弱项')
    await restarted.locator('.practice-setup-footer > button').click()
    await page.getByTestId('directed-practice-plan').waitFor()
    let state = await page.evaluate(() => window.interviewApi.state.load())
    const otherPlan = state.practiceSessions.find((session) => session.status === 'planned')
    assert(otherPlan?.plan.primaryDirection === otherDirection && otherPlan.plan.previousWeakDimensions.length === 0, '未练习方向的计划错误继承历史')
    assert(!otherPlan.plan.questions.some((question) => question.sources.some((source) => source.type === 'historical-gap')), '未练习方向生成了伪历史题')
    await page.getByTestId('directed-practice-plan').getByRole('button', { name: '确认并开始' }).click()
    for (let index = 0; index < 3; index += 1) {
      const running = page.getByTestId('directed-practice-running')
      await running.locator('.practice-workbench-header p').filter({ hasText: `第 ${index + 1}/3 题` }).waitFor()
      await running.locator('textarea').fill(`其他方向第${index + 1}题：暂时没有更多信息。`)
      await running.getByRole('button', { name: '保存并进入下一题' }).click()
    }
    const otherReview = page.getByTestId('directed-practice-review')
    await otherReview.getByRole('heading', { name: '定向练习已完成' }).waitFor()
    state = await page.evaluate(() => window.interviewApi.state.load())
    const other = state.practiceSessions.find((session) => session.id === otherPlan.id)
    assert(other?.status === 'completed' && other.responses.length === 3 && other.reviews.length === 3, '其他方向没有三条真实手动回答与复盘')
    await otherReview.getByRole('button', { name: '再次练习' }).click()
    const setup = page.getByTestId('directed-practice-setup')
    assert(await setup.getByLabel('本次主方向').inputValue() === otherDirection, '再次练习没有沿用选中记录的主方向')
    assert((await setup.locator('.practice-previous-card').innerText()).includes(other.id), '当前方向没有显示其实际前次记录')
    await setup.getByLabel('本次主方向').fill(`  ${direction}  `)
    const previousText = await setup.locator('.practice-previous-card').innerText()
    assert(previousText.includes(original.id) && !previousText.includes(other.id), '切回原方向的摘要串到较新的其他方向')
    for (const width of [1366, 1920]) {
      await application.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height), { width, height: width === 1366 ? 768 : 1080 })
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), '长来源ID造成根页面横向溢出')
      await captureDesktop(application, path.join(artifactDir, `practice-history-direction-${width}.png`))
      const readability = await setup.evaluate((element) => {
        const luminance = (rgb) => rgb.reduce((sum, value, index) => {
          const channel = value / 255
          return sum + (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][index]
        }, 0)
        const surfaces = (node) => {
          const layers = []
          for (let parent = node; parent; parent = parent.parentElement) {
            const channels = getComputedStyle(parent).backgroundColor.match(/[\d.]+/g)?.map(Number)
            if (channels?.length >= 3) layers.unshift([...channels.slice(0, 3), channels[3] ?? 1])
          }
          // Bound the animated ink behind the glass with black and white rather
          // than assuming the dark theme that preceded the current light UI.
          return [0, 255].map((base) => layers.reduce((rgb, layer) => rgb.map((value, index) => layer[index] * layer[3] + value * (1 - layer[3])), [base, base, base]))
        }
        return [
          '.practice-previous-card strong',
          '.practice-previous-card small',
          '.practice-config-card > label:not(.practice-toggle)',
          '.practice-setup-footer > div span'
        ].flatMap((selector) => [...element.querySelectorAll(selector)].map((node) => {
          const style = getComputedStyle(node)
          const fill = style.webkitTextFillColor === 'currentcolor' ? style.color : style.webkitTextFillColor
          const rgb = fill.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? []
          const ink = luminance(rgb)
          const contrast = Math.min(...surfaces(node).map((background) => {
            const surface = luminance(background)
            return (Math.max(ink, surface) + 0.05) / (Math.min(ink, surface) + 0.05)
          }))
          return { selector, fill, fontSize: parseFloat(style.fontSize), contrast }
        }))
      })
      assert(readability.length >= 5 && readability.every((item) => item.contrast >= 4.5 && item.fontSize >= 13), `练习摘要/标签在所属玻璃表面不可读：${JSON.stringify(readability)}`)
    }
    await setup.locator('.practice-setup-footer > button').click()
    await page.getByTestId('directed-practice-plan').waitFor()
    state = await page.evaluate(() => window.interviewApi.state.load())
    const repeated = state.practiceSessions.find((session) => session.status === 'planned')
    assert(repeated?.plan.primaryDirection === direction && repeated.plan.previousWeakDimensions.length > 0, '原方向再次练习缺少历史计划')
    assert(repeated.plan.previousWeakDimensions.every((item) => item.sourceSessionId === original.id), '摘要与计划使用不同前次记录')
    assert(repeated.plan.questions.flatMap((question) => question.sources).filter((source) => source.type === 'historical-gap').every((source) => source.sourceId === original.id), '历史题引用了另一方向记录')
    assert(JSON.stringify(state.practiceSessions.find((session) => session.id === original.id)) === JSON.stringify(original), '选择历史时修改了前次原始记录')
    historyEvidence = { originalId: original.id, otherId: other.id, repeatedId: repeated.id, direction, otherDirection }
    await application.close()
    application = undefined
    application = await launch()
    page = await application.firstWindow()
    await openProjects(page)
    await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
    await page.getByTestId('directed-practice-plan').getByRole('heading', { name: '结构化题目计划' }).waitFor()
    const restored = await page.evaluate(() => window.interviewApi.state.load())
    assert(restored.practiceSessions.find((session) => session.id === repeated.id)?.plan.previousWeakDimensions.every((item) => item.sourceSessionId === original.id), '重启后历史来源关系丢失')
    assert(restored.sessions.length === 0, '历史练习回归写入了正式面试记录')
  }

  const result = { passed: true, finalizationTimeout: voiceTimeoutTest, build: process.env.E2E_EXECUTABLE?.trim() ? 'win-unpacked' : 'source', deterministicAsrFixture: voiceFlushTest, historyEvidence, comparisonEvidence, checked: [
    '严格 3 题结构化计划', '逐题来源/主方向/辅助方向/关联卡片可见', voiceTimeoutTest ? '最终转写超时阻止提交、保留临时草稿、明确核对后按手动来源保存' : voiceFlushTest ? '停止录音期间返回的最终校正完整保存（确定性测试，不代表真实ASR验收）' : '手动真实回答完整保存',
    '逐题复盘与准备任务闭环', '练习不写入正式面试记录', '重启后上次薄弱维度及来源可见',
    '20px/14px 圆角统一', '1366×768 无根页面横向溢出'
  ] }
  if (answerTimingTest) {
    result.answerTiming = savedState.practiceSessions[0].responses.map(({ questionId, inputMode, durationMs, completedAt, timing }) => ({ questionId, inputMode, durationMs, completedAt, timing }))
    result.cloudCalled = false
    result.checked.push('实际作答活动计时', ...(voiceFlushTest && !voiceTimeoutTest ? ['语音收尾等待排除'] : []), '重启保留原始用时与原文')
    await writeFile(path.join(artifactDir, `directed-answer-timing-${voiceFlushTest ? 'voice' : 'manual'}-${result.build}.json`), JSON.stringify(result, null, 2), 'utf8')
  }
  if (voiceStartCancelTest) result.voiceStartCancellation = voiceStartEvidence
  if (uiChecks) { assert(uiEvidence.length >= 4, '未执行实际作答布局检查'); result.uiEvidence = uiEvidence; result.fullscreenEvidence = fullscreenEvidence; result.physicalVoiceValidated = false; await writeFile(path.join(artifactDir, `fixed-practice-${voiceFlushTest ? 'voice' : 'keyboard'}-${result.build}.json`), JSON.stringify(result,null,2),'utf8') }
  if (comparisonTest) await writeFile(path.join(artifactDir, `directed-comparison-${result.build}.json`), JSON.stringify(result, null, 2), 'utf8')
  if (historyDirectionTest) {
    result.checked.push('两次不同方向真实手动练习隔离', '摘要与历史题使用相同记录/问题ID', '切换方向与去除首尾空白', '历史选择不修改原记录', '1366/1920长ID无横向溢出', '摘要/方向标签/预计时长按浅深表面检查文字对比度与字号', '重启计划来源与正式记录隔离')
    await writeFile(path.join(artifactDir, `practice-history-direction-${result.build}.json`), JSON.stringify(result, null, 2), 'utf8')
  }
  if (voiceFlushTest) {
    const evidenceFile = path.join(projectDir, 'work', 'p0', 'phase-10', `practice-voice-${voiceTimeoutTest ? 'timeout' : 'flush'}-${result.build}.json`)
    await mkdir(path.dirname(evidenceFile), { recursive: true })
    await writeFile(evidenceFile, JSON.stringify(result, null, 2), 'utf8')
  }
  process.stdout.write(JSON.stringify(result, null, 2))
  }
} catch (error) {
  if (draftRecoveryTest) await writeFile(path.join(artifactDir, `answer-draft-directed-${voiceFlushTest ? 'voice' : 'manual'}-source.json`), JSON.stringify({ passed: false, errors: [String(error)], finishedAt: new Date().toISOString() }, null, 2), 'utf8')
  if (answerTimingTest) await writeFile(path.join(artifactDir, `directed-answer-timing-${voiceFlushTest ? 'voice' : 'manual'}-${process.env.E2E_EXECUTABLE?.trim() ? 'win-unpacked' : 'source'}.json`), JSON.stringify({ passed: false, errors: [String(error)], finishedAt: new Date().toISOString() }, null, 2), 'utf8')
  if (comparisonTest) await writeFile(path.join(artifactDir, `directed-comparison-${process.env.E2E_EXECUTABLE?.trim() ? 'win-unpacked' : 'source'}.json`), JSON.stringify({ passed: false, errors: [String(error)], finishedAt: new Date().toISOString() }, null, 2), 'utf8')
  if (historyDirectionTest) {
    await mkdir(artifactDir, { recursive: true })
    await writeFile(path.join(artifactDir, `practice-history-direction-${process.env.E2E_EXECUTABLE?.trim() ? 'win-unpacked' : 'source'}.json`), JSON.stringify({
      passed: false, build: process.env.E2E_EXECUTABLE?.trim() ? 'win-unpacked' : 'source',
      errors: [error instanceof Error ? error.message : String(error)], finishedAt: new Date().toISOString()
    }, null, 2), 'utf8')
  }
  throw error
} finally {
  if (application) await application.close().catch(() => undefined)
  if (voiceServer) await new Promise((resolve) => voiceServer.close(resolve))
  await rm(profile, { recursive: true, force: true })
}
