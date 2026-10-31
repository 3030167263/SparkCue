import { _electron as electron } from 'playwright-core'
import { build } from 'esbuild'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { waitForCondition } from './lib/wait-for-condition.mjs'

// Settings recording and packaged-panel routing only. Does not run an ASR or
// model task. The nine business commands are observed at the main-process IPC
// destination; actual business effects belong to the release regression.
const root = path.resolve(import.meta.dirname, '..')
const r8 = process.argv.includes('--r8')
const r9 = process.argv.includes('--r9')
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.21/r7-shortcut-audit')
const executable = path.join(root, r9 ? 'dist/r9-candidate/win-unpacked/windows.software.exe' : r8 ? 'dist/r8-candidate/win-unpacked/windows.software.exe' : 'dist/r7-candidate/win-unpacked/windows.software.exe')
const archive = path.join(path.dirname(executable), 'resources/app.asar')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const frozen = r8 || r9 ? process.env.SPARKCUE_FROZEN_ASAR_SHA256 : '7d70540d666420e1621f123ed0d718589b7f08416affce3fb749cb57f6caff3b'
assert.match(frozen ?? '', /^[a-f0-9]{64}$/u, 'Candidate requires an explicit frozen archive hash')
assert.equal(hash(await readFile(archive)), frozen)
const compiled = await build({ stdin: { contents: "export {READING_ACTIONS,READING_LABELS} from './src/shared/reading'; export {ANSWER_DETAIL_OPTIONS} from './src/shared/answerDetail';", resolveDir: root }, bundle: true, write: false, format: 'esm', platform: 'node' })
const api = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
assert.equal(api.READING_ACTIONS.length, 17)
const keys = Object.fromEntries(api.READING_ACTIONS.map((action, index) => [action, `Alt+${String.fromCharCode(65 + index)}`]))
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-r7-shortcuts-'))
await mkdir(artifacts, { recursive: true })
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { asr: { mode: 'mock', localAutoStart: false }, captureProtection: false }, sessions: [], documents: [] }))
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F24' }))
const report = { passed: false, asarSha256: frozen, paidCalls: 0, searchCalls: 0, recorded: [], readingActions: [], businessRoutes: [], palettes: [], errors: [], scope: '17 settings key recordings; 8 reader effects; 9 keyboard-to-main IPC routes. No business/model/ASR invocation.' }
let app, main, panel
try {
  app = await electron.launch({ executablePath: executable, args: [], cwd: path.dirname(executable), env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 45000 })
  main = await app.firstWindow(); main.setDefaultTimeout(15000)
  main.on('pageerror', error => report.errors.push(error.message))
  await main.getByTestId('window-chrome').waitFor()
  await main.getByRole('button', { name: '设置', exact: true }).click()
  await main.getByRole('tab', { name: '实时控制', exact: true }).click()
  const settings = main.getByRole('region', { name: '提词与连续阅读', exact: true })
  assert.equal(await settings.locator('.reading-key-row').count(), 17)
  await settings.getByLabel('阅读快捷键生效范围').selectOption('panel')
  for (const action of api.READING_ACTIONS) {
    await settings.getByRole('button', { name: `设置${api.READING_LABELS[action]}快捷键`, exact: true }).click()
    await main.keyboard.press(keys[action])
    await waitForCondition(() => main.evaluate(async ({ action, key }) => (await window.interviewApi.reading.status()).settings.shortcuts[action] === key, { action, key: keys[action] }))
    report.recorded.push(action)
  }
  await main.evaluate(async () => {
    window.r7Commands = []
    window.interviewApi.transparent.onCommand(command => window.r7Commands.push(command))
    const current = await window.interviewApi.reading.status()
    await window.interviewApi.reading.configure({ ...current.settings, backgroundColor: '#18212b', textColor: '#edf4ff' })
  })
  const text = Array.from({ length: 45 }, (_, i) => `第${i + 1}段。我会先把工单状态和交接记录放在同一口径下核对，再说明判断依据。\n\n`).join('')
  const records = [
    { id: 'a1', readingRevisionId: 'v1', readingTurnId: 't1', question: '如何核对工单？', answer: text },
    { id: 'a2', readingRevisionId: 'v2', readingTurnId: 't1', question: '如何核对工单？', answer: '第二版。\n' + text },
    { id: 'a3', readingRevisionId: 'v3', readingTurnId: 't2', question: '下一轮如何回访？', answer: '下一题。\n' + text }
  ]
  await main.evaluate(async records => {
    await window.interviewApi.transparent.publish({ sessionId: 'r7-shortcut-audit', records, transcripts: [{ id: 'q', speaker: 'interviewer', kind: 'final', text: '如何核对工单？' }, { id: 'a', speaker: 'candidate', kind: 'final', text: '我会先核对状态与交接记录。' }], question: '下一轮如何回访？', answer: '', outline: '', status: '本机快捷键验证', error: '', answerLength: 'standard', groundingLevel: 5, inferencePolicy: 'facts-first-inference', transcriptionPaused: false, generationPaused: false })
    await window.interviewApi.media.setCompactInterview(true)
  }, records)
  await waitForCondition(() => { panel = app.windows().find(page => page.url().includes('surface=overlay')); return Boolean(panel) })
  panel.on('pageerror', error => report.errors.push(error.message))
  const feed = panel.locator('.reader-feed')
  await feed.waitFor()
  assert.equal(await panel.locator('.transparent-columns > section').count(), 3)
  assert.equal(await panel.locator('button').count(), 0)
  assert.equal(await panel.locator('select').count(), 1)
  const selected = () => panel.evaluate(async () => (await window.interviewApi.transparent.current()).readingSession.selectedId)
  const settled = async () => {
    let last = -1, stableSince = Date.now()
    await waitForCondition(async () => {
      const current = await feed.evaluate(node => node.scrollTop)
      if (Math.abs(current - last) > .25) { last = current; stableSince = Date.now() }
      return Date.now() - stableSince > 250
    }, { intervalMs: 50, timeoutMs: 3000, message: 'Previous reader animation did not settle' })
  }
  const press = async action => { await settled(); await feed.focus(); await panel.keyboard.press(keys[action]) }
  await panel.evaluate(() => window.interviewApi.reading.select('v1'))
  await waitForCondition(async () => await selected() === 'v1')
  await press('next'); await waitForCondition(() => feed.evaluate(node => node.scrollTop > 50)); report.readingActions.push('next')
  await press('previous'); await waitForCondition(() => feed.evaluate(node => node.scrollTop < 10)); report.readingActions.push('previous')
  await press('latest'); await waitForCondition(() => feed.evaluate(node => node.scrollHeight - node.scrollTop - node.clientHeight < 5)); report.readingActions.push('latest')
  await press('question'); await waitForCondition(async () => await selected() === 'v3'); report.readingActions.push('question')
  await press('follow'); await waitForCondition(() => panel.locator('.reader-footer [role=status]').innerText().then(text => text.startsWith('跟随生成'))); report.readingActions.push('follow')
  await press('follow')
  await press('previous-question'); await waitForCondition(async () => await selected() === 'v1'); report.readingActions.push('previous-question')
  await press('next-version'); await waitForCondition(async () => await selected() === 'v2'); report.readingActions.push('next-version')
  await press('previous-version'); await waitForCondition(async () => await selected() === 'v1'); report.readingActions.push('previous-version')
  for (const action of api.READING_ACTIONS.filter(action => !report.readingActions.includes(action))) {
    await press(action)
    await waitForCondition(() => main.evaluate(action => window.r7Commands.some(command => command.action === action), action))
    report.businessRoutes.push(action)
  }
  const commands = await main.evaluate(() => window.r7Commands)
  assert.deepEqual(commands.find(command => command.action === 'inference'), { action: 'inference', value: 'facts-only' })
  assert.equal(commands.find(command => command.action === 'detail').value, api.ANSWER_DETAIL_OPTIONS[(api.ANSWER_DETAIL_OPTIONS.findIndex(option => option.value === 'standard') + 1) % api.ANSWER_DETAIL_OPTIONS.length].value)
  for (const [backgroundColor, textColor, expectedBackground, expectedText] of [['#18212b', '#edf4ff', 'rgb(24, 33, 43)', 'rgb(237, 244, 255)'], ['#fff6e6', '#302818', 'rgb(255, 246, 230)', 'rgb(48, 40, 24)']]) {
    await main.evaluate(async palette => { const current = await window.interviewApi.reading.status(); await window.interviewApi.reading.configure({ ...current.settings, ...palette }) }, { backgroundColor, textColor })
    await waitForCondition(() => panel.locator('.transparent-interview').evaluate((node, expected) => getComputedStyle(node).backgroundColor === expected, expectedBackground))
    let colors
    await waitForCondition(async () => {
      colors = await panel.evaluate(() => [...document.querySelectorAll('.transparent-column, .transparent-controls label, .transparent-controls select')].map(node => ({ tag: node.tagName, color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor, fill: getComputedStyle(node).webkitTextFillColor })))
      report.paletteProbe = { expectedText, observed: colors }
      return colors.every(item => item.color === expectedText && item.fill === expectedText)
    }, { timeoutMs: 3000, message: 'Configured panel palette did not finish applying' })
    assert.equal(colors.length, 5)
    assert.ok(colors.every(item => item.color === expectedText && item.fill === expectedText))
    report.palettes.push({ backgroundColor, textColor, computed: colors })
  }
  const stored = JSON.parse(await readFile(path.join(profile, 'reading-settings.json'), 'utf8'))
  assert.deepEqual(stored.shortcuts, keys)
  assert.equal(stored.backgroundColor, '#fff6e6'); assert.equal(stored.textColor, '#302818')
  assert.equal(report.recorded.length, 17); assert.equal(report.readingActions.length, 8); assert.equal(report.businessRoutes.length, 9)
  assert.deepEqual(report.errors, []); assert.equal(hash(await readFile(archive)), frozen)
  report.passed = true
} catch (error) { report.error = String(error.stack || error); process.exitCode = 1 }
finally { await writeFile(path.join(artifacts, 'report.json'), JSON.stringify(report, null, 2)); await app?.close(); console.log(JSON.stringify(report, null, 2)) }
