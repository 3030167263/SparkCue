import { _electron as electron } from 'playwright-core'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'

const root = path.resolve(import.meta.dirname, '..')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-capture-render-'))
const executable = path.resolve(process.env.E2E_EXECUTABLE || path.join(root, 'dist/win-unpacked/SparkCue.exe'))
const directory = path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/capture-protection/render-diagnostic'))
const report = { diagnosticOnly: true, executable, samples: [] }
let application
try {
  application = await electron.launch({ executablePath: executable, args: [], cwd: root, env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile } })
  const page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor()
  await page.waitForTimeout(1500)
  const backdrop = page.getByTestId('fluid-ink-backdrop')
  if (await backdrop.getAttribute('data-fluid-renderer') === 'webgl') await backdrop.dispatchEvent('webglcontextlost', { cancelable: true })
  for (const action of ['initial', 'occluded', 'restore-foreground', 'disable-background-throttling']) {
    if (action === 'occluded') await application.evaluate(async ({ BrowserWindow }) => {
      const bounds = BrowserWindow.getAllWindows()[0].getBounds()
      globalThis.__renderCover = new BrowserWindow({ ...bounds, frame: false, alwaysOnTop: true })
      await globalThis.__renderCover.loadURL('data:text/html,<h1>Isolated rendering diagnostic</h1>')
      globalThis.__renderCover.focus()
    })
    else if (action !== 'initial') await application.evaluate(({ BrowserWindow }, action) => {
      globalThis.__renderCover?.close(); delete globalThis.__renderCover
      const window = BrowserWindow.getAllWindows()[0]
      window.show(); window.focus()
      if (action === 'disable-background-throttling') window.webContents.setBackgroundThrottling(false)
    }, action)
    await page.waitForTimeout(action === 'occluded' ? 5000 : 2500)
    const sample = await page.evaluate(() => {
      const element = document.querySelector('[data-testid="fluid-ink-backdrop"]')
      return { visible: !document.hidden, focused: document.hasFocus(), fps: Number(element.dataset.fluidFps), p95: Number(element.dataset.fluidFrameP95), renderer: element.dataset.fluidRenderer, frame: element.dataset.fluidFrame, quality: element.dataset.fluidQuality }
    })
    const native = await application.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]
      return { focused: window.isFocused(), visible: window.isVisible(), minimized: window.isMinimized(), throttling: window.webContents.getBackgroundThrottling() }
    })
    report.samples.push({ action, ...sample, native, capture: await page.evaluate(() => window.interviewApi.captureProtection.status()) })
  }
} catch (error) { report.error = String(error); process.exitCode = 1 }
finally {
  if (application) await application.close().catch(() => {})
  await mkdir(directory, { recursive: true })
  await writeFile(path.join(directory, 'render-diagnostic.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
}
