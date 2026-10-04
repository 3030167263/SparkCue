import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { createHash } from 'node:crypto'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-60m-soak-'))
const reportDir = path.join(projectDir, 'work', 'p0', 'phase-10')
const progressFile = path.join(reportDir, 'soak-progress.json')
const durationMs = Number(process.env.SPARKCUE_SOAK_DURATION_MS) || 60 * 60 * 1000
const checkIntervalMs = Number(process.env.SPARKCUE_SOAK_CHECK_INTERVAL_MS) || 60 * 1000
const questions = [
  '你如何推进跨团队项目落地？', '你怎样确认用户需求是真实的？',
  '你面对过什么项目风险，如何处理？', '请说说一次需求取舍的依据。',
  '你如何跟研发团队达成一致？', '你用什么指标评价项目效果？',
  '请谈谈一次用户反馈带来的改变。', '你如何规划下一版产品？',
  '项目延期时你会怎样沟通？', '你如何验证 AI 功能的质量？',
  '请介绍一次困难的协作经历。', '你从这次项目中学到了什么？'
]
let application
let completed = false
let progress = { startedAt: '', elapsedMs: 0, checks: 0, promptsSent: 0, errors: [], runtimeEvents: [] }
progress.build = {
  kind: process.env.E2E_EXECUTABLE?.trim() ? 'win-unpacked' : 'source',
  executable,
  executableSha256: createHash('sha256').update(await readFile(executable)).digest('hex'),
  ...(process.env.E2E_EXECUTABLE?.trim() ? { appAsarSha256: createHash('sha256').update(await readFile(path.join(path.dirname(executable), 'resources', 'app.asar'))).digest('hex') } : {})
}

function assert(condition, message) { if (!condition) throw new Error(message) }
async function waitForSavedAnswer(page, question, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const current = state.sessions.find((item) => !item.endedAt)
    const matches = current?.answers.filter((item) => item.question === question) ?? []
    if (matches.length === 1) return
    if (matches.length > 1) throw new Error(`同一个手动问题重复生成：${question}`)
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`手动问题在 ${timeoutMs}ms 内未保存答案：${question}`)
}
async function saveProgress() {
  await writeFile(progressFile, JSON.stringify({ ...progress, updatedAt: new Date().toISOString(), completed }, null, 2), 'utf8')
}

