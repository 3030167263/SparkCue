import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'

// Synthetic local transport only. Never read the user's profile or cloud keys.
const root = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-question-ui-'))
const artifacts = path.join(root, 'work/p0/phase-4D-ui', String(Date.now()))
const requests = [], errors = [], timers = new Set(), checks = []
let mode = 'success', application, page
function assert(value, message) { if (!value) throw new Error(message) }
function check(name) { checks.push(name) }
const server = createServer(async (req, res) => {
  let text = ''
  for await (const part of req) text += part
  const body = JSON.parse(text)
  requests.push(body)
  if (mode === 'error') { res.writeHead(401); res.end('synthetic permission failure'); return }
  const context = JSON.parse(body.messages.find((item) => item.role === 'user').content)
  const rows = context.slots.map((slot, index) => ({ slotId: slot.id,
    text: `如果在${slot.direction}中遇到${['资源冲突', '结果争议', '需求变更', '证据不足', '协作障碍', '交付风险', '信息变化', '目标调整', '用户反馈', '技术限制', '时间不足', '团队分歧'][index]}，你会怎样核对事实、选择行动并验证效果？`,
    questionType: 'business-case', sourceFactIds: [] }))
  const respond = () => { if (!res.destroyed) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ questions: rows }) } }] })) } }
  if (mode === 'delay') { const timer = setTimeout(() => { timers.delete(timer); respond() }, 1200); timers.add(timer) }
  else respond()
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const endpoint = `http://127.0.0.1:${server.address().port}/v1/chat/completions`
async function state() { return page.evaluate(() => window.interviewApi.state.load()) }
async function bank() { try { return JSON.parse(await readFile(path.join(profile, 'question-bank.json'), 'utf8')) } catch (error) { if (error.code === 'ENOENT') return { entries: [], batches: [] }; throw error } }
async function section(name) { await page.locator('.project-section-tabs button').filter({ hasText: name }).click() }
async function launch() {
  application = await electron.launch({ executablePath: require('electron'), args: [root], cwd: root,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }, timeout: 45000 })
  page = await application.firstWindow()
  page.on('pageerror', (error) => errors.push(error.message))
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1366, 768))
  await page.getByTestId('window-chrome').waitFor()
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
}
async function createProject() {
  await page.locator('.projects-page .primary-button, .project-list-panel .icon-button').first().click()
  const wizard = page.getByTestId('project-wizard')
  await wizard.locator('.project-form-grid input').nth(0).fill('星云智研')
  await wizard.locator('.project-form-grid input').nth(1).fill('AI 产品经理')
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-form-grid input').nth(0).fill('专业二面')
  await wizard.getByRole('button', { name: '下一步' }).click()
  for (const id of ['CV-P0', 'JD-P0', 'MAT-P0']) {
    await wizard.locator('.project-document-choice label').filter({ hasText: id }).click()
    await wizard.getByRole('button', { name: '下一步' }).click()
  }
  await wizard.getByText('必需资料齐全且可读').waitFor()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.getByRole('button', { name: '确认创建项目' }).click()
  await wizard.waitFor({ state: 'detached' })
  await section('能力卡片')
  const cards = page.getByTestId('capability-cards-workbench')
  await cards.getByRole('button', { name: '扫描并生成候选卡片' }).click()
  await cards.getByText(/张候选卡片/).waitFor()
  await cards.getByRole('button', { name: '确认这张卡片' }).click()
  await cards.getByText('已保存用户确认内容', { exact: false }).waitFor()
  await section('岗位匹配')
  await page.getByTestId('job-capability-matrix').getByRole('button', { name: '生成岗位匹配矩阵' }).click()
  await page.getByTestId('job-capability-matrix').getByText(/明确要求 5 项、职责推断 4 项/).waitFor()
}
const setup = () => page.getByTestId('directed-practice-setup')
const plan = () => page.getByTestId('directed-practice-plan')
const controls = () => page.getByTestId('question-generation-controls')
const generate = () => setup().getByRole('button', { name: '生成并预览题目计划' }).click()
async function reconfigure() { await plan().getByRole('button', { name: '重新配置' }).click(); await setup().waitFor() }
async function inspectPreview() {
  await controls().getByRole('button', { name: '查看将用于出题的内容' }).click()
  const dialog = page.getByRole('dialog', { name: '出题请求详情' })
  await dialog.waitFor()
  await dialog.getByRole('button', { name: '脱敏原始请求' }).click()
  const raw = JSON.parse(await dialog.locator('.prompt-trace-raw pre').textContent())
  assert(!JSON.stringify(raw).includes('synthetic-test-only-key'), '预览泄露合成测试密钥')
  if (requests.length === 0) await dialog.screenshot({ path: path.join(artifacts, 'question-preview-dialog.png') })
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert(await controls().getByRole('button', { name: '查看将用于出题的内容' }).evaluate((element) => document.activeElement === element), '预览关闭后焦点未恢复')
  return raw.body
}
try {
  await mkdir(artifacts, { recursive: true })
  const docs = await Promise.all(['resume.md', 'job-description.md', 'project-material.md'].map((name) => readFile(path.join(root, 'docs/p0/fixtures', name), 'utf8')))
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ documents: docs.map((content, index) => ({
    id: ['resume-p0', 'jd-p0', 'material-p0'][index], rootId: ['resume-p0', 'jd-p0', 'material-p0'][index], version: 1,
    shortId: ['CV-P0', 'JD-P0', 'MAT-P0'][index], contentHash: `fixture-${index}`, name: ['验收简历.md', '岗位.md', '项目.md'][index],
    type: ['resume', 'job-description', 'project'][index], content, createdAt: 1800000000000 + index,
    ...(index === 1 ? { metadata: { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: content } } } : {})
  })), importFeedback: [], sessions: [] }))
  await launch(); await createProject(); await section('定向练习')
  await inspectPreview()
  assert(requests.length === 0 && (await bank()).entries.length === 0, '预览产生了网络请求或题库条目')
  check('预览不联网/不入库，Escape 与焦点恢复')
  await generate(); await plan().waitFor()
  await plan().getByText('本地 / 演示题目 · 未调用云端模型', { exact: true }).waitFor()
  assert((await bank()).entries.length === 3 && (await state()).practiceSessions.length === 1, 'Mock 题库或计划未保存')
  await plan().getByRole('button', { name: '查看出题内容与来源' }).click()
  await page.getByRole('dialog', { name: '出题请求详情' }).getByText('生成的题目已保存到本地。', { exact: false }).waitFor()
  await page.keyboard.press('Escape')
  check('Mock 明确标注并使用共享保存路径')
  await reconfigure(); await generate(); await plan().waitFor()
  await plan().getByText('已复用保存题目 · 本次未调用模型', { exact: true }).waitFor()
  assert((await bank()).entries.length === 3 && requests.length === 0, '缓存重复入库或联网')
  check('相同配置复用缓存且题库不重复')

  // Switch only this isolated fixture to a localhost model and synthetic key.
  await page.evaluate(async (endpoint) => {
    const value = await window.interviewApi.state.load()
    const provider = value.providers.find((item) => item.id === 'custom-openai')
    Object.assign(provider, { endpoint, model: 'synthetic-question-ui', enabled: true, maxOutputTokens: 4000 })
    value.settings.activeProviderId = provider.id
    await window.interviewApi.secrets.set(provider.id, 'synthetic-test-only-key')
    await window.interviewApi.state.save(value)
  }, endpoint)
  await page.reload(); await page.getByTestId('window-chrome').waitFor()
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await section('定向练习'); await reconfigure()
  const previewBody = await inspectPreview()
  await generate(); await plan().waitFor()
  const saved = (await state()).practiceSessions.find((item) => item.plan.questionGeneration?.trace.requests.length)
  assert(saved && requests.length === 1 && JSON.stringify(requests[0]) === JSON.stringify(previewBody), '预览与真实 localhost 请求不同，或批量出题多次调用')
  assert(JSON.stringify(saved.plan.questionGeneration.trace.requests[0].providerRequest.body) === JSON.stringify(requests[0]), '计划 Trace 与实际传输不一致')
  check('localhost 一次批量出题，预览/传输/保存 Trace 一致')
  await reconfigure(); await controls().locator('input[type="checkbox"]').check()
  mode = 'delay'; const beforeCancel = await bank(); const beforePlans = (await state()).practiceSessions.length
  await generate(); await controls().getByRole('button', { name: '取消出题' }).waitFor()
  await page.waitForFunction(() => document.querySelector('.question-generation-status')?.textContent.includes('正在请求当前模型'))
  await controls().getByRole('button', { name: '取消出题' }).click()
  await controls().getByText('已取消本次出题；已有题目和练习不变。', { exact: true }).waitFor()
  await page.waitForTimeout(1500)
  assert((await bank()).batches.length === beforeCancel.batches.length && (await state()).practiceSessions.length === beforePlans && await setup().isVisible(), '取消后旧结果仍入库或显示')
  check('真实 IPC 取消，迟到结果不入库/不显示')
  await generate()
  await page.waitForFunction(() => document.querySelector('.question-generation-status')?.textContent.includes('正在请求当前模型'))
  await setup().getByRole('button', { name: '4 题', exact: true }).click()
  await page.waitForTimeout(1500)
  assert((await bank()).batches.length === beforeCancel.batches.length && (await state()).practiceSessions.length === beforePlans && await setup().isVisible(), '改配置后迟到结果仍被采用')
  await setup().getByRole('button', { name: '3 题', exact: true }).click()
  check('出题期间改配置取消旧请求，不显示旧计划')
  mode = 'error'; await generate()
  await controls().getByRole('alert').filter({ hasText: '401' }).waitFor()
  assert((await bank()).batches.length === beforeCancel.batches.length && await setup().isVisible(), '模型失败静默使用本地替代')
  await controls().locator('select').selectOption('local-explicit'); await generate(); await plan().waitFor()
  await plan().getByText('本地 / 演示题目 · 未调用云端模型', { exact: true }).waitFor()
  check('HTTP 失败保留原计划，用户明确选择本地才替代')

  await section('模拟面试')
  const simulation = page.getByTestId('simulation-plan-setup')
  await simulation.getByTestId('question-generation-controls').locator('select').selectOption('local-explicit')
  await simulation.getByRole('button', { name: '生成并预览模拟计划' }).click()
  const simPreview = page.getByTestId('simulation-plan-preview')
  await simPreview.waitFor(); await simPreview.getByRole('button', { name: '确认并保存计划' }).click()
  await simPreview.getByRole('heading', { name: '模拟计划已确认' }).waitFor()
  assert((await state()).simulationPlans[0].questionGeneration?.entryIds.length > 0, '模拟计划未使用共享题库')
  await application.close(); await launch(); await section('模拟面试')
  await page.getByRole('button', { name: '查看已保存计划', exact: true }).click()
  await page.getByTestId('simulation-plan-preview').getByRole('button', { name: '查看出题内容与来源' }).click()
  await page.getByRole('dialog', { name: '出题请求详情' }).waitFor(); await page.keyboard.press('Escape')
  check('模拟入口共用引擎，重启后计划与 Trace 可查看')
  await section('定向练习'); await reconfigure()
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await application.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height])
    await controls().scrollIntoViewIfNeeded()
    const geometry = await controls().evaluate((element) => ({ radius: getComputedStyle(element).borderRadius,
      xOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      yOverflow: document.documentElement.scrollHeight > document.documentElement.clientHeight + 1,
      smallFont: getComputedStyle(element.querySelector('small')).fontSize, selectHeight: element.querySelector('select').getBoundingClientRect().height }))
    assert(geometry.radius === '20px' && !geometry.xOverflow && !geometry.yOverflow && parseFloat(geometry.smallFont) >= 13 && geometry.selectHeight >= 40, `共享出题卡片布局异常：${JSON.stringify(geometry)}`)
    await page.screenshot({ path: path.join(artifacts, `question-controls-${width}x${height}.png`) })
  }
  assert(errors.length === 0, `Renderer 错误：${errors.join('; ')}`)
  check('两尺寸圆角/说明字号/根页面无额外溢出，Renderer 无异常')
  await writeFile(path.join(artifacts, 'result.json'), JSON.stringify({ passed: true, checks, requestCount: requests.length,
    realCloudValidated: false, physicalVoiceValidated: false, profileIsolated: true, bankEntries: (await bank()).entries.length }, null, 2))
  console.log(JSON.stringify({ passed: true, checks, artifactDir: artifacts }, null, 2))
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => undefined)
  await writeFile(path.join(artifacts, 'failure.json'), JSON.stringify({ passed: false, checks, message: error.message, errors, requestCount: requests.length }, null, 2))
  throw error
} finally {
  await application?.close().catch(() => undefined)
  for (const timer of timers) clearTimeout(timer)
  server.closeAllConnections(); await new Promise((resolve) => server.close(resolve))
  if (path.dirname(profile) === path.resolve(tmpdir()) && path.basename(profile).startsWith('sparkcue-question-ui-')) await rm(profile, { recursive: true, force: true })
}
