// Export only isolated local evidence. Never opens a user profile or a key file.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import assert from 'node:assert/strict'

const root = path.resolve(import.meta.dirname, '..'), qa = path.join(root, 'docs/qa/0.5.21/r8')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const read = file => readFile(path.join(root, file))
const json = async file => JSON.parse(await read(file))
const desktop = await json('work/0.5.21/r8-release-regression/report.json')
assert.equal(desktop.complete, true); assert.equal(desktop.passed, true); assert.equal(desktop.results.length, 21)
const archive = 'dist/r8-candidate/win-unpacked/resources/app.asar'
const actualAsarSha256 = hash(await read(archive))
assert.equal(desktop.packageSha256, actualAsarSha256)
for (const row of desktop.results) {
  assert.equal(row.exitCode, 0); assert.equal(row.timedOut, false)
  assert.equal(row.scriptSha256, hash(await read(`scripts/${row.script}.mjs`)))
}
const shortcut = await json('work/0.5.21/r8-shortcut-audit/report.json')
assert.equal(shortcut.passed, true)
assert.equal(shortcut.recorded.length, 17); assert.equal(shortcut.readingActions.length, 8); assert.equal(shortcut.businessRoutes.length, 9)
const intent = await json('work/0.5.21/r8-release-regression/intent-strategy/report.json')
assert.equal(intent.passed, true)
assert.ok(intent.checks.includes('single-concept-contract-reaches-real-local-transport-and-saved-trace'))
const unitLog = (await read('work/0.5.21/r8-block8-tests.log')).toString('utf8')
assert.match(unitLog, /1469 passed \| 2 skipped/u)
assert.match((await read('work/0.5.21/r8-block8-build.log')).toString('utf8'), /tsc --noEmit/u)
assert.match((await read('work/0.5.21/r8-release-build.log')).toString('utf8'), /arch=x64/u)
const exe = await read('dist/r8-candidate/win-unpacked/windows.software.exe')
assert.equal(exe.readUInt16LE(exe.readUInt32LE(0x3c) + 4), 0x8664)
const r7LedgerSha256 = hash(await read('work/0.5.21/r7-holdout40/calls.jsonl'))
assert.equal(r7LedgerSha256, '1a4324a1493e2e9e3e6205f05546dc84a6148e8ea807ed22b60729d7df37932a')
assert.equal(hash(await read('dist/r7-candidate/win-unpacked/resources/app.asar')), '7d70540d666420e1621f123ed0d718589b7f08416affce3fb749cb57f6caff3b')
assert.equal(hash(await read('dist/r7-candidate/win-unpacked/windows.software.exe')), '21942a8ca70d44eb58c7d69ef489696006ab51419a42f60d56af0c915bf306ba')
assert.equal(hash(await read('../../outputs/0.5.21-口述与任务结构修复-候选版-r7-20261031/SparkCue-Windows-x64-0.5.21-r7-候选版.zip')), '3209a2235d80715eb4427c6f48aac7337326d91ce6fdbe7a80c2a1fe8bb1114f')
assert.equal(hash(await read('work/0.5.21/r6-holdout40/calls.jsonl')), '1340e6ffec8eff1a1527f32e4350ebd6d8e915f1c4ab84b83de22e12b4e6609f')
assert.equal(execFileSync('git', ['diff', 'HEAD', '--', 'src'], { cwd: root, encoding: 'utf8', windowsHide: true }), '')
await mkdir(qa, { recursive: true })
await copyFile(path.join(root, 'work/0.5.21/r8-release-regression/report.json'), path.join(qa, 'desktop.json'))
await copyFile(path.join(root, 'work/0.5.21/r8-shortcut-audit/report.json'), path.join(qa, 'shortcut.json'))
await copyFile(path.join(root, 'work/0.5.21/r8-release-regression/intent-strategy/report.json'), path.join(qa, 'intent.json'))
for (const name of ['r8-release-build', 'r8-release-regression', 'r8-shortcut-audit']) await copyFile(path.join(root, `work/0.5.21/${name}.log`), path.join(qa, `${name}.log.txt`))
for (const [file, name] of [
  ['opaque-panel/panel-1080.png', 'panel-dark.png'], ['opaque-panel/panel-custom-light.png', 'panel-light.png'],
  ['intent-strategy/0521-concept-main.png', 'concept-main.png'], ['intent-strategy/0521-concept-panel.png', 'concept-panel.png'],
  ['intent-strategy/0521-introduction-main.png', 'introduction-main.png']
]) await copyFile(path.join(root, 'work/0.5.21/r8-release-regression', file), path.join(qa, name))
const acceptance = { candidate: 'R8', status: 'local-candidate-awaiting-independent-real-acceptance', accepted: false, realAcceptance: 'not-run',
  sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim(),
  actualAsarSha256, exeSha256: hash(exe), paidCalls: 0, searchCalls: 0, unitPassed: 1469, skipped: 2,
  desktop: { passed: true, groups: desktop.results.length, intentChecks: intent.checks.length },
  shortcuts: { passed: true, recorded: 17, readingRoutes: 8, businessRoutes: 9, scope: 'isolated local command recording and IPC routing; not model/ASR business quality' },
  previousRealResult: { candidate: 'R7', passed: 28, cases: 40, required: 38, calls: 41, ledgerSha256: r7LedgerSha256, unchanged: true },
  realFirstCharacter: { candidate: 'R8', measured: false, asrIncluded: false },
  limitations: ['No independent R8 model quality score yet', 'Local protocol and structural checks do not prove semantic completeness', 'Ambiguous context01 remains deferred', 'No real first-character or ASR timing claim for R8'] }
await writeFile(path.join(qa, 'acceptance.json'), JSON.stringify(acceptance, null, 2))
console.log(JSON.stringify(acceptance, null, 2))
