import { _electron as electron } from 'playwright-core'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { captureAnswerWindow } from './answer-fullscreen-check.mjs'

// Actual Electron IPC / encrypted fixture secret / localhost transport / restart.
// Deliberately never read a real profile or invoke a cloud provider.
const root = path.resolve(import.meta.dirname, '..'), require = createRequire(import.meta.url)
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-evaluation-ipc-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR?.trim()
  ? path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR) : path.join(root, 'work/p0/phase-5B', String(Date.now()))
const fixtureModule = path.join(profile, 'fixture.mjs')
const uiChecks = process.argv.includes('--ui-checks')
await build({ stdin: { contents: [
  "export * from './src/shared/defaults'", "export * from './src/shared/interviewProjects'",
  "export * from './src/shared/practice'", "export * from './src/shared/simulationPlanner'",
  "export * from './src/shared/simulationRuntime'", "export * from './src/shared/documentIdentity'",
  "export * from './tests/fixtures/simulationRuntime'"
].join('\n'), resolveDir: root, sourcefile: 'evaluation-fixture.ts' }, bundle: true, platform: 'node', format: 'esm', outfile: fixtureModule })
const shared = await import(pathToFileURL(fixtureModule).href)
const MAIN = '我负责需求分析，整理了用户反馈，并说明具体问题。'
const FOLLOW = '研发同事负责上线，我没有开发权限；整体结果是团队成果，不能全部归功于我。'
const checks = [], requests = [], pageErrors = [], processErrors = []
let application, page, mode = 'success', pendingReply, repairSent = false
const assert = (value, message) => { if (!value) throw new Error(message) }
const mark = (name) => checks.push(name)
const server = createServer(async (req, res) => {
  try {
    let text = ''; for await (const part of req) text += part
    const body = JSON.parse(text); requests.push(body)
    const prompt = body.messages[0].content
    assert(!prompt.includes('synthetic-evaluation-only-key'), '合成密钥进入请求正文')
    if (mode === 'http') { res.writeHead(401); res.end('fixture permission denied'); return }
    const respond = () => {
      if (res.destroyed) return
      const rubricText = prompt.split('锁定等级标准 rubrics：\n')[1].split('\n\n')[0]
      const turnText = prompt.split(prompt.includes('本题主答与追答 answerTurns') ? '本题主答与追答 answerTurns：\n' : '本题全部已提交回答（仅用于累计质量观察；dimensions 和 newFacts 仍只引用当前回答）：\n')[1].split('\n\n')[0]
      const rubrics = JSON.parse(rubricText), turns = JSON.parse(turnText), turn = turns.at(-1)
      const quality = rubrics.map((rubric) => ({ dimensionId: rubric.dimensionId, criteria: rubric.criteria.map((criterion) => ({
        criterionId: criterion.id, status: mode === 'partial' && criterion.tier === 'advanced' ? 'partial' : 'fulfilled', evidence: [{ answerTurnId: turn.id, quote: turn.actualAnswer }],
        reason: '本机合成协议观察，仅验证代码路径，不证明真实模型评价质量。', improvement: mode === 'partial' && criterion.tier === 'advanced' ? '补充真实职责边界与验证条件。' : ''
      })) }))
      let payload = prompt.includes('回答覆盖判断器') ? {
        dimensions: rubrics.map((rubric) => ({ dimensionId: rubric.dimensionId, coverage: 'sufficient', evidenceQuote: turn.actualAnswer,
          missingContent: '', followUpSuggestion: '', followUpIntent: '' })),
        newFacts: [{ statement: '成果归因需要本人核实', evidenceQuote: turn.actualAnswer }], quality
      } : { strengths: [{ point: '说清团队贡献边界', evidenceQuote: FOLLOW }], improvements: [], quality }
      if (mode === 'repair' && !repairSent) { repairSent = true; payload = { malformed: true } }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }))
    }
    if (mode === 'hold') pendingReply = respond
    else respond()
  } catch (error) { res.writeHead(500); res.end(error.message) }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const endpoint = `http://127.0.0.1:${server.address().port}/v1/chat/completions`
