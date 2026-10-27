// Five remaining authorized calls. Reuses the original append-only 40-call ledger.
import { _electron as electron } from 'playwright-core'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '..'), folder = path.join(root, 'work/0.5.20/real'), profile = path.join(folder, 'profile')
const output = path.join(folder, 'targeted'); await mkdir(output, { recursive: true })
const ledger = path.join(folder, 'calls.jsonl'), archive = path.join(root, 'dist/win-unpacked/resources/app.asar')
const count = async () => (await readFile(ledger, 'utf8')).trim().split('\n').length - 1
assert.ok(await count() >= 35 && await count() <= 40)
const env = { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile, SPARKCUE_0520_QA_LEDGER: ledger }
delete env.SPARKCUE_0519_QA_LEDGER; delete env.SPARKCUE_EVALUATION_LEDGER
const app = await electron.launch({ executablePath: path.join(root, 'dist/win-unpacked/windows.software.exe'), args: [], env, cwd: root, timeout: 60000 })
const report = { asarSha256: createHash('sha256').update(await readFile(archive)).digest('hex'), initialCalls: await count(), results: [], errors: [] }
async function until(predicate, timeout = 30000) { const deadline = Date.now() + timeout; while (Date.now() < deadline) { const value = await predicate(); if (value) return value; await new Promise((resolve) => setTimeout(resolve, 100)) } throw new Error('targeted operation timed out') }
async function save(name, value) { await writeFile(path.join(output, name), JSON.stringify(value, null, 2), { flag: 'wx' }); report.results.push({ file: name, ...value }) }
async function exists(name) { try { await readFile(path.join(output, name)); return true } catch (error) { if (error.code === 'ENOENT') return false; throw error } }
try {
  const page = await app.firstWindow(); await page.getByTestId('window-chrome').waitFor()
  await page.locator('.sidebar nav').getByRole('button', { name: '面试准备', exact: true }).click()
  const workbench = page.getByTestId('preparation-workbench'), nav = workbench.getByRole('navigation', { name: '面试准备分区' })
  async function select(id) {
    const draftId = `followup-${id}-deepseek-flash`
    await workbench.getByLabel('选择本场准备').selectOption(draftId); await nav.getByRole('button', { name: '试答', exact: true }).click(); await page.waitForTimeout(650)
    return page.evaluate(async (id) => (await window.interviewApi.preparation.load()).runs.find((row) => row.draft.id === id), draftId)
  }
  for (const id of ['03', '05']) {
    const filename = `replacement-${id}.json`; if (await exists(filename)) continue
    assert.ok(await count() < 40)
    const run = await select(id), original = run.modules.questions.questions[0], start = Date.now()
    await workbench.getByRole('button', { name: '换一道', exact: true }).first().click()
    const status = await until(() => page.evaluate(async ({ id, start }) => { const row = await window.interviewApi.preparation.questionStatus(id); return row && row.startedAt >= start - 100 && row.phase !== 'running' ? row : undefined }, { id: run.id, start }), 12000)
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const elapsedMs = Date.now() - start, latest = await page.evaluate((id) => window.interviewApi.preparation.status(id), run.id), next = latest.modules.questions.questions[0]
    const value = { id, kind: 'replacement', phase: status.phase, elapsedMs, within10s: status.phase === 'complete' && elapsedMs <= 10000, original, next, status, calls: await count() }
    await save(filename, value); console.log(JSON.stringify({ id, kind: value.kind, phase: value.phase, elapsedMs, calls: value.calls }))
  }
  if (!await exists('practice-01.json')) {
    assert.ok(await count() <= 38)
    const run = await select('01'), start = Date.now(), answer = '我整理了9份访谈记录，并维护需求清单。调研对象由业务负责人选择，最终优先级由产品负责人决定。我会把原话中的问题与功能建议分开核对，涉及优先级的结论提交负责人确认。'
    await workbench.locator('.preparation-practice textarea').first().fill(answer)
    await workbench.getByRole('button', { name: '提交试答并评分', exact: true }).first().click()
    const attempt = await until(() => page.evaluate(async ({ id, start }) => (await window.interviewApi.preparation.load()).practiceAttempts?.find((row) => row.runId === id && row.createdAt >= start && row.grade.phase !== 'pending' && row.reference.phase !== 'pending'), { id: run.id, start }), 90000)
    await save('practice-01.json', { kind: 'practice', elapsedMs: Date.now() - start, attempt, calls: await count() })
    console.log(JSON.stringify({ id: '01', kind: 'practice', grade: attempt.grade.phase, reference: attempt.reference.phase, calls: await count() }))
  }
  if (!await exists('reference-04.json')) {
    assert.ok(await count() < 40)
    const run = await select('04'), start = Date.now()
    await workbench.getByRole('button', { name: '只重试参考回答', exact: true }).first().click()
    const attempt = await until(() => page.evaluate(async ({ id, start }) => (await window.interviewApi.preparation.load()).practiceAttempts?.find((row) => row.runId === id && row.updatedAt >= start && row.reference.phase !== 'pending'), { id: run.id, start }), 90000)
    await save('reference-04.json', { kind: 'reference', elapsedMs: Date.now() - start, attempt, calls: await count() })
    console.log(JSON.stringify({ id: '04', kind: 'reference', reference: attempt.reference.phase, calls: await count() }))
  }
} catch (error) { report.errors.push(error.message); process.exitCode = 1 }
finally { report.finalCalls = await count(); await writeFile(path.join(output, `report-${Date.now()}.json`), JSON.stringify(report, null, 2), { flag: 'wx' }); await app.close().catch(() => {}); console.log(JSON.stringify({ finalCalls: report.finalCalls, errors: report.errors })) }
