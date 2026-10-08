import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const executable = process.env.E2E_EXECUTABLE?.trim() || createRequire(import.meta.url)('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-job-analysis-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR?.trim() ? path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR) : path.join(root, 'work', 'job-analysis-acceptance-20261007')
const assert = (value, message) => { if (!value) throw new Error(message) }
let mode = 'repair', count = 0, totalRequests = 0, row, app
const server = createServer(async (request, response) => {
  for await (const _chunk of request) { /* Drain synthetic request only; never log context or authentication. */ }
  count += 1; totalRequests += 1
  if (mode === 'cancel') return
  if (mode === 'auth') { response.writeHead(401); response.end('synthetic-local-only-key'); return }
  const text = mode === 'invalid' || (mode === 'repair' && count === 1) ? '{}' : JSON.stringify({ data: { requirements: [row] } })
  // Allow the actual UI to display its processing phase before this synthetic response.
  setTimeout(() => {
    if (response.destroyed) return
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ choices: [{ message: { content: text } }] }))
  }, mode === 'repair' && count === 2 ? 500 : 100)
})
const checks = []
try {
  await mkdir(artifacts, { recursive: true })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const documents = await Promise.all([['cv', 'resume', 'resume.md'], ['jd', 'job-description', 'job-description.md']].map(async ([id, type, file]) => {
    const content = await readFile(path.join(root, 'docs/p0/fixtures', file), 'utf8')
    return { id, rootId: id, shortId: id.toUpperCase(), version: 1, name: file, type, content, createdAt: Date.now(), ...(type === 'job-description' ? { metadata: { jobDescription: { companyName: '合成验收公司', jobTitle: '产品经理', jobRequirements: content } } } : {}) }
  }))
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ documents, sessions: [], importFeedback: [] }))
  const launch = async () => {
    app = await electron.launch({ executablePath: executable, args: process.env.E2E_EXECUTABLE ? [`--user-data-dir=${profile}`] : [root], cwd: root, env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile }, timeout: 45_000 })
    const page = await app.firstWindow()
    page.on('dialog', (dialog) => dialog.accept())
    page.on('pageerror', (error) => checks.push({ error: error.message }))
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1366, 768))
    await page.getByTestId('window-chrome').waitFor()
    await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
    return page
  }
  let page = await launch()
  await page.getByRole('button', { name: '新建项目', exact: true }).click()
  const wizard = page.getByTestId('project-wizard')
  await wizard.locator('.project-form-grid input').nth(0).fill('合成验收公司')
  await wizard.locator('.project-form-grid input').nth(1).fill('产品经理')
  const next = async () => wizard.getByRole('button', { name: '下一步' }).click()
  await next(); await wizard.locator('.project-form-grid input').first().fill('一面'); await next()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'resume.md' }).click(); await next()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'job-description.md' }).click(); await next(); await next(); await next()
  await wizard.getByRole('button', { name: '确认创建项目' }).click(); await wizard.waitFor({ state: 'detached' })
  await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
  let matrix = page.getByTestId('job-capability-matrix')
  await matrix.getByRole('button', { name: '生成岗位匹配矩阵' }).click()
  await matrix.getByText(/本场 JD 已拆解/).waitFor()
  const baseline = await page.evaluate(() => window.interviewApi.state.load())
  const first = baseline.jobCapabilities.find((item) => item.sourceLevel === 'jd-explicit')
  assert(first, '合成 JD 没有本地要求')
  row = { name: '来源核验后的研究方向', definition: '说明用户研究与验证过程；这是准备建议。', sourceLevel: first.sourceLevel, quote: first.sourceAnchor.quote, importance: 'high', observationCriteria: ['说明实际用户场景', '说明本人行动与验证依据'], questionDirections: ['用户研究'], links: [] }
  const endpoint = `http://127.0.0.1:${server.address().port}/chat/completions`
  await page.evaluate(async ({ endpoint }) => {
    const state = await window.interviewApi.state.load()
    state.providers.push({ id: 'job-local-fixture', name: '本机合成接口', kind: 'openai-compatible', endpoint, model: 'fixture', enabled: true, temperature: .1, maxOutputTokens: 500 })
    state.settings.activeProviderId = 'job-local-fixture'
    await window.interviewApi.secrets.set('job-local-fixture', 'synthetic-local-only-key')
    await window.interviewApi.state.save(state)
  }, { endpoint })
  await page.reload(); await page.getByTestId('window-chrome').waitFor()
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
  matrix = page.getByTestId('job-capability-matrix')
  const start = async (nextMode) => { mode = nextMode; count = 0; await matrix.getByRole('button', { name: 'AI 深度分析（可选）' }).click() }
  const unchanged = async () => assert(JSON.stringify((await page.evaluate(() => window.interviewApi.state.load())).jobCapabilities) === JSON.stringify(baseline.jobCapabilities), '失败/取消/未确认提案覆盖了原结果')
  await start('repair')
  await matrix.getByText(/正在进行唯一一次格式修正/).waitFor()
  await page.screenshot({ path: path.join(artifacts, 'format-repair-1366.png') })
  await matrix.getByRole('heading', { name: '审核 AI 提出的岗位方向' }).waitFor()
  assert(count === 2, '格式修正次数不是两次请求')
  await unchanged()
  checks.push({ name: 'wrapped-response-and-one-repair', passed: true, requests: count })
  await matrix.getByRole('button', { name: '保留原分析', exact: true }).click()
  for (const [scenario, expected, attempts] of [['invalid', '已停止重试', 2], ['auth', '401', 1]]) {
    await start(scenario)
    await matrix.locator('.job-matrix-message').filter({ hasText: expected }).waitFor()
    const message = await matrix.locator('.job-matrix-message').innerText()
    assert(!message.includes('synthetic-local-only-key') && !message.includes('Error invoking remote method'), '错误包含凭据或未处理的内部错误前缀')
    assert(count === attempts, '服务/格式失败重试次数不正确')
    await unchanged()
    checks.push({ name: scenario, passed: true, requests: count })
  }
  await start('cancel')
  await matrix.getByText(/正在请求模型分析/).waitFor()
  await matrix.getByRole('button', { name: '取消分析', exact: true }).click()
  await matrix.locator('.job-matrix-message').filter({ hasText: '已取消' }).waitFor()
  await matrix.getByRole('button', { name: '取消分析', exact: true }).waitFor({ state: 'detached' })
  await unchanged()
  assert(count === 1, '取消后发生额外请求')
  checks.push({ name: 'user-cancellation', passed: true, requests: count })
  await start('valid')
  await matrix.getByRole('heading', { name: '审核 AI 提出的岗位方向' }).waitFor()
  await unchanged()
  await matrix.getByRole('button', { name: '确认采用', exact: true }).click()
  await matrix.getByText(/已采用审核后的岗位方向/).waitFor()
  await page.waitForTimeout(1_500)
  await app.close(); app = undefined
  page = await launch()
  await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
  await page.getByTestId('job-capability-matrix').locator('.job-matrix-list').getByText(row.name, { exact: true }).waitFor()
  const restored = await page.evaluate(() => window.interviewApi.state.load())
  assert(restored.jobCapabilities.some((item) => item.name === row.name && item.sourceAnchor.quote === row.quote && item.observationCriteria.length === 2), '已采用结果未跨启动保存')
  assert(JSON.stringify(restored.documents) === JSON.stringify(baseline.documents), '原资料被分析改写')
  checks.push({ name: 'explicit-adoption-and-restart', passed: true })
  assert(!checks.some((item) => item.error), '桌面出现渲染异常')
  const result = { passed: true, totalRequests, checks, scope: 'Isolated synthetic loopback protocol and UI tests only; no real cloud model or user key calls.' }
  await writeFile(path.join(artifacts, 'checks.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result, null, 2))
} finally {
  if (app) await app.close().catch(() => undefined)
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  await rm(profile, { recursive: true, force: true })
}
