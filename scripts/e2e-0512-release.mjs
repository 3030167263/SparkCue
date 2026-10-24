import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

// Version-specific contract: draft/publish UI tests from 0.5.5 are historical,
// superseded by immediate-settings + immutable revision + migration tests.
// Never invoke real-provider, installation, cloud-budget or physical-ASR scripts.
const root = path.resolve(import.meta.dirname, '..')
const execFileAsync = promisify(execFile)
// A crashed test driver can leave its Electron process holding global shortcuts.
// Only clean descendants of this exact test PID, created during this test.
async function cleanupTestChildren(testPid, started) {
  if (process.platform !== 'win32') return
  const command = `$items = @(Get-CimInstance Win32_Process); $owned = [System.Collections.Generic.HashSet[int]]::new(); [void]$owned.Add(${testPid}); do { $changed = $false; foreach ($item in $items) { if ($owned.Contains([int]$item.ParentProcessId) -and $item.CreationDate.ToUniversalTime() -ge [DateTimeOffset]::FromUnixTimeMilliseconds(${started - 2000}).UtcDateTime) { if ($owned.Add([int]$item.ProcessId)) { $changed = $true } } } } while ($changed); $items | Where-Object { $owned.Contains([int]$_.ProcessId) -and $_.ProcessId -ne ${testPid} -and $_.Name -in @('windows.software.exe','electron.exe') } | ForEach-Object { Stop-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; Write-Output "Cleaned test descendant $($_.ProcessId)" }`
  const { stdout } = await execFileAsync('pwsh', ['-NoProfile', '-Command', command], { windowsHide: true, timeout: 15000 })
  if (stdout.trim()) console.log(stdout.trim())
}
const source = process.argv.includes('--source')
const identity = JSON.parse(await readFile(path.join(root, 'build/windows-identity.json'), 'utf8'))
const version = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version
const executable = source ? undefined : process.env.E2E_EXECUTABLE || path.join(root, 'dist/win-unpacked', identity.originalFilename)
if (executable) await access(executable)
const artifacts = process.env.SPARKCUE_RELEASE_ARTIFACT_DIR ? path.resolve(process.env.SPARKCUE_RELEASE_ARTIFACT_DIR) : path.join(root, `work/${version}/${source ? 'source-regression' : 'release-regression'}`)
await mkdir(artifacts, { recursive: true })
const sha = (value) => createHash('sha256').update(value).digest('hex')
const packageSha256 = source ? sha(await readFile(path.join(root, 'out/main/index.js'))) : sha(await readFile(path.join(root, 'dist/win-unpacked/resources/app.asar')))
const steps = [
  ['window-privacy', 'e2e-0513-privacy.mjs'],
  ['first-character', 'e2e-first-character.mjs'], ['role-preparation', 'e2e-role-preparation.mjs'],
  ['conversation-memory', 'e2e-conversation-memory.mjs'], ['intent-strategy', 'e2e-intent-strategy.mjs'], ['intent-review', 'e2e-intent-review.mjs'],
  ['ui-and-preparation', 'e2e-0512-ui.mjs'],
  ['new-features', 'e2e-0511.mjs'], ['settings', 'e2e-0510-settings.mjs'], ['materials', 'e2e-0510-materials.mjs'], ['questions', 'e2e-question-generation-ui.mjs'],
  ['visual', 'e2e-0511-visual.mjs'], ['navigation', 'e2e-entry-navigation.mjs'],
  ['history-learning', 'e2e-history-learning.mjs'], ['speech-style', 'e2e-speech-style.mjs'], ['group', 'e2e-group-foundation.mjs'],
  ['documents-preview', 'e2e-documents-preview.mjs'], ['native-compact', 'e2e-native-compact.mjs'], ['data', 'e2e-data-reliability.mjs'],
  ['upgrade', 'e2e-upgrade-0.5.5.mjs'], ['projects', 'e2e-p0-projects.mjs'], ['capability-cards', 'e2e-p0-capability-cards.mjs'],
  ['job-matrix', 'e2e-p0-job-matrix.mjs'], ['preparation-tasks', 'e2e-p0-preparation-tasks.mjs'],
  ['directed-practice', 'e2e-p0-directed-practice.mjs'], ['practice-history', 'e2e-p0-directed-practice.mjs', ['--history-direction']],
  ['practice-voice-flush', 'e2e-p0-directed-practice.mjs', ['--voice-flush']], ['practice-voice-timeout', 'e2e-p0-directed-practice.mjs', ['--voice-timeout']],
  ['simulation-plan', 'e2e-p0-simulation-plan.mjs'], ['simulation-runtime', 'e2e-p0-simulation-runtime.mjs'],
  ['simulation-voice-flush', 'e2e-p0-simulation-runtime.mjs', ['--voice-flush']], ['simulation-voice-timeout', 'e2e-p0-simulation-runtime.mjs', ['--voice-timeout']],
  ['interruption', 'e2e-p0-generation-interruption.mjs'], ['live-hot-controls', 'e2e-p0-generation-interruption.mjs', ['--hot-controls']],
  ['review-loop', 'e2e-p0-review-loop.mjs']
]
let results = []
if (process.argv.includes('--resume')) {
  const old = JSON.parse(await readFile(path.join(artifacts, 'result.json'), 'utf8'))
  if (old.packageSha256 !== packageSha256) throw new Error('Cannot reuse results from a different build')
  results = old.results.filter((row) => row.passed)
}
for (const [id, script, flags = []] of steps) {
  const scriptSha256 = sha(await readFile(path.join(root, 'scripts', script)))
  if (results.some((row) => row.id === id && row.scriptSha256 === scriptSha256)) continue
  results = results.filter((row) => row.id !== id)
  const started = Date.now(), output = []
  let testPid
  console.log(`RUN ${id}`)
  const exitCode = await new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join('scripts', script), ...flags], { cwd: root, windowsHide: true,
      env: { ...process.env, ...(executable ? { E2E_EXECUTABLE: executable } : {}), SPARKCUE_PERSONAL_ACCEPTANCE: '1', SPARKCUE_E2E_ARTIFACT_DIR: path.join(artifacts, id) }, stdio: ['ignore', 'pipe', 'pipe'] })
    testPid = child.pid
    const timer = setTimeout(() => { output.push('Bounded 4-minute test timeout'); child.kill() }, 240000)
    child.stdout.on('data', (chunk) => { output.push(chunk.toString()); process.stdout.write(chunk) })
    child.stderr.on('data', (chunk) => { output.push(chunk.toString()); process.stderr.write(chunk) })
    child.once('error', (error) => { clearTimeout(timer); output.push(String(error)); resolve(1) })
    child.once('exit', (code) => { clearTimeout(timer); resolve(code ?? 1) })
  })
  if (testPid) await cleanupTestChildren(testPid, started)
  await writeFile(path.join(artifacts, `${id}.log`), output.join(''))
  results.push({ id, script, flags, scriptSha256, exitCode, passed: exitCode === 0, durationMs: Date.now() - started })
  await writeFile(path.join(artifacts, 'result.json'), JSON.stringify({ scope: source ? 'source-offline' : 'win-unpacked-offline', generatedAt: new Date().toISOString(), executable, packageSha256, complete: results.length === steps.length, passed: results.length === steps.length && results.every((row) => row.passed), results }, null, 2))
  console.log(`${id} ${exitCode === 0 ? 'PASS' : 'FAIL'}`)
}
if (results.length !== steps.length || results.some((row) => !row.passed)) process.exitCode = 1
