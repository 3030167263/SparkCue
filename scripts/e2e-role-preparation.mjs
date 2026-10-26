import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'

const root = path.resolve(import.meta.dirname, '..')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-role-preparation-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.15/role-preparation')
await mkdir(artifacts, { recursive: true })
const cv = '负责用户访谈、需求分析及功能验收，与研发协作验证产品。'
const jd = '公司名称：合成科技。岗位名称：产品经理。负责用户调研与跨团队协作。'
const requests = [], errors = [], checks = []
let sourceFailure = false
let outputLimitFailure = false
const server = http.createServer(async (req, res) => {
  let body = ''; for await (const chunk of req) body += chunk
  requests.push(JSON.parse(body))
  const roleBrief = { company: [], culture: [], competencies: [{ text: '需要把用户问题转成可验证需求。', sources: [{ documentId: 'jd', quote: jd }] }], talentProfile: [], matches: [{ text: '可以用访谈和验证经历回应岗位要求，不补写成绩。', sources: [{ documentId: 'cv', quote: cv }, { documentId: 'jd', quote: jd }] }], probes: [{ text: '可能深挖如何判断需求值得做。', sources: [{ documentId: 'jd', quote: jd }] }], conflicts: [], unknowns: ['未提供足够目标公司文化资料，不能推断加班或管理风格。'] }
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ choices: [{ finish_reason: outputLimitFailure ? 'length' : 'stop', message: { content: JSON.stringify({ facts: [{ documentId: 'cv', quote: sourceFailure ? cv.replace('、', '，') : cv }], directions: ['用已确认经历说明判断依据。'], roleBrief }) } }] }))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F12' }))
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { uiTheme: 'clear', asr: { mode: 'mock', localAutoStart: false } }, providers: [{ id: 'custom', name: '本地岗位协议夹具', kind: 'openai-compatible', endpoint: `http://127.0.0.1:${server.address().port}/v1/chat/completions`, model: 'fixture-role', enabled: true, temperature: 0, maxOutputTokens: 4096 }], documents: [
  { id: 'cv', shortId: 'CV-ROLE', name: '合成简历', type: 'resume', content: cv, createdAt: 1 },
  { id: 'jd', shortId: 'JD-ROLE', name: '合成岗位', type: 'job-description', content: jd, metadata: { jobDescription: { companyName: '合成科技', jobTitle: '产品经理', jobRequirements: '' } }, createdAt: 1 }
], sessions: [] }))
const report = { passed: false, paidCalls: 0, realModelQualityValidated: false, checks, errors, geometry: [] }
let app, page
try {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root, env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 45000 })
  page = await app.firstWindow(); page.on('pageerror', (error) => errors.push(error.message))
  await page.getByTestId('window-chrome').waitFor()
  await page.locator('.sidebar nav button').filter({ hasText: '设置' }).click()
  await page.getByRole('tab', { name: 'AI 回答', exact: true }).click()
  await page.getByRole('button', { name: '启用自然口语方案', exact: true }).click()
  await page.getByRole('button', { name: '资料整理模型（后台准备）厂商', exact: true }).click()
  await page.getByRole('option', { name: '本地岗位协议夹具', exact: true }).click()
  await page.waitForFunction(async () => (await window.interviewApi.state.load()).settings.modelBindings?.preparation?.providerId === 'custom')
  await page.evaluate(async () => {
    await window.interviewApi.secrets.set('custom', 'local-protocol-fixture-not-a-cloud-key')
  })
  await page.reload(); await page.getByTestId('window-chrome').waitFor()
  await page.getByLabel('主简历编号', { exact: true }).fill('CV-ROLE')
  await page.getByLabel('JD 编号', { exact: true }).fill('JD-ROLE')
  await page.getByRole('button', { name: '识别并校验资料', exact: true }).click()
  await page.getByText('资料已准备就绪', { exact: true }).waitFor()
  let tabs = page.getByRole('navigation', { name: '本场准备分区' })
  await tabs.getByRole('button', { name: /声音与后台准备/ }).click()
  const card = page.getByLabel('强模型后台准备', { exact: true })
  assert.match(await card.getByLabel('准备功能用途', { exact: true }).textContent(), /读什么：[\s\S]*得到什么：[\s\S]*怎么用：/)
  await card.getByText('查看准备内容与模型实际请求', { exact: true }).waitFor()
  await card.getByText('查看准备内容与模型实际请求', { exact: true }).click()
  await card.locator('p').filter({ hasText: '可以用访谈和验证经历回应岗位要求，不补写成绩。' }).first().waitFor()
  assert.match(await card.textContent(), /未提供足够目标公司文化资料/)
  assert.match(await card.textContent(), /本次已整理：1 条经历原文、1 条答题方向、1 条岗位能力、1 条可能追问/)
  checks.push('visible-purpose-input-output-usage-and-actual-result-counts')
  assert.ok(requests.length > 0 && requests.every((req) => req.model === 'fixture-role'))
  assert.match(JSON.stringify(requests[0]), /当前明确问题 > 实际对话 > JD > 公司背景/)
  checks.push('actual-local-transport-sourced-result-and-unknown-culture-visible')
  for (const [width, height, zoom] of [[1366, 768, 1], [1920, 1080, 1], [1366, 768, 1.25]]) {
    await app.evaluate(({ BrowserWindow }, size) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(size[0], size[1]); win.webContents.setZoomFactor(size[2]) }, [width, height, zoom])
    await page.waitForTimeout(200)
    const metrics = await page.evaluate(() => { const body = document.querySelector('[data-testid="live-setup-body"]'); return { overflow: document.documentElement.scrollWidth > innerWidth + 1, rootScroll: document.querySelector('.workspace').scrollHeight > document.querySelector('.workspace').clientHeight + 1, bodyHeight: body.clientHeight } })
    assert.equal(metrics.overflow, false); assert.equal(metrics.rootScroll, false); assert.ok(metrics.bodyHeight > 100)
    assert.equal(await card.locator('.speech-support-items').evaluate((el) => getComputedStyle(el).overflowY), 'visible')
    assert.equal(await card.locator('.role-research-toggle').evaluate((el) => getComputedStyle(el).borderRadius), '8px')
    report.geometry.push({ width, height, zoom, ...metrics })
    await page.getByTestId('live-setup-body').evaluate((el) => el.scrollTo(0, 0))
    await page.screenshot({ path: path.join(artifacts, `role-${width}-${zoom}.png`), scale: 'css' })
    await card.getByRole('heading', { name: '经历匹配', exact: true }).scrollIntoViewIfNeeded()
    // CDP screenshots can be cropped at Windows scaling + Electron zoom.
    const surface = await app.evaluate(async ({ BrowserWindow }) => (await (()=>{const w=BrowserWindow.getAllWindows()[0];w.show();w.focus();w.webContents.invalidate();return w.webContents.capturePage(undefined,{stayAwake:true})})()).toDataURL())
    await writeFile(path.join(artifacts, `role-results-${width}-${zoom}.png`), Buffer.from(surface.split(',')[1], 'base64'))
  }
  checks.push('1366-1920-and-125-percent-no-root-overflow')
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.webContents.setZoomFactor(1); win.setContentSize(1366, 768) })
  await card.getByText('查看或修改岗位准备规则', { exact: true }).click()
  const editor = card.getByLabel('岗位准备规则', { exact: true })
  await editor.fill(`${await editor.inputValue()}\n专项测试：先指出资料缺口。`)
  const before = requests.length
  await card.getByRole('button', { name: '保存规则并重新准备', exact: true }).click()
  await page.waitForFunction(async () => (await window.interviewApi.state.load()).settings.rolePreparation?.instructions.includes('专项测试'))
  await card.getByRole('button', { name: '重新准备', exact: true }).waitFor()
  assert.ok(requests.length > before)
  assert.match(JSON.stringify(requests.at(-1)), /专项测试：先指出资料缺口/)
  checks.push('editable-rule-persisted-and-invalidates-cache')
  sourceFailure = true
  const beforeFailure = requests.length
  await card.getByRole('button', { name: '重新准备', exact: true }).click()
  const failureDialog = page.getByRole('dialog', { name: '本次准备失败', exact: true })
  await failureDialog.waitFor()
  assert.equal(requests.length, beforeFailure + 1)
  assert.match(await failureDialog.textContent(), /第1条事实引用/)
  assert.match(await failureDialog.textContent(), /本条引用与资料原文不一致/)
  assert.equal(await failureDialog.getByRole('button', { name: '调整准备输出上限', exact: true }).count(), 0)
  await failureDialog.getByText('查看模型返回的引用（未采用）', { exact: true }).click()
  assert.equal(await failureDialog.getByLabel('准备失败处理指引').evaluate((el) => getComputedStyle(el).display), 'block')
  for (const [width, height, zoom] of [[1366, 768, 1], [1920, 1080, 1], [1366, 768, 1.25]]) {
    await app.evaluate(({ BrowserWindow }, size) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(size[0], size[1]); win.webContents.setZoomFactor(size[2]) }, [width, height, zoom])
    await page.waitForTimeout(120)
    const bounds = await failureDialog.evaluate((el) => ({ top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom, height: innerHeight, overflow: document.documentElement.scrollWidth > innerWidth + 1 }))
    assert.equal(bounds.overflow, false); assert.ok(bounds.top >= -1 && bounds.bottom <= bounds.height + 1)
    const capture = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayAwake: true })).toDataURL())
    await writeFile(path.join(artifacts, `failure-guide-${width}-${zoom}.png`), Buffer.from(capture.split(',')[1], 'base64'))
  }
  await failureDialog.getByRole('button', { name: '更换准备模型', exact: true }).click()
  await failureDialog.locator('.purpose-model-picker').waitFor()
  assert.equal(requests.length, beforeFailure + 1)
  await failureDialog.getByRole('button', { name: '更换准备模型', exact: true }).click()
  await failureDialog.getByRole('button', { name: '关闭失败提示', exact: true }).click()
  await page.waitForTimeout(1700)
  assert.equal(await failureDialog.count(), 0, 'Polling reopened the same failure')
  assert.equal(requests.length, beforeFailure + 1)
  checks.push('one-failure-popup-with-specific-remedies-and-no-extra-call-on-guidance-or-model-picker')
  const savedFailure = await page.evaluate(async () => (await window.interviewApi.aiTasks.list()).find((row) => row.purpose === 'preparation' && row.phase === 'failed'))
  assert.equal(savedFailure.result.failure.issue.reason, 'quote-mismatch')
  await card.getByRole('button', { name: '查看本次失败', exact: true }).click()
  await failureDialog.getByRole('button', { name: '查看对应资料原文', exact: true }).click()
  const original = page.getByRole('dialog', { name: '合成简历 的 AI 读取内容', exact: true })
  await original.waitFor()
  assert.equal(await failureDialog.count(), 0, 'Source preview must dismiss the previous failure portal')
  assert.match(await original.textContent(), /负责用户访谈/)
  assert.equal(requests.length, beforeFailure + 1)
  await original.getByRole('button', { name: '关闭资料预览', exact: true }).click()
  checks.push('failure-opens-the-correct-source-and-dismisses-the-old-modal-without-model-calls')
  await app.close(); app = undefined
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root, env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 45000 })
  page = await app.firstWindow(); page.on('pageerror', (error) => errors.push(error.message))
  await page.getByTestId('window-chrome').waitFor()
  // Re-select the same session bindings after app restart. Merely opening the
  // app does not restore a session or submit the failed preparation again.
  await page.getByLabel('主简历编号', { exact: true }).fill('CV-ROLE')
  await page.getByLabel('JD 编号', { exact: true }).fill('JD-ROLE')
  await page.getByRole('button', { name: '识别并校验资料', exact: true }).click()
  await page.getByText('资料已准备就绪', { exact: true }).waitFor()
  const recovered = page.getByRole('dialog', { name: '本次准备失败', exact: true })
  await recovered.waitFor()
  assert.match(await recovered.textContent(), /已保存的失败结果/)
  assert.equal(requests.length, beforeFailure + 1, 'Restart automatically submitted the failed preparation')
  await recovered.getByRole('button', { name: '关闭失败提示', exact: true }).click()
  tabs = page.getByRole('navigation', { name: '本场准备分区' })
  await tabs.getByRole('button', { name: /声音与后台准备/ }).click()
  checks.push('failure-diagnostics-survive-restart-without-automatic-model-calls')
  const restoredCard = page.getByLabel('强模型后台准备', { exact: true })
  sourceFailure = false; outputLimitFailure = true
  await restoredCard.getByRole('button', { name: '重试准备', exact: true }).click()
  const limitDialog = page.getByRole('dialog', { name: '本次准备失败', exact: true })
  await limitDialog.waitFor()
  assert.match(await limitDialog.textContent(), /返回内容被输出上限截断/)
  assert.doesNotMatch(await limitDialog.textContent(), /第1条事实引用|本条引用与资料原文不一致/)
  assert.equal(await limitDialog.getByRole('button', { name: '调整准备输出上限', exact: true }).count(), 1)
  assert.equal(requests.length, beforeFailure + 2)
  outputLimitFailure = false
  await limitDialog.getByRole('button', { name: '重试准备', exact: true }).click()
  await restoredCard.getByText('查看准备内容与模型实际请求', { exact: true }).waitFor()
  assert.equal(await limitDialog.count(), 0)
  assert.equal(requests.length, beforeFailure + 3)
  checks.push('new-failure-shows-only-output-limit-remedies-and-manual-retry-recovers')
  await page.waitForFunction(async () => (await window.interviewApi.aiTasks.list()).find((row) => row.purpose === 'preparation')?.phase === 'complete')
  await app.close(); app = undefined
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root, env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 45000 })
  page = await app.firstWindow(); page.on('pageerror', (error) => errors.push(error.message))
  await page.getByTestId('window-chrome').waitFor()
  await page.getByLabel('主简历编号', { exact: true }).fill('CV-ROLE')
  await page.getByLabel('JD 编号', { exact: true }).fill('JD-ROLE')
  await page.getByRole('button', { name: '识别并校验资料', exact: true }).click()
  tabs = page.getByRole('navigation', { name: '本场准备分区' })
  await tabs.getByRole('button', { name: /声音与后台准备/ }).click()
  await page.getByLabel('强模型后台准备', { exact: true }).getByText('查看准备内容与模型实际请求', { exact: true }).waitFor()
  assert.equal(await page.getByRole('dialog', { name: '本次准备失败', exact: true }).count(), 0)
  assert.equal(requests.length, beforeFailure + 3, 'Successful retry should reuse cache after restart')
  checks.push('successful-retry-survives-restart-without-restoring-older-failure')
  await tabs.getByRole('button', { name: /补充材料/ }).click()
  await page.getByText('添加公司官网、招聘页等公开资料', { exact: true }).click()
  await page.getByLabel('公司公开资料网址', { exact: true }).fill('https://127.0.0.1')
  await page.getByRole('button', { name: '读取网页并预览', exact: true }).click()
  await page.getByText(/网页未导入：.*公开网站域名/).waitFor()
  await page.screenshot({ path: path.join(artifacts, 'public-source-validation.png'), scale: 'css' })
  checks.push('public-source-entry-explicit-and-local-address-rejected-before-network')
  assert.deepEqual(errors, [])
  report.passed = true
} catch (error) { report.error = error.stack; if (page) await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {}); process.exitCode = 1 }
finally { if (app) await app.close().catch(() => {}); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await writeFile(path.join(artifacts, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2)) }
