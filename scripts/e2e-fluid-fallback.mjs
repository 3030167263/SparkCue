import { _electron as electron } from 'playwright-core'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-fluid-fallback-'))
let application

try {
  application = await electron.launch({
    executablePath: executable,
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${profile}`] : [projectDir],
    cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile },
    timeout: 45_000
  })
  const page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
  const canvas = page.getByTestId('fluid-ink-backdrop')
  await canvas.waitFor()
  const originalInstance = await canvas.getAttribute('data-fluid-instance')
  if (await canvas.getAttribute('data-fluid-renderer') === 'webgl') {
    await canvas.dispatchEvent('webglcontextlost', { cancelable: true })
    await page.waitForFunction(() => document.querySelector('[data-testid="fluid-ink-backdrop"]')?.getAttribute('data-fluid-renderer') === 'canvas')
  }
  await page.waitForFunction(() => document.querySelector('[data-testid="fluid-ink-backdrop"]')?.getAttribute('data-fluid-reference') === 'purple-white-fluid-reference')
  const samples = []
  for (let index = 0; index < 5; index += 1) {
    await page.waitForTimeout(1_100)
    samples.push(await canvas.evaluate((element) => ({
      fps: Number(element.dataset.fluidFps),
      frameP95: Number(element.dataset.fluidFrameP95),
      renderCost: Number(element.dataset.fluidFrameTime),
      quality: element.dataset.fluidQuality,
      width: element.width,
      height: element.height,
      instance: element.dataset.fluidInstance
    })))
  }
  if (samples.some((sample) => sample.instance !== originalInstance)) throw new Error('Canvas 降级后背景实例不连续')
  if (samples.slice(-3).some((sample) => sample.fps < 58)) throw new Error(`Canvas 降级后未在连续三个统计窗口达到 58 FPS：${JSON.stringify(samples)}`)
  process.stdout.write(JSON.stringify({ passed: true, samples }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
