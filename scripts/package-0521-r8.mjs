// Package only the locally verified, frozen R8 application. No model calls.
import JSZip from 'jszip'
import unzipper from 'unzipper'
import { createReadStream, createWriteStream } from 'node:fs'
import { readFile, writeFile, mkdir, readdir, mkdtemp, access } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(import.meta.dirname, '..')
const source = path.join(root, 'dist/r8-candidate/win-unpacked')
const qa = path.join(root, 'docs/qa/0.5.21/r8')
const report = JSON.parse(await readFile(path.join(qa, 'acceptance.json'), 'utf8'))
assert.equal(report.desktop.passed, true)
assert.equal(report.accepted, false)
assert.equal(report.realAcceptance, 'not-run')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
assert.equal(hash(await readFile(path.join(source, 'resources/app.asar'))), report.actualAsarSha256)
assert.equal(hash(await readFile(path.join(source, 'windows.software.exe'))), report.exeSha256)
const destination = path.resolve(root, '../../outputs/0.5.21-任务接线与自然承接-候选版-r8-20261031')
await mkdir(destination, { recursive: true })
const folderName = 'SparkCue-0.5.21-r8-x64'
const zipFile = path.join(destination, 'SparkCue-Windows-x64-0.5.21-r8-候选版.zip')
try { await access(zipFile); throw new Error('R8 ZIP已存在；保留原件，不覆盖。') } catch (error) { if (error.code !== 'ENOENT') throw error }
const archive = new JSZip(), manifest = []
async function add(directory, relative = '') {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = path.posix.join(relative, entry.name), file = path.join(directory, entry.name)
    if (entry.isDirectory()) await add(file, name)
    else if (entry.isFile()) {
      assert.ok(!/provider-secrets|interview-state|Local State|\.env$/iu.test(name))
      const bytes = await readFile(file)
      manifest.push({ path: name, bytes: bytes.length, sha256: hash(bytes) })
      archive.file(`${folderName}/${name}`, createReadStream(file))
    }
  }
}
await add(source)
const documents = [
  ['docs/0.5.21-r8-usage.md', '使用说明.md'],
  ['docs/0.5.21-r8-verification.md', '本地验收与剩余问题.md'],
  ['docs/0.5.21-r8-local-progress.md', '源码修复与Review.md'],
  ['docs/qa/0.5.21/r8/acceptance.json', '本地验收记录.json'],
  ['docs/0.5.21-r7-real-result-and-next-actions.md', 'R7真实验收与耗时.md']
]
const delivered = []
for (const [file, name] of documents) {
  const bytes = await readFile(path.join(root, file))
  delivered.push({ name, sha256: hash(bytes) })
  archive.file(`${folderName}/${name}`, bytes)
  await writeFile(path.join(destination, name), bytes)
}
archive.file(`${folderName}/文件清单.json`, JSON.stringify({ application: manifest, documents: delivered }, null, 2))
await pipeline(archive.generateNodeStream({ streamFiles: true, compression: 'DEFLATE', compressionOptions: { level: 6 } }), createWriteStream(zipFile, { flags: 'wx' }))
const extracted = await mkdtemp(path.join(tmpdir(), 'sparkcue-r8-zip-'))
const zip = await unzipper.Open.file(zipFile)
assert.ok(zip.files.every(entry => !entry.path.split(/[\\/]/u).includes('..') && !path.isAbsolute(entry.path)))
await zip.extract({ path: extracted })
const application = path.join(extracted, folderName)
for (const item of manifest) assert.equal(hash(await readFile(path.join(application, item.path))), item.sha256)
for (const item of delivered) assert.equal(hash(await readFile(path.join(application, item.name))), item.sha256)
const executable = path.join(application, 'windows.software.exe'), bytes = await readFile(executable)
assert.equal(bytes.readUInt16LE(bytes.readUInt32LE(0x3c) + 4), 0x8664)
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-r8-zip-profile-'))
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F24' }))
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { captureProtection: false, asr: { mode: 'mock', localAutoStart: false } } }))
const app = await electron.launch({ executablePath: executable, args: [], cwd: application,
  env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile, SPARKCUE_EVALUATION_LEDGER: '', SPARKCUE_0519_QA_LEDGER: '', SPARKCUE_0520_QA_LEDGER: '' }, timeout: 60000 })
let runtime
try {
  const page = await app.firstWindow()
  await page.getByTestId('window-chrome').waitFor()
  runtime = await app.evaluate(({ app, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]; win.show()
    return { version: app.getVersion(), arch: process.arch, visible: win.isVisible(), title: win.getTitle() }
  })
  assert.equal(runtime.version, '0.5.21'); assert.equal(runtime.arch, 'x64'); assert.equal(runtime.visible, true); assert.match(runtime.title, /SparkCue/u)
  const screenshot = await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    await win.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
    return (await win.webContents.capturePage()).toDataURL()
  })
  await writeFile(path.join(qa, 'portable-startup.png'), Buffer.from(screenshot.split(',')[1], 'base64'))
} finally { await app.close() }
const result = { candidate: 'R8', accepted: false, zip: zipFile, zipSha256: hash(await readFile(zipFile)), exeSha256: hash(bytes), asarSha256: report.actualAsarSha256, runtime, verifiedFiles: manifest.length, verifiedDocuments: delivered, paidCalls: 0 }
await writeFile(path.join(qa, 'package.json'), JSON.stringify(result, null, 2))
await writeFile(path.join(destination, '文件校验与启动记录.json'), JSON.stringify(result, null, 2))
await writeFile(path.join(destination, 'SHA256.txt'), `${result.zipSha256}  ${path.basename(zipFile)}\n${result.exeSha256}  ${folderName}/windows.software.exe\n${result.asarSha256}  ${folderName}/resources/app.asar\n`)
console.log(JSON.stringify(result, null, 2))
