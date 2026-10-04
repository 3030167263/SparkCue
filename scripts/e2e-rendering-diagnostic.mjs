import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-render-diagnostic-'))
const result = { diagnosticOnly: true, changesProductDefaults: false, samples: [] }
let app
try {
  app = await electron.launch({ executablePath: require('electron'), args: [projectDir], cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile }, timeout: 60_000 })
  const page = await app.firstWindow()
  await page.getByTestId('window-chrome').waitFor()
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    window.setContentSize(1586, 992)
    window.focus()
  })
  for (const allowed of [true, false, true]) {
    await app.evaluate(({ BrowserWindow }, allowed) => BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(allowed), allowed)
    await page.waitForTimeout(1_000)
    const start = await page.evaluate(() => ({ at: performance.now(), frame: Number(document.querySelector('[data-testid="fluid-ink-backdrop"]').dataset.fluidFrame) }))
    await page.waitForTimeout(5_000)
    const end = await page.evaluate(() => {
      const element = document.querySelector('[data-testid="fluid-ink-backdrop"]')
      return { at: performance.now(), frame: Number(element.dataset.fluidFrame), reportedFps: Number(element.dataset.fluidFps), p95: Number(element.dataset.fluidFrameP95), visibility: document.visibilityState, focused: document.hasFocus() }
    })
    result.samples.push({ backgroundThrottling: allowed, measuredFps: (end.frame - start.frame) * 1000 / (end.at - start.at), ...end })
  }
  const dir = path.join(projectDir, 'work', 'p0', 'phase-10')
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, 'rendering-throttling-diagnostic.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result, null, 2))
} finally {
  if (app) await app.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
