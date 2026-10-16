import { spawn } from 'node:child_process'
import { mkdir, writeFile, access, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { WINDOWS_SOURCE_E2E_SCRIPTS } from './lib/windows-acceptance-manifest.mjs'

// Personal-use offline regression; does not run paid-provider or hardware installation tests.
const root = path.resolve(import.meta.dirname, '..')
const artifacts = path.join(root, 'work', 'entry-group', 'release')
const executable = path.join(root, 'dist', 'win-unpacked', 'SparkCue.exe')
await access(executable)
await mkdir(artifacts, { recursive: true })
const packageSha256 = createHash('sha256').update(await readFile(path.join(root, 'dist', 'win-unpacked', 'resources', 'app.asar'))).digest('hex')
const steps = [
  ['smoke', 'e2e-smoke.mjs'],
  ['entry-settings', 'e2e-entry-settings.mjs'],
  ['entry-navigation', 'e2e-entry-navigation.mjs'],
  ['history-learning', 'e2e-history-learning.mjs'],
  ['speech-style', 'e2e-speech-style.mjs'],
  ['group', 'e2e-group-foundation.mjs'],
  ['documents-preview', 'e2e-documents-preview.mjs'],
  ...WINDOWS_SOURCE_E2E_SCRIPTS
]
const results = []
if (process.argv.includes('--resume')) {
  const previous = JSON.parse(await readFile(path.join(artifacts, 'result.json'), 'utf8'))
  if (previous.packageSha256?.toLowerCase() !== packageSha256) throw new Error('Cannot reuse regression evidence from a different or unidentified package')
  for (const result of previous.results) {
    const expected = steps[results.length]
    if (!result.passed) break
    if (!expected || JSON.stringify([result.id, result.script, result.flags]) !== JSON.stringify([expected[0], expected[1], expected[2] ?? []])) throw new Error('Regression manifest changed; run without --resume')
    results.push(result)
  }
  console.log(`Reusing ${results.length} passing steps for unchanged ASAR ${packageSha256}`)
}
for (const [id, script, flags = []] of steps) {
  if (results.some((result) => result.id === id)) continue
  console.log(`Running packaged ${id}`)
  const started = Date.now()
  const output = []
  const exitCode = await new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join('scripts', script), ...flags], { cwd: root, windowsHide: true, env: { ...process.env, E2E_EXECUTABLE: executable, SPARKCUE_PERSONAL_ACCEPTANCE: '1', SPARKCUE_E2E_ARTIFACT_DIR: path.join(artifacts, id), ...(id === 'integrated-upgrade-01-30' ? { SPARKCUE_INTEGRATED_PROFILE_KIND: 'upgrade' } : {}) }, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', (chunk) => { output.push(chunk.toString()); process.stdout.write(chunk) })
    child.stderr.on('data', (chunk) => { output.push(chunk.toString()); process.stderr.write(chunk) })
    child.once('error', (error) => { output.push(error.message); resolve(1) })
    child.once('exit', (code) => resolve(code ?? 1))
  })
  await writeFile(path.join(artifacts, `${id}.log`), output.join(''))
  results.push({ id, script, flags, exitCode, passed: exitCode === 0, durationMs: Date.now() - started })
  await writeFile(path.join(artifacts, 'result.json'), JSON.stringify({ scope: 'personal-use-offline-unpacked', generatedAt: new Date().toISOString(), executable, packageSha256, complete: results.length === steps.length, passed: results.length === steps.length && results.every((result) => result.passed), results }, null, 2))
  console.log(`${id}: ${exitCode === 0 ? 'PASS' : 'FAIL'}`)
  if (exitCode !== 0) { process.exitCode = 1; break }
}
