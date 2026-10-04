import { _electron as electron } from 'playwright-core'
import { WebSocket, WebSocketServer } from 'ws'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'

// This uses recorded WAV samples through Chromium's real Web Audio/PCM path
// and the real, already installed FunASR service. No ASR responses are mocked.
// It verifies transport recovery, not physical microphone quality or latency.
const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const packaged = process.env.E2E_EXECUTABLE?.trim()
const backendEndpoint = process.env.SPARKCUE_ASR_RECOVERY_ENDPOINT || 'ws://127.0.0.1:10196'
const audioFile = path.resolve(process.env.SPARKCUE_ASR_RECOVERY_AUDIO || path.join(projectDir, 'work', 'phase10-tts-question.wav'))
const audio = (await readFile(audioFile)).toString('base64')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-asr-recovery-'))
const reportDir = path.join(projectDir, 'work', 'p0', 'phase-10')
const evidence = { passed: false, build: packaged ? 'win-unpacked' : 'source', backend: backendEndpoint, audioSource: path.basename(audioFile), syntheticAudio: true, physicalMicrophoneValidated: false, events: [] }
let application
let unavailableUntil = 0
let connections = 0
const pairs = new Set()
const proxy = new WebSocketServer({ host: '127.0.0.1', port: 0, verifyClient: () => Date.now() >= unavailableUntil })
await new Promise((resolve, reject) => { proxy.once('listening', resolve); proxy.once('error', reject) })
const endpoint = `ws://127.0.0.1:${proxy.address().port}`
proxy.on('connection', (client) => {
  connections += 1
  if (Date.now() < unavailableUntil) { client.close(1013, 'acceptance outage'); return }
  const backend = new WebSocket(backendEndpoint, 'binary')
  const pair = { client, backend }
  pairs.add(pair)
  const pending = []
  client.on('message', (data, binary) => {
    if (backend.readyState === WebSocket.OPEN) backend.send(data, { binary })
    else pending.push({ data, binary })
  })
  backend.on('open', () => { for (const item of pending.splice(0)) backend.send(item.data, { binary: item.binary }) })
  backend.on('message', (data, binary) => { if (client.readyState === WebSocket.OPEN) client.send(data, { binary }) })
  backend.on('error', () => { client.close(); pairs.delete(pair) })
  backend.on('close', () => { client.close(); pairs.delete(pair) })
  client.on('close', () => { backend.close(); pairs.delete(pair) })
})
function assert(condition, message) { if (!condition) throw new Error(message) }
function interrupt() {
  unavailableUntil = Date.now() + 1_800
  for (const pair of pairs) { pair.client.close(1012, 'acceptance interruption'); pair.backend.close() }
  evidence.events.push({ at: new Date().toISOString(), type: 'transport-interrupted' })
}
async function finalTexts(page) {
  const state = await page.evaluate(() => window.interviewApi.state.load())
  return state.sessions.at(-1)?.transcripts.filter((item) => item.kind === 'final').map((item) => item.text) ?? []
}
async function waitForNewFinal(page, previousCount) {
  const deadline = Date.now() + 40_000
  while (Date.now() < deadline) {
    const texts = await finalTexts(page)
    if (texts.length > previousCount) return texts
    await page.waitForTimeout(150)
  }
  throw new Error(`真实 FunASR 未返回新最终文字：${JSON.stringify(await finalTexts(page))}`)
}
async function checkToolbar(page, width, height, state) {
  await application.evaluate(({ BrowserWindow }, size) => {
    const window = BrowserWindow.getAllWindows()[0]
    if (window.isFullScreen()) window.setFullScreen(false)
    if (window.isMaximized()) window.unmaximize()
    window.setContentSize(size.width, size.height)
  }, { width, height })
  await page.waitForFunction((size) => innerWidth === size.width && innerHeight === size.height, { width, height }).catch(async (error) => {
    console.error('Requested viewport', { width, height }, await page.evaluate(() => ({ width: innerWidth, height: innerHeight, scale: devicePixelRatio })), await application.evaluate(({ BrowserWindow }) => ({ bounds: BrowserWindow.getAllWindows()[0].getBounds(), maximized: BrowserWindow.getAllWindows()[0].isMaximized(), fullScreen: BrowserWindow.getAllWindows()[0].isFullScreen() })))
    throw error
  })
  const layout = await page.locator('.live-toolbar').evaluate((toolbar) => {
    const bounds = toolbar.getBoundingClientRect()
    const chrome = document.querySelector('.window-chrome')?.getBoundingClientRect()
    return {
      overlapChrome: Boolean(chrome && bounds.top < chrome.bottom - 1),
      overflowingChildren: [...toolbar.children].filter((child) => {
        const rect = child.getBoundingClientRect()
        return rect.width > 0 && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1 || rect.bottom > bounds.bottom + 1)
      }).map((child) => child.className),
      horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1
    }
  })
  assert(!layout.overlapChrome && !layout.horizontalOverflow && !layout.overflowingChildren.length, `工具栏布局异常：${JSON.stringify(layout)}`)
  evidence.events.push({ type: 'toolbar-layout', width, height, state, ...layout })
  await page.screenshot({ path: path.join(reportDir, `asr-recovery-${packaged ? 'win-unpacked' : 'source'}-${state}-${width}.png`) })
}

