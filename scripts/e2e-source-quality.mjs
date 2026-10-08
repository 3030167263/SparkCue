import { _electron as electron } from 'playwright-core'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-source-quality-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR?.trim() ? path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR) : path.join(root, 'work', 'quality-acceptance-20261007')
const synthetic = `sk-${'synthetic_only_'.repeat(3)}`
const executable = process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron')
const assert = (condition, message) => { if (!condition) throw new Error(message) }
let app
let page
const launch = async () => {
  app = await electron.launch({ executablePath: executable, args: process.env.E2E_EXECUTABLE ? [`--user-data-dir=${profile}`] : [root], cwd: root,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile }, timeout: 45000 })
  page = await app.firstWindow()
  page.on('dialog', (dialog) => dialog.accept())
  await page.getByTestId('window-chrome').waitFor()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1366, 768))
}
try {
  await mkdir(artifacts, { recursive: true })
  const documents = await Promise.all([['cv', 'resume', 'resume.md'], ['jd', 'job-description', 'job-description.md']].map(async ([id, type, file]) => ({ id, rootId: id, shortId: id.toUpperCase(), version: 1, name: file, type,
    content: `${await readFile(path.join(root, 'docs/p0/fixtures', file), 'utf8')}${type === 'job-description' ? `\n${synthetic}\n立即沟通\n` : ''}`, createdAt: 1800000000000,
    ...(type === 'job-description' ? { metadata: { jobDescription: { companyName: '合成公司', jobTitle: '产品经理', jobRequirements: '合成职责' } } } : {}) })))
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ documents, sessions: [], importFeedback: [] }))
  await launch()
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await page.getByRole('button', { name: '新建项目', exact: true }).click()
  const wizard = page.getByTestId('project-wizard')
  await wizard.locator('.project-form-grid input').nth(0).fill('合成公司')
  await wizard.locator('.project-form-grid input').nth(1).fill('产品经理')
  const next = () => wizard.getByRole('button', { name: '下一步' }).click()
  await next(); await wizard.locator('.project-form-grid input').first().fill('初试'); await next()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'resume.md' }).click(); await next()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'job-description.md' }).click(); await next(); await next(); await next()
  await wizard.getByRole('button', { name: '确认创建项目' }).click()
  await wizard.waitFor({ state: 'detached' })
  const nav = (name) => page.locator('.project-section-tabs button').filter({ hasText: name }).click()
  await nav('岗位匹配')
  const matrix = page.getByTestId('job-capability-matrix')
  const quality = page.getByTestId('source-quality-review')
  await quality.locator('summary').click()
  assert(!(await quality.innerText()).includes(synthetic), '排除说明泄露了合成凭据')
  await matrix.getByRole('button', { name: '生成岗位匹配矩阵' }).click()
  await matrix.locator('.job-matrix-list > button').first().waitFor()
  await page.screenshot({ path: path.join(artifacts, 'quality-review-1366.png') })
  const state = await page.evaluate(() => window.interviewApi.state.load())
  assert(state.documents.find((doc) => doc.id === 'jd').content.includes(synthetic), '原始资料被修改')
  assert(!JSON.stringify(state.jobCapabilities).includes(synthetic), '派生岗位要求包含凭据')
  const legacy = { ...state.jobCapabilities[0], id: 'synthetic-legacy-quality', name: synthetic }
  state.jobCapabilities.push(legacy)
  await page.evaluate((value) => window.interviewApi.state.save(value), state)
  await app.close(); app = undefined
  await launch()
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await page.locator('.project-list > button').first().click()
  await nav('岗位匹配')
  await page.getByTestId('source-quality-review').locator('summary').click()
  await page.getByRole('button', { name: '确认后重建本项目安全分析' }).click()
  await page.getByText('安全分析已重建并保存在本机。原文和历史记录保留。').waitFor()
  const after = await page.evaluate(() => window.interviewApi.state.load())
  assert(!after.jobCapabilities.some((row) => row.id === legacy.id), '旧污染项未处理')
  assert(after.projects[0].snapshots[0].jobDescription.content.includes(synthetic), '固定快照被修改')
  await page.screenshot({ path: path.join(artifacts, 'quality-rebuilt-1366.png') })
  await app.close(); app = undefined
  await launch()
  const restored = await page.evaluate(() => window.interviewApi.state.load())
  assert(!restored.jobCapabilities.some((row) => row.id === legacy.id), '重启后污染项复活')
  assert(restored.projects[0].snapshots[0].jobDescription.content.includes(synthetic), '重启后原文丢失')
  await writeFile(path.join(artifacts, 'checks.json'), JSON.stringify({ passed: true, originalPreserved: true, credentialMasked: true, derivedClean: true, legacyRebuildAfterConfirmation: true, restartVerified: true, scope: 'Isolated synthetic documents; no external model/keys or real ASR.' }, null, 2))
  console.log('Source-quality Electron checks passed; synthetic profile retained for inspection.')
} finally { if (app) await app.close() }
