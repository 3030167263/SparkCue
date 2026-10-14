import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { copyFile, mkdir, mkdtemp, readFile, writeFile, rename } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { waitForCondition } from './lib/wait-for-condition.mjs'

const root = path.resolve(import.meta.dirname, '..'), dir = path.join(root, 'work/0.5.8/real')
const file = path.join(dir, 'assessment.json'), ledger = JSON.parse(await readFile(file, 'utf8'))
const mainHash = createHash('sha256').update(await readFile(path.join(root, 'out/main/index.js'))).digest('hex')
if (!ledger.finalChecksCompletedAt || ledger.finalCheckBuildHash !== mainHash) throw new Error('Final source assessment required before formal UI test')
if (ledger.attempts.some((a) => a.type === 'formal')) throw new Error('Formal cloud test already attempted; do not silently reset budget')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-natural-formal-'))
for (const name of ['provider-secrets.json', 'Local State']) await copyFile(path.join(ledger.profile, name), path.join(profile, name))
const state = JSON.parse(await readFile(path.join(ledger.profile, 'interview-state.json'), 'utf8'))
const workspace = JSON.parse(await readFile(path.join(ledger.profile, 'prompt-workspace.json'), 'utf8'))
const finalVersion = workspace.versions.find((v) => v.id === 'assessment-retuned-v1')
const snapshot = structuredClone(finalVersion.snapshot)
// Disable preparation ONLY in this isolated scenario: no uncounted Pro calls.
// This module is never sent to live answers; all live-answer modules remain identical.
snapshot.modules.find((m) => m.id === 'preparation-rules').enabled = false
workspace.schemes.push({ id: 'formal-natural', name: '正式界面验收（隔离）', source: 'user-custom', activeVersionId: 'formal-natural-v1', createdAt: 500, updatedAt: 500 })
workspace.versions.push({ ...finalVersion, id: 'formal-natural-v1', schemeId: 'formal-natural', schemeName: '正式界面验收（隔离）', snapshot })
workspace.currentSchemeId = 'formal-natural'
Object.assign(state.settings, { activeProviderId: 'deepseek', groundingLevel: 5, answerLength: 'standard' })
state.settings.asr.mode = 'demo'; state.settings.asr.localAutoStart = false
Object.assign(state.providers.find((p) => p.id === 'deepseek'), { model: 'deepseek-flash', temperature: .25, maxOutputTokens: 1536 })
state.sessions = []
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify(state))
await writeFile(path.join(profile, 'prompt-workspace.json'), JSON.stringify(workspace))
const report = { passed: false, realCloud: true, physicalAsr: false, profile, checks: [] }
let app, saveQueue = Promise.resolve()
const save = () => { const text = JSON.stringify(ledger, null, 2); const task = saveQueue.then(async () => { await writeFile(`${file}.tmp`, text); await rename(`${file}.tmp`, file) }); saveQueue = task.catch(() => {}); return task }
try {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root,
    env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 45000 })
  const page = await app.firstWindow(); await page.getByTestId('window-chrome').waitFor()
  await page.exposeFunction('__reserveFormal', async () => {
    if (ledger.attempts.length >= 400 || Date.now() - ledger.firstCallAt >= 7200000) throw new Error('Approved global cloud budget reached')
    const id = `formal-cloud-${ledger.attempts.filter((a) => a.type === 'formal').length + 1}`
    ledger.attempts.push({ id, type: 'formal', status: 'started', startedAt: Date.now() }); await save(); return id
  })
  // Observe response text only in the disposable test main process. Never return headers/keys.
  await app.evaluate(({ BrowserWindow }) => {
    const original = globalThis.fetch
    globalThis.__formalResponses = []
    globalThis.fetch = async (...args) => {
      if (!String(args[0]).startsWith('https://api.deepseek.com/')) return original(...args)
      const id = await BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('window.__reserveFormal()')
      const startedAt = Date.now()
      const response = await original(...args)
      const record = { id, startedAt, status: response.status }
      globalThis.__formalResponses.push(record)
      void response.clone().text().then((raw) => { record.raw = raw; record.endedAt = Date.now() }).catch(() => { record.error = 'Response observer failed' })
      return response
    }
  })
  await page.getByLabel('主简历编号').fill('CV-PRODUCT')
  await page.getByLabel('JD 编号').fill('JD-PRODUCT')
  await page.getByRole('button', { name: '识别并校验资料', exact: true }).click()
  await page.getByText('资料已准备就绪', { exact: true }).waitFor()
  await page.getByRole('button', { name: '开始面试', exact: true }).click()
  await page.getByRole('button', { name: /暂停转写/ }).click()
  const question = '客服工作台改版时，你具体怎么确定需求优先级？'
  await page.getByPlaceholder('输入测试问题…').fill(question)
  await page.getByRole('button', { name: /恢复转写/ }).click()
  await page.getByPlaceholder('输入测试问题…').press('Enter')
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some((a) => a.question === '客服工作台改版时，你具体怎么确定需求优先级？' && a.answer?.trim())), { timeoutMs: 90000 })
  const saved = await page.evaluate(() => window.interviewApi.state.load())
  const answer = saved.sessions[0].answers.findLast((a) => a.question === question)
  if (!answer.promptTrace?.tokenUsage || !answer.speechSupport) throw new Error('Real formal trace/support not saved')
  if (/SPARKCUE_SUPPORT|"citations"|\[资料\d+\]/u.test(answer.answer)) throw new Error('Machine markup leaked into spoken prose')
  report.answer = answer
  report.checks.push('Actual UI manual turn → shared composer → real DeepSeek stream → saved answer and response usage')
  for (const size of [[1366, 768], [1920, 1080]]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), size)
    await page.waitForTimeout(150)
    if (!await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)) throw new Error('Horizontal overflow')
    await page.screenshot({ path: path.join(dir, `formal-${size.join('x')}.png`) })
  }
  await page.getByRole('button', { name: /结束面试/ }).click()
  await page.getByText('历史面试', { exact: true }).waitFor({ timeout: 10000 })
  await page.getByRole('tab', { name: /问答回合/ }).click()
  if (!await page.getByTestId('speech-support-card').count()) throw new Error('Review lost verification status')
  report.checks.push('Ends promptly and review retains speech/support/request trace')
  await page.screenshot({ path: path.join(dir, 'formal-review.png') })
  report.passed = true
} catch (error) { report.error = String(error); process.exitCode = 1 }
finally {
  if (app) {
    report.responses = await app.evaluate(() => globalThis.__formalResponses || []).catch(() => [])
    for (const response of report.responses) {
      const attempt = ledger.attempts.find((a) => a.id === response.id)
      if (attempt) Object.assign(attempt, { status: response.status === 200 ? 'completed' : 'failed', endedAt: response.endedAt || Date.now() })
    }
    await app.close().catch(() => {})
  }
  await save(); await mkdir(dir, { recursive: true }); await writeFile(path.join(dir, 'formal.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks, calls: ledger.attempts.length, formalCalls: report.responses?.length, error: report.error }, null, 2))
}
