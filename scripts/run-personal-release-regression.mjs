import { spawn, execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import path from 'node:path'

// Bounded, serial checks of the packaged app. No real cloud calls/CUDA install.
// Each child owns an isolated profile; the upgrade check reads only state and
// Prompt workspace into a disposable copy, never the original credential file.
const root = path.resolve(import.meta.dirname, '..')
const executable = path.resolve(process.env.E2E_EXECUTABLE?.trim() || path.join(root, 'dist/win-unpacked/SparkCue.exe'))
const artifacts = path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR?.trim() || path.join(root, 'work/p0/stage-6', String(Date.now())))
const checks = [
  ['smoke', 'e2e-smoke.mjs'],
  ['source-quality', 'e2e-source-quality.mjs'],
  ['job-analysis', 'e2e-job-analysis.mjs'],
  ['question-bank', 'e2e-question-generation-ui.mjs'],
  ['answer-evaluation', 'e2e-answer-evaluation.mjs', '--ui-checks'],
  ['directed-keyboard', 'e2e-p0-directed-practice.mjs', '--ui-checks'],
  ['simulation-keyboard', 'e2e-p0-simulation-runtime.mjs', '--ui-checks'],
  ['directed-voice', 'e2e-p0-directed-practice.mjs', '--ui-checks', '--voice-flush', '--voice-start-cancel'],
  ['simulation-voice', 'e2e-p0-simulation-runtime.mjs', '--ui-checks', '--voice-flush', '--voice-start-cancel'],
  ['directed-timeout', 'e2e-p0-directed-practice.mjs', '--ui-checks', '--voice-timeout'],
  ['simulation-timeout', 'e2e-p0-simulation-runtime.mjs', '--ui-checks', '--voice-timeout'],
  ['data-reliability', 'e2e-data-reliability.mjs'],
  ['upgrade', 'e2e-upgrade-0.5.5.mjs']
]
const results = []
const archive = path.join(path.dirname(executable), 'resources/app.asar')
const archiveHash = () => readFile(archive).then((bytes) => createHash('sha256').update(bytes).digest('hex').toUpperCase())
const testedArchiveSha256 = await archiveHash()
await mkdir(artifacts, { recursive: true })
async function save() {
  const currentArchiveSha256 = await archiveHash()
  await writeFile(path.join(artifacts, 'regression.json'), JSON.stringify({
    passed: currentArchiveSha256 === testedArchiveSha256 && results.length === checks.length && results.every((item) => item.exitCode === 0 && !item.timedOut),
    executable, testedArchiveSha256, currentArchiveSha256, results, expectedChecks: checks.length, realCloudValidated: false, physicalAsrValidated: false
  }, null, 2))
  if (currentArchiveSha256 !== testedArchiveSha256) throw new Error('Packaged payload changed during regression; results cannot verify the replacement')
}
for (const [name, script, ...args] of checks) {
  const dir = path.join(artifacts, name)
  await mkdir(dir, { recursive: true })
  console.log(`START ${name}`)
  const startedAt = Date.now()
  const child = spawn(process.execPath, [path.join(root, 'scripts', script), ...args], {
    cwd: root, windowsHide: true,
    env: { ...process.env, E2E_EXECUTABLE: executable, SPARKCUE_E2E_ARTIFACT_DIR: dir, SPARKCUE_REAL_PROVIDER: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let stdout = '', stderr = '', timedOut = false
  child.stdout.on('data', (part) => { stdout += part })
  child.stderr.on('data', (part) => { stderr += part })
  const timer = setTimeout(async () => {
    timedOut = true
    if (process.platform === 'win32') await promisify(execFile)('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }).catch(() => {})
    else child.kill('SIGTERM')
  }, name === 'smoke' ? 480000 : 240000)
  const exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) })
  clearTimeout(timer)
  await writeFile(path.join(dir, 'stdout.log'), stdout)
  await writeFile(path.join(dir, 'stderr.log'), stderr)
  results.push({ name, script, args, exitCode, timedOut, durationMs: Date.now() - startedAt, artifactDirectory: dir })
  await save()
  console.log(`${exitCode === 0 && !timedOut ? 'PASS' : 'FAIL'} ${name} (${Date.now() - startedAt} ms)`)
  if (exitCode !== 0 || timedOut) { console.error(stderr.slice(-3000)); process.exitCode = 1; break }
}
