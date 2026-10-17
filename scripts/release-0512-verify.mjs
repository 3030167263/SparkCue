import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { access, copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import assert from 'node:assert/strict'

// Delivery gate, not a cloud/model quality claim. Does not touch user profiles.
const root = path.resolve(import.meta.dirname, '..')
const artifacts = path.join(root, 'work/0.5.12')
const output = path.resolve(root, '../../outputs')
const require = createRequire(import.meta.url)
const asar = require('@electron/asar')
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const pkg = await readJson(path.join(root, 'package.json'))
assert.equal(pkg.version, '0.5.12'); assert.equal(pkg.build.appId, 'com.interviewcopilot.mvp')
const unit = await readJson(path.join(artifacts, 'unit-final.json'))
assert.equal(unit.success, true); assert.equal(unit.numFailedTests, 0)
const regression = await readJson(path.join(artifacts, 'release-regression/result.json'))
assert.equal(regression.complete, true); assert.equal(regression.passed, true)
assert.equal(regression.results.length, 29)
assert.ok(regression.results.every((item) => item.passed && item.exitCode === 0))
for (const item of regression.results) assert.equal(sha(await readFile(path.join(root, 'scripts', item.script))), item.scriptSha256, `Test changed after its evidence: ${item.script}`)
const asarPath = path.join(root, 'dist/win-unpacked/resources/app.asar')
const asarSha256 = sha(await readFile(asarPath))
assert.equal(regression.packageSha256, asarSha256, 'Desktop evidence belongs to a different ASAR')
const startup = await readJson(path.join(artifacts, 'portable/candidate-portable-startup.json'))
assert.ok(startup.passed && startup.isolatedProfile && startup.nativeWindowValidated && startup.identicalPayloadValidated)
assert.equal(startup.portableAsarSha256, asarSha256); assert.equal(startup.unpackedAsarSha256, asarSha256)
const portable = path.join(root, 'dist/SparkCue 0.5.12.exe')
assert.equal(path.resolve(startup.executable), portable)
const packedPackage = JSON.parse(asar.extractFile(asarPath, 'package.json').toString('utf8'))
assert.equal(packedPackage.version, pkg.version)
const archiveFiles = asar.listPackage(asarPath)
assert.equal(archiveFiles.some((file) => /(?:^|\/)(?:provider-secrets|interview-state|prompt-workspace|ai-tasks|material-preparations)\.json$/u.test(file.replaceAll('\\', '/'))), false, 'Personal data file included in package')
async function walk(directory) {
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name)
    files.push(...(entry.isDirectory() ? await walk(target) : [target]))
  }
  return files
}
const packagedOutputs = []
for (const file of await walk(path.join(root, 'out'))) {
  const relative = path.relative(root, file).replaceAll('\\', '/')
  const sourceSha256 = sha(await readFile(file))
  assert.equal(sha(asar.extractFile(asarPath, path.relative(root, file))), sourceSha256, `Stale packaged output: ${relative}`)
  packagedOutputs.push({ file: relative, sha256: sourceSha256 })
}
const runtimeResources = []
for (const name of ['start-local-asr.ps1', 'funasr-server.py', 'funasr-requirements.txt', 'prepare-ocr.ps1', 'ocr-worker.py', 'ocr-requirements.txt']) {
  const sourceSha256 = sha(await readFile(path.join(root, 'scripts', name)))
  assert.equal(sha(await readFile(path.join(root, 'dist/win-unpacked/resources/scripts', name))), sourceSha256)
  runtimeResources.push({ name, sha256: sourceSha256 })
}
const portableSha256 = sha(await readFile(portable))
const destination = path.join(output, 'SparkCue-Windows-x64-0.5.12-个人使用版.exe')
await mkdir(output, { recursive: true })
try { await access(destination); assert.equal(sha(await readFile(destination)), portableSha256, 'An existing different delivery file will not be overwritten') }
catch (error) { if (error.code !== 'ENOENT') throw error; await copyFile(portable, destination, constants.COPYFILE_EXCL) }
assert.equal(sha(await readFile(destination)), portableSha256)
await writeFile(`${destination}.sha256`, `${portableSha256} *${path.basename(destination)}\n`, 'utf8')
const report = { passed: true, generatedAt: new Date().toISOString(), version: pkg.version, destination, portableSha256, asarSha256,
  desktopGroups: regression.results.length, unitPassed: unit.numPassedTests, unitSkipped: unit.numPendingTests,
  scope: 'personal-use offline; no paid-provider quality or physical ASR claim', packagedOutputs, runtimeResources }
await writeFile(path.join(artifacts, 'delivery-verification.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
