import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { evaluateP0ReleaseEvidence } from './lib/p0-release-gate.mjs'

const root = path.resolve(import.meta.dirname, '..')
const reports = path.join(root, 'work', 'p0')
async function optionalJson(relative) {
  try { return JSON.parse(await readFile(path.join(root, relative), 'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return null; throw new Error(`验收证据无法解析：${relative}`) }
}
async function optionalHash(relative) {
  try { return createHash('sha256').update(await readFile(path.join(root, relative))).digest('hex') }
  catch (error) { if (error.code === 'ENOENT') return null; throw error }
}
const signature = spawnSync('powershell.exe', ['-NoProfile', '-File', path.join(root, 'scripts', 'verify-windows-artifact.ps1')],
  { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60_000 })
let artifact = null
try {
  artifact = { ...JSON.parse(signature.stdout || 'null'), verificationExitCode: signature.status }
} catch { /* Invalid/missing signature evidence cannot pass. */ }
const input = {
  matrix: await optionalJson('docs/p0/requirement-traceability.json'),
  windowsAudit: await optionalJson('work/p0/phase-10/windows-acceptance-run.json'), artifact,
  currentPortableHash: await optionalHash('dist/SparkCue 0.5.5.exe'),
  currentAsarHash: await optionalHash('dist/win-unpacked/resources/app.asar'),
  fresh: await optionalJson('work/p0/final/integrated-real-01-30.json'),
  upgrade: await optionalJson('work/p0/final/integrated-real-upgrade-01-30.json'),
  sourceProviders: await optionalJson('work/p0/phase-10/real-provider-evidence-utterance-source.json'),
  packagedProviders: await optionalJson('work/p0/phase-10/real-provider-evidence-utterance-win-unpacked.json'),
  cloudLatency: await optionalJson('work/p0/phase-10/cloud-asr-latency.json'),
  soak: await optionalJson('work/p0/phase-10/funasr-deepseek-soak-win-unpacked.json')
}
// Benchmark logs contain per-run JSON followed by the raw aggregate. Do not
// calculate a lower percentile from only the successful runs.
try {
  // Windows PowerShell Tee-Object may write UTF-16LE; decode that explicitly.
  const bytes = await readFile(path.join(reports, 'phase-10', 'cpu-latency-absolute-cadence.log'))
  const text = bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.toString('utf16le') : bytes.toString('utf8')
  const records = text.replace(/^\uFEFF/u, '').trim().split(/\r?\n/u).map((line) => JSON.parse(line))
  input.localLatency = { ...records.at(-1), samples: records.slice(0, -1) }
} catch (error) {
  if (error.code !== 'ENOENT') input.localLatency = { measurement_complete: false }
}
const result = { generatedAt: new Date().toISOString(), ...evaluateP0ReleaseEvidence(input) }
await mkdir(path.join(reports, 'final'), { recursive: true })
await writeFile(path.join(reports, 'final', 'release-gate-audit.json'), JSON.stringify(result, null, 2), 'utf8')
console.log(JSON.stringify(result, null, 2))
if (!result.releaseEligible) process.exitCode = 1
