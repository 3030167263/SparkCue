import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

// Synthetic streaming fixtures drive the production IPC/controller/renderer.
// No API key, microphone, ASR environment or paid model call is used.
const root = path.resolve(import.meta.dirname, '..')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-reading-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/continuous-reading', process.env.E2E_EXECUTABLE ? 'packaged' : 'source')
await mkdir(artifacts, { recursive: true })
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F12' }))
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { asr: { mode: 'mock', localAutoStart: false } }, sessions: [], documents: [] }))
const checks = [], errors = [], report = { passed: false, checks, errors, profile, artifacts, paidCalls: 0 }
let app, main, panel, video
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(read, predicate, label, timeout = 15000) { const end = Date.now() + timeout; while (Date.now() < end) { const value = await read(); if (predicate(value)) return value; await sleep(70) } throw new Error(label) }
async function launch() {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [`--user-data-dir=${profile}`] : [root],
    cwd: root, env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile },
    ...(process.env.READING_VIDEO === '1' ? { recordVideo: { dir: artifacts, size: { width: 1080, height: 640 } } } : {}), timeout: 45000 })
  main = await app.firstWindow(); main.setDefaultTimeout(15000); main.on('pageerror', (error) => errors.push(error.message))
  await main.getByTestId('window-chrome').waitFor()
}
const readingStatus = () => main.evaluate(() => window.interviewApi.reading.status())
const feedState = () => panel.locator('.reader-feed').evaluate((node) => ({ top: node.scrollTop, height: node.clientHeight, total: node.scrollHeight, line: parseFloat(getComputedStyle(node.querySelector('p')).lineHeight), text: node.textContent }))
const publish = (state) => main.evaluate((next) => window.interviewApi.transparent.publish(next), state)
const snapshot = async (name, target = panel) => target.screenshot({ path: path.join(artifacts, `${name}.png`), scale: 'css' })
const paragraphs = Array.from({ length: 16 }, (_, index) => `第 ${index + 1} 段：我会先明确用户目标，再把关键流程拆成可验证的验收点。\n接着和研发确认边界情况，统一通过标准，避免只看正常路径。\n\n`)
let state = { sessionId: 'reading-fixture', transcripts: [{ id: 'q', speaker: 'interviewer', text: '你如何制定验收标准？', final: true, timestamp: 1 }, { id: 'a', speaker: 'candidate', text: '我会先明确用户目标，再确认关键流程。', final: true, timestamp: 2 }],
  records: [], question: '你如何制定验收标准？', answer: paragraphs.slice(0, 4).join(''), outline: '', status: '本地流式夹具 · 正在生成', error: '', answerLength: 'standard', groundingLevel: 5, transcriptionPaused: false, generationPaused: false,
  generation: { turnId: 'turn1', revisionId: 'v1', question: '你如何制定验收标准？', stage: 'final', phase: 'generating' } }
