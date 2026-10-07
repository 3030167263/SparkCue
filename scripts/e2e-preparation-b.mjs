import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const root = path.resolve(import.meta.dirname, '..')
const executable = process.env.E2E_EXECUTABLE?.trim() || createRequire(import.meta.url)('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-preparation-b-'))
const artifacts = path.join(root, 'work', 'b-acceptance-20261006')
const results = []
let app
let proposalResponse = []
let requests = 0
const server = createServer(async (request, response) => {
  let content = ''
  for await (const chunk of request) content += chunk
  if (JSON.parse(content).messages?.[0]?.content) requests += 1
  response.writeHead(200, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(proposalResponse) } }] }))
})
const assert = (condition, message) => { if (!condition) throw new Error(message) }
try {
  await mkdir(artifacts, { recursive: true })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const fixture = async (name) => readFile(path.join(root, 'docs/p0/fixtures', name), 'utf8')
  const documents = await Promise.all([['cv', 'resume', 'resume.md'], ['jd', 'job-description', 'job-description.md'], ['work', 'project', 'project-material.md']].map(async ([id, type, file]) => ({ id, rootId: id, shortId: id.toUpperCase(), version: 1, name: file, type, content: await fixture(file), createdAt: 1_800_000_000_000, ...(type === 'job-description' ? { metadata: { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: await fixture(file) } } } : {}) })))
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ documents, sessions: [], importFeedback: [] }))
  app = await electron.launch({ executablePath: executable, args: process.env.E2E_EXECUTABLE ? [`--user-data-dir=${profile}`] : [root], cwd: root, env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile }, timeout: 45_000 })
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('dialog', (dialog) => dialog.accept())
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1366, 768))
  await page.getByTestId('window-chrome').waitFor()
  const nav = async (name) => {
    await page.locator('.project-section-tabs button').filter({ hasText: name }).click()
    await page.waitForTimeout(280)
  }
  const capture = async (name) => {
    await page.waitForTimeout(280)
    const geometry = await page.evaluate(() => {
      const panel = document.querySelector('.project-detail-panel')
      const visible = [...panel.querySelectorAll('p,small,label,summary,button')].filter((element) => {
        const box = element.getBoundingClientRect()
        return element.checkVisibility({ checkVisibilityCSS: true }) && box.width > 0 && box.height > 0 && box.top < innerHeight && box.bottom > 0
      })
      const scope = panel.querySelector('.practice-workbench,.simulation-workbench') ?? panel
      const buttons = [...scope.querySelectorAll('.primary-button')].filter((element) => element.checkVisibility({ checkVisibilityCSS: true }))
      return { width: innerWidth, height: innerHeight, rootHorizontalOverflow: document.documentElement.scrollWidth > innerWidth, rootVerticalOverflow: document.documentElement.scrollHeight > innerHeight, minimumFont: Math.min(...visible.map((element) => parseFloat(getComputedStyle(element).fontSize))), primaryVisible: buttons.some((element) => { const box = element.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight }), scrollOwners: [...panel.querySelectorAll('*')].filter((element) => /auto|scroll/.test(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight + 2).map((element) => element.className) }
    })
    assert(!geometry.rootHorizontalOverflow && !geometry.rootVerticalOverflow, `${name} 根页面溢出：${JSON.stringify(geometry)}`)
    assert(geometry.minimumFont >= 13, `${name} 存在小于13px的文字：${JSON.stringify(geometry)}`)
    results.push({ name, ...geometry })
    await page.screenshot({ path: path.join(artifacts, `${name}.png`) })
  }
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await page.getByRole('button', { name: '新建项目', exact: true }).click()
  const wizard = page.getByTestId('project-wizard')
  await wizard.locator('.project-form-grid input').nth(0).fill('星云智研')
  await wizard.locator('.project-form-grid input').nth(1).fill('AI 产品经理')
  const next = async () => wizard.getByRole('button', { name: '下一步' }).click()
  await next(); await wizard.locator('.project-form-grid input').first().fill('一面'); await next()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'resume.md' }).click(); await next()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'job-description.md' }).click(); await next()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'project-material.md' }).click(); await next(); await next()
  await wizard.getByRole('button', { name: '确认创建项目' }).click(); await wizard.waitFor({ state: 'detached' })
  await capture('01-overview-1366')
  await nav('能力卡片')
  const cards = page.getByTestId('capability-cards-workbench')
  assert(!await cards.getByLabel('使用 AI 补充识别').isChecked(), 'AI扫描没有默认关闭')
  await cards.getByRole('button', { name: '扫描并生成候选卡片' }).click()
  await cards.getByText(/张候选卡片/).waitFor()
  assert(requests === 0, '本地扫描意外调用了模型')
  await cards.getByRole('button', { name: '确认这张卡片' }).click()
  await capture('02-cards-1366')
  await nav('岗位匹配')
  const matrix = page.getByTestId('job-capability-matrix')
  await matrix.getByRole('button', { name: '生成岗位匹配矩阵' }).click()
  await matrix.getByText(/明确要求 5 项、职责推断 4 项/).waitFor()
  assert(await matrix.locator('.job-matrix-list > button').count() === 9, '通用框架没有默认收起')
  await capture('03-matrix-1366')
  const state = await page.evaluate(() => window.interviewApi.state.load())
  const first = state.jobCapabilities.find((row) => row.sourceLevel === 'jd-explicit')
  proposalResponse = [{ name: '审核后的客户研究方向', definition: '把用户诉求转成可验证的方案；这是准备建议，不是公司官方评分。', sourceLevel: first.sourceLevel, quote: first.sourceAnchor.quote, importance: 'high', observationCriteria: ['提供一段真实用户研究场景', '讲清自己的行动和验证结果'], questionDirections: ['用户研究'], links: [] }]
  const endpoint = `http://127.0.0.1:${server.address().port}/chat/completions`
  await page.evaluate(async ({ endpoint }) => {
    const state = await window.interviewApi.state.load()
    state.providers.push({ id: 'b-local-fixture', name: '本地合成接口', kind: 'openai-compatible', endpoint, model: 'fixture', enabled: true, temperature: .1, maxOutputTokens: 500 })
    state.settings.activeProviderId = 'b-local-fixture'
    await window.interviewApi.secrets.set('b-local-fixture', 'synthetic-local-fixture-only')
    await window.interviewApi.state.save(state)
  }, { endpoint })
  await page.reload(); await page.getByTestId('window-chrome').waitFor()
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click(); await nav('岗位匹配')
  await matrix.getByRole('button', { name: 'AI 深度分析（可选）' }).click()
  await matrix.getByRole('heading', { name: '审核 AI 提出的岗位方向' }).waitFor()
  assert((await page.evaluate(() => window.interviewApi.state.load())).jobCapabilities.length === state.jobCapabilities.length, '未审核的AI结果覆盖了原分析')
  const proposal = matrix.locator('.preparation-proposal')
  await proposal.locator('summary').first().click()
  await proposal.getByLabel('方向名称').fill('用户已审核的研究方向')
  await proposal.getByRole('button', { name: '确认采用' }).click()
  await matrix.getByText('已采用审核后的岗位方向', { exact: false }).waitFor()
  const adopted = (await page.evaluate(() => window.interviewApi.state.load())).jobCapabilities
  assert(adopted.some((row) => row.name === '用户已审核的研究方向' && row.analysisSource === 'model-assisted' && row.observationCriteria.length === 2), '审核修改没有保存')
  await nav('准备任务'); await capture('04-tasks-1366')
  await nav('定向练习'); await capture('05-practice-1366')
  await nav('模拟面试'); await capture('06-simulation-1366')
  const setup = page.getByTestId('simulation-plan-setup')
  await setup.getByRole('button', { name: '生成并预览模拟计划' }).click()
  const preview = page.getByTestId('simulation-plan-preview')
  await preview.getByRole('heading', { name: '结构化模拟计划' }).waitFor()
  assert(await preview.locator('.simulation-question-plan').count() > 0, '没有模拟问题')
  assert(await preview.locator('.simulation-source-list:visible').count() === 0, '问题依据未默认折叠')
  await capture('07-plan-1366')
  await preview.getByRole('button', { name: '确认并保存计划' }).click()
  await preview.getByRole('heading', { name: '模拟计划已确认' }).waitFor()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1920, 1080))
  await capture('08-plan-1920')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(true))
  assert(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen()), '窗口未进入全屏')
  await capture('09-plan-fullscreen')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(false))
  await nav('准备任务')
  const tasks = page.getByTestId('preparation-tasks-workbench')
  const completeFact = async (title, content, verified) => {
    await tasks.getByRole('button', { name: '新建任务', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '新建准备任务' })
    await dialog.getByLabel('任务标题').fill(title)
    await dialog.getByLabel('创建原因').fill('检查本人核实补充与普通笔记的发送边界。')
    await dialog.getByRole('button', { name: '创建任务', exact: true }).click()
    await tasks.getByLabel('完成内容', { exact: true }).fill(content)
    if (verified) await tasks.getByLabel('我确认这是本人真实事实，可用于本项目后续正式回答').check()
    await tasks.getByRole('button', { name: '保存产物并完成' }).click()
    await tasks.getByText('已保存完成材料并刷新待办', { exact: false }).waitFor()
  }
  await completeFact('普通准备笔记', 'B_NOTE_ONLY_不应进入模型的笔记内容', false)
  await completeFact('本人核实的服务经历', 'B_VERIFIED_FACT_我核实了本人处理客户投诉的记录。', true)
  await page.evaluate(async () => {
    const state = await window.interviewApi.state.load()
    state.settings.activeProviderId = 'mock'
    state.settings.asr.mode = 'demo'
    state.settings.groundingLevel = 5
    await window.interviewApi.state.save(state)
  })
  await page.reload(); await page.getByTestId('window-chrome').waitFor()
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await page.getByRole('button', { name: '开始正式面试', exact: true }).click()
  await page.getByRole('button', { name: '开始面试', exact: true }).click()
  await page.getByText('实时面试进行中', { exact: true }).waitFor()
  const question = '请介绍本场已核实的客服经历。'
  await page.getByPlaceholder('输入测试问题…').fill(question)
  await page.getByPlaceholder('输入测试问题…').press('Enter')
  let answer
  let latest
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    latest = await page.evaluate(() => window.interviewApi.state.load())
    answer = latest.sessions.flatMap((session) => session.answers).find((item) => JSON.stringify(item.promptTrace ?? {}).includes('B_VERIFIED_FACT_'))
    if (answer) break
    await page.waitForTimeout(150)
  }
  assert(answer, `补充未进入正式请求：${JSON.stringify({ tasks: latest.preparationTasks.map((task) => ({ title: task.title, status: task.status, verified: task.artifact?.useAsPersonalFact, project: task.projectId, snapshot: task.projectSnapshotId })), answers: latest.sessions.flatMap((session) => session.answers).map((item) => ({ question: item.question, trace: Boolean(item.promptTrace) })) })}`)
  const trace = JSON.stringify(answer.promptTrace)
  assert(answer.capabilityCardIds?.length > 0, '未覆盖能力卡片已参与正式回答的补充事实路径')
  assert(trace.includes('B_VERIFIED_FACT_'), '明确确认的补充没有进入正式请求')
  assert(!trace.includes('B_NOTE_ONLY_'), '普通准备笔记意外进入正式请求')
  await page.getByRole('button', { name: '结束面试', exact: true }).click()
  await page.getByText('历史面试', { exact: true }).waitFor()
  assert(errors.length === 0, `渲染异常：${errors.join('; ')}`)
  assert(requests === 1, '可选岗位分析没有严格发起一次本地合成请求')
  await writeFile(path.join(artifacts, 'desktop-checks.json'), JSON.stringify({ passed: true, requests, verifiedPersonalFacts: true, results, scope: 'Isolated synthetic fixtures, Mock and loopback model only; no user keys or external cloud calls.' }, null, 2))
  console.log(JSON.stringify({ passed: true, screenshots: results.length, requests, verifiedPersonalFacts: true, results }, null, 2))
} finally {
  if (app) await app.close().catch(() => undefined)
  await new Promise((resolve) => server.close(resolve))
  await rm(profile, { recursive: true, force: true })
}
