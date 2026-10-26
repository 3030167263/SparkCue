import { _electron as electron } from 'playwright-core'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
const exec = promisify(execFile), root = path.resolve(import.meta.dirname, '..')
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.19/desktop-identity')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-0519-identity-')), destination = await mkdtemp(path.join(tmpdir(), 'sparkcue-0519-copy-'))
await mkdir(artifacts, { recursive: true })
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F12' }))
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { asr: { mode: 'demo', localAutoStart: false }, captureProtection: false }, documents: [{ id: 'identity-preserved', name: '保留资料', type: 'other', content: '这份合成资料必须在自定义副本启动后保持不变。', createdAt: 1 }], sessions: [] }))
const env = { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }
const report = { passed: false, checks: [], errors: [], profile, destination, paidCalls: 0 }
const executable = process.env.E2E_EXECUTABLE || path.join(root, 'dist/win-unpacked/windows.software.exe')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const machine = (bytes) => bytes.readUInt16LE(bytes.readUInt32LE(0x3c) + 4)
const launch = (exe) => electron.launch({ executablePath: exe, args: [], cwd: root, env, timeout: 60000 })
let app, page
try {
  assert.equal(machine(await readFile(executable)), 0x8664)
  app = await launch(executable); page = await app.firstWindow(); page.on('pageerror', (e) => report.errors.push(e.message))
  await page.getByTestId('window-chrome').waitFor()
  await page.locator('.sidebar nav').getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '实时控制', exact: true }).click()
  const settings = page.getByRole('region', { name: '桌面名称与图标', exact: true })
  await settings.getByLabel('自定义EXE文件名').fill('my-interview-tool.exe')
  await settings.getByLabel('任务管理器显示名称').fill('我的面试工具')
  const icon = path.join(root, 'build/sparkcue.ico')
  await app.evaluate(({ dialog }, input) => { dialog.showOpenDialog = async (options) => ({ canceled: false, filePaths: [options.title.includes('ICO') ? input.icon : input.destination] }) }, { icon, destination })
  await settings.getByRole('button', { name: '选择ICO图标', exact: true }).click()
  await settings.getByText(icon, { exact: false }).waitFor()
  await settings.getByRole('button', { name: '生成64位应用副本', exact: true }).click()
  await settings.getByRole('button', { name: '保存并重启到新副本', exact: true }).waitFor({ timeout: 120000 })
  const status = await page.evaluate(() => window.interviewApi.desktopIdentity.status())
  assert.equal(status.busy, false); assert.ok(status.createdExecutable); report.createdExecutable = status.createdExecutable
  const bytes = await readFile(status.createdExecutable); assert.equal(machine(bytes), 0x8664)
  const quoted = status.createdExecutable.replaceAll("'", "''")
  const { stdout } = await exec('pwsh', ['-NoProfile', '-Command', `[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); $v=(Get-Item -LiteralPath '${quoted}').VersionInfo; [pscustomobject]@{description=$v.FileDescription;product=$v.ProductName;internal=$v.InternalName;original=$v.OriginalFilename;company=$v.CompanyName}|ConvertTo-Json -Compress`], { windowsHide: true })
  const metadata = JSON.parse(stdout); assert.equal(metadata.description, '我的面试工具'); assert.equal(metadata.product, '我的面试工具'); assert.equal(metadata.original, 'my-interview-tool.exe'); assert.equal(metadata.company, 'Interview Copilot Contributors')
  report.metadata = metadata
  assert.equal(hash(await readFile(path.join(path.dirname(status.createdExecutable), 'resources/assets/windows-application.ico'))), hash(await readFile(icon)))
  assert.equal(hash(await readFile(path.join(root, 'dist/win-unpacked/resources/assets/windows-application.ico'))), hash(await readFile(path.join(root, 'build/windows-generic.ico'))))
  const verify = await import('./resource-manifest.cjs'); await verify.verifyResourceManifest(path.join(path.dirname(status.createdExecutable), 'resources'))
  report.checks.push('settings-editable-x64-copy-correct-pe-metadata-custom-icon-and-resource-manifest')
  await page.screenshot({ path: path.join(artifacts, 'settings-copy-ready.png') })
  const before = await page.evaluate(() => window.interviewApi.state.load())
  await app.close(); app = undefined
  app = await launch(status.createdExecutable); page = await app.firstWindow(); page.on('pageerror', (e) => report.errors.push(e.message))
  await page.getByTestId('window-chrome').waitFor()
  const runtime = await app.evaluate(({ app, BrowserWindow }) => ({ name: app.getName(), userData: app.getPath('userData'), exe: app.getPath('exe'), title: BrowserWindow.getAllWindows()[0].getTitle(), arch: process.arch }))
  assert.equal(runtime.name, '我的面试工具'); assert.equal(runtime.userData, profile); assert.equal(runtime.arch, 'x64'); assert.match(runtime.title, /SparkCue/)
  const after = await page.evaluate(() => window.interviewApi.state.load())
  assert.deepEqual(after.documents, before.documents)
  report.runtime = runtime; report.checks.push('custom-copy-starts-with-new-runtime-name-same-user-data-and-internal-sparkcue-brand')
  const privacy = await page.evaluate(() => window.interviewApi.windowPrivacy.status())
  assert.equal(privacy.shortcutRegistered, true)
  assert.ok(privacy.windows.every((window) => window.styleVerified))
  report.checks.push('privacy-shortcut-registration-and-native-tool-window-style-kept')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false)
  const duplicate = spawn(status.createdExecutable, [], { env, windowsHide: true })
  const exit = await Promise.race([new Promise((resolve, reject) => { duplicate.on('error', reject); duplicate.on('exit', resolve) }), new Promise((_resolve, reject) => setTimeout(() => reject(new Error('Second instance did not exit')), 15000))])
  assert.equal(exit, 0)
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1)
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), true)
  report.checks.push('close-keeps-process-and-second-exe-launch-reveals-same-instance')
  await page.screenshot({ path: path.join(artifacts, 'custom-copy-running.png') })
  assert.deepEqual(report.errors, []); report.passed = true
} catch (error) { report.error = error.stack; process.exitCode = 1; if (page) await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {}) }
finally { if (app) await app.close().catch(() => {}); await writeFile(path.join(artifacts, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2)) }
