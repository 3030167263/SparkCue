import { _electron as electron } from 'playwright-core'
import { copyFile, mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const root = path.resolve(import.meta.dirname, '..'), source = path.join(root, 'work/0.5.20/real/profile')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-0520-context-'))
const artifacts = path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.20/context-fixture'))
await mkdir(artifacts, { recursive: true })
for (const name of ['provider-secrets.json', 'Local State', 'prompt-workspace.json', 'interview-state.json', 'preparation-workbench.json']) await copyFile(path.join(source, name), path.join(profile, name))
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F24' }))
const env = { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }
delete env.SPARKCUE_0520_QA_LEDGER; delete env.SPARKCUE_0519_QA_LEDGER; delete env.SPARKCUE_EVALUATION_LEDGER
const app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || path.join(root, 'node_modules/electron/dist/electron.exe'), args: process.env.E2E_EXECUTABLE ? [] : [root], env, cwd: root, timeout: 60000 })
const report = { paidCalls: 0, searchCalls: 0, results: [], errors: [] }
async function until(predicate, timeout = 30000) { const end = Date.now() + timeout; while (Date.now() < end) { const result = await predicate(); if (result) return result; await new Promise((resolve) => setTimeout(resolve, 100)) } throw new Error('fixture retry timed out') }
try {
  const page = await app.firstWindow(); await page.getByTestId('window-chrome').waitFor()
  await app.evaluate(() => {
    globalThis.__fixtureCalls = []
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('/tools/search')) throw new Error('Search forbidden in context fixture')
      globalThis.__fixtureCalls.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) })
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: '<<<G>>>我会先核对岗位要求。\n' } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    }
  })
  await page.locator('.sidebar nav').getByRole('button', { name: '面试准备', exact: true }).click()
  const workbench = page.getByTestId('preparation-workbench'), nav = workbench.getByRole('navigation', { name: '面试准备分区' })
  for (const id of ['01', '04', '08', '09', '10']) {
    const draftId = `followup-${id}-deepseek-flash`
    await workbench.getByLabel('选择本场准备').selectOption(draftId)
    await nav.getByRole('button', { name: '试答', exact: true }).click()
    await page.waitForTimeout(650)
    const runId = await page.evaluate(async (id) => (await window.interviewApi.preparation.load()).runs.find((row) => row.draft.id === id).id, draftId)
    const startedAt = Date.now()
    await workbench.getByRole('button', { name: '只重试参考回答', exact: true }).first().click()
    const attempt = await until(() => page.evaluate(async ({ id, startedAt }) => (await window.interviewApi.preparation.load()).practiceAttempts?.find((row) => row.runId === id && row.updatedAt >= startedAt && row.reference.phase !== 'pending'), { id: runId, startedAt }))
    assert.equal(attempt.grade.phase, 'complete'); assert.equal(attempt.reference.phase, 'complete', attempt.reference.error)
    assert.match(attempt.reference.text, /我会先核对岗位要求/u)
    const preparation = attempt.reference.trace.modules.find((row) => row.id === 'runtime-preparation')
    assert.match(preparation.content, /本题依据发送\d+\/\d+条/u)
    assert.ok(attempt.reference.trace.contextBudget.estimatedInput <= attempt.reference.trace.contextBudget.inputSoftLimit)
    report.results.push({ id, gradePreserved: true, contextEstimated: attempt.reference.trace.contextBudget.estimatedInput, phase: attempt.reference.phase })
  }
  report.fixtureCalls = await app.evaluate(() => globalThis.__fixtureCalls.length)
  assert.equal(report.fixtureCalls, 5)
} catch (error) { report.errors.push(error.stack); process.exitCode = 1 }
finally { await writeFile(path.join(artifacts, 'report.json'), JSON.stringify(report, null, 2)); await app.close().catch(() => {}); console.log(JSON.stringify(report, null, 2)) }
