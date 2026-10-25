import { _electron as electron } from 'playwright-core'
import { WebSocketServer } from 'ws'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { waitForCondition } from './lib/wait-for-condition.mjs'

// Own-app protocol fixture: no real speech recognition or paid model quality claim.
const root = path.resolve(import.meta.dirname, '..')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-conversation-memory-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.15/conversation-memory')
await mkdir(artifacts, { recursive: true })
const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
await new Promise((resolve) => server.once('listening', resolve))
const streams = []
server.on('connection', (socket) => {
  const entry = { socket }; streams.push(entry)
  socket.on('message', (data, binary) => { if (!binary) { const config = JSON.parse(data.toString()); if (config.wav_name) entry.name = config.wav_name } })
})
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F12' }))
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { activeProviderId: 'mock', asr: { mode: 'local-funasr', localEndpoint: `ws://127.0.0.1:${server.address().port}`, localAutoStart: false, localAutoRestart: false, localDevice: 'cpu', audioRouting: 'headphones', transcribeCandidate: true } }, documents: [
  { id: 'cv', shortId: 'CV-MEM', version: 1, name: '合成简历', type: 'resume', createdAt: 1, content: '个人信息\n姓名：测试人\n项目经历\n负责用户访谈、需求分析与功能验收，与研发协作验证产品。\n工作经历\n整理用户反馈并参与跨团队沟通。' },
  { id: 'jd', shortId: 'JD-MEM', version: 1, name: '合成岗位', type: 'job-description', createdAt: 1, content: '公司名称：测试公司\n岗位名称：产品经理\n岗位职责\n负责用户研究、产品规划与跨团队协作。', metadata: { jobDescription: { companyName: '测试公司', jobTitle: '产品经理' } } }
], sessions: [] }))
const report = { passed: false, paidCalls: 0, realModelQualityValidated: false, checks: [], errors: [] }
let app, page
try {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root, env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 45000 })
  page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', (error) => report.errors.push(error.message))
  await page.getByTestId('window-chrome').waitFor()
  await page.evaluate(() => {
    const create = () => { const ctx = new AudioContext(), osc = ctx.createOscillator(), dest = ctx.createMediaStreamDestination(); osc.connect(dest); osc.start(); return dest.stream }
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { configurable: true, value: async () => create() })
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => create() })
  })
  await page.getByLabel('主简历编号', { exact: true }).fill('CV-MEM')
  await page.getByLabel('JD 编号', { exact: true }).fill('JD-MEM')
  await page.getByRole('button', { name: '识别并校验资料', exact: true }).click()
  await page.getByText('资料已准备就绪', { exact: true }).waitFor()
  await page.getByRole('button', { name: '开始面试', exact: true }).click()
  await waitForCondition(() => streams.some((entry) => entry.name === 'interview-candidate'))
  const candidate = streams.find((entry) => entry.name === 'interview-candidate')
  const speech = ['会员迁移中我只负责用户访谈，没有参与支付开发。', '纠正一下，最终访谈对象是老用户，不是新用户。', ...Array.from({ length: 25 }, (_, i) => `其他项目的后续讨论记录第${i}项。`)]
  for (let i = 0; i < speech.length; i++) candidate.socket.send(JSON.stringify({ text: speech[i], mode: '2pass-offline', is_final: true, utterance_id: `memory-${i}` }))
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.transcripts.filter((item) => item.kind === 'final').length >= 27))
  await page.getByPlaceholder('输入测试问题…').fill('回到会员迁移，你具体负责什么？')
  await page.getByTitle('提交测试问题', { exact: true }).click()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some((item) => item.promptTrace?.conversationMemory)), { timeoutMs: 20000 })
  const state = await page.evaluate(() => window.interviewApi.state.load())
  const answer = state.sessions[0].answers.find((item) => item.promptTrace?.conversationMemory)
  const memory = answer.promptTrace.conversationMemory
  assert.ok(memory.totalTurns >= 27)
  assert.ok(memory.omittedTurns > 0)
  assert.ok(memory.recalled.some((item) => item.text.includes('没有参与支付开发')))
  for (const excerpt of [...memory.recent, ...memory.recalled]) {
    const original = state.sessions[0].transcripts.find((item) => item.id === excerpt.turnId)
    assert.ok(original && original.kind === 'final')
    assert.equal(excerpt.text, original.text.slice(excerpt.start, excerpt.end))
  }
  report.checks.push('real-liveview-final-transcript-snapshot-and-old-source-recall', 'saved-trace-excerpts-exactly-match-actual-transcripts')
  await page.getByTitle('查看 AI 实际收到的内容', { exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('真实对话记忆', { exact: true }).waitFor()
  await dialog.getByText('较早实际对话 · 本地原文回忆', { exact: true }).waitFor()
  for (const [width, height, zoom] of [[1366, 768, 1], [1920, 1080, 1], [1366, 768, 1.25]]) {
    await app.evaluate(({ BrowserWindow }, size) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(size[0], size[1]); win.webContents.setZoomFactor(size[2]) }, [width, height, zoom])
    await page.waitForTimeout(300)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    const geometry = await dialog.locator('.prompt-trace-dialog').evaluate((element) => { const rect = element.getBoundingClientRect(); const viewer = element.querySelector('.prompt-trace-viewer'); return { right: rect.right, width: innerWidth, left: rect.left, overflow: viewer.scrollWidth > viewer.clientWidth + 1, summaryHeight: element.querySelector('.prompt-trace-summary').getBoundingClientRect().height } })
    assert.ok(geometry.left >= 0 && geometry.right <= geometry.width + 1 && !geometry.overflow, JSON.stringify(geometry))
    assert.ok(geometry.summaryHeight < 240)
    // Electron zoom changes devicePixelRatio; CDP viewport screenshots can crop the
    // compositor frame. Capture the actual app surface, alongside DOM bounds checks.
    const dataUrl = await app.evaluate(async ({ BrowserWindow }) => (await (()=>{const w=BrowserWindow.getAllWindows()[0];w.show();w.focus();w.webContents.invalidate();return w.webContents.capturePage(undefined,{stayAwake:true})})()).toDataURL())
    await writeFile(path.join(artifacts, `memory-${width}-${zoom}.png`), Buffer.from(dataUrl.split(',')[1], 'base64'))
  }
  await page.getByRole('button', { name: '关闭 AI 请求详情', exact: true }).click()
  await page.getByRole('button', { name: /结束面试/ }).click()
  await page.getByText('历史面试', { exact: true }).waitFor()
  await page.getByRole('tab', { name: /问答回合/ }).click()
  await page.getByRole('button', { name: '查看 AI 请求', exact: true }).first().click()
  await page.getByText('真实对话记忆', { exact: true }).waitFor()
  const after = await page.evaluate(() => window.interviewApi.state.load())
  assert.ok(after.sessions[0].endedAt)
  assert.deepEqual(after.sessions[0].answers.find((item) => item.id === answer.id).promptTrace.conversationMemory, memory)
  report.checks.push('trace-preview-responsive-and-history-preserves-snapshot-after-end')
  assert.deepEqual(report.errors, []); report.passed = true
} catch (error) { report.error = error.stack; if (page) await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {}); process.exitCode = 1 }
finally { if (app) await app.close().catch(() => {}); for (const entry of streams) entry.socket.terminate(); await new Promise((resolve) => server.close(resolve)); await writeFile(path.join(artifacts, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2)) }
