// Local evidence only. This script never calls a model or reads user secrets.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '..')
const work = path.join(root, 'work/0.5.21')
const output = path.join(root, 'docs/qa/0.5.21/r6')
const json = async file => JSON.parse(await readFile(file, 'utf8'))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const first = await json(path.join(work, 'r6-release-regression/report.json'))
const desktop = await json(path.join(work, 'r6-final-regression/report.json'))
const quantity = await json(path.join(work, 'r6-final-quantity/report.json'))
const real = await json(path.join(root, 'docs/qa/0.5.21/r5-holdout40/acceptance.json'))
const unitLog = await readFile(path.join(work, 'r6-final-unit.log'), 'utf8')
const buildLog = await readFile(path.join(work, 'r6-final-build.log'), 'utf8')
assert.equal(desktop.complete, true)
assert.equal(desktop.passed, true)
assert.equal(desktop.results.length, 21)
assert.equal(quantity.passed, true)
assert.ok(quantity.checks.includes('verified-quantity-is-visible-with-provenance-notice-and-retained-in-history'))
assert.match(unitLog, /1204 passed \| 2 skipped/u)
assert.match(buildLog, /arch=x64/u)
const actualAsarSha256 = hash(await readFile(path.join(root, 'dist/win-unpacked/resources/app.asar')))
assert.equal(actualAsarSha256, desktop.packageSha256)
assert.equal(real.calls, 40)
assert.equal(real.accepted, false)
await mkdir(output, { recursive: true })
const images = [
  ['r6-final-regression/opaque-panel/panel-1080.png', 'panel-1080.png'],
  ['r6-final-regression/opaque-panel/panel-custom-light.png', 'panel-custom-light.png'],
  ['r6-final-regression/intent-strategy/intent-1366-1.25.png', 'intent-125-percent.png'],
  ['r6-final-quantity/0521-verified-quantity.png', 'verified-quantity.png']
]
for (const [source, name] of images) await copyFile(path.join(work, source), path.join(output, name))
const report = {
  status: 'R6本地回归通过；95%真实模型质量尚未通过的候选版', accepted: false,
  actualAsarSha256, generatedAt: new Date().toISOString(),
  desktop: { passed: true, total: 21, firstPass: 20, initial: first, final: desktop, quantity },
  unit: { passed: 1204, skipped: 2, source: 'work/0.5.21/r6-final-unit.log' },
  build: { passed: true, architecture: 'x64', source: 'work/0.5.21/r6-final-build.log' },
  realModel: { revision: 'R5', calls: real.calls, passed: real.passed, total: real.total, required: real.required,
    accepted: real.accepted, ledgerSha256: real.ledgerSha256, timings: real.timings,
    r6PaidCalls: 0, r6QualityValidated: false, reason: 'R5授权40次已用完。R6尚未获新增真实调用预算。' },
  review: { source: 'docs/0.5.21-r6-structural-progress.md', originalFailuresRetained: true,
    findings: ['本人贡献追问需真实前文', '完整请求发出后才检查请求冻结', '项目名子串不能用于数量恢复'],
    unresolved: ['R6独立真实40例质量', 'R6真实首字时间', '自我介绍能力主线与十档实际行为'] },
  paidCalls: 0, searchCalls: 0, screenshots: images.map(([, name]) => name)
}
await writeFile(path.join(output, 'acceptance.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify({ actualAsarSha256, desktop: 21, unit: 1204, accepted: false, paidCalls: 0 }))
