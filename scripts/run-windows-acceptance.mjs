import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { WINDOWS_SOURCE_E2E_SCRIPTS as sourceE2eScripts, WINDOWS_ACCEPTANCE_STEP_IDS } from './lib/windows-acceptance-manifest.mjs'
import { cleanupFailedWindowsE2e } from './lib/windows-e2e-cleanup.mjs'

const projectDir = path.resolve(import.meta.dirname, '..')
const reportDir = path.join(projectDir, 'work', 'p0', 'phase-10')
const testBuildOnly = process.argv.includes('--unsigned-test-build')
const continueOnFailure = process.argv.includes('--continue-on-failure')
const executable = path.join(projectDir, 'dist', 'win-unpacked', 'SparkCue.exe')
const npmCli = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
const vitestCli = path.join(projectDir, 'node_modules', 'vitest', 'vitest.mjs')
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
if (JSON.stringify(steps.map((step) => step.id)) !== JSON.stringify(WINDOWS_ACCEPTANCE_STEP_IDS)) {
  throw new Error('Windows验收步骤与正式发布校验清单不一致，停止执行')
}

async function runStep(step) {
  const startedAt = new Date().toISOString()
  const started = Date.now()
  const logs = []
  const ownedProfiles = []
  let stdoutPending = ''
  let childPid
  const exitCode = await new Promise((resolve) => {
    const child = spawn(step.command, step.args, {
      cwd: projectDir,
      env: { ...process.env, ...step.env },
      windowsHide: true,
      shell: false
    })
    childPid = child.pid
    child.stdout.on('data', (chunk) => {
      logs.push(chunk.toString())
      stdoutPending += chunk.toString()
      const lines = stdoutPending.split(/\r?\n/)
      stdoutPending = lines.pop() ?? ''
      for (const line of lines) if (line.startsWith('SPARKCUE_E2E_OWNED_PROFILE ')) ownedProfiles.push(line.slice('SPARKCUE_E2E_OWNED_PROFILE '.length))
    })
    child.stderr.on('data', (chunk) => logs.push(chunk.toString()))
    child.on('error', (error) => {
      logs.push(error.message)
      resolve(1)
    })
    child.on('exit', (code) => resolve(code ?? 1))
  })
  const cleanup = exitCode !== 0 && childPid ? await cleanupFailedWindowsE2e({ parentPid: childPid, startedAt, projectDir, ownedProfiles }) : undefined
  const logPath = path.join(reportDir, `${step.id}.log`)
  await writeFile(logPath, logs.join(''), 'utf8')
  return { id: step.id, passed: exitCode === 0, exitCode, startedAt, durationMs: Date.now() - started, logPath, ...(cleanup ? { cleanup } : {}) }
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
  // Never inspect an unpacked build whose packaging may have stopped halfway.
  if (!result.passed && (!continueOnFailure || step.id === 'package')) break
}
if (results.length !== steps.length || results.some((item) => !item.passed)) process.exitCode = 1
