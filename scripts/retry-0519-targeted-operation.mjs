// Explicit manual retry of one failed case through the shipped preparation API.
// No new search; at most the normal single automatic repair for this operation.
import { _electron as electron } from 'playwright-core'
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { preparationHoldoutV2 } from './fixtures/preparation-0519-holdout-v2.mjs'
import { checkPreparationBalance } from './lib/0519-balance.mjs'
const root = path.resolve(import.meta.dirname, '..'), directory = path.join(root, 'work/0.5.19/real'), source = path.join(directory, 'profile')
const caseId = 'followup-08', modelId = 'deepseek-v4-pro', testcase = preparationHoldoutV2.find((item) => item.id === caseId)
const file = path.join(directory, `results-v2/${caseId}-${modelId}.quality-retry2.json`)
if (await readFile(file).then(() => true, () => false)) { console.log('Already recorded; no duplicate paid request.'); process.exit(0) }
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-0519-one-retry-'))
for (const name of ['provider-secrets.json', 'Local State']) await copyFile(path.join(source, name), path.join(profile, name))
const state = JSON.parse(await readFile(path.join(source, 'interview-state.json'), 'utf8'))
state.documents = testcase.documents; state.sessions = []; state.settings.captureProtection = false; state.settings.asr = { ...state.settings.asr, mode: 'demo', localAutoStart: false }; state.settings.modelBindings.preparation = { providerId: 'deepseek', modelId }
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify(state))
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F19' }))
const row = JSON.parse(await readFile(path.join(directory, 'structural-review-v2.json'), 'utf8')).rows.find((item) => item.id === caseId && item.model === modelId)
const base = JSON.parse(await readFile(path.join(directory, 'results-v2', row.file), 'utf8'))
await writeFile(path.join(profile, 'preparation-workbench.json'), JSON.stringify({ schemaVersion: 1, options: base.run.options, selectedId: base.run.draft.id, drafts: [base.run.draft], runs: [base.run] }))
const env = { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile, SPARKCUE_0519_QA_LEDGER: path.join(directory, 'calls.jsonl') }; delete env.SPARKCUE_EVALUATION_LEDGER
const app = await electron.launch({ executablePath: path.join(root, 'dist/win-unpacked/windows.software.exe'), args: [], env, timeout: 60000 })
try {
  const page = await app.firstWindow(); await page.getByTestId('window-chrome').waitFor()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].hide(); const original = globalThis.fetch; globalThis.fetch = (url, init) => { if (String(url).includes('/tools/search')) throw new Error('No new search authorized'); return original(url, init) } })
  const balance = await checkPreparationBalance(app); console.log(JSON.stringify({ balanceCheck: balance })); if (!balance.available) throw new Error('Account unavailable; no model request sent')
  const started = await page.evaluate((input) => window.interviewApi.preparation.start(input), { draft: base.run.draft, options: base.run.options, model: { providerId: 'deepseek', modelId }, force: true })
  const deadline = Date.now() + 650000; let run
  while (Date.now() < deadline) { run = await page.evaluate((id) => window.interviewApi.preparation.status(id), started.id); if (!['preparing', 'searching', 'generating', 'repairing'].includes(run.phase)) break; await new Promise((resolve) => setTimeout(resolve, 250)) }
  const evidence = { ...base, run, complete: run.phase === 'complete', mainSha256: createHash('sha256').update(await readFile(path.join(root, 'out/main/index.js'))).digest('hex'), manualReview: 'pending', manualQualityRetry: { sourceFile: `${caseId}-${modelId}.validator-repair.balance-retry1.json`, mechanism: 'manual-new-operation-through-production-api-one-automatic-repair-maximum', at: Date.now(), caseUnchanged: true, freshSearch: false } }
  await writeFile(file, JSON.stringify(evidence, null, 2))
  console.log(JSON.stringify({ id: caseId, modelId, phase: run.phase, calls: run.calls, timing: run.timing, errors: run.errors, failures: Object.values(run.modules).filter((row) => row.phase !== 'ready').map(({ id, error }) => ({ id, error })) }))
} finally { await app.close().catch(() => {}) }
