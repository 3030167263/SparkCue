import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { waitForCondition } from './lib/wait-for-condition.mjs'

const root = path.resolve(import.meta.dirname, '..')
const executable = process.env.E2E_EXECUTABLE?.trim() || createRequire(import.meta.url)('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-capture-'))
const artifacts = path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/capture-protection'))
await mkdir(artifacts, { recursive: true })
const report = { passed: false, profile, executable, windows: [], captures: [], checks: [], tencentMeetingValidated: false }
let application, page
const assert = (value, message) => { if (!value) throw new Error(message) }
const launch = async () => {
  application = await electron.launch({ executablePath: executable, args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root,
    env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 45000 })
  page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor()
  await page.waitForFunction(() => Boolean(window.interviewApi?.captureProtection))
  await page.evaluate(() => { window.__captureChanges = []; document.addEventListener('change', (event) => { if (event.target.getAttribute?.('aria-label') === '窗口防捕捉') window.__captureChanges.push({ checked: event.target.checked, at: performance.now() }) }) })
}
const status = () => page.evaluate(() => window.interviewApi.captureProtection.status())
async function settled(enabled) {
  await waitForCondition(() => page.evaluate(async (enabled) => {
    const control = document.querySelector('input[aria-label="窗口防捕捉"]')
    return control && !control.disabled && control.checked === enabled && (await window.interviewApi.captureProtection.status()).enabled === enabled
  }, enabled), { timeoutMs: 15000, message: 'Capture UI and durable native setting did not settle' })
}
async function saveEnabled(enabled) {
  // Exercise the public UI and its store together. Writing IPC state behind the
  // renderer's back can be overwritten by a legitimate pending UI save.
  const control = page.getByRole('checkbox', { name: '窗口防捕捉', exact: true })
  if (!(await control.count())) {
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('tab', { name: '实时控制', exact: true }).click()
  }
  await control.scrollIntoViewIfNeeded()
  await control.setChecked(enabled)
  await settled(enabled)
  return status()
}
async function marker() {
  return application.evaluate(async ({ BrowserWindow }) => {
    const window = new BrowserWindow({ width: 400, height: 300, x: 120, y: 120, frame: false, show: false, alwaysOnTop: true, backgroundColor: '#fe00bc' })
    await window.loadURL('data:text/html,<html><body style="margin:0;background:%23fe00bc;height:100vh"></body></html>')
    window.show(); window.focus()
    const bytes = window.getNativeWindowHandle()
    return { id: window.id, handle: `0x${bytes.readBigUInt64LE().toString(16)}` }
  })
}
async function capture(window, label) {
  await page.waitForTimeout(650) // wait for DWM composition, not a claim about zero-delay protection
  const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts/capture-desktop-check.ps1'), '-WindowHandle', window.handle, '-OutputPath', path.join(artifacts, `${label}.png`)], { windowsHide: true, timeout: 15000 })
  const result = { label, ...JSON.parse(stdout.trim()) }; report.captures.push(result); return result
}
try {
  await launch()
  const initial = await status(); report.windows.push(initial)
  assert(initial.enabled && initial.verified && initial.windows.every((window) => window.actualAffinity === 17), `Native initial state not verified: ${JSON.stringify(initial)}`)
  report.checks.push('default on; real Set/GetWindowDisplayAffinity succeeds')
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '实时控制', exact: true }).click()
  const control = page.getByRole('checkbox', { name: '窗口防捕捉', exact: true })
  await control.scrollIntoViewIfNeeded()
  assert(await control.isChecked(), 'UI initial state incorrect')
  await control.uncheck(); await settled(false)
  assert((await status()).verified, 'UI disable readback failed')
  await control.check(); await settled(true)
  assert((await status()).verified, 'UI enable readback failed')
  await control.focus(); await page.keyboard.press('Space')
  await settled(false)
  await control.focus(); await page.keyboard.press('Space')
  await settled(true)
  report.afterKeyboard = await status()
  assert(report.afterKeyboard.enabled, 'Keyboard sequence did not leave protection enabled')
  report.uiChangesBeforeCaptures = await page.evaluate(() => window.__captureChanges)
  // The compact shortcut is deliberately scoped to the live interview page.
  await page.getByRole('button', { name: '实时面试', exact: true }).click()
  await page.keyboard.press('Control+Shift+M'); await page.locator('.app-shell.compact').waitFor()
  const compactStatus = await status()
  assert(compactStatus.verified && compactStatus.enabled, 'compact keyboard transition lost protection')
  await page.keyboard.press('Control+Shift+M'); await page.locator('.app-shell.compact').waitFor({ state: 'detached' })
  const restoredStatus = await status()
  assert(restoredStatus.verified && restoredStatus.enabled, 'restoring compact keyboard transition lost protection')
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '实时控制', exact: true }).click()
  await control.scrollIntoViewIfNeeded()
  assert(await control.isChecked() && (await status()).enabled, 'returning to settings unexpectedly changed protection')
  await page.screenshot({ path: path.join(artifacts, 'settings-ui.png') })
  report.checks.push('real pointer clicks, keyboard Space toggling, Ctrl+Shift+M and setting persistence')
  const testWindow = await marker(); report.windows.push(await status())
  const off = await saveEnabled(false); assert(off.verified, 'off state failed')
  const visible = await capture(testWindow, 'disabled-desktop')
  assert(visible.querySucceeded && visible.affinity === 0 && visible.markerPixels > 9000, `Unprotected baseline not visible: ${JSON.stringify(visible)}`)
  await saveEnabled(true)
  const excluded = await capture(testWindow, 'enabled-desktop')
  assert(excluded.querySucceeded && excluded.affinity === 17 && excluded.markerPixels < 50, `Window not excluded from desktop capture: ${JSON.stringify(excluded)}`)
  const ownSurface = await application.evaluate(async ({ BrowserWindow }, id) => (await BrowserWindow.fromId(id).webContents.capturePage()).toPNG().toString('base64'), testWindow.id)
  await writeFile(path.join(artifacts, 'local-window-surface.png'), Buffer.from(ownSurface, 'base64'))
  report.checks.push('independent top-level window; external desktop capture off/on; local content still renders')
  // X/close deliberately means background now. Destroy only this synthetic
  // marker to verify actual HWND teardown rather than the new close behavior.
  await application.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id).destroy(), testWindow.id)
  assert(!(await status()).windows.some((window) => window.windowId === testWindow.id), 'closed HWND retained')
  const recreated = await marker()
  const recreatedStatus = await status()
  assert(recreatedStatus.windows.some((window) => window.windowId === recreated.id && window.actualAffinity === 17), 'recreated top-level not protected')
  await application.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id).destroy(), recreated.id)
  report.checks.push('closed-window cleanup and automatically protected newly created HWND')
  const mainProcessId = await application.evaluate(() => process.pid)
  report.mainProcessId = mainProcessId
  for (const enabled of [true, false]) {
    await saveEnabled(enabled)
    for (const kind of ['open', 'save', 'unowned-open']) {
      const title = `SparkCue capture verification ${kind}`
      await application.evaluate(({ dialog, BrowserWindow }, { profile, title, kind }) => {
        // Native modal creation must run outside the debugger evaluation stack.
        globalThis.__captureDialog = new Promise((resolve, reject) => setTimeout(() => {
          const owner = BrowserWindow.getAllWindows()[0]
          const options = { title, defaultPath: profile, properties: ['openFile'] }
          const operation = kind === 'unowned-open' ? dialog.showOpenDialog(options)
            : kind === 'open' ? dialog.showOpenDialog(owner, options)
            : dialog.showSaveDialog(owner, { title, defaultPath: `${profile}/capture-test.txt` })
          operation.then(resolve, reject)
        }, 0))
      }, { profile, title, kind })
      // A native modal can defer debugger/renderer IPC. Read the real HWND from an
      // independent process instead of treating a deferred IPC as a product hang.
      const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts/check-capture-dialog.ps1'), '-TargetProcessId', String(mainProcessId), '-ExpectedTitle', title, '-ExpectedAffinity', enabled ? '17' : '0'], { windowsHide: true, timeout: 25000 })
      const nativeDialog = JSON.parse(stdout.trim())
      ;(report.nativeDialogs ??= []).push({ enabled, kind, ...nativeDialog })
      const result = await application.evaluate(async () => { const result = await globalThis.__captureDialog; delete globalThis.__captureDialog; return result })
      assert(result.canceled, 'Native probe must cancel without file access')
      assert(nativeDialog.querySucceeded && nativeDialog.affinity === (enabled ? 17 : 0), `Native ${kind} dialog readback failed: ${JSON.stringify(nativeDialog)}`)
    }
  }
  await saveEnabled(true)
  assert((await status()).verified, 'native dialog teardown lost protection')
  report.checks.push('real owned open/save and unowned import dialogs: on/off verified externally; cancelled without file access')
  for (const action of ['maximize', 'unmaximize', 'minimize', 'restore']) {
    await application.evaluate(({ BrowserWindow }, action) => BrowserWindow.getAllWindows()[0][action](), action)
    await page.waitForTimeout(120)
    assert((await status()).verified, `${action} lost protection`)
  }
  await application.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.setFullScreen(true) })
  await page.waitForTimeout(200); assert((await status()).verified, 'fullscreen lost protection')
  await application.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.setFullScreen(false); window.setSize(1150,750); window.setPosition(80,80) })
  assert((await status()).verified, 'resize/move lost protection')
  report.checks.push('normal, maximize, minimize/restore, fullscreen, resize and move')
  await saveEnabled(false); await application.close(); application = undefined
  await launch(); const restartedOff = await status(); assert(!restartedOff.enabled && restartedOff.verified, 'off setting did not survive restart')
  await saveEnabled(true); await application.close(); application = undefined
  await launch(); const restartedOn = await status(); assert(restartedOn.enabled && restartedOn.verified, 'on setting did not survive restart')
  report.checks.push('both saved values restored on process restart, before window display')
  const saved = JSON.parse(await readFile(path.join(profile, 'interview-state.json'), 'utf8'))
  assert(saved.settings.captureProtection === true, 'saved value missing')
  report.passed = true
} catch (error) { report.error = String(error); process.exitCode = 1 }
finally {
  report.uiChanges = await page?.evaluate(() => window.__captureChanges).catch(() => [])
  if (application) await application.close().catch(() => undefined)
  await writeFile(path.join(artifacts, 'capture-check.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
}
