import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-capabilities-e2e-'))
const artifactDir = path.join(projectDir, 'work', 'p0', 'phase-3')
let application

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function fixture(name) {
  return readFile(path.join(projectDir, 'docs', 'p0', 'fixtures', name), 'utf8')
}

async function launch() {
  return electron.launch({
    executablePath: executable,
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${profile}`] : [projectDir],
    cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    timeout: 45_000
  })
}

async function createProject(page) {
  await page.locator('.projects-page .primary-button, .project-list-panel .icon-button').first().click()
  const wizard = page.getByTestId('project-wizard')
  await wizard.locator('.project-form-grid input').nth(0).fill('星云智研')
  await wizard.locator('.project-form-grid input').nth(1).fill('AI 产品经理')
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-form-grid input').nth(0).fill('一面')
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'CV-P0' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'JD-P0' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'MAT-P0' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.getByText('必需资料齐全且可读').waitFor()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.getByRole('button', { name: '确认创建项目' }).click()
  await wizard.waitFor({ state: 'detached' })
}

try {
  await mkdir(artifactDir, { recursive: true })
  const resume = await fixture('resume.md')
  const jd = await fixture('job-description.md')
  const material = await fixture('project-material.md')
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({
    documents: [
      { id: 'resume-p0', rootId: 'resume-p0', version: 1, shortId: 'CV-P0', contentHash: 'resume-p0-hash', name: '林晓验收简历.md', type: 'resume', content: resume, createdAt: 1_800_000_000_000 },
      { id: 'jd-p0', rootId: 'jd-p0', version: 1, shortId: 'JD-P0', contentHash: 'jd-p0-hash', name: 'AI 产品经理 JD.md', type: 'job-description', content: jd, createdAt: 1_800_000_001_000, metadata: { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: jd } } },
      { id: 'material-p0', rootId: 'material-p0', version: 1, shortId: 'MAT-P0', contentHash: 'material-p0-hash', name: '客户服务智能体项目.md', type: 'project', content: material, createdAt: 1_800_000_002_000 }
    ],
    importFeedback: [],
    sessions: []
  }, null, 2), 'utf8')

  application = await launch()
  let page = await application.firstWindow()
  page.on('pageerror', (error) => console.error('[renderer error]', error.message))
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1366, 768))
  await page.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await createProject(page)
  await page.locator('.project-section-tabs button').filter({ hasText: '能力卡片' }).click()
  const workbench = page.getByTestId('capability-cards-workbench')
  await workbench.getByRole('button', { name: '扫描并生成候选卡片' }).click()
  await workbench.getByText(/个资料区块已完成本地定位校验/).waitFor({ timeout: 15_000 })
  const cards = workbench.locator('.capability-card-list > button')
  assert(await cards.count() >= 4, '固定资料没有生成预期能力卡片')
  await workbench.getByRole('button', { name: '确认这张卡片' }).click()
  await workbench.getByText('已保存用户确认内容', { exact: false }).waitFor()
  await cards.nth(1).click()
  await workbench.getByRole('button', { name: '拒绝' }).click()
  await workbench.getByText('重启或重新扫描都不会自动恢复', { exact: false }).waitFor()
  await cards.first().click()
  await workbench.locator('.capability-fact button').first().click()
  await page.getByRole('dialog', { name: /AI 读取内容/ }).waitFor({ timeout: 10_000 })
  assert(await page.getByLabel('搜索 AI 读取内容').inputValue() !== '', '来源入口没有携带精确原句')
  await page.getByRole('dialog', { name: /AI 读取内容/ }).screenshot({ path: path.join(artifactDir, 'source-anchor-1366x768.png') })
  await page.getByLabel('关闭资料预览').click()
  await application.close()
  application = undefined

  const saved = JSON.parse(await readFile(path.join(profile, 'interview-state.json'), 'utf8'))
  assert(saved.schemaVersion === 10, '能力卡片没有保存到 Schema V10')
  assert(saved.capabilityCards.some((card) => card.status === 'confirmed' || card.status === 'partial'), '用户确认状态未持久化')
  assert(saved.capabilityCards.some((card) => card.status === 'rejected'), '用户拒绝状态未持久化')

  application = await launch()
  page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await page.locator('.project-section-tabs button').filter({ hasText: '能力卡片' }).click()
  await page.getByTestId('capability-cards-workbench').screenshot({ path: path.join(artifactDir, 'capability-workbench-restart-1366x768.png') })
  assert(await page.getByTestId('capability-cards-workbench').getByText('已拒绝', { exact: true }).count() >= 1, '重启后拒绝状态丢失')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  assert(!overflow, '能力卡片工作台产生根页面横向溢出')

  process.stdout.write(JSON.stringify({ passed: true, checked: [
    '固定资料区块生成能力卡片', '用户确认与编辑入口', '拒绝状态重启保留', '来源原句精确跳转', 'Schema V10 持久化', '1366×768 无根页面横向溢出'
  ] }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
