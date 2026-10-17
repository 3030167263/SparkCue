import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const read = async (file) => JSON.parse(await readFile(path.join(root, file), 'utf8'))
const hash = async (file) => createHash('sha256').update(await readFile(path.join(root, file))).digest('hex')
const unit = await read('work/0.5.13/unit-final.json')
const regression = await read('work/0.5.13/release-regression/result.json')
const privacy = await read('work/0.5.13/final-native/result.json')
const capture = await read('work/0.5.13/capture-protection/capture-check.json')
const portable = await read('work/0.5.13/portable/candidate-portable-startup.json')
const identity = await read('work/0.5.13/identity.json')
const identityConfig = await read('build/windows-identity.json')
assert(unit.success && unit.numFailedTests === 0)
assert.equal(unit.numPendingTests, 2, 'unexpected skipped tests')
assert(regression.complete && regression.passed && regression.results.length === 29)
assert(privacy.passed && privacy.errors.length === 0)
assert.equal(privacy.nativeKeyboard.events.length, 6)
assert.deepEqual(privacy.nativeKeyboard.events.map((event) => event.visible), [false,true,false,true,false,true])
assert(privacy.nativeKeyboard.events.every((event) => JSON.stringify(event.bounds) === JSON.stringify(privacy.nativeKeyboard.restoredBounds)))
assert(privacy.checks.some((item) => item.includes('real OS hotkey conflict')))
assert(capture.passed)
assert.equal(capture.captures.find((item) => item.affinity === 0).markerPixels, 10000)
assert.equal(capture.captures.find((item) => item.affinity === 17).markerPixels, 0)
assert.equal(capture.nativeDialogs.length, 6)
assert(portable.passed && portable.normalProcessTerminationValidated && portable.identicalPayloadValidated)
const asarSha256 = await hash('dist/win-unpacked/resources/app.asar')
assert.equal(regression.packageSha256, asarSha256)
assert.equal(portable.portableAsarSha256, asarSha256)
for (const item of identity.results) {
  assert.equal(await hash(item.file), item.sha256)
  assert(item.configuredIconMatched)
  assert.equal(item.metadata.FileDescription, identityConfig.fileDescription)
  assert.equal(item.metadata.ProductName, identityConfig.productName)
  assert.equal(item.metadata.InternalName, identityConfig.internalName)
  assert.equal(item.metadata.OriginalFilename, identityConfig.originalFilename)
}
const result = {
  passed: true, generatedAt: new Date().toISOString(), version: '0.5.13', asarSha256,
  executableSha256: await hash(`dist/${identityConfig.originalFilename}`),
  unit: { files: unit.testResults.length, passed: unit.numPassedTests, skipped: unit.numPendingTests },
  packagedRegressionGroups: regression.results.length, privacyChecks: privacy.checks,
  captureChecks: capture.checks, portableStartupAndNormalTermination: true,
  limits: ['No paid cloud-model quality test', 'No actual Windows logoff, shutdown or power-cut test', 'No Tencent Meeting or other third-party recorder compatibility guarantee', 'Taskbar/Alt+Tab exclusion verified via native window styles; no deletion of user-pinned shortcuts', 'Unsigned build']
}
await writeFile(path.join(root, 'work/0.5.13/release-verification.json'), JSON.stringify(result, null, 2))
console.log(JSON.stringify(result, null, 2))
