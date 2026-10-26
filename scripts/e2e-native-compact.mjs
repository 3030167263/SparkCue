import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const projectDir = path.resolve(import.meta.dirname, '..')
const executable = process.env.E2E_EXECUTABLE?.trim() || createRequire(import.meta.url)('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-native-compact-'))
const reportDir = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(projectDir, 'work', 'p0', 'phase-10')
const result = { passed: false, build: process.env.E2E_EXECUTABLE ? 'win-unpacked' : 'source', checks: [], events: [] }
let application
function assert(value, message) { if (!value) throw new Error(message) }
async function nativeState() {
  return application.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    return { bounds: window.getBounds(), maximized: window.isMaximized(), fullScreen: window.isFullScreen() }
  })
}
try {
  application = await electron.launch({ executablePath: executable, args: process.env.E2E_EXECUTABLE ? [`--user-data-dir=${profile}`] : [projectDir], cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile }, timeout: 45_000 })
  const page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor()
  await page.getByRole('button', { name: '极简面板', exact: true }).waitFor()
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1366, 768))
  await page.waitForFunction(() => Math.abs(innerWidth - 1366 / Math.min(1366/1280,768/800)) <= 3 && Math.abs(innerHeight - 800) <= 3)
  async function checkCompact(label) {
    await page.evaluate(() => window.interviewApi.media.setCompactMode(true))
    const state = await nativeState()
    result.events.push({ label, ...state })
    // Windows may round an outer DIP coordinate by one pixel at fractional DPI.
    // The existing smoke test independently enforces the renderer viewport limit.
    assert(!state.maximized && !state.fullScreen && state.bounds.width <= 561 && state.bounds.height <= 641, `${label}: native window did not become compact`)
  }
  const normal = await nativeState()
  result.events.push({ label: 'original window', ...normal })
  await page.getByRole('button', { name: '极简面板', exact: true }).click()
  await page.locator('.app-shell.compact').waitFor()
  await checkCompact('UI enter, then repeated IPC')
  await page.getByRole('button', { name: '完整面板', exact: true }).click()
  await page.locator('.app-shell.compact').waitFor({ state: 'detached' })
  // Await the public IPC rather than assuming the renderer class proves native completion.
  await page.evaluate(() => window.interviewApi.media.setCompactMode(false))
  const restored = await nativeState()
  result.events.push({ label: 'restore after duplicate entry', ...restored })
  assert(['x', 'y', 'width', 'height'].every((key) => Math.abs(restored.bounds[key] - normal.bounds[key]) <= 1), 'Repeated entry overwrote the original expanded bounds')
  result.checks.push('UI/IPC compact size and idempotent restoration')
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize())
  await page.locator('.app-shell.window-maximized').waitFor()
  await checkCompact('from maximized')
  await page.evaluate(() => window.interviewApi.media.setCompactMode(false))
  assert((await nativeState()).maximized, 'Original maximized state was not restored')
  result.checks.push('maximized enter and restore')
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize())
  await page.locator('.app-shell.window-maximized').waitFor({ state: 'detached' })
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(true))
  await page.locator('.app-shell.display-expanded').waitFor()
  await checkCompact('from fullscreen')
  await page.evaluate(() => window.interviewApi.media.setCompactMode(false))
  assert((await nativeState()).fullScreen, 'Original fullscreen state was not restored')
  result.checks.push('fullscreen enter and restore')
  result.passed = true
} catch (error) {
  result.error = error instanceof Error ? error.message : String(error)
  process.exitCode = 1
} finally {
  await mkdir(reportDir, { recursive: true })
  await writeFile(path.join(reportDir, `native-compact-${result.build}.json`), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result, null, 2))
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
