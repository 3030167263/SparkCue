// One fixed 40-call campaign. All documents and answers are synthetic.
// The 0.5.19 search results are reused. No search or hidden repair is allowed.
import { _electron as electron } from 'playwright-core'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'
import { preparationHoldoutV2 } from './fixtures/preparation-0519-holdout-v2.mjs'

const root = path.resolve(import.meta.dirname, '..'), previous = path.join(root, 'work/0.5.19/real')
const revalidate = process.argv.includes('--revalidate'), realRoot = path.join(root, 'work/0.5.20/real')
const folder = revalidate ? path.join(realRoot, 'revalidation-v2') : realRoot, profile = path.join(folder, 'profile'), ledger = path.join(realRoot, 'calls.jsonl')
const startCount = revalidate ? 40 : 0, campaignLimit = startCount + 40
const archive = path.join(root, 'dist/win-unpacked/resources/app.asar'), executable = path.join(root, 'dist/win-unpacked/windows.software.exe')
const sha = (data) => createHash('sha256').update(data).digest('hex')
await mkdir(folder, { recursive: true })
const oldReport = JSON.parse(await readFile(path.join(root, 'docs/qa/0.5.19/acceptance.json'), 'utf8'))
const prepared = []
for (const testcase of preparationHoldoutV2) {
  const row = oldReport.rows.find((item) => item.id === testcase.id && item.model === 'deepseek-flash')
  const file = path.join(previous, 'results-v2', row.file), bytes = await readFile(file)
  assert.equal(sha(bytes), row.sourceFileSha256, `Frozen prior evidence changed: ${testcase.id}`)
  const run = JSON.parse(bytes).run
  assert.ok(run.modules.questions?.questions?.length, `Missing previous questions: ${testcase.id}`)
  prepared.push({ testcase, run, sourceHash: sha(bytes) })
}
const options = prepared[0].run.options
assert.ok(prepared.every((row) => JSON.stringify(row.run.options) === JSON.stringify(options)), 'Frozen preparation options differ')
const baselineHash = sha(await readFile(archive))
const manifestPath = path.join(folder, 'manifest.json')
const manifest = { campaign: 'sparkcue-0.5.20', revision: revalidate ? 'source-protocol-and-short-context' : 'initial', startCount, limit: campaignLimit, searchLimit: 0, asarSha256: baselineHash,
  cases: prepared.map(({ testcase, run, sourceHash }) => ({ id: testcase.id, runId: run.id, sourceHash, documentHash: sha(JSON.stringify(testcase.documents)) })) }
let existing
try { existing = JSON.parse(await readFile(manifestPath, 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error }
if (existing) assert.deepEqual(existing, manifest, 'Do not resume a campaign with changed code or inputs')
else {
  await mkdir(profile, { recursive: true })
  for (const name of ['provider-secrets.json', 'Local State', 'prompt-workspace.json']) await copyFile(path.join(previous, 'profile', name), path.join(profile, name))
  const state = JSON.parse(await readFile(path.join(previous, 'profile/interview-state.json'), 'utf8'))
  state.documents = preparationHoldoutV2.flatMap((row) => row.documents); state.sessions = []; state.projects = []
  state.settings.uiTheme = 'clear'; state.settings.captureProtection = false; state.settings.asr = { ...state.settings.asr, mode: 'demo', localAutoStart: false }
  state.settings.modelBindings = { answer: { providerId: 'deepseek', modelId: 'deepseek-flash' }, preparation: { providerId: 'deepseek', modelId: 'deepseek-flash' }, overrides: {} }
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify(state))
  await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F22' }))
  await writeFile(path.join(profile, 'preparation-workbench.json'), JSON.stringify({ schemaVersion: 1, options, drafts: prepared.map((row) => row.run.draft), selectedId: prepared[0].run.draft.id, runs: prepared.map((row) => row.run) }))
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), { flag: 'wx' })
}
const env = { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile, SPARKCUE_0520_QA_LEDGER: ledger }
delete env.SPARKCUE_0519_QA_LEDGER; delete env.SPARKCUE_EVALUATION_LEDGER
const app = await electron.launch({ executablePath: executable, args: [], env, cwd: root, timeout: 60000 })
const report = { campaign: manifest.campaign, asarSha256: baselineHash, startCount, limit: campaignLimit, searches: 0, replacements: [], practices: [], errors: [] }
async function until(predicate, timeout = 30000) { const deadline = Date.now() + timeout; while (Date.now() < deadline) { const value = await predicate(); if (value) return value; await new Promise((resolve) => setTimeout(resolve, 100)) } throw new Error('等待桌面状态超时') }
async function record(name, value) { await writeFile(path.join(folder, name), JSON.stringify(value, null, 2), { flag: 'wx' }) }
async function prior(name) { try { return JSON.parse(await readFile(path.join(folder, name), 'utf8')) } catch (error) { if (error.code === 'ENOENT') return undefined; throw error } }
async function used() { try { return (await readFile(ledger, 'utf8')).trim().split('\n').map((line) => JSON.parse(line)).filter((row) => row.type === 'request').length } catch (error) { if (error.code === 'ENOENT') return 0; throw error } }