try {
  await launch()
  await main.getByRole('button', { name: '设置', exact: true }).click()
  await main.getByRole('tab', { name: '实时控制', exact: true }).click()
  const settings = main.getByRole('region', { name: '提词与连续阅读', exact: true })
  await settings.getByLabel('阅读快捷键生效范围').selectOption('panel')
  await settings.getByRole('button', { name: '设置接着读快捷键', exact: true }).click()
  await main.keyboard.press('PageDown')
  await until(readingStatus, (s) => s.settings.shortcuts.next === 'PageDown', 'recorded key not saved')
  await settings.getByRole('button', { name: '设置回看上文快捷键', exact: true }).click()
  await main.keyboard.press('PageDown')
  await settings.getByRole('alert').getByText(/同一个快捷键/).waitFor()
  assert.equal((await readingStatus()).settings.shortcuts.previous, '')
  await settings.getByRole('button', { name: '清除回看上文快捷键', exact: true }).click()
  await until(readingStatus, (s) => !s.error, 'valid settings did not recover')
  await settings.getByLabel('续读平滑时长').fill('450')
  await until(readingStatus, (s) => s.settings.duration === 450, 'duration not saved')
  await settings.getByRole('button', { name: '设置查看新追问快捷键', exact: true }).click()
  await main.keyboard.press('Escape')
  assert.equal((await readingStatus()).settings.shortcuts.question, '')
  checks.push('settings-key-recording-clear-conflict-escape-and-live-persistence')
  await snapshot('01-reading-settings', main)
  await main.evaluate(async () => { const { settings } = await window.interviewApi.reading.status(); await window.interviewApi.reading.configure({ ...settings, backgroundColor: '#18212b', textColor: '#edf4ff', shortcuts: { ...settings.shortcuts, previous: 'PageUp', question: 'Alt+Q', 'previous-question': 'Alt+P', 'next-version': 'Alt+N', follow: 'Alt+F' } }) })
  await publish(state)
  await main.evaluate(() => window.interviewApi.media.setCompactInterview(true))
  panel = await until(() => app.windows(), (pages) => pages.some((p) => p.url().includes('surface=overlay')), 'overlay missing').then((pages) => pages.find((p) => p.url().includes('surface=overlay')))
  panel.setDefaultTimeout(15000); panel.on('pageerror', (error) => errors.push(error.message)); video = panel.video()
  await panel.locator('[data-reading-version="v1"]').waitFor()
  assert.equal(await panel.locator('.transparent-interview').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(24, 33, 43)')
  assert.equal(await panel.locator('button').count(), 0)
  for (let index = 5; index <= 12; index++) { state.answer = paragraphs.slice(0, index).join(''); await publish(state); await sleep(50) }
  assert.equal((await feedState()).top, 0)
  await snapshot('02-streaming-reading-locked')
  checks.push('streaming-appends-without-moving-reading-anchor')
  const before = await feedState()
  await panel.evaluate(() => { window.readingFrames = []; const start = performance.now(); const sample = () => { window.readingFrames.push({ time: performance.now() - start, top: document.querySelector('.reader-feed').scrollTop }); if (performance.now() - start < 800) requestAnimationFrame(sample) }; requestAnimationFrame(sample) })
  await panel.locator('.reader-feed').focus(); await panel.keyboard.press('PageDown')
  await sleep(80); await panel.keyboard.press('PageDown'); await sleep(80); await panel.keyboard.press('PageDown')
  await sleep(650)
  const after = await feedState(), expected = Math.min(before.height * .5, before.height - 2 * before.line)
  assert.ok(Math.abs(after.top - expected) <= 2, `queued/incorrect move: ${after.top} vs ${expected}`)
  const frames = await panel.evaluate(() => window.readingFrames)
  assert.ok(frames.filter((frame) => frame.top > 0 && frame.top < after.top - 2).length >= 3, 'move was not animated')
  assert.ok(frames.every((frame, index) => index === 0 || frame.top >= frames[index - 1].top - 1), 'motion reversed')
  report.animation = { expectedDistance: expected, actualDistance: after.top, sampledFrames: frames }
  checks.push('custom-local-key-smooth-monotonic-motion-two-lines-overlap-no-repeat-queue')
  state.answer += paragraphs.slice(12).join(''); await publish(state); await sleep(200)
  assert.ok(Math.abs((await feedState()).top - after.top) < 2)
  await snapshot('03-half-page-continuity')
  const originalText = state.answer
  state = { ...state, question: '如果标准存在争议呢？', answer: '我会先区分目标分歧和验收口径分歧。\n'.repeat(30), generation: { ...state.generation, turnId: 'turn2', revisionId: 'v2', question: '如果标准存在争议呢？' } }
  await publish(state); await panel.getByText('使用“查看新追问”快捷键', { exact: true }).waitFor()
  assert.equal((await feedState()).text, originalText)
  await snapshot('04-new-question-keeps-current-reading')
  await panel.locator('.reader-feed').focus(); await panel.keyboard.press('Alt+Q')
  await panel.locator('[data-reading-version="v2"]').waitFor()
  assert.equal((await feedState()).top, 0)
  await panel.locator('.reader-feed').focus(); await panel.keyboard.press('Alt+P')
  await panel.locator('[data-reading-version="v1"]').waitFor()
  assert.ok(Math.abs((await feedState()).top - after.top) < 2)
  checks.push('new-question-background-generation-manual-switch-and-old-position-restored')
  state = { ...state, answer: '这是重写后新的表达，不替换正在阅读的旧版。\n'.repeat(25), generation: { ...state.generation, turnId: 'turn1', revisionId: 'v3', question: '你如何制定验收标准？' } }
  await publish(state); await panel.getByText('使用“查看下一版答案”快捷键', { exact: true }).waitFor()
  assert.equal((await feedState()).text, originalText)
  await panel.locator('.reader-feed').focus(); await panel.keyboard.press('Alt+Q')
  await panel.locator('.reader-feed').focus(); await panel.keyboard.press('Alt+P')
  await panel.locator('[data-reading-version="v1"]').waitFor()
  assert.ok(Math.abs((await feedState()).top - after.top) < 2, 'return silently selected a rewrite')
  await panel.locator('.reader-feed').focus(); await panel.keyboard.press('Alt+N'); await panel.locator('[data-reading-version="v3"]').waitFor()
  state.generation.phase = 'error'; state.error = '本地夹具：模拟连接中断'; state.answer = ''; await publish(state)
  assert.ok((await feedState()).text.includes('这是重写后'))
  await panel.getByText('生成失败，已保留内容', { exact: false }).waitFor()
  checks.push('rewrite-isolation-and-error-retains-partial-answer')
  state.generation.phase = 'complete'; state.error = ''; state.answer = paragraphs.join(''); await publish(state)
  await panel.locator('.reader-feed').focus(); await panel.keyboard.press('Alt+F')
  await sleep(100); state.answer += paragraphs.join(''); await publish(state); await sleep(650)
  let followed = await feedState(); assert.ok(followed.total - followed.height - followed.top < 3, 'follow missed streamed tail')
  await panel.locator('.reader-feed').hover(); await panel.mouse.wheel(0, -250); await sleep(200)
  await panel.getByText('阅读位置已锁定', { exact: false }).waitFor()
  const wheelTop = (await feedState()).top; state.answer += '\n继续生成，但不移动正在回看的位置。\n'.repeat(8); await publish(state); await sleep(200)
  assert.ok(Math.abs((await feedState()).top - wheelTop) < 2)
  checks.push('explicit-follow-tracks-live-tail-and-wheel-takes-over')
  await panel.emulateMedia({ reducedMotion: 'reduce' })
  const reducedBefore = await feedState()
  await panel.locator('.reader-feed').focus(); await panel.keyboard.press('PageUp')
  const reducedAfter = (await feedState()).top
  assert.ok(Math.abs(reducedAfter - Math.max(0, reducedBefore.top - Math.min(reducedBefore.height * .5, reducedBefore.height - 2 * reducedBefore.line))) < 2)
  await panel.emulateMedia({ reducedMotion: 'no-preference' })
  checks.push('reduced-motion-preference')
  await panel.locator('.reader-feed').focus(); await panel.keyboard.press('PageDown')
  await sleep(75); await panel.locator('.reader-feed').dispatchEvent('pointerdown')
  const interruptedTop = (await feedState()).top; await sleep(500)
  assert.ok(Math.abs((await feedState()).top - interruptedTop) < 2, 'pointer did not cancel movement')
  checks.push('pointer-scrollbar-takeover-cancels-animation')
  await panel.locator('.reader-feed').evaluate((node) => { node.scrollTop = 500 })
  await sleep(150)
  let character = await panel.evaluate(() => window.interviewApi.transparent.current().then((s) => s.readingSession.anchors.v3.character))
  for (const size of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }, { width: 600, height: 360 }]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('surface=overlay')).setSize(size.width, size.height), size)
    await sleep(250)
    const bounds = await panel.evaluate(() => { const feed = document.querySelector('.reader-feed'), buttons = [...document.querySelectorAll('.transparent-controls select')]; return { horizontal: document.documentElement.scrollWidth - innerWidth, body: feed.clientHeight, buttonBottom: Math.max(...buttons.map((b) => b.getBoundingClientRect().bottom)), height: innerHeight } })
    assert.ok(bounds.horizontal <= 1 && bounds.body >= 45 && bounds.buttonBottom <= bounds.height, `layout clips ${JSON.stringify({ size, bounds })}`)
    const restoredCharacter = await panel.evaluate(() => window.interviewApi.transparent.current().then((s) => s.readingSession.anchors.v3.character))
    assert.ok(Math.abs(restoredCharacter - character) < 100, `resize jumped away from reading text: ${character} -> ${restoredCharacter}`)
    character = restoredCharacter
    await snapshot(`05-layout-${size.width}x${size.height}`)
  }
  checks.push('large-normal-and-minimum-window-layout-controls-visible')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('surface=overlay')).setSize(1080, 640))
  const savedSettings = (await readingStatus()).settings
  await main.evaluate((settings) => window.interviewApi.reading.configure({ ...settings, scope: 'global', shortcuts: { next: 'Control+Alt+F8' } }), savedSettings)
  await until(readingStatus, (s) => s.registered.includes('next'), 'global shortcut not registered')
  await panel.locator('.reader-feed').evaluate((node) => { node.scrollTop = 120 })
  await sleep(150)
  const peerId = await app.evaluate(async ({ BrowserWindow }) => {
    const peer = new BrowserWindow({ width: 460, height: 180, title: 'SparkCue 快捷键验收焦点窗口', webPreferences: { sandbox: true } })
    await peer.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<p>仅用于验证面板失去焦点后仍可续读，不输入任何内容。</p>'))
    peer.show(); peer.focus(); return peer.id
  })
  await until(() => app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.isFocused(), peerId), Boolean, 'test peer did not gain focus')
  const globalBefore = (await feedState()).top
  // OS-level keystrokes only while our own dedicated test window has focus.
  const koffi = createRequire(import.meta.url)('koffi'), user32 = koffi.load('user32.dll')
  const keyEvent = user32.func('void __stdcall keybd_event(uint8_t key, uint8_t scan, uint32_t flags, uintptr_t extra)')
  assert.equal(await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.isFocused(), peerId), true)
  try { for (const key of [0x11, 0x12, 0x77]) keyEvent(key, 0, 0, 0); await sleep(60) }
  finally { for (const key of [0x77, 0x12, 0x11]) keyEvent(key, 0, 2, 0) }
  await until(feedState, (s) => s.top > globalBefore + 10, 'OS global key did not move unfocused reader')
  assert.equal(await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.isFocused(), peerId), true, 'reader stole focus')
  await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.destroy(), peerId)
  checks.push('real-windows-global-key-works-unfocused-without-stealing-focus')
  await sleep(500)
  await app.evaluate(({ globalShortcut }) => globalShortcut.register('Control+Alt+F9', () => {}))
  const conflict = await main.evaluate(async (settings) => { try { await window.interviewApi.reading.configure({ ...settings, scope: 'global', shortcuts: { next: 'Control+Alt+F9' } }); return '' } catch (error) { return String(error) } }, savedSettings)
  assert.match(conflict, /无法注册/)
  assert.equal((await readingStatus()).settings.shortcuts.next, 'Control+Alt+F8')
  await app.evaluate(({ globalShortcut }) => globalShortcut.unregister('Control+Alt+F9'))
  await main.evaluate(() => window.interviewApi.media.setCompactInterview(false))
  assert.deepEqual((await readingStatus()).registered, [])
  await main.evaluate(() => window.interviewApi.media.setCompactInterview(true))
  await until(readingStatus, (s) => s.registered.includes('next'), 'global shortcut not restored')
  await panel.reload(); await panel.locator('[data-reading-version="v3"]').waitFor()
  assert.ok((await feedState()).top > 0, 'renderer reload lost anchor')
  checks.push('global-registration-conflict-rollback-visibility-release-and-renderer-reload')
  assert.equal(errors.length, 0)
  await main.evaluate(() => window.interviewApi.media.setCompactInterview(false))
  const persisted = JSON.parse(await readFile(path.join(profile, 'reading-settings.json'), 'utf8'))
  assert.equal(persisted.shortcuts.next, 'Control+Alt+F8')
  await app.close(); app = undefined
  if (video) report.video = await video.path()
  await launch()
  assert.equal((await readingStatus()).settings.shortcuts.next, 'Control+Alt+F8')
  assert.deepEqual((await readingStatus()).registered, [])
  checks.push('restart-persistence-and-inactive-no-key-capture')
  report.passed = true
} catch (error) { report.error = error.stack; if (panel && !panel.isClosed()) await snapshot('failure').catch(() => {}); throw error }
finally { if (app) await app.close().catch(() => {}); await writeFile(path.join(artifacts, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ ...report, animation: report.animation ? { expectedDistance: report.animation.expectedDistance, actualDistance: report.animation.actualDistance, sampledFrames: report.animation.sampledFrames.length } : undefined }, null, 2)) }