async function launch() {
  application = await electron.launch({ executablePath: require('electron'), args: [root], cwd: root,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }, timeout: 45000 })
  application.process().stderr?.on('data', (part) => processErrors.push(part.toString()))
  page = await application.firstWindow(); page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.getByTestId('window-chrome').waitFor()
}
async function state() { return page.evaluate(() => window.interviewApi.state.load()) }
async function save(value) { return page.evaluate((input) => window.interviewApi.state.save(input), value) }
try {
  await mkdir(artifacts, { recursive: true })
  const initial = structuredClone(shared.createDefaultState()), now = Date.now()
  initial.documents = await Promise.all(['resume.md', 'job-description.md'].map(async (name, index) => {
    const content = await readFile(path.join(root, 'docs/p0/fixtures', name), 'utf8')
    return { id: ['cv-grade', 'jd-grade'][index], rootId: ['cv-grade', 'jd-grade'][index], version: 1,
      shortId: ['CV-GRADE', 'JD-GRADE'][index], name, content, contentHash: shared.fingerprintContent(content),
      type: ['resume', 'job-description'][index], createdAt: now,
      ...(index ? { metadata: { jobDescription: { companyName: '合成公司', jobTitle: '产品经理', jobRequirements: content } } } : {}) }
  }))
  const project = shared.createInterviewProject(initial.documents, { companyName: '合成公司', targetRole: '产品经理', round: '验证',
    primaryResumeId: initial.documents[0].id, jobDescriptionId: initial.documents[1].id, supplementaryResumeIds: [], workMaterialIds: [] }, now + 1)
  initial.projects = [project]
  const settings = { ...shared.runtimePlan().settings, projectId: project.id }
  const simulationPlan = shared.confirmSimulationPlan(shared.createSimulationPlan({ project, cards: [], capabilities: [], previousSessions: [], settings }, now + 2), now + 3)
  let simulation = shared.startSimulationSession(shared.prepareSimulationSession(shared.createSimulationSession(simulationPlan, {}, now + 3), now + 4), now + 5)
  simulation = shared.beginSimulationAnswer(simulation, now + 6)
  simulation = shared.submitSimulationAnswer(simulation, { actualAnswer: MAIN, inputMode: 'manual', voiceRecorded: false }, now + 7)
  simulation = shared.applySimulationEvaluation(simulation, shared.coverageCandidate(simulation, { 'role-clarity': 'missing' }, MAIN, now + 8), now + 9)
  assert(simulation.state === 'FOLLOW_UP', '合成主答未进入真实追问流程')
  simulation = shared.submitSimulationAnswer(shared.beginSimulationAnswer(simulation, now + 10), { actualAnswer: FOLLOW, inputMode: 'manual', voiceRecorded: false }, now + 11)
  const practicePlan = shared.createPracticePlan({ project, cards: [], capabilities: [], primaryDirection: '问题分析',
    questionCount: 3, answerLength: 'standard', usePreviousWeakQuestions: false, previousSessions: [] }, now + 12)
  let practice = shared.startPracticeSession(shared.createPracticeSession(practicePlan, now + 13), now + 14)
  practice = shared.recordPracticeResponse(practice, { actualAnswer: MAIN, followUpAnswer: FOLLOW, inputMode: 'manual' }, now + 15)
  practice = shared.cancelPracticeSession(practice, now + 16)
  initial.practiceSessions = [practice]; initial.simulationPlans = [simulationPlan]; initial.simulationSessions = [simulation]
  project.links.practiceSessionIds = [practice.id]; project.links.simulationPlanIds = [simulationPlan.id]; project.links.simulationSessionIds = [simulation.id]
  const fixtureProvider = initial.providers.find((item) => item.id === 'custom-openai')
  Object.assign(fixtureProvider, { endpoint, enabled: true, model: 'synthetic-evaluation', maxOutputTokens: 4000 })
  initial.settings.activeProviderId = fixtureProvider.id
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify(initial))
  await launch()
  await page.evaluate(async () => window.interviewApi.secrets.set('custom-openai', 'synthetic-evaluation-only-key'))
  const recovered = await state()
  assert(recovered.simulationSessions[0].state === 'ERROR', '启动后未按真实流程恢复未完成评价')
  recovered.simulationSessions[0] = shared.retrySimulationEvaluation(recovered.simulationSessions[0], now + 20)
  await save(recovered)
  mark('启动恢复未完成评价，实际回答保留并通过重试状态重新评估')
  const evaluate = () => page.evaluate((input) => window.interviewApi.simulation.evaluate(input), { sessionId: simulation.id, answerTurnId: simulation.questionRuns[0].answerTurns.at(-1).id })
  const simulationResult = await evaluate()
  const trace = simulationResult.candidate.evaluationTrace
  assert(requests.length === 1 && JSON.stringify(trace.preview) === JSON.stringify(trace.requests[0])
    && JSON.stringify(trace.requests[0].providerRequest.body) === JSON.stringify(requests[0]), '模拟预览/请求/Trace 不一致')
  assert(trace.answerTurnIds.length === 2 && trace.preview.messages[0].content.includes(MAIN) && trace.preview.messages[0].content.includes(FOLLOW), '主答追答未全部传入')
  const simulationSaved = shared.applySimulationEvaluation(simulation, simulationResult.candidate, now + 30)
  let value = await state(); value.simulationSessions = [simulationSaved]; await save(value)
  assert((await state()).simulationSessions[0].questionRuns[0].qualityAssessments.every((item) => item.level === 'strong'), '累计等级未保存')
  assert((await state()).simulationSessions[0].pendingFacts.at(-1).status === 'pending-confirmation', '评价擅自确认新事实')
  mark('模拟实际 IPC：主答追答合并、传输与 Trace 一致、等级和待核实新事实保存')
  const coached = await page.evaluate((input) => window.interviewApi.practice.coach(input), { sessionId: practice.id, questionId: practice.plan.questions[0].id })
  assert(coached.strengths[0].evidenceQuote === FOLLOW && coached.qualityAssessments.every((item) => item.level === 'strong'), '练习遗漏追答')
  assert(JSON.stringify(coached.evaluationTrace.requests[0].providerRequest.body) === JSON.stringify(requests[1]), '练习实际请求 Trace 不一致')
  value = await state(); value.practiceSessions[0].reviews[0].aiCoach = coached; await save(value)
  mark('定向练习实际 IPC：引用追答原句、独立等级及请求保存')
  const goodState = await state()
  for (const target of ['practice', 'simulation']) {
    const corrupted = structuredClone(goodState)
    if (target === 'practice') corrupted.practiceSessions[0].reviews[0].aiCoach.qualityAssessments[0].level = 'insufficient'
    else corrupted.simulationSessions[0].questionRuns[0].modelCandidates.at(-1).evaluationTrace.requests[0].providerRequest.body.Authorization = 'synthetic-forbidden-field'
    let refused = false
    try { await save(corrupted) } catch { refused = true }
    assert(refused, `${target} 无效等级/认证字段被存储接受`)
    assert(JSON.stringify(await state()) === JSON.stringify(goodState), `${target} 拒绝无效保存后改变了原数据`)
  }
  mark('实际存储拒绝伪造等级与认证字段，拒绝后原数据不变')
  await application.close(); application = undefined; await launch()
  value = await state()
  assert(JSON.stringify(value.practiceSessions[0].reviews[0].aiCoach) === JSON.stringify(coached), '重启后练习评价变更')
  assert(JSON.stringify(value.simulationSessions[0].questionRuns[0].modelCandidates.at(-1).evaluationTrace) === JSON.stringify(trace), '重启后模拟 Trace 变更')
  assert(value.sessions.length === 0 && value.capabilityCards.length === 0, '污染正式面试或卡片')
  mark('实际关闭重启后等级、标准、请求原样保留，不写正式记录或确认卡片')
  value.simulationSessions = [simulation]; await save(value)
  mode = 'repair'; const repaired = await evaluate()
  assert(repaired.candidate.evaluationTrace.requests.length === 2 && requests.length === 4, '格式修正未限定一次')
  mark('一次格式修正，两份实际请求均记录')
  mode = 'http'; let message = ''
  try { await evaluate() } catch (error) { message = error.message }
  assert(message.includes('401') && requests.length === 5 && (await state()).simulationSessions[0].state === 'EVALUATING', 'HTTP 错误重发或丢失回答')
  mark('HTTP 失败不修正、不误完成，回答保留')
  mode = 'hold'; pendingReply = undefined
  await page.evaluate((input) => { window.__evaluationTest = window.interviewApi.simulation.evaluate(input).then(() => ({ ok: true }), (error) => ({ ok: false, message: error.message })) }, { sessionId: simulation.id, answerTurnId: simulation.questionRuns[0].answerTurns.at(-1).id })
  await page.waitForFunction(() => Boolean(window.__evaluationTest))
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { clearInterval(interval); reject(new Error('本机请求未到达受控响应屏障')) }, 10000)
    const interval = setInterval(() => { if (pendingReply) { clearInterval(interval); clearTimeout(timeout); resolve() } }, 20)
  })
  value = await state(); value.simulationSessions[0] = shared.cancelSimulationSession(value.simulationSessions[0], now + 40); await save(value)
  pendingReply(); const late = await page.evaluate(() => window.__evaluationTest)
  assert(!late.ok && late.message.includes('过期评价') && (await state()).simulationSessions[0].state === 'CANCELLED', '迟到评价改变已取消状态')
  mark('取消后释放受控响应，迟到评价拒绝并保留实际回答')
  value = await state(); value.simulationSessions = [simulation]; value.settings.activeProviderId = 'mock'; await save(value)
  const before = requests.length, mock = await evaluate()
  assert(requests.length === before && mock.candidate.evaluationTrace.requests.length === 0 && mock.candidate.evaluationTrace.status === 'local-unassessed', 'Mock 冒充真实评价')
  mark('Mock 不联网、不伪造质量等级或实际请求')
  if (uiChecks) {
    mode = 'partial'
    value = await state(); value.settings.activeProviderId = fixtureProvider.id
    value.practiceSessions = [practice]; value.simulationSessions = [simulation]; await save(value)
    const candidate = (await evaluate()).candidate
    value = await state(); value.simulationSessions = [shared.cancelSimulationSession(shared.applySimulationEvaluation(simulation, candidate, now + 50), now + 51)]; await save(value)
    await page.reload()
    await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
    await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
    const directedReview = page.getByTestId('directed-practice-review')
    await directedReview.getByRole('button', { name: '评价本题回答', exact: true }).click()
    await page.waitForFunction(async () => (await window.interviewApi.state.load()).practiceSessions[0]?.reviews[0]?.qualityApplied)
    const savedReview = (await state()).practiceSessions[0].reviews[0]
    assert(savedReview.preparationTaskIds.length > 0, '实际界面评价未关联具体观察任务')
    assert((await directedReview.locator('.answer-review-turns').innerText()).includes(FOLLOW), '定向复盘未展示追答')
    assert((await directedReview.getByTestId('answer-quality-details').innerText()).includes('清晰完整'), '定向等级未展示')
    assert((await directedReview.locator('.answer-review-tasks').innerText()).includes('完成标准'), '具体任务完成标准不可见')
    await directedReview.getByRole('button', { name: '查看 AI 评价请求', exact: true }).click()
    let dialog = page.getByRole('dialog', { name: '回答评价请求详情' })
    await dialog.getByRole('button', { name: '脱敏原始请求' }).click()
    assert((await dialog.locator('pre').innerText()).includes(FOLLOW) && !(await dialog.innerText()).includes('synthetic-evaluation-only-key'), '请求详情未记录追答或泄露合成密钥')
    await captureAnswerWindow(application, path.join(artifacts, 'quality-request-dialog.png'))
    await page.keyboard.press('Escape')
    assert(await directedReview.getByRole('button', { name: '查看 AI 评价请求', exact: true }).evaluate((button) => document.activeElement === button), '关闭评价详情没有恢复焦点')
    mark('实际定向评价按钮：累计等级、精确任务、追答展示、请求详情和 Escape 焦点')
    const geometry = []
    async function checkView(kind) {
      for (const [width, height, zoom] of [[1366,768,1],[1920,1080,1],[1366,768,1.25],[1366,768,1.5]]) {
        await application.evaluate(({ BrowserWindow }, size) => { const w = BrowserWindow.getAllWindows()[0]; w.webContents.setZoomFactor(size.zoom); w.setContentSize(size.width,size.height) }, { width,height,zoom })
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        await page.getByTestId('answer-quality-details').first().evaluate((element) => {
          const list = element.closest('.practice-review-list,.structured-review-list')
          list.scrollTo({ top: list.scrollTop + element.getBoundingClientRect().top - list.getBoundingClientRect().top, behavior: 'instant' })
        })
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const metric = await page.getByTestId('answer-quality-details').first().evaluate((element) => {
          const list = element.closest('.practice-review-list,.structured-review-list')
          const cards = [...element.querySelectorAll('.answer-quality-dimension,.answer-quality-criterion')]
          const rect = list.getBoundingClientRect(), title = element.querySelector('h4').getBoundingClientRect()
          return { rootOverflow: document.documentElement.scrollHeight > innerHeight + 2 || document.documentElement.scrollWidth > innerWidth + 2,
            listHeight: list.clientHeight, requiredListHeight: Math.min(180, innerHeight * .3),
            gradeVisible: title.top >= rect.top - 2 && title.bottom <= rect.bottom && title.top >= 0 && title.bottom <= innerHeight,
            rounded: cards.every((card) => parseFloat(getComputedStyle(card).borderRadius) >= 14),
            readable: [...element.querySelectorAll('p,summary,blockquote,header span')].every((item) => parseFloat(getComputedStyle(item).fontSize) >= 13),
            contentOverflow: cards.some((card) => card.scrollWidth > card.clientWidth + 2) }
        })
        await captureAnswerWindow(application, path.join(artifacts, `quality-${kind}-${width}-${zoom}.png`))
        assert(!metric.rootOverflow && metric.rounded && metric.readable && !metric.contentOverflow && metric.gradeVisible && metric.listHeight >= metric.requiredListHeight, `${kind} 评价卡片布局不符：${JSON.stringify({width,height,zoom,...metric})}`)
        geometry.push({kind,width,height,zoom,...metric})
      }
      await application.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.webContents.setZoomFactor(1); w.setContentSize(1366,768) })
    }
    await checkView('directed')
    const beforeReviewSave = await state()
    await application.evaluate(({ ipcMain }) => {
      // Test-only IPC fault injection in the isolated profile. Retain the real
      // handler so explicit retry verifies the normal persistence path.
      globalThis.reviewSaveHandler = ipcMain._invokeHandlers.get('state:save')
      globalThis.reviewSaveAttempts = 0
      if (!globalThis.reviewSaveHandler) throw new Error('Missing state save handler')
      ipcMain.removeHandler('state:save')
      ipcMain.handle('state:save', () => { globalThis.reviewSaveAttempts++; throw new Error('合成复盘保存失败') })
    })
    await page.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()
    const simulationReview = page.getByTestId('structured-simulation-review')
    await simulationReview.waitFor()
    await simulationReview.getByRole('alert').filter({ hasText: '逐题复盘尚未保存' }).waitFor()
    assert(await simulationReview.getByRole('button', { name: '重试保存复盘', exact: true }).isVisible(), '保存失败没有明确重试入口')
    const failedReviewSave = await state()
    assert(JSON.stringify(failedReviewSave.simulationSessions) === JSON.stringify(beforeReviewSave.simulationSessions), '复盘保存失败改变已提交实际回答')
    assert(JSON.stringify(failedReviewSave.preparationTasks) === JSON.stringify(beforeReviewSave.preparationTasks), '保存失败仍将新任务落盘')
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 400)))
    assert(await application.evaluate(() => globalThis.reviewSaveAttempts) === 1, '保存失败出现自动重试循环')
    await application.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('state:save'); ipcMain.handle('state:save', globalThis.reviewSaveHandler)
      delete globalThis.reviewSaveHandler
    })
    await simulationReview.getByRole('button', { name: '重试保存复盘', exact: true }).click()
    await page.waitForFunction(async () => Boolean((await window.interviewApi.state.load()).simulationSessions[0]?.review))
    await simulationReview.getByRole('status').filter({ hasText: '逐题复盘已保存' }).waitFor()
    assert(await simulationReview.getByRole('button', { name: '重试保存复盘', exact: true }).count() === 0, '保存成功后仍显示失败重试')
    mark('复盘保存失败不循环重试、不改变实际回答；明确重试后保存成功')
    assert((await simulationReview.getByTestId('answer-quality-details').first().innerText()).includes('清晰完整'), '模拟累计等级未展示')
    assert((await simulationReview.locator('.structured-review-tasks').first().innerText()).includes('改进'), '模拟具体观察任务缺失')
    await checkView('simulation')
    await simulationReview.getByRole('button', { name: /查看第 .* 次评价请求/ }).first().click()
    dialog = page.getByRole('dialog', { name: '回答评价请求详情' })
    await dialog.waitFor(); assert((await dialog.innerText()).includes(FOLLOW), '模拟请求详情没有保存追答')
    await page.keyboard.press('Escape')
    mark('模拟累计复盘与请求入口；两种复盘四组尺寸/缩放、13px 说明及统一圆角')
    await page.locator('.project-section-tabs button').filter({ hasText: '准备任务' }).click()
    const tasksPanel = page.getByTestId('preparation-tasks-workbench')
    await tasksPanel.waitFor()
    await tasksPanel.locator('.preparation-list button').filter({ hasText: '改进' }).first().click()
    assert((await tasksPanel.getByTestId('preparation-task-detail').innerText()).includes('本题观察标准'), '任务详情未展示锁定观察标准')
    const beforeRestart = await state()
    await application.close(); application = undefined; await launch()
    assert(JSON.stringify((await state()).preparationTasks) === JSON.stringify(beforeRestart.preparationTasks), '质量任务重启后改变')
    assert((await state()).practiceSessions[0].reviews[0].qualityApplied, '质量复盘重启后丢失')
    await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
    await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
    assert((await page.getByTestId('answer-quality-details').innerText()).includes('清晰完整'), '重启后等级不可查看')
    mark('具体观察任务可查看，实际关闭重启后等级、任务和请求保留')
    await writeFile(path.join(artifacts, 'geometry.json'), JSON.stringify(geometry, null, 2))
  }
  assert(pageErrors.length === 0, `页面错误：${pageErrors.join('；')}`)
  await application.close(); application = undefined
  assert(!/Object has been destroyed|UnhandledPromiseRejectionWarning/.test(processErrors.join('')), '关闭桌面时出现后台窗口发送异常')
  mark('真实关闭后后台状态不访问已销毁窗口')
  await writeFile(path.join(artifacts, 'result.json'), JSON.stringify({ ok: true, checks, requestCount: requests.length, pageErrors,
    shutdownErrors: [],
    boundary: 'localhost 合成协议与实际 IPC、存储、重启验证，不证明真实云端语义或物理语音质量。' }, null, 2))
  console.log(JSON.stringify({ ok: true, checks, artifacts }, null, 2))
} catch (error) {
  await mkdir(artifacts, { recursive: true })
  await writeFile(path.join(artifacts, 'result.json'), JSON.stringify({ ok: false, checks, message: error.message, pageErrors,
    processErrors: processErrors.join('').slice(-5000), pageText: await page?.locator('body').innerText().catch(() => '') }, null, 2))
  throw error
} finally {
  pendingReply?.(); await application?.close().catch(() => {}); await new Promise((resolve) => server.close(resolve))
  await rm(profile, { recursive: true, force: true })
}
