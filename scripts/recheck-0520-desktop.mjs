import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { cleanupFailedWindowsE2e } from './lib/windows-e2e-cleanup.mjs'
const root = path.resolve(import.meta.dirname, '..'), previousPath = path.join(root, 'work/0.5.20/delivery-regression/report.json')
const previousBytes = await readFile(previousPath), previous = JSON.parse(previousBytes)
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const archive = path.join(root, 'dist/win-unpacked/resources/app.asar'), packageSha256 = hash(await readFile(archive))
assert.equal(packageSha256, previous.packageSha256)
const directory = path.join(root, 'work/0.5.20/delivery-recovery-v2'), results = structuredClone(previous.results), retries = []
await mkdir(directory, { recursive: true })
for (const item of results.filter((row) => row.exitCode !== 0 || row.timedOut)) {
  const artifacts = path.join(directory, item.id); await mkdir(artifacts, { recursive: true })
  const startedAt = new Date().toISOString(), started = Date.now()
  const child = spawn(process.execPath, ['--import', pathToFileURL(path.join(root, 'scripts/lib/visible-electron-e2e.mjs')).href, path.join(root, `scripts/${item.script}.mjs`), ...item.flags], { cwd: root, windowsHide: true, env: { ...process.env, E2E_EXECUTABLE: path.join(root, 'dist/win-unpacked/windows.software.exe'), SPARKCUE_E2E_ARTIFACT_DIR: artifacts, SPARKCUE_0520_QA_LEDGER: '', SPARKCUE_0519_QA_LEDGER: '', SPARKCUE_EVALUATION_LEDGER: '', SPARKCUE_REAL_PROVIDER: '' }, stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = '', stderr = '', timedOut = false
  child.stdout.on('data', (chunk) => { stdout += chunk }); child.stderr.on('data', (chunk) => { stderr += chunk })
  const timer = setTimeout(() => { timedOut = true; void cleanupFailedWindowsE2e({ parentPid: child.pid, startedAt, projectDir: root, ownedProfiles: [] }) }, 180000)
  console.log(`START ${item.id}`)
  const exitCode = await new Promise((resolve, reject) => { child.on('close', resolve); child.on('error', reject) }); clearTimeout(timer)
  if (exitCode !== 0 || timedOut) await cleanupFailedWindowsE2e({ parentPid: child.pid, startedAt, projectDir: root, ownedProfiles: [] })
  await writeFile(path.join(artifacts, 'stdout.log'), stdout); await writeFile(path.join(artifacts, 'stderr.log'), stderr)
  retries.push({ ...item, retryExitCode: exitCode, retryTimedOut: timedOut, retryDurationMs: Date.now() - started, harness: 'explicitly show/focus own initial fixture window', harnessSha256: hash(await readFile(path.join(root, 'scripts/lib/visible-electron-e2e.mjs'))) })
  item.initialExitCode = item.exitCode; item.exitCode = exitCode; item.timedOut = timedOut
  assert.equal(hash(await readFile(archive)), packageSha256)
  await writeFile(path.join(directory, 'report.json'), JSON.stringify({ complete: retries.length === previous.results.filter((row) => row.exitCode !== 0 || row.timedOut).length, passed: results.every((row) => row.exitCode === 0 && !row.timedOut), paidCalls: 0, packageSha256, initialReportSha256: hash(previousBytes), results, retries }, null, 2))
  console.log(`${exitCode === 0 && !timedOut ? 'PASS' : 'FAIL'} ${item.id}`)
}
if (results.some((row) => row.exitCode !== 0 || row.timedOut)) process.exitCode = 1
