import { pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { cleanupFailedWindowsE2e } from './lib/windows-e2e-cleanup.mjs'
const root = path.resolve(import.meta.dirname, '..'), directory = path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.21/regression'))
const executable = path.resolve(process.env.E2E_EXECUTABLE || path.join(root, 'dist/win-unpacked/windows.software.exe')), archive = path.join(path.dirname(executable), 'resources/app.asar')
const r9 = process.argv.includes('--r9')
const r7 = process.argv.includes('--r7') || process.argv.includes('--r8') || r9
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex'), packageSha256 = hash(await readFile(archive))
const checks = [
  ['opaque-panel', 'e2e-0521-opaque-panel'], ['continuous-reading', 'e2e-continuous-reading'],
  ['workbench', 'e2e-0519-preparation'], ['desktop-copy', 'e2e-0519-desktop-identity'],
  ['first-character', 'e2e-first-character'], ['conversation-memory', 'e2e-conversation-memory'],
  ['intent-strategy', 'e2e-intent-strategy', '--support-repair', ...(r7 ? ['--verified-quantity', '--task-perspective', '--source-syntax', '--introduction'] : []), ...(r9 ? ['--action-presentations', '--responsibility-scope', '--literal-counts'] : [])], ['intent-review', 'e2e-intent-review'],
  ['settings', 'e2e-0510-settings'], ['history-learning', 'e2e-history-learning'], ['speech-style', 'e2e-speech-style'],
  ['group', 'e2e-group-foundation'], ['documents', 'e2e-documents-preview'], ['compact', 'e2e-native-compact'],
  ['backup-upgrade', 'e2e-upgrade-0.5.5'], ['data', 'e2e-data-reliability'], ['hot-controls', 'e2e-p0-generation-interruption', '--hot-controls'],
  ['brand', 'e2e-0517-brand'], ['dialog', 'e2e-0517-dialog'], ['layout', 'e2e-0517-layout'], ['document-heading', 'e2e-0517-document-heading']
]
await mkdir(directory, { recursive: true })
const results = []
for (const [id, name, ...flags] of checks) {
  const artifacts = path.join(directory, id); await mkdir(artifacts, { recursive: true })
  const startedAt = new Date().toISOString(), start = Date.now()
  console.log(`START ${id}`)
  let stdout = '', stderr = '', timedOut = false
  const child = spawn(process.execPath, ['--import', pathToFileURL(path.join(root, 'scripts/lib/visible-electron-e2e.mjs')).href, path.join(root, `scripts/${name}.mjs`), ...flags], { cwd: root, windowsHide: true, env: { ...process.env, E2E_EXECUTABLE: executable, SPARKCUE_E2E_ARTIFACT_DIR: artifacts, SPARKCUE_REAL_PROVIDER: '', SPARKCUE_0519_QA_LEDGER: '', SPARKCUE_0520_QA_LEDGER: '', SPARKCUE_EVALUATION_LEDGER: '' }, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', (part) => { stdout += part }); child.stderr.on('data', (part) => { stderr += part })
  const timer = setTimeout(() => { timedOut = true; void cleanupFailedWindowsE2e({ parentPid: child.pid, startedAt, projectDir: root, ownedProfiles: [] }) }, id === 'layout' ? 300000 : 180000)
  const exitCode = await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve) }); clearTimeout(timer)
  if (exitCode !== 0 || timedOut) await cleanupFailedWindowsE2e({ parentPid: child.pid, startedAt, projectDir: root, ownedProfiles: [] })
  await writeFile(path.join(artifacts, 'stdout.log'), stdout); await writeFile(path.join(artifacts, 'stderr.log'), stderr)
  results.push({ id, script: name, flags, scriptSha256: hash(await readFile(path.join(root, `scripts/${name}.mjs`))), exitCode, timedOut, durationMs: Date.now() - start })
  if (hash(await readFile(archive)) !== packageSha256) throw new Error('回归期间应用包发生改变。')
  const complete = results.length === checks.length, passed = complete && results.every((row) => row.exitCode === 0 && !row.timedOut)
  await writeFile(path.join(directory, 'report.json'), JSON.stringify({ complete, passed, paidCalls: 0, packageSha256, results }, null, 2))
  console.log(`${exitCode === 0 && !timedOut ? 'PASS' : 'FAIL'} ${id}`)
}
if (results.some((row) => row.exitCode !== 0 || row.timedOut)) process.exitCode = 1
