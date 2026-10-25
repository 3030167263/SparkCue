import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const root = path.resolve(import.meta.dirname, '..')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-0510-visual-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.11/visual')
await mkdir(artifacts, { recursive: true })
let app, page
const checks = [], errors = [], geometry = []
async function inspect(name) {
  const metrics = await page.evaluate(() => ({ width: innerWidth, height: innerHeight,
    overflow: document.documentElement.scrollWidth > innerWidth + 1,
    readonly: [...document.querySelectorAll('input[readonly],textarea[readonly]')].filter((item) => item.getClientRects().length).length,
    stripes: [...document.querySelectorAll('.panel,.document-card,.history-turn-block,.choice-card,.project-snapshot-card article')].filter((item) => {
      const css = getComputedStyle(item)
      return item.getClientRects().length && parseFloat(css.borderLeftWidth) > parseFloat(css.borderRightWidth) + 1
    }).length
  }))
  geometry.push({ name, ...metrics }); assert.equal(metrics.overflow, false, `${name}: horizontal overflow`)
  assert.equal(metrics.readonly, 0, `${name}: readonly field disguises static information`)
  assert.equal(metrics.stripes, 0, `${name}: left stripe remains`)
  await page.screenshot({ path: path.join(artifacts, `${name}.png`), scale: 'css' })
}
try {
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({settings:{uiTheme:'clear'}}))
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [`--user-data-dir=${profile}`] : [root], cwd: root,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile }, timeout: 45000 })
  page = await app.firstWindow(); page.on('pageerror', (error) => errors.push(error.message))
  await page.getByTestId('window-chrome').waitFor()
  for (const [width, height, zoom] of [[1366, 768, 1], [1920, 1080, 1], [1920, 1080, 1.25]]) {
    await app.evaluate(({ BrowserWindow }, size) => { const window = BrowserWindow.getAllWindows()[0]; window.setFullScreen(false); window.setContentSize(size[0], size[1]); window.webContents.setZoomFactor(size[2]) }, [width, height, zoom])
    for (const name of ['实时面试', '面试准备', '资料库', '历史复盘', '个人中心']) {
      await page.locator('.sidebar nav button').filter({ hasText: name }).click()
      if (name === '个人中心') {
        for (const selector of ['.user-profile-panel', '.profile-notes', '.profile-version']) assert.ok(await page.locator(selector).first().evaluate((element) => parseFloat(getComputedStyle(element).borderRadius) >= 10), `${selector} missing radius`)
      }
      await inspect(`${name}-${width}-${zoom}`)
    }
    await page.locator('.sidebar nav button').filter({ hasText: '设置' }).click()
    for (const name of ['模型连接', 'AI 回答', '实时控制', '数据与隐私', '语音与设备']) {
      await page.getByRole('tab', { name, exact: true }).click()
      if (name === 'AI 回答') {
        for (const section of ['常用设置', 'AI 帮我写规则', '十档规则', '上下文与输出', '预览与测试', '历史版本']) {
          await page.getByRole('navigation', { name: 'AI 回答分区' }).getByRole('button', { name: section, exact: true }).click()
          if (section === '上下文与输出') assert.ok(await page.locator('.prompt-flat-module > .toggle-row').first().evaluate((element) => parseFloat(getComputedStyle(element).borderRadius) >= 8), 'flat module toggle missing radius')
          await inspect(`回答-${section}-${width}-${zoom}`)
        }
      } else await inspect(`设置-${name}-${width}-${zoom}`)
    }
  }
  checks.push('all-root-pages-and-six-response-sections-at-two-sizes-and-125-percent-no-overflow-readonly-or-card-stripe')
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.webContents.setZoomFactor(1); window.setFullScreen(true) })
  await page.locator('.app-shell.display-expanded').waitFor()
  await page.getByRole('tab', { name: 'AI 回答', exact: true }).click()
  await inspect('回答-全屏')
  checks.push('fullscreen-uses-same-components-and-layout')
  await page.getByRole('tab', { name: '语音与设备', exact: true }).click()
  await page.getByRole('button', { name: /本地 FunASR/ }).click()
  const card = page.locator('.funasr-runtime-card'); await card.waitFor()
  const radii = await card.evaluate((element) => ({ outer: getComputedStyle(element).borderRadius,
    inner: [...element.querySelectorAll('.runtime-status,.runtime-background-note,.toggle-row,.security-note')].map((item) => getComputedStyle(item).borderRadius) }))
  assert.ok(parseFloat(radii.outer) >= 10)
  assert.ok(radii.inner.every((value) => parseFloat(value) >= 8), `FunASR radius ${JSON.stringify(radii)}`)
  await inspect('FunASR-圆角-全屏')
  checks.push('local-funasr-radius-visible-without-preparing-installing-or-starting-engine')
  assert.deepEqual(errors, [])
  const result = { passed: true, profile, checks, geometry, radii, errors, scope: 'isolated offline UI only; no physical ASR or cloud quality test' }
  await writeFile(path.join(artifacts, 'result.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result))
} catch (error) { if (page) await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {}); throw error }
finally { if (app) await app.close().catch(() => {}) }

