import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { preparationHoldout } from './fixtures/preparation-0519-holdout.mjs'
import { preparationHoldoutV2 } from './fixtures/preparation-0519-holdout-v2.mjs'
import { checkPreparationBalance } from './lib/0519-balance.mjs'
const root = path.resolve(import.meta.dirname, '..'), directory = path.join(root, 'work/0.5.19/real'), profile = path.join(directory, 'profile'), ledger = path.join(directory, 'calls.jsonl')
const smoke = process.argv.includes('--smoke')
const followup = process.argv.includes('--v2'), retryFailed = process.argv.includes('--retry-failed'), selectedCases = followup ? preparationHoldoutV2 : preparationHoldout
const resultsDirectory = path.join(directory, followup ? 'results-v2' : 'results')
await mkdir(profile, { recursive: true }); await mkdir(resultsDirectory, { recursive: true })
const hash = (text) => createHash('sha256').update(text).digest('hex')
const casesFile = path.join(directory, followup ? 'frozen-cases-v2.json' : 'frozen-cases.json'), frozen = JSON.stringify(selectedCases, null, 2)
try { assert.equal(await readFile(casesFile, 'utf8'), frozen, 'Holdout cases changed after freeze') } catch (e) { if (e.code === 'ENOENT') await writeFile(casesFile, frozen); else throw e }
const sourceProfile = path.join(process.env.APPDATA, 'interview-copilot-mvp')
if (!await readFile(path.join(profile, 'provider-secrets.json')).then(() => true, () => false)) await copyFile(path.join(sourceProfile, 'provider-secrets.json'), path.join(profile, 'provider-secrets.json'))
await copyFile(path.join(sourceProfile, 'Local State'), path.join(profile, 'Local State')).catch(() => {})
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F11' }))
const options = { effort: 'low', temperature: 0.3, outputMode: 'provider-default', maxOutputTokens: 65536, questionCount: 6, searchProviderId: 'deepseek', instructions: '' }
const smokeCase = { id: 'smoke-separate', company: '合成验收工作室SMOKE', role: '产品经理', round: '业务面', documents: [
  { id: 'smoke-cv', name: '合成简历', type: 'resume', content: '林夏参与了8次用户访谈，整理需求清单；产品负责人决定需求优先级。', createdAt: 1 },
  { id: 'smoke-jd', name: '合成JD', type: 'job-description', content: '产品经理需要用户研究、需求优先级判断、跨团队协作及验收复盘能力。', metadata: { jobDescription: { companyName: '合成验收工作室SMOKE', jobTitle: '产品经理', jobRequirements: '用户研究与协作' } }, createdAt: 1 }
] }
const initialFile = path.join(profile, 'interview-state.json')
if (!await readFile(initialFile).then(() => true, () => false)) await writeFile(initialFile, JSON.stringify({ settings: { activeProviderId: 'deepseek', uiTheme: 'clear', captureProtection: false, asr: { mode: 'demo', localAutoStart: false }, modelBindings: { preparation: { providerId: 'deepseek', modelId: 'deepseek-flash' }, answer: { providerId: 'deepseek', modelId: 'deepseek-flash' } } }, providers: [{ id: 'deepseek', name: 'DeepSeek', kind: 'openai-compatible', endpoint: 'https://api.deepseek.com/chat/completions', model: 'deepseek-flash', enabled: true, temperature: .3, maxOutputTokens: 65536 }], documents: smokeCase.documents, sessions: [] }))
if (smoke && !await readFile(path.join(profile, 'preparation-workbench.json')).then(() => true, () => false)) {
  // Explicit local search fixture for protocol smoke only. Real acceptance
  // uses genuine Search API calls and cannot reuse this unrelated company.
  const draft = { id: 'smoke-search-fixture', company: smokeCase.company, role: smokeCase.role, round: smokeCase.round, primaryResumeId: 'smoke-cv', jobDescriptionId: 'smoke-jd', materialIds: [] }
  const seed = { id: 'prepare-smoke-fixture', draft, signature: 'local-search-fixture', phase: 'failed', message: '仅用于协议冒烟的本地搜索夹具，不计入真实搜索验收。', createdAt: Date.now(), updatedAt: Date.now(), model: { providerId: 'deepseek', modelId: 'deepseek-flash' }, options, search: { phase: 'empty', query: `${draft.company} ${draft.role} 招聘 任职要求 企业文化 员工评价`, results: [], message: '本地搜索夹具；不是实际搜索。', searchedAt: Date.now() }, anchors: [], coverage: [], modules: {}, calls: 0, requests: [], timing: {}, errors: [] }
  await writeFile(path.join(profile, 'preparation-workbench.json'), JSON.stringify({ schemaVersion: 1, options, drafts: [], runs: [seed] }))
}
const env = { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile, SPARKCUE_0519_QA_LEDGER: ledger }; delete env.SPARKCUE_EVALUATION_LEDGER
if (followup) {
  const workspace = JSON.parse(await readFile(path.join(profile, 'preparation-workbench.json'), 'utf8'))
  for (const item of selectedCases) assert.ok(workspace.runs.some((run) => run.draft.company === item.company && run.draft.role === item.role && run.draft.officialWebsite === item.officialWebsite && ['ready', 'empty'].includes(run.search.phase) && Date.now() - run.search.searchedAt < 86400000), 'Follow-up requires the saved real search; no extra search budget')
}
const mainSha256 = hash(await readFile(path.join(root, 'out/main/index.js')))
const app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root, env, timeout: 60000 })
const results = []
try {
  const page = await app.firstWindow(); await page.getByTestId('window-chrome').waitFor()
  assert.equal(await page.evaluate(() => window.interviewApi.secrets.has('deepseek')), true, 'Saved DeepSeek key cannot be decrypted; stopped before paid requests')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide())
  const balance = await checkPreparationBalance(app); console.log(JSON.stringify({ balanceCheck: balance }))
  if (!balance.available) throw new Error('账户尚未恢复可用；没有发送模型请求。充值完成后再继续。')
  for (const item of smoke ? [smokeCase] : selectedCases) {
    let balanceFailure = false
    await Promise.all(['deepseek-flash', 'deepseek-v4-pro'].map(async (modelId) => {
      const originalFile = path.join(resultsDirectory, `${smoke ? 'smoke' : item.id}-${modelId}.json`)
      const original = await readFile(originalFile, 'utf8').then(JSON.parse, () => undefined)
      const file = retryFailed && original && !original.complete ? originalFile.replace(/\.json$/u, '.retry1.json') : originalFile
      const existing = await readFile(file, 'utf8').then(JSON.parse, () => undefined)
      if (existing) { results.push(existing); return }
      const state = await page.evaluate(() => window.interviewApi.state.load())
      state.documents = item.documents; state.sessions = []; state.settings.modelBindings = { answer: { providerId: 'deepseek', modelId: 'deepseek-flash' }, preparation: { providerId: 'deepseek', modelId } }
      await page.evaluate((value) => window.interviewApi.state.save(value), state)
      const draft = { id: `${smoke ? 'smoke' : item.id}-${modelId}`, company: item.company, role: item.role, round: item.round, primaryResumeId: item.documents[0].id, jobDescriptionId: item.documents[1].id, materialIds: item.documents.slice(2).map((doc) => doc.id), ...(item.officialWebsite ? { officialWebsite: item.officialWebsite } : {}) }
      const started = await page.evaluate((input) => window.interviewApi.preparation.start(input), { draft, options, model: { providerId: 'deepseek', modelId }, force: true })
      let run = started; const deadline = Date.now() + 650000
      while (Date.now() < deadline) { run = await page.evaluate((id) => window.interviewApi.preparation.status(id), started.id); if (!['preparing', 'searching', 'generating', 'repairing'].includes(run.phase)) break; await new Promise((resolve) => setTimeout(resolve, 300)) }
      const evidence = { id: item.id, modelId, mainSha256, caseSha256: hash(JSON.stringify(item)), holdoutSha256: hash(frozen), smoke, followup, realModelCalled: true, realSearch: !smoke && !run.search.cacheHit, run, complete: run.phase === 'complete', manualReview: 'pending' }
      await writeFile(file, JSON.stringify(evidence, null, 2)); results.push(evidence)
      if (/402|Insufficient Balance/iu.test(JSON.stringify(run.errors))) balanceFailure = true
      console.log(JSON.stringify({ id: item.id, modelId, phase: run.phase, calls: run.calls, search: run.search.phase, timing: run.timing, errors: run.errors, failedModules: Object.entries(run.modules).filter(([, value]) => value.phase !== 'ready').map(([id, value]) => ({ id, error: value.error })) }))
    }))
    if (balanceFailure) { console.log('STOP: balance error; no further model requests.'); break }
  }
} finally { await app.close().catch(() => {}); await writeFile(path.join(directory, smoke ? 'smoke-summary.json' : followup ? 'acceptance-summary-v2.json' : 'acceptance-summary.json'), JSON.stringify({ mode: smoke ? 'protocol-smoke' : 'independent-holdout', mainSha256, holdoutSha256: hash(frozen), results: results.map(({ id, modelId, complete, run, manualReview }) => ({ id, modelId, complete, phase: run.phase, calls: run.calls, timing: run.timing, manualReview })), ledger }, null, 2)) }