try {
  await mkdir(reportDir, { recursive: true })
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({
    documents: [
      { id: 'soak-resume', rootId: 'soak-resume', version: 1, shortId: 'CV-SOAK', contentHash: 'soak-resume-hash', name: '长时验收简历.md', type: 'resume', createdAt: 1_800_000_000_000, content: '个人概况\n产品经理，负责用户研究和产品交付。\n\n项目经历\n我负责智能客服项目的需求拆解、跨团队协作和上线复盘。' },
      { id: 'soak-jd', rootId: 'soak-jd', version: 1, shortId: 'JD-SOAK', contentHash: 'soak-jd-hash', name: '长时验收JD.md', type: 'job-description', createdAt: 1_800_000_001_000, content: '公司：星云智研\n岗位：AI 产品经理\n岗位职责：负责用户研究、需求分析、跨团队交付和效果验证。', metadata: { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: '负责用户研究、需求分析、跨团队交付和效果验证。' } } }
    ], importFeedback: [], sessions: []
  }), 'utf8')
  application = await electron.launch({
    executablePath: executable,
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${profile}`] : [projectDir],
    cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    timeout: 90_000
  })
  const page = await application.firstWindow()
  page.on('pageerror', (error) => progress.errors.push(`renderer: ${error.message}`))
  page.on('crash', () => progress.runtimeEvents.push({ at: new Date().toISOString(), type: 'renderer-crash' }))
  page.on('close', () => progress.runtimeEvents.push({ at: new Date().toISOString(), type: 'window-close' }))
  page.on('load', () => progress.runtimeEvents.push({ at: new Date().toISOString(), type: 'page-load', url: page.url() }))
  page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) progress.runtimeEvents.push({ at: new Date().toISOString(), type: 'navigation', url: frame.url() }) })
  await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
  await page.getByPlaceholder('例如：产品经理').fill('AI 产品经理')
  await page.getByLabel('主简历编号').fill('CV-SOAK')
  await page.getByLabel('JD 编号').fill('JD-SOAK')
  await page.getByRole('button', { name: '识别并校验资料' }).click()
  await page.getByText('资料已准备就绪', { exact: true }).waitFor({ timeout: 10_000 })
  await page.getByRole('button', { name: '开始面试' }).click()
  await page.getByRole('button', { name: '结束面试' }).waitFor({ timeout: 15_000 })
  const started = Date.now()
  progress.startedAt = new Date(started).toISOString()
  await saveProgress()

  while (Date.now() - started < durationMs) {
    const remaining = durationMs - (Date.now() - started)
    await page.waitForTimeout(Math.min(checkIntervalMs, Math.max(100, remaining)))
    assert(!page.isClosed(), '60 分钟会话中窗口意外关闭')
    if (!(await page.getByRole('button', { name: '结束面试' }).isVisible())) {
      const backgroundRunning = await page.getByText('正在聆听面试官', { exact: true }).count() > 0
      const liveSession = await page.evaluate(() => window.interviewApi.state.load()).then((loaded) => loaded.sessions.some((item) => !item.endedAt), () => false)
      if (backgroundRunning && liveSession) {
        progress.runtimeEvents.push({ at: new Date().toISOString(), type: 'background-running-route-restored' })
        await page.locator('.sidebar nav button').filter({ hasText: '实时面试' }).click()
        await page.getByRole('button', { name: '结束面试' }).waitFor({ timeout: 10_000 })
      } else {
        const detail = await page.evaluate(() => ({ title: document.title, body: document.body?.innerText?.slice(0, 500), readyState: document.readyState, url: location.href })).catch((error) => ({ error: String(error) }))
        const state = await page.evaluate(() => window.interviewApi.state.load()).then((loaded) => ({ sessions: loaded.sessions.map((item) => ({ id: item.id, endedAt: item.endedAt, answers: item.answers.length, transcripts: item.transcripts.length })) }), (error) => ({ error: String(error) }))
        progress.diagnostic = { detail, state }
        await page.screenshot({ path: path.join(reportDir, 'soak-failure.png') }).catch(() => undefined)
        throw new Error(`60 分钟会话中面试状态丢失：${JSON.stringify({ detail, state, events: progress.runtimeEvents.slice(-5) })}`)
      }
    }
    if (process.env.SPARKCUE_SOAK_TEST_BACKGROUND_ROUTE === '1' && progress.checks === 0) {
      await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
    }
    progress.checks += 1
    progress.elapsedMs = Date.now() - started
    if (progress.checks % 5 === 0 && progress.promptsSent < questions.length) {
      const question = questions[progress.promptsSent]
      await page.getByPlaceholder('输入测试问题…').fill(question)
      await page.getByTitle('提交测试问题').click()
      await page.locator('.transcript-item').filter({ hasText: question }).last().waitFor({ timeout: 10_000 })
      await waitForSavedAnswer(page, question)
      progress.promptsSent += 1
    }
    await saveProgress()
  }

  await page.getByRole('button', { name: '结束面试' }).click()
  const saveDeadline = Date.now() + 60_000
  let persistedEnd = false
  while (Date.now() < saveDeadline) {
    const state = await page.evaluate(() => window.interviewApi.state.load())
    if (state.sessions.some((item) => Boolean(item.endedAt))) { persistedEnd = true; break }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  assert(persistedEnd, '长时会话结束后未持久化结束时间')
  await application.close()
  application = undefined
  const persisted = JSON.parse(await readFile(path.join(profile, 'interview-state.json'), 'utf8'))
  const savedSession = persisted.sessions.find((item) => item.endedAt && item.transcripts?.length >= progress.promptsSent)
  assert(savedSession, '长时会话未保存完整转写')
  const manualAnswerCounts = questions.slice(0, progress.promptsSent).map((question) => ({
    question,
    answers: savedSession.answers.filter((item) => item.question === question).length
  }))
  progress.answerCount = savedSession.answers.length
  progress.transcriptCount = savedSession.transcripts.length
  progress.manualAnswerCounts = manualAnswerCounts
  assert(manualAnswerCounts.every((item) => item.answers === 1), `长时会话问题有漏答或重复生成：${JSON.stringify(manualAnswerCounts.filter((item) => item.answers !== 1))}`)
  assert(new Set(savedSession.answers.map((item) => item.id)).size === savedSession.answers.length, '长时会话保存了重复答案 ID')
  assert(progress.errors.length === 0, `长时会话出现渲染异常：${progress.errors.join('；')}`)
  completed = true
  await saveProgress()
  process.stdout.write(JSON.stringify({ passed: true, elapsedMs: progress.elapsedMs, checks: progress.checks, promptsSent: progress.promptsSent, answerCount: progress.answerCount, savedSessions: persisted.sessions.length }, null, 2))
} catch (error) {
  progress.errors.push(error instanceof Error ? error.message : String(error))
  await saveProgress().catch(() => undefined)
  throw error
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
