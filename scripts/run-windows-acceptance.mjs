import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const reportDir = path.join(projectDir, 'work', 'p0', 'phase-10')
const testBuildOnly = process.argv.includes('--unsigned-test-build')
const continueOnFailure = process.argv.includes('--continue-on-failure')
const executable = path.join(projectDir, 'dist', 'win-unpacked', 'SparkCue.exe')
const npmCli = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
const vitestCli = path.join(projectDir, 'node_modules', 'vitest', 'vitest.mjs')
const sourceE2eScripts = [
  ['native-compact', 'e2e-native-compact.mjs'],
  ['data', 'e2e-data-reliability.mjs'],
  ['upgrade', 'e2e-upgrade-0.5.5.mjs'],
  ['prompt-schemes', 'e2e-prompt-schemes.mjs'],
  ['prompt-versions', 'e2e-prompt-versions.mjs'],
  ['projects', 'e2e-p0-projects.mjs'],
  ['capability-cards', 'e2e-p0-capability-cards.mjs'],
  ['job-matrix', 'e2e-p0-job-matrix.mjs'],
  ['preparation-tasks', 'e2e-p0-preparation-tasks.mjs'],
  ['directed-practice', 'e2e-p0-directed-practice.mjs'],
  ['practice-voice-flush', 'e2e-p0-directed-practice.mjs', ['--voice-flush']],
  ['practice-voice-timeout', 'e2e-p0-directed-practice.mjs', ['--voice-timeout']],
  ['simulation-plan', 'e2e-p0-simulation-plan.mjs'],
  ['simulation-runtime', 'e2e-p0-simulation-runtime.mjs'],
  ['simulation-voice-flush', 'e2e-p0-simulation-runtime.mjs', ['--voice-flush']],
  ['simulation-voice-timeout', 'e2e-p0-simulation-runtime.mjs', ['--voice-timeout']],
  ['generation-interruption', 'e2e-p0-generation-interruption.mjs'],
  ['review-loop', 'e2e-p0-review-loop.mjs'],
  ['integrated-01-30', 'e2e-p0-integrated-01-30.mjs'],
  ['integrated-upgrade-01-30', 'e2e-p0-integrated-01-30.mjs']
]
const steps = [
  { id: 'typecheck', command: process.execPath, args: [npmCli, 'run', 'typecheck'] },
  { id: 'unit', command: process.execPath, args: [npmCli, 'test'], env: { RUN_LOCAL_OCR_INTEGRATION: '1' } },
  { id: 'ocr', command: process.execPath, args: [vitestCli, 'run', 'tests/ocr.integration.test.ts'], env: { RUN_LOCAL_OCR_INTEGRATION: '1' } },
  { id: 'package', command: process.execPath, args: [npmCli, 'run', 'dist:win'] },
  { id: 'source-e2e', command: process.execPath, args: ['scripts/e2e-smoke.mjs'] },
  ...sourceE2eScripts.map(([id, script, flags = []]) => ({ id: `source-${id}`, command: process.execPath, args: [path.join('scripts', script), ...flags], ...(id === 'integrated-upgrade-01-30' ? { env: { SPARKCUE_INTEGRATED_PROFILE_KIND: 'upgrade' } } : {}) })),
  { id: 'unpacked-e2e', command: process.execPath, args: ['scripts/e2e-smoke.mjs'], env: { E2E_EXECUTABLE: executable } },
  ...sourceE2eScripts.map(([id, script, flags = []]) => ({ id: `unpacked-${id}`, command: process.execPath, args: [path.join('scripts', script), ...flags], env: { E2E_EXECUTABLE: executable, ...(id === 'integrated-upgrade-01-30' ? { SPARKCUE_INTEGRATED_PROFILE_KIND: 'upgrade' } : {}) } })),
  { id: 'portable-startup', command: process.execPath, args: ['scripts/portable-startup-smoke.mjs'] },
  { id: 'artifact-verification', command: 'powershell.exe', args: ['-NoProfile', '-File', 'scripts/verify-windows-artifact.ps1', ...(testBuildOnly ? ['-AllowUnsignedTestBuild'] : [])] },
  { id: 'diff-check', command: 'git.exe', args: ['diff', '--check'] }
]

async function runStep(step) {
  const startedAt = new Date().toISOString()
  const started = Date.now()
  const logs = []
  const exitCode = await new Promise((resolve) => {
    const child = spawn(step.command, step.args, {
      cwd: projectDir,
      env: { ...process.env, ...step.env },
      windowsHide: true,
      shell: false
    })
    child.stdout.on('data', (chunk) => logs.push(chunk.toString()))
    child.stderr.on('data', (chunk) => logs.push(chunk.toString()))
    child.on('error', (error) => {
      logs.push(error.message)
      resolve(1)
    })
    child.on('exit', (code) => resolve(code ?? 1))
  })
  const logPath = path.join(reportDir, `${step.id}.log`)
  await writeFile(logPath, logs.join(''), 'utf8')
  return { id: step.id, passed: exitCode === 0, exitCode, startedAt, durationMs: Date.now() - started, logPath }
}

await mkdir(reportDir, { recursive: true })
const results = []
for (const step of steps) {
  console.log(`Running ${step.id}...`)
  const result = await runStep(step)
  results.push(result)
  await writeFile(path.join(reportDir, 'windows-acceptance-run.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    testBuildOnly,
    automationPassed: results.every((item) => item.passed),
    releaseAccepted: !testBuildOnly && results.length === steps.length && results.every((item) => item.passed),
    results
  }, null, 2), 'utf8')
  console.log(`${step.id}: ${result.passed ? 'PASS' : 'FAIL'} (${result.durationMs} ms)`)
  // Audit independent paths even when one gate fails, without changing the
  // aggregate acceptance result or relabelling the failure as a warning.
  if (!result.passed && !continueOnFailure) break
}
if (results.length !== steps.length || results.some((item) => !item.passed)) process.exitCode = 1
