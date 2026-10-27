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
const destination = path.resolve(root, '../../outputs/0.5.20-逐题试答与换题-候选版-20261027')
const folderName = 'SparkCue-0.5.20-x64', zipFile = path.join(destination, 'SparkCue-Windows-x64-0.5.20-候选版.zip')
const report = JSON.parse(await readFile(path.join(root, 'docs/qa/0.5.20/acceptance.json'), 'utf8'))
assert.equal(report.desktopRegression.passed, true)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
assert.equal(sha(await readFile(path.join(application, 'resources/app.asar'))), report.actualAsarSha256)
await mkdir(destination, { recursive: true })
const screenshots = path.join(root, 'docs/qa/0.5.20/screenshots'); await mkdir(screenshots, { recursive: true })
for (const name of ['1366-试答.png', '1920-模型与规则.png', 'dark-试答.png', '逐题评分-本机夹具.png', '参考回答-本机夹具.png', '换题加载-本机夹具.png']) await copyFile(path.join(root, 'work/0.5.20/delivery-regression/workbench', name), path.join(screenshots, name))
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
for (const [source, name] of [['docs/0.5.20-usage.md', '使用说明.md'], ['docs/0.5.20-acceptance.md', '验收报告.md'], ['docs/0.5.20-review.md', '代码Review.md'], ['docs/qa/0.5.20/acceptance.json', '逐例验收数据.json']]) {
  const content = await readFile(path.join(root, source)); archive.file(`${folderName}/${name}`, content); await writeFile(path.join(destination, name), content)
}
await pipeline(archive.generateNodeStream({ streamFiles: true, compression: 'DEFLATE', compressionOptions: { level: 6 } }), createWriteStream(zipFile))
const extraction = await mkdtemp(path.join(tmpdir(), 'sparkcue-0520-zip-proof-')), zip = await unzipper.Open.file(zipFile)
assert.ok(zip.files.every((entry) => !entry.path.includes('..') && !path.isAbsolute(entry.path)))
await zip.extract({ path: extraction })
const extracted = path.join(extraction, folderName)
for (const row of manifest) assert.equal(sha(await readFile(path.join(extracted, row.path))), row.sha256, `Extracted mismatch: ${row.path}`)
const executable = path.join(extracted, 'windows.software.exe'), exeBytes = await readFile(executable)
assert.equal(exeBytes.readUInt16LE(exeBytes.readUInt32LE(0x3c) + 4), 0x8664)
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-0520-zip-profile-'))
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F24' }))
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { uiTheme: 'clear', captureProtection: false, asr: { mode: 'demo', localAutoStart: false } }, documents: [], sessions: [] }))
const app = await electron.launch({ executablePath: executable, args: [], env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile, SPARKCUE_0520_QA_LEDGER: '', SPARKCUE_0519_QA_LEDGER: '', SPARKCUE_EVALUATION_LEDGER: '' }, timeout: 60000 })
let runtime
try {
  const page = await app.firstWindow(); await page.getByTestId('window-chrome').waitFor()
  const deadline = Date.now() + 10000
  do {
    runtime = await app.evaluate(({ app, BrowserWindow }) => ({ version: app.getVersion(), name: app.getName(), arch: process.arch, title: BrowserWindow.getAllWindows()[0].getTitle(), visible: BrowserWindow.getAllWindows()[0].isVisible(), userData: app.getPath('userData') }))
    if (!runtime.visible) await new Promise((resolve) => setTimeout(resolve, 100))
  } while (!runtime.visible && Date.now() < deadline)
  assert.equal(runtime.arch, 'x64'); assert.equal(runtime.version, '0.5.20'); assert.equal(runtime.name, 'windows.software.exe'); assert.match(runtime.title, /SparkCue/u); assert.equal(runtime.visible, true, 'Unassisted startup must show the main window')
} finally { await app.close() }
const result = { version: '0.5.20', status: report.status, paidCalls: 0, zip: zipFile, zipSha256: sha(await readFile(zipFile)), exeSha256: sha(exeBytes), asarSha256: report.actualAsarSha256, filesVerifiedAfterExtraction: manifest.length, runtime, extraction, profile, runtimeFiles: manifest }
await writeFile(path.join(destination, '文件校验与启动记录.json'), JSON.stringify(result, null, 2))
await writeFile(path.join(root, 'docs/qa/0.5.20/package.json'), JSON.stringify(result, null, 2))
await writeFile(path.join(destination, 'SHA256.txt'), `${result.zipSha256}  ${path.basename(zipFile)}\n${result.exeSha256}  ${folderName}/windows.software.exe\n${result.asarSha256}  ${folderName}/resources/app.asar\n`)
console.log(JSON.stringify({ zip: zipFile, zipSha256: result.zipSha256, filesVerifiedAfterExtraction: manifest.length, runtime }))
