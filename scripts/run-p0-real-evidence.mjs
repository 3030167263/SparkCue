import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const projectDir = path.resolve(import.meta.dirname, '..')
const outputDir = path.join(projectDir, 'work', 'p0', 'phase-10')
const checks = [
  ['deepseek-stream', ['scripts/e2e-model-stream-real.mjs', 'deepseek']],
  ['deepseek-capabilities', ['scripts/e2e-deepseek-capabilities-real.mjs']],
  ['deepseek-simulation', ['scripts/e2e-deepseek-simulation-real.mjs']],
  ['deepseek-formal', ['scripts/e2e-deepseek-formal-real.mjs']],
  ['provider-errors', ['scripts/e2e-provider-errors-real.mjs']],
  ['openai-stream', ['scripts/e2e-model-stream-real.mjs', 'openai']],
  ['qwen-stream', ['scripts/e2e-model-stream-real.mjs', 'qwen']]
]

function redacted(text) {
  return text
    .replace(/\bsk-[a-z\d_-]{10,}\b/giu, '[REDACTED]')
    .replace(/Bearer\s+\S+/giu, 'Bearer [REDACTED]')
    .slice(-800)
}

async function run(id, args) {
  const startedAt = new Date().toISOString()
  const started = Date.now()
  const stdout = []
  const stderr = []
  const exitCode = await new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: projectDir, env: process.env, windowsHide: true, shell: false })
    child.stdout.on('data', (data) => stdout.push(data.toString()))
    child.stderr.on('data', (data) => stderr.push(data.toString()))
    child.on('error', () => resolve(1))
    child.on('exit', (code) => resolve(code ?? 1))
  })
  const raw = stdout.join('').trim()
  let result
  if (exitCode === 0) {
    try { result = JSON.parse(raw) } catch { result = { output: redacted(raw) } }
  }
  return {
    id, status: exitCode === 0 ? 'VERIFIED' : 'BLOCKED_OR_FAILED',
    exitCode, startedAt, durationMs: Date.now() - started,
    ...(result ? { result } : { diagnostic: redacted(stderr.join('') || raw) })
  }
}

await mkdir(outputDir, { recursive: true })
const checksResult = []
for (const [id, args] of checks) {
  process.stdout.write(`Checking ${id}...\n`)
  const result = await run(id, args)
  checksResult.push(result)
  await writeFile(path.join(outputDir, 'real-provider-evidence.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    allRealProvidersPassed: checksResult.every((item) => item.status === 'VERIFIED'),
    checks: checksResult
  }, null, 2), 'utf8')
  process.stdout.write(`${id}: ${result.status}\n`)
}