try {
  const page = await app.firstWindow(); await page.getByTestId('window-chrome').waitFor()
  assert.equal(await page.evaluate(() => window.interviewApi.secrets.has('deepseek')), true, 'DeepSeek key unavailable in isolated profile')
  page.on('pageerror', (error) => report.errors.push(error.message))
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1366, 900) })
  await page.locator('.sidebar nav').getByRole('button', { name: '面试准备', exact: true }).click()
  const workbench = page.getByTestId('preparation-workbench'), nav = workbench.getByRole('navigation', { name: '面试准备分区' })
  async function select(row) {
    await workbench.getByLabel('选择本场准备').selectOption(row.run.draft.id)
    await nav.getByRole('button', { name: '试答', exact: true }).click()
    await until(async () => (await page.evaluate((id) => window.interviewApi.preparation.status(id), row.run.id))?.id === row.run.id)
    await page.waitForTimeout(650) // Allow explicit setting persistence, not part of measured replacement.
  }
  for (const row of prepared) {
    const filename = `replacement-${row.testcase.id}.json`, saved = await prior(filename)
    if (saved) { report.replacements.push(saved); continue }
    if (await used() >= startCount + 20) { report.errors.push('换题阶段已用20次；不重置账本或重复测试。'); break }
    await select(row)
    const original = (await page.evaluate((id) => window.interviewApi.preparation.status(id), row.run.id)).modules.questions.questions[0]
    const started = Date.now()
    await workbench.getByRole('button', { name: '换一道', exact: true }).first().click()
    await until(async () => {
      const status = await page.evaluate((id) => window.interviewApi.preparation.questionStatus(id), row.run.id)
      if (status?.startedAt >= started - 100 && status.phase !== 'running') return status
      return await workbench.locator('.preparation-change-error').count() ? { phase: 'failed' } : undefined
    }, 12000)
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const latest = await page.evaluate((id) => window.interviewApi.preparation.status(id), row.run.id)
    const next = latest.modules.questions.questions[0], status = latest.lastQuestionChange
    if (status?.phase === 'complete') await workbench.getByRole('heading', { name: `1. ${next.question}`, exact: true }).waitFor({ timeout: 1500 })
    const visibleAt = Date.now()
    const visible = await workbench.getByRole('heading', { name: `1. ${next.question}`, exact: true }).count() === 1
    const success = status?.phase === 'complete' && original.question !== next.question && visible && JSON.stringify(original.sourceIds) === JSON.stringify(next.sourceIds) && original.dimension === next.dimension
    const item = { id: row.testcase.id, model: status?.model, startedAt: started, elapsedMs: visibleAt - started, phase: status?.phase ?? 'unknown', success, within10s: success && visibleAt - started <= 10000, reason: status?.error ?? '', original, next, sourceHash: row.sourceHash, callsUsed: await used() }
    await record(filename, item); report.replacements.push(item)
    console.log(JSON.stringify({ stage: 'replacement', id: item.id, success, elapsedMs: item.elapsedMs, reason: item.reason, callsUsed: item.callsUsed }))
    if (/402|余额不足|Insufficient Balance|401|403/iu.test(item.reason)) { report.errors.push('模型账户或权限不可用，已停止真实验收。'); break }
  }
  if (report.replacements.length === 20 && report.errors.length === 0) for (const [index, row] of prepared.slice(0, 10).entries()) {
    const filename = `practice-${row.testcase.id}.json`, saved = await prior(filename)
    if (saved) { report.practices.push(saved); continue }
    if (await used() + 2 > campaignLimit) { report.errors.push('剩余预算不足以完成评分和参考回答，已停止。'); break }
    await select(row)
    const count = index + 9
    const answer = `我整理了${count}份访谈记录，并维护需求清单。调研对象由业务负责人选择，最终优先级由产品负责人决定。接下来我会先对齐业务目标，再根据记录核对需求。`
    const current = await page.evaluate((id) => window.interviewApi.preparation.status(id), row.run.id)
    const question = current.modules.questions.questions[0]
    await workbench.locator('.preparation-practice textarea').first().fill(answer)
    const started = Date.now()
    await workbench.getByRole('button', { name: '提交试答并评分', exact: true }).first().click()
    const attempt = await until(() => page.evaluate(async ({ id, questionText, answer }) => {
      const workspace = await window.interviewApi.preparation.load()
      const item = workspace.practiceAttempts?.find((row) => row.runId === id && row.question.question === questionText && row.answer === answer)
      return item && item.grade.phase !== 'pending' && item.reference.phase !== 'pending' ? item : undefined
    }, { id: row.run.id, questionText: question.question, answer }), 90000)
    const item = { id: row.testcase.id, question, answer, elapsedMs: Date.now() - started, grade: attempt.grade, reference: attempt.reference, gradeModel: attempt.gradeModel, answerModel: attempt.answerModel, callsUsed: await used() }
    await record(filename, item); report.practices.push(item)
    console.log(JSON.stringify({ stage: 'practice', id: item.id, grade: item.grade.phase, reference: item.reference.phase, score: item.grade.result?.score, elapsedMs: item.elapsedMs, callsUsed: item.callsUsed }))
    if (/402|余额不足|Insufficient Balance|401|403/iu.test(`${item.grade.error ?? ''} ${item.reference.error ?? ''}`)) { report.errors.push('模型账户或权限不可用，已停止真实验收。'); break }
  }
  assert.equal(sha(await readFile(archive)), baselineHash, 'Application changed during real acceptance')
} catch (error) { report.errors.push(error.message); process.exitCode = 1 }
finally {
  report.callsUsed = await used(); report.completed = report.replacements.length === 20 && report.practices.length === 10 && !report.errors.length
  report.replacementPassed10s = report.replacements.filter((item) => item.within10s).length
  report.practiceCompleted = report.practices.filter((item) => item.grade.phase === 'complete' && item.reference.phase === 'complete').length
  const name = `report-${Date.now()}.json`; await record(name, report)
  await app.close().catch(() => {})
  console.log(JSON.stringify({ report: name, callsUsed: report.callsUsed, replacements: `${report.replacementPassed10s}/${report.replacements.length}`, practices: `${report.practiceCompleted}/${report.practices.length}`, errors: report.errors }))
}
