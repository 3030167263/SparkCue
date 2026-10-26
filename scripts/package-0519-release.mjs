import JSZip from 'jszip'
import unzipper from 'unzipper'
import { createReadStream, createWriteStream } from 'node:fs'
import { readFile, writeFile, mkdir, readdir, copyFile, mkdtemp } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
const root = path.resolve(import.meta.dirname, '..'), application = path.join(root, 'dist/win-unpacked')
const accepted = process.argv.includes('--accepted')
const destination = path.resolve(root, accepted ? '../../outputs/0.5.19-面试准备工作台-验收版-20261026' : '../../outputs/0.5.19-面试准备工作台-候选版-20261026')
await mkdir(destination, { recursive: true })
const zipFile = path.join(destination, accepted ? 'SparkCue-Windows-x64-0.5.19.zip' : 'SparkCue-Windows-x64-0.5.19-候选版.zip'), folderName = 'SparkCue-0.5.19-x64'
const report = JSON.parse(await readFile(path.join(root, 'docs/qa/0.5.19/acceptance.json'), 'utf8'))
assert.equal(report.desktopRegression.passed, true)
if (accepted) assert.equal(report.status, 'passed-with-recorded-exceptions')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
assert.equal(sha(await readFile(path.join(application, 'resources/app.asar'))), report.actualAsarSha256)
const screenshots = path.join(root, 'docs/qa/0.5.19/screenshots'); await mkdir(screenshots, { recursive: true })
for (const [from, to] of [
  [`work/0.5.19/${accepted ? 'supplement-delivery-regression' : 'delivery-regression'}/workbench/1366-本场资料.png`, '1366-本场资料.png'],
  [`work/0.5.19/${accepted ? 'supplement-delivery-regression' : 'delivery-regression'}/workbench/1920-模型与规则.png`, '1920-模型与规则.png'],
  [`work/0.5.19/${accepted ? 'supplement-delivery-regression' : 'delivery-regression'}/workbench/dark-能力与预测题.png`, 'dark-能力与预测题.png'],
  ['work/0.5.19/real/final-flow/real-trial-answer.png', '真实Flash试答-流程通过-内容有待改进.png']
]) await copyFile(path.join(root, from), path.join(screenshots, to))
const archive = new JSZip(), manifest = []
async function addTree(directory, relative = '') {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = path.posix.join(relative, entry.name), source = path.join(directory, entry.name)
    if (entry.isDirectory()) await addTree(source, name)
    else if (entry.isFile()) {
      assert.ok(!/provider-secrets|interview-state|\.env$/iu.test(name), 'User data must never be packaged')
      const content = await readFile(source)
      archive.file(`${folderName}/${name}`, createReadStream(source))
      manifest.push({ path: name, bytes: content.length, sha256: sha(content) })
    }
  }
}
await addTree(application)
for (const [source, name] of [['docs/0.5.19-usage.md', '使用说明.md'], [accepted ? 'docs/0.5.19-final-acceptance.md' : 'docs/0.5.19-acceptance.md', '验收报告.md'], [accepted ? 'docs/0.5.19-final-review.md' : 'docs/0.5.19-review.md', '代码Review.md'], ['docs/qa/0.5.19/acceptance.json', '逐例验收数据.json']]) {
  const content = await readFile(path.join(root, source)); archive.file(`${folderName}/${name}`, content); await writeFile(path.join(destination, name), content)
}
await pipeline(archive.generateNodeStream({ streamFiles: true, compression: 'DEFLATE', compressionOptions: { level: 6 } }), createWriteStream(zipFile))
const extraction = await mkdtemp(path.join(tmpdir(), 'sparkcue-0519-zip-proof-'))
const zip = await unzipper.Open.file(zipFile)
assert.ok(zip.files.every((entry) => !entry.path.includes('..') && !path.isAbsolute(entry.path)))
await zip.extract({ path: extraction })
const extracted = path.join(extraction, folderName)
for (const row of manifest) assert.equal(sha(await readFile(path.join(extracted, row.path))), row.sha256, `Extracted file mismatch: ${row.path}`)
const executable = path.join(extracted, 'windows.software.exe'), exeBytes = await readFile(executable)
assert.equal(exeBytes.readUInt16LE(exeBytes.readUInt32LE(0x3c) + 4), 0x8664)
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-0519-zip-profile-'))
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F24' }))
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { uiTheme: 'clear', captureProtection: false, asr: { mode: 'demo', localAutoStart: false } }, documents: [], sessions: [] }))
const app = await electron.launch({ executablePath: executable, args: [], env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 60000 })
let runtime
try {
  const page = await app.firstWindow(); await page.getByTestId('window-chrome').waitFor()
  runtime = await app.evaluate(({ app, BrowserWindow }) => ({ version: app.getVersion(), name: app.getName(), arch: process.arch, title: BrowserWindow.getAllWindows()[0].getTitle(), userData: app.getPath('userData') }))
  assert.equal(runtime.arch, 'x64'); assert.equal(runtime.version, '0.5.19'); assert.equal(runtime.name, 'windows.software.exe'); assert.match(runtime.title, /SparkCue/u)
} finally { await app.close() }
const result = { version: '0.5.19', status: report.status, paidCalls: 0, zip: zipFile, zipSha256: sha(await readFile(zipFile)), exeSha256: sha(exeBytes), asarSha256: report.actualAsarSha256, filesVerifiedAfterExtraction: manifest.length, runtime, extraction, profile, runtimeFiles: manifest }
await writeFile(path.join(destination, '文件校验与启动记录.json'), JSON.stringify(result, null, 2))
await writeFile(path.join(root, 'docs/qa/0.5.19/package.json'), JSON.stringify(result, null, 2))
await writeFile(path.join(destination, 'SHA256.txt'), `${result.zipSha256}  ${path.basename(zipFile)}\n${result.exeSha256}  ${folderName}/windows.software.exe\n${result.asarSha256}  ${folderName}/resources/app.asar\n`)
console.log(JSON.stringify({ zip: zipFile, zipSha256: result.zipSha256, filesVerifiedAfterExtraction: manifest.length, runtime }))