async function checkCompact(page) {
  await page.getByRole('button', { name: '极简面板', exact: true }).click()
  await page.waitForFunction(() => innerWidth <= 560 * devicePixelRatio && innerHeight <= 640 * devicePixelRatio, undefined, { timeout: 3_000 }).catch(async (error) => {
    console.error('Compact window', await application.evaluate(({ BrowserWindow }) => ({ bounds: BrowserWindow.getAllWindows()[0].getBounds(), maximized: BrowserWindow.getAllWindows()[0].isMaximized(), fullScreen: BrowserWindow.getAllWindows()[0].isFullScreen() })))
    throw error
  })
  evidence.events.push({ type: 'compact-window', ...(await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))) })
  await page.getByRole('button', { name: '完整面板', exact: true }).click()
}

try {
  await mkdir(reportDir, { recursive: true })
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({
    documents: [
      { id: 'recovery-cv', rootId: 'recovery-cv', version: 1, shortId: 'CV-RECOVERY', name: '恢复测试简历.md', type: 'resume', content: '项目经历\n我负责智能客服项目的用户研究和产品交付。', createdAt: Date.now() - 2_000 },
      { id: 'recovery-jd', rootId: 'recovery-jd', version: 1, shortId: 'JD-RECOVERY', name: '恢复测试JD.md', type: 'job-description', content: '公司：验收科技\n岗位：产品经理\n职责：用户研究和产品交付。', metadata: { jobDescription: { companyName: '验收科技', jobTitle: '产品经理' } }, createdAt: Date.now() - 1_000 }
    ], sessions: [], importFeedback: [],
    settings: { activeProviderId: 'mock', asr: { mode: 'local-funasr', localEndpoint: endpoint, localDevice: 'cpu', localAutoStart: false, audioRouting: 'headphones', transcribeCandidate: false, phoneVoiceprintEnabled: false } }
  }), 'utf8')
  application = await electron.launch({
    executablePath: packaged || require('electron'), args: packaged ? [`--user-data-dir=${profile}`] : [projectDir], cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }, timeout: 90_000
  })
  const page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
  await checkToolbar(page, 1366, 768, 'ready')
  await page.evaluate(async (base64) => {
    const context = new AudioContext({ sampleRate: 16000 })
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
    const buffer = await context.decodeAudioData(bytes.buffer)
    const destination = context.createMediaStreamDestination()
    navigator.mediaDevices.getDisplayMedia = async () => destination.stream
    const harness = {
      async play() {
        await context.resume()
        const source = context.createBufferSource()
        source.buffer = buffer
        source.connect(destination)
        source.start()
      }
    }
    Object.defineProperty(window, '__sparkcueAudioRecovery', { value: harness })
  }, audio)
  await page.getByPlaceholder('例如：产品经理').fill('产品经理')
  await page.getByLabel('主简历编号').fill('CV-RECOVERY')
  await page.getByLabel('JD 编号').fill('JD-RECOVERY')
  await page.getByRole('button', { name: '识别并校验资料' }).press('Enter')
  await page.getByText('资料已准备就绪', { exact: true }).waitFor({ timeout: 10_000 })
  await page.getByRole('button', { name: '开始面试', exact: true }).click()
  await page.getByText('FunASR：已连接', { exact: true }).waitFor({ timeout: 20_000 })
  await checkToolbar(page, 1920, 1080, 'running')
  await checkCompact(page)
  console.log('Real FunASR connected; streaming first WAV')
  await page.evaluate(() => window.__sparkcueAudioRecovery.play())
  const before = await waitForNewFinal(page, 0)
  await page.waitForTimeout(8_000)
  const stableBefore = await finalTexts(page)
  console.log(`Real FunASR saved ${stableBefore.length} final segments; testing outage while paused`)
  assert(stableBefore.length >= before.length, '断线前文字记录丢失')
  await page.getByRole('button', { name: '暂停转写', exact: true }).click()
  interrupt()
  await page.getByText('FunASR：正在重连', { exact: true }).waitFor({ timeout: 10_000 })
  await page.getByText('FunASR：已连接', { exact: true }).waitFor({ timeout: 20_000 })
  await page.getByText(/已重新连接，继续识别新的声音/u).waitFor()
  console.log('Transport reconnected; checking paused audio stays paused')
  await page.evaluate(() => window.__sparkcueAudioRecovery.play())
  await page.waitForTimeout(9_000)
  const whilePaused = await finalTexts(page)
  assert(JSON.stringify(whilePaused) === JSON.stringify(stableBefore), '重连后意外解除暂停或改变已保存文字')
  await page.getByRole('button', { name: '恢复转写', exact: true }).click()
  await page.evaluate(() => window.__sparkcueAudioRecovery.play())
  const after = await waitForNewFinal(page, stableBefore.length)
  console.log('Real FunASR returned new text after recovery')
  assert(stableBefore.every((text, index) => after[index] === text), '恢复后修改了断线前已有文字')
  evidence.before = stableBefore
  evidence.after = after
  evidence.pausePreserved = true
  evidence.realDecoderReturnedAfterReconnect = true
  interrupt()
  await page.getByText('FunASR：正在重连', { exact: true }).waitFor({ timeout: 10_000 })
  await page.getByRole('button', { name: '结束面试', exact: true }).click()
  const connectionCountAtStop = connections
  await page.waitForTimeout(6_000)
  assert(connections === connectionCountAtStop, '结束面试后仍在重连')
  const state = await page.evaluate(() => window.interviewApi.state.load())
  assert(Boolean(state.sessions.at(-1)?.endedAt), '恢复测试结束时间未保存')
  evidence.stopCancelsReconnect = true
  evidence.connections = connections
  evidence.passed = true
  console.log('Real FunASR recovery passed')
} catch (error) {
  evidence.error = error instanceof Error ? error.message : String(error)
  if (application) await (await application.firstWindow()).screenshot({ path: path.join(reportDir, 'asr-recovery-failure.png') }).catch(() => undefined)
  throw error
} finally {
  await writeFile(path.join(reportDir, `asr-recovery-real-${packaged ? 'win-unpacked' : 'source'}.json`), JSON.stringify(evidence, null, 2), 'utf8')
  if (application) await application.close().catch(() => undefined)
  for (const pair of pairs) { pair.client.terminate(); pair.backend.terminate() }
  await new Promise((resolve) => proxy.close(resolve))
  await rm(profile, { recursive: true, force: true })
}
