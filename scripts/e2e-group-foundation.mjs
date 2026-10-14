import { _electron as electron } from 'playwright-core'
import { WebSocketServer } from 'ws'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { waitForCondition } from './lib/wait-for-condition.mjs'

// Protocol/capture plumbing only: oscillator audio and scripted ASR outputs.
// This is never presented as physical-human recognition quality evidence.
const root = path.resolve(import.meta.dirname, '..')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-group-ui-'))
const artifacts = path.join(root, 'work', 'entry-group', 'group-foundation')
await mkdir(artifacts, { recursive: true })
const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
await new Promise((resolve) => server.once('listening', resolve))
const endpoint = `ws://127.0.0.1:${server.address().port}`
const streams = []
server.on('connection', (socket) => {
  const entry = { socket, configuration: undefined, pcmFrames: 0 }
  streams.push(entry)
  socket.on('message', (data, binary) => {
    if (binary) { entry.pcmFrames++; return }
    const config = JSON.parse(data.toString())
    if (config.mode) entry.configuration = config
    if (config.voiceprint?.operation === 'prepare') socket.send(JSON.stringify({ type: 'voiceprint', status: 'ready', model: 'protocol-fixture' }))
    if (config.voiceprint?.operation === 'enroll') socket.send(JSON.stringify({ type: 'voiceprint', status: 'enrolled', profile_id: config.voiceprint.profile_id, confidence: .92, model: 'protocol-fixture' }))
    if (config.voiceprint?.operation === 'clear') socket.send(JSON.stringify({ type: 'voiceprint', status: 'cleared', profile_id: config.voiceprint.profile_id }))
  })
})
const send = (entry, payload) => entry.socket.send(JSON.stringify(payload))
let app
try {
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { activeProviderId: 'mock', asr: { mode: 'local-funasr', localEndpoint: endpoint, localAutoStart: false, localAutoRestart: false, localDevice: 'cpu', audioRouting: 'headphones' } }, documents: [
    { id: 'cv-group', rootId: 'cv-group', shortId: 'CV-GROUP', version: 1, name: '群面测试简历.md', type: 'resume', createdAt: 1, content: '个人信息\n姓名：测试人\n项目经历\n负责产品需求拆解和用户反馈整理。' },
    { id: 'jd-group', rootId: 'jd-group', shortId: 'JD-GROUP', version: 1, name: '群面测试JD.md', type: 'job-description', createdAt: 1, content: '公司名称：测试公司\n岗位名称：产品经理\n负责产品规划。', metadata: { jobDescription: { companyName: '测试公司', jobTitle: '产品经理' } } }
  ], sessions: [], importFeedback: [] }))
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [`--user-data-dir=${profile}`] : [root], cwd: root, env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile }, timeout: 45000 })
  const page = await app.firstWindow(), errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.getByTestId('window-chrome').waitFor()
  await page.evaluate(() => {
    const create = () => { const context = new AudioContext(), oscillator = context.createOscillator(), gain = context.createGain(), destination = context.createMediaStreamDestination(); gain.gain.value = .04; oscillator.connect(gain); gain.connect(destination); oscillator.start(); return destination.stream }
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { configurable: true, value: async () => create() })
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => create() })
  })
  await page.getByLabel('主简历编号').fill('CV-GROUP')
  await page.getByLabel('JD 编号').fill('JD-GROUP')
  await page.getByRole('button', { name: '识别并校验资料', exact: true }).click()
  await page.getByText('资料已准备就绪', { exact: true }).waitFor()
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height])
    const toolbar = await page.locator('.live-toolbar').evaluate((element) => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }))
    assert(toolbar.scrollWidth <= toolbar.width + 1, `Ready toolbar clipped at ${width}: ${JSON.stringify(toolbar)}`)
    await page.screenshot({ path: path.join(artifacts, `ready-${width}.png`), scale: 'css' })
  }
  await page.getByRole('button', { name: '本场面试形式', exact: true }).click()
  assert.equal(await page.getByLabel('启用多人面试').isChecked(), false)
  await page.getByLabel('启用多人面试').check()
  await page.getByLabel('多人面试形式').selectOption('panel')
  await page.getByRole('button', { name: '完成设置', exact: true }).click()
  await page.getByRole('button', { name: '开始面试', exact: true }).click()
  await page.getByRole('button', { name: '参与者与发言归属', exact: true }).waitFor()
  await waitForCondition(() => streams.some((entry) => entry.configuration?.group_interview && entry.pcmFrames > 0))
  const remote = streams.find((entry) => entry.configuration?.group_interview)
  const sessionId = remote.configuration.group_interview.session_id
  send(remote, { text: '先说说你的判断。', mode: '2pass-online', utterance_id: 'controlled:1', latency_ms: 100 })
  await page.getByText('先说说你的判断。', { exact: true }).waitFor()
  const beforeIdentity = await page.evaluate(() => window.interviewApi.state.load())
  assert.equal(beforeIdentity.sessions[0].groupInterview.participants.some((participant) => participant.role === 'interviewer'), false)
  send(remote, { type: 'speaker-identity', session_id: sessionId, utterance_id: 'controlled:1', participant_id: 'voice-one', identity_status: 'provisional', similarity: .8 })
  send(remote, { text: '先说说你的判断。', mode: '2pass-offline', is_final: true, utterance_id: 'controlled:1' })
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0].transcripts.some((segment) => segment.kind === 'final' && segment.participantId?.endsWith(':voice-one'))))
  for (let i = 2; i <= 6; i++) {
    send(remote, { type: 'speaker-identity', session_id: sessionId, utterance_id: `controlled:${i}`, participant_id: `voice-${i}`, identity_status: 'provisional', similarity: .8 })
    send(remote, { text: `这是第${i}位参与者提出的观点。`, mode: '2pass-offline', is_final: true, utterance_id: `controlled:${i}` })
  }
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0].groupInterview.participants.length >= 6))
  await page.getByRole('button', { name: '参与者与发言归属', exact: true }).click()
  const firstId = `${sessionId}:voice-one`
  await page.getByLabel(`参与者称呼 ${firstId}`).fill('面试官 A')
  await page.getByLabel(`参与者角色 ${firstId}`).selectOption('interviewer')
  await page.getByTestId(`participant-${firstId}`).getByRole('button', { name: '确认身份', exact: true }).click()
  const secondId = `${sessionId}:voice-2`
  await page.getByLabel(`参与者角色 ${secondId}`).selectOption('peer')
  await page.getByTestId(`participant-${secondId}`).getByRole('button', { name: '确认身份', exact: true }).click()
  const thirdId = `${sessionId}:voice-3`
  await page.getByLabel(`合并发言者 ${thirdId}`).selectOption(secondId)
  await page.getByTestId(`participant-${thirdId}`).getByRole('button', { name: '合并到此人', exact: true }).click()
  const changed = await page.evaluate(() => window.interviewApi.state.load())
  assert.equal(changed.sessions[0].groupInterview.participants.find((participant) => participant.id === thirdId).mergedIntoId, secondId)
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height])
    await page.screenshot({ path: path.join(artifacts, `participants-${width}.png`), scale: 'css' })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  }
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name: '参与者与发言归属' }).waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: /结束面试/ }).click()
  await page.getByText('历史面试', { exact: true }).waitFor()
  const ended = await page.evaluate(() => window.interviewApi.state.load())
  assert(ended.sessions[0].endedAt)
  assert.equal(ended.sessions[0].groupInterview.config.mode, 'panel')
  assert.equal(ended.sessions[0].transcripts.filter((segment) => segment.kind === 'final').length, 6)
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '收音与说话人', exact: true }).click()
  await page.getByRole('button', { name: /手机\/电话 · 单麦克风/ }).click()
  await page.getByRole('button', { name: '实时面试', exact: true }).click()
  await page.getByRole('button', { name: '开始注册', exact: true }).click()
  await page.getByRole('button', { name: '重新注册', exact: true }).waitFor()
  await page.getByRole('button', { name: '开始面试', exact: true }).click()
  await page.getByRole('button', { name: '参与者与发言归属', exact: true }).waitFor()
  await waitForCondition(() => streams.some((entry) => entry.configuration?.group_interview?.session_id !== sessionId && entry.configuration?.group_interview && entry.pcmFrames > 0))
  const phone = streams.find((entry) => entry.configuration?.group_interview && entry.configuration.group_interview.session_id !== sessionId)
  const phoneSessionId = phone.configuration.group_interview.session_id
  send(phone, { text: '手机外放中也要区分不同参与者。', mode: '2pass-online', utterance_id: 'phone:1' })
  send(phone, { type: 'speaker-identity', session_id: phoneSessionId, utterance_id: 'phone:1', participant_id: 'voice-phone-peer', identity_status: 'provisional', similarity: .8 })
  send(phone, { text: '手机外放中也要区分不同参与者。', mode: '2pass-offline', is_final: true, utterance_id: 'phone:1' })
  send(phone, { type: 'speaker-identity', session_id: phoneSessionId, utterance_id: 'phone:2', participant_id: 'self', identity_status: 'confirmed', similarity: .92, is_self: true })
  send(phone, { text: '我会先明确当前讨论的目标和限制。', mode: '2pass-offline', is_final: true, utterance_id: 'phone:2' })
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0].transcripts.some((segment) => segment.speaker === 'candidate' && segment.sourceSpeaker === 'mixed')))
  await page.getByRole('button', { name: /结束面试/ }).click()
  await page.getByText('历史面试', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  await writeFile(path.join(artifacts, 'result.json'), JSON.stringify({ passed: true, physicalHumanAudioQualityValidated: false, protocolFixture: true, checks: ['before-start-toggle', 'real-renderer-PCM-through-controlled-WebSocket', 'text-before-identity', 'six-anonymous-voices', 'roles-confirmed-in-public-UI', 'false-split-merge', 'escape-and-viewport-layout', 'end-preserves-transcripts-and-group-config', 'phone-single-mic-enrollment-and-group-identity', 'ready-toolbar-not-clipped'], errors }, null, 2))
  console.log('Group foundation E2E passed:', artifacts)
} finally { if (app) await app.close(); for (const socket of server.clients) socket.terminate(); await new Promise((resolve) => server.close(resolve)) }
