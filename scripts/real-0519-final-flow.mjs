// Additional real checks. All paid requests use the same append-only 150-call ledger.
import { _electron as electron } from 'playwright-core'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { preparationHoldoutV2 } from './fixtures/preparation-0519-holdout-v2.mjs'
const root = path.resolve(import.meta.dirname, '..'), folder = path.join(root, 'work/0.5.19/real'), source = path.join(folder, 'profile')
const artifacts = path.join(folder, 'final-flow'), profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-0519-real-flow-'))
await mkdir(artifacts, { recursive: true })
for (const name of ['provider-secrets.json', 'Local State', 'prompt-workspace.json']) await copyFile(path.join(source, name), path.join(profile, name)).catch((error) => { if (error.code !== 'ENOENT') throw error })
const testcase = preparationHoldoutV2.at(-1), state = JSON.parse(await readFile(path.join(source, 'interview-state.json'), 'utf8'))
state.documents = testcase.documents; state.sessions = []; state.settings.uiTheme = 'clear'; state.settings.captureProtection = false
state.settings.modelBindings = { answer: { providerId: 'deepseek', modelId: 'deepseek-flash' }, preparation: { providerId: 'deepseek', modelId: 'deepseek-flash' } }
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify(state))
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F22' }))
const evidence = JSON.parse(await readFile(path.join(folder, 'results-v2/followup-20-deepseek-flash.retry1.json'), 'utf8'))
const base = evidence.run, workspace = { schemaVersion: 1, options: base.options, drafts: [base.draft], selectedId: base.draft.id, runs: [base] }
await writeFile(path.join(profile, 'preparation-workbench.json'), JSON.stringify(workspace))
const env = { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile, SPARKCUE_0519_QA_LEDGER: path.join(folder, 'calls.jsonl') }
delete env.SPARKCUE_EVALUATION_LEDGER
const app = await electron.launch({ executablePath: path.join(root, 'dist/win-unpacked/windows.software.exe'), args: [], env, cwd: root, timeout: 60000 })
const report = { paidCalls: 'see-shared-ledger', trial: {}, replacement: {}, speed: [], errors: [] }
async function until(predicate, timeout = 650000) { const deadline = Date.now() + timeout; while (Date.now() < deadline) { if (await predicate()) return; await new Promise((resolve) => setTimeout(resolve, 150)) } throw new Error('Real final-flow timeout') }
async function capture(name) { const data = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayAwake: true })).toDataURL()); await writeFile(path.join(artifacts, name), Buffer.from(data.split(',')[1], 'base64')) }
try {
  const page = await app.firstWindow(); await page.getByTestId('window-chrome').waitFor()
  page.on('pageerror', (error) => report.errors.push(error.message))
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1366, 900); const original = globalThis.fetch; globalThis.fetch = (url, init) => { if (String(url).includes('/tools/search')) throw new Error('No extra search authorized in final flow'); return original(url, init) } })
  await page.evaluate(() => { window.__trialChunks = []; window.interviewApi.llm.onChunk((chunk) => { if (chunk.requestId.startsWith('preparation-trial-')) window.__trialChunks.push({ ...chunk, observedAt: Date.now() }) }) })
  await page.locator('.sidebar nav').getByRole('button', { name: '面试准备', exact: true }).click()
  const workbench = page.getByTestId('preparation-workbench'), nav = workbench.getByRole('navigation', { name: '面试准备分区' })
  await nav.getByRole('button', { name: '能力与预测题', exact: true }).click()
  const startedAt = Date.now()
  await workbench.getByRole('button', { name: '按当前回答配置试答', exact: true }).first().click()
  await until(() => page.evaluate(() => window.__trialChunks.some((row) => row.done)))
  const chunks = await page.evaluate(() => window.__trialChunks)
  const final = chunks.findLast((row) => row.done)
  assert.ok(!final.error, final.error)
  report.trial = { success: true, elapsedMs: Date.now() - startedAt, firstVisibleMs: chunks.find((row) => row.text)?.observedAt - startedAt, text: chunks.map((row) => row.text).join(''), trace: final.promptTrace ?? chunks.findLast((row) => row.promptTrace)?.promptTrace, chunks }
  assert.ok(report.trial.text.trim()); assert.equal((await page.evaluate(() => window.interviewApi.state.load())).sessions.length, 0)
  assert.match(JSON.stringify(report.trial.trace), /本场准备|本场面试准备/u)
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await capture('real-trial-answer.png'); console.log(JSON.stringify({ trial: { success: true, elapsedMs: report.trial.elapsedMs, firstVisibleMs: report.trial.firstVisibleMs, characters: report.trial.text.length } }))
  const original = base.modules.questions.questions[0]
  const replaced = await page.evaluate((input) => window.interviewApi.preparation.changeQuestion(input), { runId: base.id, questionId: original.id })
  const changed = replaced.modules.questions.questions[0]
  assert.notEqual(changed.question, original.question); assert.deepEqual(changed.sourceIds, original.sourceIds); assert.equal(changed.dimension, original.dimension)
  report.replacement = { success: true, original, changed, run: replaced }; console.log('real-question-replacement passed')
  // Same frozen scenario and saved search. Off is an optional speed observation,
  // not an additional independent 20-case quality certification.
  await Promise.all(['deepseek-flash', 'deepseek-v4-pro'].map(async (modelId) => {
    const draft = { ...base.draft, id: `speed-off-${modelId}` }, options = { ...base.options, effort: 'off' }
    const started = await page.evaluate((input) => window.interviewApi.preparation.start(input), { draft, options, model: { providerId: 'deepseek', modelId }, force: true })
    let run
    await until(async () => { run = await page.evaluate((id) => window.interviewApi.preparation.status(id), started.id); return !['preparing', 'searching', 'generating', 'repairing'].includes(run.phase) })
    report.speed.push({ modelId, phase: run.phase, timing: run.timing, calls: run.calls, run })
    await writeFile(path.join(artifacts, `thinking-off-${modelId}.json`), JSON.stringify(run, null, 2)); console.log(JSON.stringify({ speed: { modelId, phase: run.phase, timing: run.timing, calls: run.calls } }))
  }))
} finally { await writeFile(path.join(artifacts, 'report.json'), JSON.stringify(report, null, 2)); await app.close().catch(() => {}) }
