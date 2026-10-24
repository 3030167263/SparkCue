import { spawn } from 'node:child_process'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { cleanupFailedWindowsE2e } from './lib/windows-e2e-cleanup.mjs'

// Current product flows, isolated profiles and local protocol fixtures only.
// The older monolithic smoke still contains pre-0.5.10 model-picker selectors.
const root = path.resolve(import.meta.dirname, '..')
const executable = path.resolve(process.env.E2E_EXECUTABLE || path.join(root, 'dist/win-unpacked/windows.software.exe'))
const artifacts = path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.16/release-regression'))
const checks = [
  ['window-privacy', 'e2e-0513-privacy'], ['first-character', 'e2e-first-character'],
  ['role-preparation', 'e2e-role-preparation'], ['conversation-memory', 'e2e-conversation-memory'],
  ['intent-strategy', 'e2e-intent-strategy', '--support-repair'], ['intent-review', 'e2e-intent-review'],
  ['ui-and-preparation', 'e2e-0512-ui'], ['new-features', 'e2e-0511'],
  ['settings', 'e2e-0510-settings'], ['materials', 'e2e-0510-materials'],
  ['questions', 'e2e-question-generation-ui'], ['visual', 'e2e-0511-visual'],
  ['navigation', 'e2e-entry-navigation'], ['history-learning', 'e2e-history-learning'],
  ['speech-style', 'e2e-speech-style'], ['group', 'e2e-group-foundation'],
  ['documents-preview', 'e2e-documents-preview'], ['native-compact', 'e2e-native-compact'],
  ['data', 'e2e-data-reliability'], ['upgrade', 'e2e-upgrade-0.5.5'],
  ['projects', 'e2e-p0-projects'], ['capability-cards', 'e2e-p0-capability-cards'],
  ['job-matrix', 'e2e-p0-job-matrix'], ['preparation-tasks', 'e2e-p0-preparation-tasks'],
  ['directed-practice', 'e2e-p0-directed-practice'], ['practice-history', 'e2e-p0-directed-practice', '--history-direction'],
  ['practice-voice-flush', 'e2e-p0-directed-practice', '--voice-flush'], ['practice-voice-timeout', 'e2e-p0-directed-practice', '--voice-timeout'],
  ['simulation-plan', 'e2e-p0-simulation-plan'], ['simulation-runtime', 'e2e-p0-simulation-runtime'],
  ['simulation-voice-flush', 'e2e-p0-simulation-runtime', '--voice-flush'], ['simulation-voice-timeout', 'e2e-p0-simulation-runtime', '--voice-timeout'],
  ['interruption', 'e2e-p0-generation-interruption'], ['live-hot-controls', 'e2e-p0-generation-interruption', '--hot-controls'],
  ['review-loop', 'e2e-p0-review-loop']
]
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const archive = path.join(path.dirname(executable), 'resources/app.asar')
const packageSha256 = hash(await readFile(archive)), results = []
await mkdir(artifacts, { recursive: true })
for (const [id, script, ...flags] of checks) {
  const dir = path.join(artifacts, id), startedAt = new Date().toISOString(), started = Date.now(), ownedProfiles = []
  await mkdir(dir, { recursive: true })
  let stdout = '', stderr = '', timedOut = false
  console.log(`START ${id}`)
  const child = spawn(process.execPath, [path.join(root, 'scripts', `${script}.mjs`), ...flags], {
    cwd: root, windowsHide: true, env: { ...process.env, E2E_EXECUTABLE: executable, SPARKCUE_E2E_ARTIFACT_DIR: dir, SPARKCUE_REAL_PROVIDER: '' }, stdio: ['ignore', 'pipe', 'pipe']
  })
  child.stdout.on('data', (part) => { stdout += part })
  child.stderr.on('data', (part) => { stderr += part })
  const timer = setTimeout(() => { timedOut = true; void cleanupFailedWindowsE2e({ parentPid: child.pid, startedAt, projectDir: root, ownedProfiles }) }, 180000)
  const exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) })
  clearTimeout(timer)
  for (const line of stdout.split(/\r?\n/u)) if (line.startsWith('SPARKCUE_E2E_OWNED_PROFILE ')) ownedProfiles.push(line.slice('SPARKCUE_E2E_OWNED_PROFILE '.length))
  if (exitCode !== 0) await cleanupFailedWindowsE2e({ parentPid: child.pid, startedAt, projectDir: root, ownedProfiles })
  await writeFile(path.join(dir, 'stdout.log'), stdout); await writeFile(path.join(dir, 'stderr.log'), stderr)
  results.push({ id, script: `${script}.mjs`, flags, scriptSha256: hash(await readFile(path.join(root, 'scripts', `${script}.mjs`))), exitCode, timedOut, durationMs: Date.now() - started })
  if (hash(await readFile(archive)) !== packageSha256) throw new Error('测试期间应用负载发生改变')
  await writeFile(path.join(artifacts, 'result.json'), JSON.stringify({ scope: 'win-unpacked-offline', generatedAt: new Date().toISOString(), executable, packageSha256,
    complete: results.length === checks.length, passed: results.length === checks.length && results.every((item) => item.exitCode === 0 && !item.timedOut), paidCalls: 0, results }, null, 2))
  console.log(`${exitCode === 0 && !timedOut ? 'PASS' : 'FAIL'} ${id} (${Date.now() - started}ms)`)
}
if (results.some((item) => item.exitCode !== 0 || item.timedOut)) process.exitCode = 1
