import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const root = path.resolve(import.meta.dirname, '..')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-entry-settings-'))
const artifacts = path.join(root, 'work', 'entry-group', 'settings')
await mkdir(artifacts, { recursive: true })
const executablePath = process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron')
let app
const failures = []
async function launch() {
  app = await electron.launch({ executablePath, args: process.env.E2E_EXECUTABLE ? [`--user-data-dir=${profile}`] : [root], cwd: root,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }, timeout: 45000 })
  const page = await app.firstWindow()
  page.on('pageerror', (e) => failures.push(e.message))
  await page.getByTestId('window-chrome').waitFor()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: 'AI 回答', exact: true }).click()
  return page
}
try {
  let page = await launch()
  const original = await page.evaluate(() => window.interviewApi.prompts.load())
  await page.getByLabel('常用回答种类').selectOption('brief')
  await page.getByLabel('常用默认资料约束').selectOption('8')
  await page.getByLabel('常用补充要求').fill('先说结论，再用一句话说明理由。')
  await page.getByRole('button', { name: '保存并应用', exact: true }).click()
  await page.getByText(/已保存并应用：/).waitFor()
  const saved = await page.evaluate(() => window.interviewApi.prompts.load())
  const scheme = saved.schemes.find((s) => s.id === saved.currentSchemeId)
  assert.equal(scheme.source, 'user-custom')
  assert.equal(scheme.draft, undefined)
  const version = saved.versions.find((v) => v.id === scheme.activeVersionId)
  assert.equal(version.snapshot.groundingLevel, 8)
  assert.equal(version.snapshot.answerLength, 'brief')
  assert.deepEqual(saved.versions.filter((v) => v.schemeId === original.currentSchemeId), original.versions.filter((v) => v.schemeId === original.currentSchemeId))
  await page.getByRole('button', { name: '保存并应用', exact: true }).click()
  assert.equal((await page.evaluate(() => window.interviewApi.prompts.load())).versions.length, saved.versions.length)
  await page.getByLabel('常用回答提供商').selectOption('deepseek')
  await page.getByRole('button', { name: '保存并应用', exact: true }).click()
  await page.getByText(/DeepSeek 尚未配置 API Key/).waitFor()
  assert.equal((await page.evaluate(() => window.interviewApi.prompts.load())).versions.length, saved.versions.length)
  assert.equal(await page.getByLabel('常用回答提供商').inputValue(), 'deepseek')
  await page.getByLabel('常用回答提供商').selectOption('mock')
  await page.getByLabel('常用补充要求').fill('草稿不应在界面切换时丢失。')
  await page.getByRole('button', { name: '高级模式', exact: true }).click()
  await page.getByRole('button', { name: '普通模式', exact: true }).click()
  await page.getByRole('button', { name: '继续编辑现有草稿' }).click()
  assert.equal(await page.getByLabel('常用补充要求').inputValue(), '草稿不应在界面切换时丢失。')
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height])
    await page.screenshot({ path: path.join(artifacts, `settings-${width}.png`) })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  }
  await app.close(); app = undefined
  page = await launch()
  assert.equal(await page.getByLabel('常用补充要求').inputValue(), '草稿不应在界面切换时丢失。')
  assert.equal(await page.getByLabel('常用回答种类').isDisabled(), true)
  await page.getByRole('button', { name: '继续编辑现有草稿' }).click()
  await page.getByRole('button', { name: '保存并应用', exact: true }).click()
  await page.getByText(/已保存并应用：/).waitFor()
  const state = JSON.parse(await readFile(path.join(profile, 'interview-state.json'), 'utf8'))
  assert.equal(state.settings.groundingLevel, 8)
  assert.equal(state.settings.answerLength, 'brief')
  assert.deepEqual(failures, [])
  await writeFile(path.join(artifacts, 'result.json'), JSON.stringify({ ok: true, profile, checks: ['editable-default-copy', 'immutable-versions', 'idempotent-save', 'failed-activation-retains-edits', 'mode-switch-keeps-draft', 'restart-keeps-draft', '1366-1920-no-horizontal-overflow'], rendererErrors: failures }, null, 2))
  console.log('Entry settings E2E passed:', artifacts)
} finally { if (app) await app.close() }
