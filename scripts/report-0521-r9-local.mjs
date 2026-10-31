// Export only the frozen R9 package and isolated offline evidence. No keys/model calls.
import { readFile, writeFile, mkdir, copyFile, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '..'), qa = path.join(root, 'docs/qa/0.5.21/r9')
const read = file => readFile(path.join(root, file)), hash = bytes => createHash('sha256').update(bytes).digest('hex')
const json = async file => JSON.parse(await read(file))
const initialDesktop = await json('work/0.5.21/r9-release-regression/report.json')
const brand = await json('work/0.5.21/r9-brand-reviewed/run.json')
assert.equal((await json('work/0.5.21/r9-brand-reviewed/result.json')).passed, true)
assert.equal(brand.packageSha256, initialDesktop.packageSha256)
const desktop = { ...initialDesktop, invalidatedInitialChecks: ['brand'], results: initialDesktop.results.map(row => row.id === 'brand' ? brand : row) }
assert.equal(desktop.complete, true); assert.equal(desktop.passed, true); assert.equal(desktop.results.length, 21)
const archive = 'dist/r9-candidate/win-unpacked/resources/app.asar', actualAsarSha256 = hash(await read(archive))
assert.equal(desktop.packageSha256, actualAsarSha256)
for (const row of desktop.results) {
  assert.equal(row.exitCode, 0); assert.equal(row.timedOut, false)
  assert.equal(row.scriptSha256, hash(await read(`scripts/${row.script}.mjs`)))
}
const intent = await json('work/0.5.21/r9-release-regression/intent-strategy/report.json')
assert.equal(intent.passed, true); assert.ok(intent.checks.includes('ordinary-personal-work-directive-uses-real-source-actions'))
const shortcut = await json('work/0.5.21/r9-shortcut-audit-reviewed/report.json')
assert.equal(shortcut.passed, true); assert.equal(shortcut.recorded.length, 17)
assert.equal(shortcut.asarSha256, actualAsarSha256)
assert.equal(shortcut.readingActions.length, 8); assert.equal(shortcut.businessRoutes.length, 9)
assert.match((await read('work/0.5.21/r9-block7-tests.log')).toString('utf8'), /1630 passed \| 2 skipped/u)
assert.match((await read('work/0.5.21/r9-block7-build.log')).toString('utf8'), /tsc --noEmit/u)
assert.match((await read('work/0.5.21/r9-release-build-reviewed.log')).toString('utf8'), /arch=x64/u)
const exe = await read('dist/r9-candidate/win-unpacked/windows.software.exe')
assert.equal(exe.readUInt16LE(exe.readUInt32LE(0x3c) + 4), 0x8664)
const { extractFile } = createRequire(import.meta.url)('@electron/asar'), payload = []
async function compare(directory) {
  for (const entry of await readdir(path.join(root, directory), { withFileTypes: true })) {
    const file = `${directory}/${entry.name}`
    if (entry.isDirectory()) await compare(file)
    else { const bytes = await read(file); assert.ok(bytes.equals(extractFile(path.join(root, archive), path.normalize(file))), file); payload.push({ file, sha256: hash(bytes) }) }
  }
}
await compare('out')
const r8LedgerSha256 = hash(await read('work/0.5.21/r8-holdout40/calls.jsonl'))
assert.equal(r8LedgerSha256, '011e130cbba169e15b3c9904f7e2acb929bc537b133cfbd2137945cafb6a4f4f')
assert.equal(hash(await read('work/0.5.21/r7-holdout40/calls.jsonl')), '1a4324a1493e2e9e3e6205f05546dc84a6148e8ea807ed22b60729d7df37932a')
assert.equal(hash(await read('work/0.5.21/r6-holdout40/calls.jsonl')), '1340e6ffec8eff1a1527f32e4350ebd6d8e915f1c4ab84b83de22e12b4e6609f')
assert.equal(hash(await read('dist/r8-candidate/win-unpacked/resources/app.asar')), '4b8d42bb313d61f3168627dab221314d293f64a8d1b3da278acbd89be39d1e71')
assert.equal(hash(await read('../../outputs/0.5.21-任务接线与自然承接-候选版-r8-20261031/SparkCue-Windows-x64-0.5.21-r8-候选版.zip')), 'cd6079192a563d895b8d58f38ce09ddb6230b645b14430db3437e129511961f1')
assert.equal(execFileSync('git', ['diff', 'HEAD', '--', 'src'], { cwd: root, encoding: 'utf8', windowsHide: true }), '')
await mkdir(qa, { recursive: true })
for (const [source, target] of [
  ['work/0.5.21/r9-release-regression/report.json', 'initial-desktop.json'],
  ['work/0.5.21/r9-brand-reviewed/result.json', 'brand.json'],
  ['work/0.5.21/r9-release-regression/intent-strategy/report.json', 'intent.json'],
  ['work/0.5.21/r9-shortcut-audit-reviewed/report.json', 'shortcut.json'],
  ['work/0.5.21/r9-shortcut-initial-wrong-target.json', 'initial-shortcut-wrong-target.json'],
  ...['r9-release-build', 'r9-release-build-reviewed', 'r9-release-regression', 'r9-shortcut-reviewed', 'r9-local-report-initial'].map(name => [`work/0.5.21/${name}.log`, `${name}.log.txt`]),
  ...[['opaque-panel/panel-1080.png', 'panel-dark.png'], ['opaque-panel/panel-custom-light.png', 'panel-light.png'], ['intent-strategy/0521-own-work-main.png', 'own-work-main.png']].map(([file, name]) => [`work/0.5.21/r9-release-regression/${file}`, name])
]) await copyFile(path.join(root, source), path.join(qa, target))
await writeFile(path.join(qa, 'desktop.json'), JSON.stringify(desktop, null, 2))
const acceptance = { candidate: 'R9', status: 'local-candidate-awaiting-independent-real-acceptance', accepted: false, realAcceptance: 'not-run',
  sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim(),
  actualAsarSha256, exeSha256: hash(exe), payload, paidCalls: 0, searchCalls: 0, unitPassed: 1630, skipped: 2,
  desktop: { passed: true, groups: 21, intentChecks: intent.checks.length }, shortcuts: { recorded: 17, readingRoutes: 8, businessRoutes: 9 },
  previousRealResult: { candidate: 'R8', passed: 31, cases: 40, required: 38, calls: 43, ledgerSha256: r8LedgerSha256, unchanged: true },
  realFirstCharacter: { candidate: 'R9', measured: false, asrIncluded: false },
  limitations: ['No independent R9 quality score or real latency yet', 'Finite source grammar, not semantic similarity approval', 'Ambiguous context01 remains deferred', 'Offline checks do not prove model semantic completeness'] }
await writeFile(path.join(qa, 'acceptance.json'), JSON.stringify(acceptance, null, 2))
console.log(JSON.stringify({ ...acceptance, payload: `${payload.length} files matched` }, null, 2))
