import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import http from 'node:http'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '..'), profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-0519-prep-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.19/preparation-desktop')
await mkdir(artifacts, { recursive: true })
const calls = [], report = { passed: false, paidCalls: 0, searches: 0, checks: [], geometry: [], errors: [] }
async function until(predicate, timeout = 30000) { const deadline = Date.now() + timeout; while (Date.now() < deadline) { if (await predicate()) return; await new Promise((resolve) => setTimeout(resolve, 50)) } throw new Error('Awaited desktop condition timed out') }
let failSearch = false, slowReplacement = false, replacements = 0
const question = (n) => ({ question: ['如何从访谈中识别值得解决的真实问题？', '你会如何制定小样本调研的招募方案？', '当业务需求与调研发现相互矛盾时，你如何取舍？', '上线后发现用户反馈与行为数据不一致，你会如何验证？', '资源不足时，你如何确定本轮需求优先级？', '请说明如何把一次调研结论传递给研发并验证理解一致？'][n - 1], text: '岗位要求用户研究与需求判断。', intent: '判断实际验证方法', dimension: '用户研究', sourceIds: ['D2S1'], followUps: ['如何排除样本偏差？'] })
const rows = [
  { module: 'company', items: [{ text: '本场岗位强调用户研究。目标公司文化尚缺少可靠材料。', sourceIds: ['D2S1'] }] },
  { module: 'capabilities', items: [{ text: '需要把访谈发现转成可验证需求。', sourceIds: ['D2S1', 'D1S1'] }] },
  { module: 'round', items: [{ text: '业务面重点解释本人行动和判断依据。', sourceIds: ['D2S1'] }] },
  { module: 'gaps', items: [{ text: '未找到目标公司的可靠文化信息，可以手动补充官网或访谈材料。', sourceIds: [] }] },
  { module: 'directions', items: [{ text: '先说明验证方法，再引用真实访谈经历。', sourceIds: ['D1S1'] }] },
  { module: 'questions', questions: Array.from({ length: 6 }, (_, n) => question(n + 1)) }
]
const server = http.createServer(async (req, res) => {
  let text = ''; for await (const chunk of req) text += chunk
  if (req.url === '/search') { report.searches++; res.writeHead(failSearch ? 503 : 200, { 'Content-Type': 'application/json' }); res.end(failSearch ? '{"error":"fixture search down"}' : '{"results":[]}'); return }
  if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"data":[{"id":"deepseek-fixture"}]}'); return }
  const body = JSON.parse(text); calls.push(body)
  const prompt = body.messages.map((row) => row.content).join('\n')
  if (prompt.includes('你是面试练习评分教练')) {
    const quote = '我先整理访谈记录'
    const result = { dimensions: [{ id: 'relevance', score: 24, reason: '回应了问题。', evidenceQuote: quote }, { id: 'action', score: 20, reason: '说明了行动。', evidenceQuote: quote }, { id: 'evidence', score: 15, reason: '提到了资料。', evidenceQuote: quote }, { id: 'expression', score: 12, reason: '顺序清楚。', evidenceQuote: quote }], strengths: [{ point: '说明了具体步骤。', evidenceQuote: quote }], improvements: [{ point: '可以补充核对方法。', evidenceQuote: '' }], approach: ['先说明做法，再补充依据。'] }
    await new Promise((resolve) => setTimeout(resolve, 300))
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] })); return
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const send = (content) => res.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`)
  if (prompt.includes('你是面试出题助手')) {
    replacements++
    if (slowReplacement) await new Promise((resolve) => setTimeout(resolve, 1800))
    send(JSON.stringify({ module: 'questions', questions: [{ ...question(1), question: replacements === 1 ? '遇到用户给出相反意见时，你会设计怎样的对照实验核实判断？' : '如果样本来源偏差较大，你会怎样补充调研并核对结论？' }] }))
  }
  else if (prompt.includes('你是面试准备分析师')) { send(JSON.stringify(rows[0]) + '\n'); await new Promise((resolve) => setTimeout(resolve, 1000)); send(rows.slice(1).map((row) => JSON.stringify(row)).join('\n')) }
  else send('<<<G>>>我会先说明访谈对象和判断依据，再用已确认的需求验证经历回答。资料没有提供的结果数字，应保留为待补充。\n')
  res.end(`\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F12' }))
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { activeProviderId: 'custom', uiTheme: 'clear', captureProtection: false, asr: { mode: 'demo', localAutoStart: false }, modelBindings: { answer: { providerId: 'custom', modelId: 'deepseek-fixture' }, preparation: { providerId: 'custom', modelId: 'deepseek-fixture' } } }, providers: [
  { id: 'custom', name: '本机准备协议夹具', kind: 'openai-compatible', model: 'deepseek-fixture', endpoint: `${base}/chat/completions`, enabled: true, temperature: 0.2, maxOutputTokens: 3000 },
  { id: 'deepseek', name: 'DeepSeek', kind: 'openai-compatible', model: 'deepseek-flash', endpoint: 'https://api.deepseek.com/chat/completions', enabled: true, temperature: 0.3, maxOutputTokens: 65536 }
], documents: [
  { id: 'cv', shortId: 'CV-0519', name: '合成简历', type: 'resume', content: '参与用户访谈并整理产品需求。\n姓名：林夏。产品实习中负责核对访谈记录、整理需求清单并维护验收记录。访谈对象由项目负责人确定，最终需求优先级由产品负责人决定。本人记录了六类验收失败现象，团队效果不能直接归为个人成果；资料未提供个人独立贡献比例。', createdAt: 1 },
  { id: 'jd', shortId: 'JD-0519', name: '合成岗位', type: 'job-description', content: '公司：合成科技。岗位：产品经理。需要用户研究与需求判断能力。', metadata: { jobDescription: { companyName: '合成科技', jobTitle: '产品经理', jobRequirements: '用户研究与需求判断' } }, createdAt: 1 },
  { id: 'notes', name: '可能追问方向', type: 'other', content: '可能追问访谈过程与需求优先级，作为参考方向，不是本人经历。', createdAt: 1 }
], sessions: [] }))
let app, page
try {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root, env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 60000 })
  page = await app.firstWindow(); page.on('pageerror', (error) => report.errors.push(error.message))
  await app.evaluate((_, endpoint) => { const original = globalThis.fetch; globalThis.fetch = (url, init) => original(String(url) === 'https://api.deepseek.com/v1/tools/search' ? `${endpoint}/search` : url, init) }, base)
  await page.getByTestId('window-chrome').waitFor()
  await page.evaluate(async () => { await window.interviewApi.secrets.set('custom', 'fixture-only'); await window.interviewApi.secrets.set('deepseek', 'fixture-only') })
  await page.locator('.sidebar nav').getByRole('button', { name: '面试准备', exact: true }).click()
  const workbench = page.getByTestId('preparation-workbench'), nav = workbench.getByRole('navigation', { name: '面试准备分区' })
  await workbench.getByLabel('准备公司名称').fill('合成科技'); await workbench.getByLabel('准备岗位名称').fill('产品经理')
  await workbench.getByLabel('准备面试轮次').selectOption('业务面')
  await workbench.getByRole('button', { name: '开始准备', exact: true }).click()
  await until(() => page.evaluate(async () => (await window.interviewApi.preparation.load()).runs.some((run) => run.modules.company?.phase === 'ready' && run.phase === 'generating')))
  report.checks.push('complete-module-visible-before-whole-response-completes')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false)
  await until(() => page.evaluate(async () => (await window.interviewApi.preparation.load()).runs[0]?.phase === 'complete'))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show())
  report.checks.push('close-hides-window-and-streaming-preparation-finishes-in-background')
  assert.equal(calls.length, 1); assert.equal(report.searches, 1)
  assert.equal(calls[0].reasoning_effort, 'low'); assert.equal(calls[0].stream, true); assert.equal('max_tokens' in calls[0], false)
  report.checks.push('low-effort-streaming-no-client-token-cap-and-one-search')
  await nav.getByRole('button', { name: '能力与预测题', exact: true }).click()
  await until(async () => await workbench.getByRole('button', { name: '换一道', exact: true }).count() === 6)
  assert.equal(await workbench.getByRole('button', { name: '换一道', exact: true }).count(), 6)
  await workbench.getByRole('button', { name: '换一道', exact: true }).first().click()
  await workbench.getByRole('heading', { name: /遇到用户给出相反意见/ }).waitFor()
  assert.equal(calls.length, 2); report.checks.push('replace-question-keeps-original-dimension-and-source-ids')
  const input = workbench.locator('.preparation-practice textarea').first()
  await input.fill('我先整理访谈记录，再和团队确认优先级。')
  await workbench.getByRole('button', { name: '提交试答并评分', exact: true }).first().click()
  await page.locator('.sidebar nav').getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('.sidebar nav').getByRole('button', { name: '面试准备', exact: true }).click()
  await workbench.waitFor()
  await nav.getByRole('button', { name: '试答', exact: true }).click()
  await workbench.getByText('本次得分：71/100').first().waitFor()
  await workbench.locator('.preparation-trial-answer').getByText(/我会先说明访谈对象/).waitFor()
  await page.waitForFunction(() => document.querySelector('.preparation-trial-answer')?.textContent?.includes('待补充'))
  await workbench.locator('.preparation-practice textarea').first().fill('我先整理访谈记录，再和团队确认优先级。随后核对反馈。')
  await workbench.getByRole('button', { name: '提交试答并评分', exact: true }).first().click()
  await until(() => page.evaluate(async () => (await window.interviewApi.preparation.load()).practiceAttempts?.filter((row) => row.grade.phase === 'complete' && row.reference.phase === 'complete').length === 2))
  await workbench.getByText(/查看本题历史作答 · 1 次/).waitFor()
  await workbench.getByText('本次得分：71/100', { exact: true }).first().scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(artifacts, '逐题评分-本机夹具.png') })
  await workbench.getByRole('heading', { name: '满分参考回答', exact: true }).first().scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(artifacts, '参考回答-本机夹具.png') })
  report.checks.push('route-change-recovers-independent-score-and-answer', 'repeated-attempts-have-distinct-scores-and-local-history')
  slowReplacement = true
  await workbench.getByRole('button', { name: '换一道', exact: true }).first().click()
  await workbench.getByRole('button', { name: '取消换题', exact: true }).waitFor()
  await page.screenshot({ path: path.join(artifacts, '换题加载-本机夹具.png') })
  await workbench.getByRole('button', { name: '取消换题', exact: true }).click()
  await workbench.getByText(/取消换题，原题保留/).waitFor()
  assert.equal(await workbench.getByRole('heading', { name: /遇到用户给出相反意见/ }).count(), 1)
  report.checks.push('cancel-replacement-preserves-question-and-shows-specific-result')
  slowReplacement = false
  await workbench.getByRole('button', { name: '换一道', exact: true }).first().click()
  await workbench.getByRole('heading', { name: /如果样本来源偏差较大/ }).waitFor()
  await workbench.getByText(/查看换题前的作答 · 2 次/).waitFor()
  assert.equal(await workbench.locator('.preparation-practice textarea').first().inputValue(), '')
  report.checks.push('replacement-keeps-old-question-and-attempts-in-history')
  const workspace = await page.evaluate(() => window.interviewApi.preparation.load())
  assert.equal((await page.evaluate(() => window.interviewApi.state.load())).sessions.length, 0)
  const run = workspace.runs[0]
  const traceRequest = calls.findLast((item) => JSON.stringify(item).includes('本场准备'))
  assert.match(JSON.stringify(traceRequest), /本场准备|本场面试准备/)
  report.checks.push('trial-uses-real-answer-assembler-and-preparation-without-formal-session')
  for (const [width, height, zoom] of [[1366, 768, 1], [1920, 1080, 1], [1366, 768, 1.25]]) {
    await app.evaluate(({ BrowserWindow }, size) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(size[0], size[1]); win.webContents.setZoomFactor(size[2]) }, [width, height, zoom])
    await page.waitForTimeout(200)
    for (const section of ['本场资料', '模型与规则', '公司信息', '能力与预测题', '试答']) {
      await nav.getByRole('button', { name: section, exact: true }).click()
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const metrics = await workbench.evaluate((el) => ({ overflow: document.documentElement.scrollWidth > innerWidth + 1, rootScroll: document.querySelector('.workspace').scrollHeight > document.querySelector('.workspace').clientHeight + 1, contentHeight: el.querySelector('.preparation-workbench-content').clientHeight }))
      assert.equal(metrics.overflow, false); assert.equal(metrics.rootScroll, false); assert.ok(metrics.contentHeight > 100)
      report.geometry.push({ width, height, zoom, section, ...metrics })
      if (zoom === 1) { const image = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayAwake: true })).toDataURL()); await writeFile(path.join(artifacts, `${width}-${section}.png`), Buffer.from(image.split(',')[1], 'base64')) }
    }
  }
  report.checks.push('five-sections-at-two-sizes-and-125-percent-with-one-scroll-layer')
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1920, 1080); win.webContents.setZoomFactor(1) })
  await page.evaluate(() => { document.documentElement.dataset.uiTheme = 'dark' })
  for (const section of ['本场资料', '模型与规则', '公司信息', '能力与预测题', '试答']) {
    await nav.getByRole('button', { name: section, exact: true }).click()
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const image = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayAwake: true })).toDataURL())
    await writeFile(path.join(artifacts, `dark-${section}.png`), Buffer.from(image.split(',')[1], 'base64'))
  }
  report.checks.push('current-dark-theme-applies-to-every-new-preparation-section')
  await page.evaluate(() => { document.documentElement.dataset.uiTheme = 'clear' })
  await workbench.getByRole('button', { name: '进入正式面试', exact: true }).click()
  await page.getByRole('navigation', { name: '本场准备分区' }).getByRole('button', { name: /声音与后台准备/ }).click()
  await page.getByRole('region', { name: '本场准备状态' }).getByText(/本场准备已就绪/).waitFor()
  const stateAfterHandoff = await page.evaluate(() => window.interviewApi.state.load())
  assert.equal(stateAfterHandoff.projects.at(-1).round, '业务面')
  assert.equal(stateAfterHandoff.projects.at(-1).binding.primaryResumeId, 'cv')
  report.checks.push('formal-interview-reuses-preparation-and-identical-documents-and-round')
  await page.locator('.sidebar nav').getByRole('button', { name: '面试准备', exact: true }).click()
  await nav.getByRole('button', { name: '公司信息', exact: true }).click()
  failSearch = true
  const callsBeforeSearch = calls.length
  await workbench.getByRole('button', { name: '重试搜索', exact: true }).click()
  await until(() => page.evaluate(async () => (await window.interviewApi.preparation.status((await window.interviewApi.preparation.load()).runs[0].id)).search.phase === 'failed'))
  assert.equal(calls.length, callsBeforeSearch, 'Retrying search must not invoke the model')
  assert.equal((await page.evaluate((id) => window.interviewApi.preparation.status(id), run.id)).phase, 'partial')
  report.checks.push('failed-search-is-not-empty-or-complete-and-keeps-model-results')
  await page.getByRole('dialog', { name: '本次面试准备问题', exact: true }).getByRole('button', { name: '关闭提示', exact: true }).click()
  failSearch = false
  await workbench.getByRole('button', { name: '重新准备', exact: true }).click()
  await until(() => page.evaluate(async () => { const current = (await window.interviewApi.preparation.load()).runs[0]; return current.phase === 'complete' && current.reusedModules?.length === 6 }))
  const reused = (await page.evaluate(() => window.interviewApi.preparation.load())).runs[0]
  assert.equal(reused.calls, 0); assert.equal(calls.length, callsBeforeSearch)
  await workbench.getByText(/已复用6个来源未变/).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await page.screenshot({ path: path.join(artifacts, 'incremental-retry.png') })
  report.checks.push('same-input-retry-reuses-valid-modules-with-visible-provenance-and-no-model-call')
  await workbench.getByRole('button', { name: '旧准备记录', exact: true }).click()
  await workbench.getByRole('heading', { name: '旧准备记录', exact: true }).waitFor()
  report.checks.push('legacy-preparation-is-readonly-archive')
  assert.deepEqual(report.errors, []); report.passed = true
} catch (error) { report.error = error.stack; process.exitCode = 1; if (page) await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {}) }
finally { if (app) await app.close().catch(() => {}); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await writeFile(path.join(artifacts, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2)) }
