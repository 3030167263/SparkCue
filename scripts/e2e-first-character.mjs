import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

// Real Electron IPC + rendering; synthetic speech/model only, NOT ASR or cloud QA.
const root = path.resolve(import.meta.dirname, '..')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-first-character-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/first-character/source')
await mkdir(artifacts, { recursive: true })
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { asr: { mode: 'mock', localAutoStart: false } }, sessions: [], documents: [] }))
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F12' }))
const report = { passed: false, paidCalls: 0, checks: [], errors: [], profile }
let app
try {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root,
    env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 45000 })
  const main = await app.firstWindow()
  main.on('pageerror', (error) => report.errors.push(error.message))
  await main.getByTestId('window-chrome').waitFor()
  await main.evaluate(async () => {
    const requestId = 'first-character-fixture'
    const state = { sessionId: 'timing-fixture', transcripts: [], records: [], question: '请介绍你的工作方法', answer: '', outline: '', status: '本机夹具', error: '', answerLength: 'standard', groundingLevel: 5, transcriptionPaused: false, generationPaused: false,
      generation: { turnId: 'timing-turn', revisionId: requestId, question: '请介绍你的工作方法', stage: 'final', phase: 'generating' } }
    window.timingChunks = []
    window.interviewApi.llm.onChunk((chunk) => {
      if (chunk.requestId !== requestId) return
      window.timingChunks.push(chunk)
      if (chunk.text) state.answer += chunk.text
      if (chunk.done) state.generation.phase = chunk.error ? 'error' : 'complete'
      void window.interviewApi.transparent.publish(state)
    })
    await window.interviewApi.transparent.publish(state)
    await window.interviewApi.media.setCompactInterview(true)
  })
  let panel
  for (let n = 0; n < 100; n++) {
    panel = app.windows().find((page) => page.url().includes('surface=overlay'))
    if (panel) break
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.ok(panel, 'overlay did not open')
  panel.on('pageerror', (error) => report.errors.push(error.message))
  await panel.locator('[data-reading-version="first-character-fixture"]').waitFor()
  await main.evaluate(() => window.interviewApi.llm.generate({ requestId: 'first-character-fixture', providerId: 'mock', stage: 'final', interactionMode: 'question', question: '请介绍你的工作方法', role: '产品经理', answerLength: 'standard', groundingLevel: 5, transcriptContext: '', evidence: [], customInstructions: '', language: 'zh', framework: 'direct', latencyContext: { origin: 'live-answer', audioEndedAt: Date.now(), audioEndSource: 'fixture', questionFinalizedAt: Date.now(), contextReadyAt: Date.now() } }))
  await main.waitForFunction(() => window.timingChunks.some((chunk) => chunk.done), { timeout: 20000 })
  await main.waitForFunction(() => window.timingChunks.some((chunk) => chunk.runtimeLatency?.firstBodyVisibleAt), { timeout: 10000 })
  const result = await main.evaluate(() => ({ done: window.timingChunks.find((chunk) => chunk.done), presented: window.timingChunks.find((chunk) => chunk.runtimeLatency?.firstBodyVisibleAt)?.runtimeLatency }))
  assert.equal(result.done.error, undefined)
  assert.equal(result.presented.presentationSurface, 'panel', 'hidden main window must not count as visible')
  assert.ok(result.presented.firstBodyVisibleAt >= result.presented.firstBodyCharacterAt)
  assert.equal(result.presented.audioEndSource, 'fixture')
  assert.ok(await panel.locator('[data-reading-version="first-character-fixture"]').textContent())
  await panel.screenshot({ path: path.join(artifacts, 'presentation.png') })
  report.timing = result.presented
  report.checks.push('production-parser-ipc-overlay-committed-body-observation', 'hidden-main-window-does-not-claim-presentation', 'explicit-synthetic-audio-end-not-asr-quality-proof')
  const receipts = await main.evaluate(() => window.timingChunks.filter((chunk) => chunk.runtimeLatency?.firstBodyVisibleAt).length)
  await panel.evaluate(() => { document.dispatchEvent(new Event('scroll')); window.dispatchEvent(new Event('resize')) })
  await new Promise((resolve) => setTimeout(resolve, 150))
  assert.equal(await main.evaluate(() => window.timingChunks.filter((chunk) => chunk.runtimeLatency?.firstBodyVisibleAt).length), receipts)
  report.checks.push('resize-and-scroll-do-not-duplicate-presentation-ack')
  assert.deepEqual(report.errors, [])
  report.passed = true
} catch (error) { report.error = error.stack; process.exitCode = 1 }
finally {
  if (app) await app.close().catch(() => {})
  await writeFile(path.join(artifacts, 'report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
}
