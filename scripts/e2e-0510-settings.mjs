import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import http from 'node:http'

const root = path.resolve(import.meta.dirname, '..')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-0510-settings-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work', '0.5.10', 'settings')
await mkdir(artifacts, { recursive: true })
const requests = []
let httpStatus = 200
const server = http.createServer((req, res) => {
  requests.push({ method: req.method, url: req.url, authorized: Boolean(req.headers.authorization) })
  res.writeHead(httpStatus, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(httpStatus === 200 ? { data: [{ id: 'fixture-fast' }, { id: 'fixture-careful' }] } : { error: 'fixture unauthorized' }))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const endpoint = `http://127.0.0.1:${server.address().port}/v1/chat/completions`
let app
const failures = []
const checks = []
async function until(read, predicate, message, timeout = 15000) {
  const end = Date.now() + timeout
  while (Date.now() < end) { const value = await read(); if (predicate(value)) return value; await new Promise((resolve) => setTimeout(resolve, 100)) }
  throw new Error(message)
}
const configuration = (page) => page.evaluate(async () => {
  const workspace = await window.interviewApi.prompts.load()
  const id = workspace.configuration?.current[workspace.currentSchemeId]
  return { workspace, current: workspace.configuration?.revisions.find((item) => item.id === id) }
})
async function launch() {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [`--user-data-dir=${profile}`] : [root], cwd: root,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }, timeout: 45000 })
  const page = await app.firstWindow()
  page.on('pageerror', (error) => failures.push(error.message))
  await page.getByTestId('window-chrome').waitFor()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: 'AI 回答', exact: true }).click()
  await page.getByLabel('默认回答种类', { exact: true }).waitFor()
  return page
}
try {
  let page = await launch()
  const original = await configuration(page)
  await page.getByLabel('默认回答种类', { exact: true }).selectOption('brief')
  await until(() => configuration(page), (value) => value.current.snapshot.answerLength === 'brief', 'choice autosave failed')
  await page.getByLabel('默认回答档位', { exact: true }).selectOption('8')
  await until(() => configuration(page), (value) => value.current.snapshot.groundingLevel === 8, 'level autosave failed')
  assert.equal(await page.getByLabel('回答输出空间上限', { exact: true }).isEditable(), true)
  const beforeInvalid = (await configuration(page)).current.snapshot.model.maxOutputTokens
  await page.getByLabel('回答输出空间上限', { exact: true }).fill('')
  await page.waitForTimeout(700)
  assert.equal((await configuration(page)).current.snapshot.model.maxOutputTokens, beforeInvalid)
  assert.equal(await page.getByLabel('回答输出空间上限', { exact: true }).inputValue(), '')
  await page.getByLabel('回答输出空间上限', { exact: true }).fill('1200')
  await until(() => configuration(page), (value) => value.current.snapshot.model.maxOutputTokens === 1200, 'numeric save failed')
  checks.push('choice-immediate-text-debounced-and-invalid-input-retained')
  await page.getByRole('button', { name: '十档规则', exact: true }).click()
  await page.getByLabel('编辑回答档位', { exact: true }).selectOption('8')
  const editor = page.getByLabel('当前档位 Prompt', { exact: true })
  assert.equal(await editor.isEditable(), true)
  const text = await editor.inputValue()
  await editor.fill(`${text}\n本轮桌面验收：不修改历史原件。`)
  await until(() => configuration(page), (value) => value.current.snapshot.groundingPrompts[8].prompt.endsWith('不修改历史原件。'), 'Prompt autosave failed')
  const applied = await configuration(page)
  assert.deepEqual(applied.workspace.versions.slice(0, original.workspace.versions.length), original.workspace.versions)
  assert.equal(applied.workspace.schemes.find((item) => item.id === applied.workspace.currentSchemeId).draft, undefined)
  checks.push('editable-default-copy-immutable-original-and-no-publish-gate')
  await page.getByRole('button', { name: '预览与测试', exact: true }).click()
  await page.getByLabel('预览当前问题', { exact: true }).fill('预览不会联网。')
  assert.equal(await page.getByLabel('预览当前问题', { exact: true }).evaluate((element) => Boolean(document.getElementById(element.getAttribute('aria-describedby'))?.textContent?.trim())), true)
  const count = requests.length
  await page.getByRole('button', { name: '查看 AI 将收到的内容', exact: true }).click()
  await page.getByText('预览不会联网。', { exact: false }).last().waitFor()
  assert.equal(requests.length, count)
  checks.push('preview-with-visible-purpose-help-and-no-network')
  const sessionsBeforeTest = (await page.evaluate(() => window.interviewApi.state.load())).sessions
  await page.getByRole('button', { name: '实际模型测试（可能收费）', exact: true }).click()
  await page.getByLabel('Prompt 测试问题', { exact: true }).fill('请说明如何验证项目需求，本轮仅为演示测试。')
  await page.getByRole('button', { name: '生成测试回答', exact: true }).click()
  await page.getByText('测试回答已完成', { exact: true }).waitFor()
  assert.ok((await page.locator('.prompt-test-result pre').textContent()).length > 30)
  assert.deepEqual((await page.evaluate(() => window.interviewApi.state.load())).sessions, sessionsBeforeTest)
  assert.equal(requests.length, count)
  await page.getByRole('button', { name: '查看本次 AI 请求', exact: true }).click()
  assert.ok((await page.locator('.prompt-test-trace').textContent()).includes('本轮桌面验收'))
  checks.push('mock-prompt-test-shared-assembler-stream-trace-and-no-formal-session-pollution')
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height])
    await page.getByRole('button', { name: '常用设置', exact: true }).click()
    await page.screenshot({ path: path.join(artifacts, `ai-common-${width}.png`) })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    const geometry = await page.evaluate(() => {
      const content = document.querySelector('.prompt-flat-content').getBoundingClientRect()
      return { bottom: content.bottom, height: innerHeight, scrollRoots: [...document.querySelectorAll('.settings-ai-page, .prompt-settings-flat, .prompt-flat-workbench')].filter((element) => element.scrollHeight > element.clientHeight + 2 && ['auto', 'scroll'].includes(getComputedStyle(element).overflowY)).length }
    })
    assert.equal(geometry.scrollRoots, 0); assert.ok(geometry.bottom <= geometry.height + 1)
  }
  checks.push('1366-and-1920-flat-single-content-scroll')
  await page.getByRole('tab', { name: '模型连接', exact: true }).click()
  await page.getByLabel('配置的提供商', { exact: true }).selectOption('custom-openai')
  await page.getByText('高级连接设置（区域、自建网关）', { exact: true }).click()
  await page.getByLabel('API 地址', { exact: true }).fill(endpoint)
  await page.getByLabel('模型 API Key', { exact: true }).fill('fixture-local-key-not-cloud')
  await page.getByRole('button', { name: '保存并获取模型', exact: true }).click()
  await page.getByText('目录已获取；尚未验证每个模型的生成权限、余额或质量。', { exact: false }).first().waitFor()
  assert.ok(requests.length > 0); assert.ok(requests.every((request) => request.method === 'GET' && request.url === '/v1/models' && request.authorized))
  await page.getByRole('button', { name: '连接默认模型', exact: true }).click()
  await page.getByRole('option', { name: 'fixture-careful', exact: true }).click()
  httpStatus = 403
  await page.getByRole('button', { name: '连接默认模型刷新目录', exact: true }).click()
  await page.getByText(/目录认证失败（403）/).first().waitFor()
  assert.equal((await page.evaluate(() => window.interviewApi.state.load())).settings.activeProviderId, 'mock')
  await page.screenshot({ path: path.join(artifacts, 'models-fallback.png') })
  checks.push('save-key-fetch-catalog-and-unverified-history-on-auth-failure-without-mock-switch')
  await page.evaluate(async () => { const state = await window.interviewApi.state.load(); state.providers.find((item) => item.id === 'custom-openai').enabled = false; await window.interviewApi.state.save(state) })
  await page.reload(); await page.getByTestId('window-chrome').waitFor()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '模型连接', exact: true }).click()
  await page.getByLabel('配置的提供商', { exact: true }).selectOption('custom-openai')
  assert.equal(await page.getByRole('button', { name: '连接默认模型', exact: true }).isEnabled(), true)
  await page.getByRole('button', { name: '启用此厂商连接', exact: true }).click()
  await until(() => page.evaluate(() => window.interviewApi.state.load()), (state) => state.providers.find((item) => item.id === 'custom-openai').enabled, 'disabled provider has no recovery path')
  checks.push('previously-disabled-provider-remains-editable-and-can-be-enabled-without-mock-fallback')
  await app.close(); app = undefined
  page = await launch()
  assert.equal(await page.getByLabel('默认回答种类', { exact: true }).inputValue(), 'brief')
  assert.equal(await page.getByLabel('默认回答档位', { exact: true }).inputValue(), '8')
  assert.equal(await page.getByLabel('回答输出空间上限', { exact: true }).inputValue(), '1200')
  const raw = await readFile(path.join(profile, 'prompt-workspace.json'), 'utf8')
  assert.equal(raw.includes('fixture-local-key-not-cloud'), false)
  assert.deepEqual(failures, [])
  checks.push('restart-preserves-effective-settings-no-keys-in-versions')
  await page.getByRole('button', { name: '历史版本', exact: true }).click()
  const old = page.locator('.prompt-history-row').filter({ hasText: '旧版 V' }).first()
  await old.getByRole('button', { name: '恢复为新设置' }).click()
  const restored = await until(() => configuration(page), (value) => value.current.notes.includes('恢复历史设置'), 'history restoration did not save a new checkpoint')
  assert.deepEqual(restored.workspace.versions.slice(0, original.workspace.versions.length), original.workspace.versions)
  assert.ok(restored.workspace.configuration.revisions.some((row) => row.id === applied.current.id && row.snapshot.groundingPrompts[8].prompt.endsWith('不修改历史原件。')))
  checks.push('history-restore-creates-new-checkpoint-and-keeps-prior-revisions-and-originals')
  await writeFile(path.join(artifacts, 'result.json'), JSON.stringify({ ok: true, profile, checks, requests, rendererErrors: failures }, null, 2))
  console.log(JSON.stringify({ ok: true, checks, artifacts }))
} catch (error) {
  await writeFile(path.join(artifacts, 'failure.json'), JSON.stringify({ ok: false, profile, checks, message: String(error), rendererErrors: failures }, null, 2))
  if (app) await (await app.firstWindow()).screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {})
  throw error
} finally { if (app) await app.close().catch(() => {}); await new Promise((resolve) => server.close(resolve)) }
