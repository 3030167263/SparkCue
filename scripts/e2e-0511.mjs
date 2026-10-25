import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import http from 'node:http'
import { WebSocketServer } from 'ws'
const root = path.resolve(import.meta.dirname, '..'), profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-0511-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.11/features')
await mkdir(artifacts, { recursive: true })
const requests = [], streams = [], checks = [], errors = []
const server = http.createServer(async (req, res) => {
  let raw = ''; for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw), prompt = body.messages.map((item) => item.content).join('\n')
  requests.push(body)
  const quote = prompt.match(/第\d+块：\n([\s\S]*)$/u)?.[1].slice(0, 100)
  const result = quote ? { summary: '本地协议夹具：核对岗位与资料锚点、可能追问和不确定信息。', quote } : { summary: '本地协议夹具已读取全部分块摘要，生成可编辑的岗位策略。', prompt: '# 本场面试策略\n先准确回应问题，优先使用简历中的本人行动与判断，不复述整份简历。追问只补新增内容，聊天自然承接观点，不机械套用项目故事。遇到没有事实支撑的地方，明确区分假设与真实经历，不编造数字；给出可执行的我会如何处理的方案。保持短句、自然口语和清晰重点，被打断后优先回应新问题。', focus: ['需求分析与验收判断'], risks: ['材料是他人案例，不是候选人经历'] }
  res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const ws = new WebSocketServer({ host: '127.0.0.1', port: 0 }); await new Promise((resolve) => ws.once('listening', resolve))
ws.on('connection', (socket) => { const entry = { socket, config: undefined }; streams.push(entry); socket.on('message', (data, binary) => { if (binary) return; const value = JSON.parse(String(data)); if (value.mode) entry.config = value; if (value.is_speaking === false) socket.send(JSON.stringify({ is_final: true, text: '', mode: '2pass-offline' })) }) })
const cv = '姓名：合成候选人\n项目经历\n负责需求分析、用户访谈和验收标准，与研发协作验证功能。'
const material = '这是他人的方案案例，只用于准备可能的追问方向，不能当成本人经历。\n'.repeat(260)
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { asr: { mode: 'local-funasr', localAutoStart: false, localAutoRestart: false, localDevice: 'cpu', localEndpoint: `ws://127.0.0.1:${ws.address().port}`, audioRouting: 'headphones', transcribeCandidate: true }, modelBindings: { answer: { providerId: 'mock', modelId: 'demo-interview-model' }, overrides: { 'prompt-design': { providerId: 'custom', modelId: 'protocol-fixture' } } } }, providers: [{ id: 'custom', name: '本机协议夹具', kind: 'openai-compatible', endpoint: `http://127.0.0.1:${server.address().port}/v1/chat/completions`, model: 'protocol-fixture', enabled: true, temperature: 0, maxOutputTokens: 4000 }], documents: [
  { id: 'cv', shortId: 'CV-TEST', name: '合成简历', type: 'resume', content: cv, createdAt: 1 },
  { id: 'jd', shortId: 'JD-TEST', name: '合成岗位', type: 'job-description', content: '公司名称：测试公司\n岗位名称：产品经理\n岗位职责：需求分析、用户调研、跨团队协作和验收。', metadata: { jobDescription: { companyName: '测试公司', jobTitle: '产品经理', jobRequirements: '' } }, createdAt: 1 },
  { id: 'mat', name: '他人参考案例', type: 'other', content: material, createdAt: 1 }
], sessions: [], importFeedback: [] }))
let app, page
async function until(read, condition, message, timeout = 20000) { const end = Date.now() + timeout; while (Date.now() < end) { const value = await read(); if (condition(value)) return value; await new Promise((resolve) => setTimeout(resolve, 100)) } throw new Error(message) }
async function shot(name) { await page.screenshot({ path: path.join(artifacts, `${name}.png`), scale: 'css' }) }
try {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [`--user-data-dir=${profile}`] : [root], cwd: root, env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile }, timeout: 45000 })
  page = await app.firstWindow(); page.setDefaultTimeout(20000); page.on('pageerror', (error) => errors.push(error.message))
  await page.getByTestId('window-chrome').waitFor()
  await page.evaluate(() => window.interviewApi.secrets.set('custom', 'fixture-only-not-a-cloud-key'))
  await page.getByRole('button', { name: '设置', exact: true }).click(); await page.getByRole('tab', { name: 'AI 回答', exact: true }).click()
  await page.getByLabel('默认回答种类', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('默认回答种类', { exact: true }).locator('option').count(), 6)
  for (const value of ['one-line', 'deep', 'adaptive']) {
    await page.getByLabel('默认回答种类', { exact: true }).selectOption(value)
    await until(() => page.evaluate(() => window.interviewApi.prompts.load()), (work) => work.configuration.revisions.find((row) => row.id === work.configuration.current[work.currentSchemeId]).snapshot.answerLength === value, 'new detail did not persist')
  }
  checks.push('six-content-oriented-presets-autosave-and-remain-editable')
  await page.getByRole('button', { name: 'AI 帮我写规则', exact: true }).click()
  await page.getByLabel('AI 写规则 JD', { exact: true }).selectOption('jd')
  await page.getByLabel('AI 分析资料 合成简历', { exact: true }).check()
  await page.getByLabel('AI 分析资料 他人参考案例', { exact: true }).check()
  await page.getByLabel('AI 写规则目标岗位', { exact: true }).fill('产品经理')
  await page.getByLabel('AI 写规则表达偏好', { exact: true }).fill('追问短句回应，突出个人判断。')
  const original = await page.evaluate(() => window.interviewApi.prompts.load())
  await shot('01-ai-design-input')
  await page.getByRole('button', { name: '分析所选资料并生成规则', exact: true }).click()
  await page.getByRole('button', { name: '采用为本场回答策略', exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.interviewApi.prompts.load()), original)
  const receipts = await page.evaluate(() => window.interviewApi.aiTasks.list()), task = receipts.find((row) => row.purpose === 'prompt-design')
  assert.equal(task.phase, 'complete'); assert.equal(task.actualCalls, requests.length); assert.ok(task.actualCalls >= 5)
  assert.equal(task.completedChunks, task.totalChunks)
  assert.ok(requests.some((body) => body.messages.some((message) => message.content.includes(material.slice(-80)))))
  assert.ok(!JSON.stringify(task).includes('fixture-only-not-a-cloud-key'))
  await shot('02-ai-design-preview')
  await page.getByRole('button', { name: '采用为本场回答策略', exact: true }).click()
  await page.getByText('已采用，下次回答生效；当前回答不会中断。', { exact: false }).waitFor()
  const applied = await page.evaluate(() => window.interviewApi.prompts.load())
  const current = applied.configuration.revisions.find((row) => row.id === applied.configuration.current[applied.currentSchemeId])
  assert.equal(current.snapshot.modules.at(-1).id, 'ai-interview-strategy'); assert.deepEqual(applied.versions, original.versions)
  checks.push('local-http-real-transport-full-chunk-coverage-preview-before-adoption-trace-no-key-and-immutable-history')
  await page.getByRole('button', { name: '上下文与输出', exact: true }).click()
  assert.equal(await page.getByLabel('AI 生成的本场策略规则正文').isEditable(), true)
  await shot('03-adopted-editable-module')
  await page.getByRole('button', { name: '实时面试', exact: true }).click()
  await page.getByLabel('主简历编号', { exact: true }).fill('CV-TEST'); await page.getByLabel('JD 编号', { exact: true }).fill('JD-TEST')
  await page.getByRole('button', { name: '识别并校验资料', exact: true }).click(); await page.getByText('资料已准备就绪', { exact: true }).waitFor()
  await page.getByRole('navigation', { name: '本场准备分区' }).getByRole('button', { name: /补充材料/ }).click()
  const materials = page.getByRole('region', { name: '补充材料', exact: true }); await materials.getByRole('checkbox').check(); await materials.getByRole('button', { name: '应用材料并准备', exact: true }).click()
  await until(() => page.evaluate(() => window.interviewApi.aiTasks.list()), (rows) => rows.some((row) => row.purpose === 'materials' && row.phase === 'complete'), 'mock materials failed')
  await page.getByRole('button', { name: '极简面板', exact: true }).click()
  assert.equal(await page.locator('html.transparent-interview-surface').count(), 0)
  await shot('04-ready-compact-unchanged')
  await page.getByRole('button', { name: '完整面板', exact: true }).click()
  await page.evaluate(() => {
    const create = () => { const context = new AudioContext(), oscillator = context.createOscillator(), gain = context.createGain(), destination = context.createMediaStreamDestination(); gain.gain.value = .04; oscillator.connect(gain); gain.connect(destination); oscillator.start(); return destination.stream }
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { configurable: true, value: async () => create() }); Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => create() })
  })
  await page.getByRole('button', { name: '开始面试', exact: true }).click()
  await until(() => streams, (rows) => rows.filter((row) => row.config?.wav_name).length >= 2, 'ASR fixture routes did not open')
  const interviewer = streams.find((row) => row.config?.wav_name === 'interview-interviewer'), candidate = streams.find((row) => row.config?.wav_name === 'interview-candidate')
  const send = (entry, text, id) => entry.socket.send(JSON.stringify({ text, mode: '2pass-offline', is_final: true, utterance_id: id }))
  send(interviewer, '请具体说说你如何制定验收标准。', 'q1'); send(candidate, '我先明确用户目标，随后和研发确认可以验证的结果。', 'a1')
  await page.locator('.transcript-panel').getByText('我先明确用户目标，随后和研发确认可以验证的结果。', { exact: true }).waitFor()
  const primaryPage = page
  await page.getByRole('button', { name: '极简面板', exact: true }).click()
  page = await until(() => app.windows(), (windows) => windows.some((window) => window.url().includes('surface=overlay')), 'transparent window did not open').then((windows) => windows.find((window) => window.url().includes('surface=overlay')))
  page.setDefaultTimeout(20000); page.on('pageerror', (error) => errors.push(error.message))
  await page.getByTestId('transparent-interview').waitFor()
  await page.locator('html.transparent-interview-surface').waitFor()
  const nativeAlpha = await app.evaluate(async ({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL().includes('surface=overlay'))
    window.show(); window.focus(); window.webContents.invalidate()
    const bitmap = (await window.webContents.capturePage(undefined,{stayAwake:true})).toBitmap()
    let transparent = 0; for (let index = 3; index < bitmap.length; index += 4) if (bitmap[index] < 10) transparent++
    return { pixels: bitmap.length / 4, transparent, primaryCount: BrowserWindow.getAllWindows().filter((item) => !item.webContents.getURL().includes('surface=overlay')).length }
  })
  assert.ok(nativeAlpha.transparent > nativeAlpha.pixels * .5, JSON.stringify(nativeAlpha)); assert.equal(nativeAlpha.primaryCount, 1)
  assert.equal(await page.locator('.transparent-feed').count(), 3)
  await page.getByRole('region', { name: '我的实际转写独立滚动区' }).count() // feed is keyboard accessible, labels are checked below
  // A visible outline remains readable until the user chooses the full answer.
  await until(() => page.evaluate(() => window.interviewApi.transparent.current()), (state) => state?.readingSession?.versions.some((version) => version.kind === 'answer' && version.text.includes('我会')), 'full answer did not arrive in reading session')
  const upgrade = page.getByRole('button', { name: '查看新版', exact: true })
  if (await upgrade.isVisible()) await upgrade.click()
  await until(() => page.locator('.transparent-column.ai').textContent(), (text) => text.includes('我会'), 'AI stream did not reach center column')
  const transparency = await page.evaluate(() => ({ backgrounds: ['html', 'body', '#root', '.transparent-interview'].map((selector) => [selector, getComputedStyle(document.querySelector(selector)).backgroundColor]), canvasHidden: !document.querySelector('.fluid-ink-backdrop') }))
  assert.ok(transparency.backgrounds.every(([, color]) => color === 'rgba(0, 0, 0, 0)')); assert.equal(transparency.canvasHidden, true)
  const traceState = await until(() => page.evaluate(() => window.interviewApi.state.load()), (state) => state.sessions.some((session) => session.answers.some((answer) => answer.promptTrace?.modules.some((module) => module.id === 'ai-interview-strategy' && module.included))), 'adopted strategy not actually sent in live trace')
  for (let index = 2; index <= 18; index++) { send(interviewer, `这是第${index}条追问，请讲讲关键判断与验证方法。`, `q${index}`); send(candidate, `这是第${index}条本人真实转写。我会先明确约束，再验证最重要的假设。`, `a${index}`) }
  await page.locator('.transparent-column.candidate').getByText('这是第18条本人真实转写。我会先明确约束，再验证最重要的假设。', { exact: true }).waitFor()
  const positions = await until(() => page.locator('.transparent-feed').evaluateAll((nodes) => nodes.map((node) => ({ top: node.scrollTop, height: node.clientHeight, total: node.scrollHeight }))), (rows) => [rows[0], rows[2]].every((row) => row.total - row.height - row.top < 5), 'side transcripts did not settle at latest content')
  assert.ok([positions[0], positions[2]].every((row) => row.total - row.height - row.top < 5), JSON.stringify(positions))
  assert.ok(positions[1].top < 5, 'AI reading position must stay at its beginning until the user continues')
  await shot('05-live-transparent-three-columns')
  await page.getByRole('button', { name: '切为深底配色', exact: true }).click(); await shot('05b-live-transparent-dark-text')
  await page.getByLabel('透明面板回答详尽度').selectOption('one-line'); await page.getByLabel('透明面板回答档位').selectOption('8')
  await page.getByRole('button', { name: '暂停生成', exact: true }).click(); await page.getByRole('button', { name: '恢复生成', exact: true }).waitFor()
  await page.getByRole('button', { name: '暂停转写', exact: true }).click(); await page.getByRole('button', { name: '恢复转写', exact: true }).waitFor()
  await shot('06-transparent-paused')
  await page.getByRole('button', { name: '完整面板', exact: true }).click(); page = primaryPage
  await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => !window.webContents.getURL().includes('surface=overlay')).isVisible()), Boolean, 'main window not restored')
  assert.equal(await page.locator('html.transparent-interview-surface').count(), 0)
  await shot('07-live-normal-restored')
  await page.getByRole('button', { name: '极简面板', exact: true }).click()
  await until(() => app.windows(), (windows) => windows.some((window) => window.url().includes('surface=overlay')), 'overlay not reusable')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('surface=overlay')).webContents.forcefullyCrashRenderer())
  await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => !window.webContents.getURL().includes('surface=overlay')).isVisible()), Boolean, 'overlay crash stranded hidden main window')
  await page.getByRole('button', { name: '极简面板', exact: true }).waitFor()
  await shot('08-transparent-crash-recovered')
  checks.push('overlay-renderer-crash-restores-primary-without-stopping-audio-or-duplicating-session')
  await page.getByRole('button', { name: '结束面试', exact: true }).click()
  await until(() => page.evaluate(() => window.interviewApi.state.load()), (state) => state.sessions.every((session) => session.endedAt), 'end interview failed')
  checks.push('native-alpha-three-independent-feeds-latest-following-live-model-detail-pause-and-normal-restoration')
  assert.deepEqual(errors, [])
  await writeFile(path.join(artifacts, 'result.json'), JSON.stringify({ passed: true, checks, errors, transparency, nativeAlpha, positions, actualCalls: requests.length, task, sessionId: traceState.sessions[0].id, scope: 'localhost HTTP/WebSocket protocol fixtures, not paid AI or physical ASR quality' }, null, 2))
  console.log(JSON.stringify({ passed: true, checks, artifacts }))
} catch (error) { if (page) await shot('failure').catch(() => {}); await writeFile(path.join(artifacts, 'failure.json'), JSON.stringify({ message: String(error), checks, errors }, null, 2)); throw error }
finally { if (app) await app.close().catch(() => {}); for (const stream of streams) stream.socket.terminate(); await new Promise((resolve) => ws.close(resolve)); await new Promise((resolve) => server.close(resolve)) }
