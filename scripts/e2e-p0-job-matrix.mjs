import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-job-matrix-e2e-'))
const artifactDir = path.join(projectDir, 'work', 'p0', 'phase-4')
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

async function openProjects(page) {
  await page.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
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
    importFeedback: [], sessions: []
  }, null, 2), 'utf8')

  application = await launch()
  let page = await application.firstWindow()
  page.on('pageerror', (error) => console.error('[renderer error]', error.message))
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1366, 768))
  await openProjects(page)
  await createProject(page)
  await page.locator('.project-section-tabs button').filter({ hasText: '能力卡片' }).click()
  const cards = page.getByTestId('capability-cards-workbench')
  await cards.getByRole('button', { name: '扫描并生成候选卡片' }).click()
  await cards.getByText(/个资料区块已完成本地定位校验/).waitFor({ timeout: 15_000 })
  await cards.getByRole('button', { name: '确认这张卡片' }).click()
  await cards.getByText('已保存用户确认内容', { exact: false }).waitFor()

  await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
  const matrix = page.getByTestId('job-capability-matrix')
  await matrix.getByRole('button', { name: '生成岗位匹配矩阵' }).click()
  await matrix.getByText(/明确要求 5 项、职责推断 4 项、通用框架 8 项/).waitFor()
  assert(await matrix.locator('.job-source.jd-explicit').count() >= 5, 'JD 五条明确要求未全部进入矩阵')
  await matrix.getByLabel('筛选岗位能力来源').selectOption('jd-inferred')
  assert(await matrix.locator('.job-matrix-list > button').count() === 4, 'JD 职责推断项数量或标签错误')
  assert(await matrix.locator('.job-source.jd-inferred').count() >= 4, '职责推断项没有全部标记“根据职责推断”')
  await matrix.getByLabel('筛选岗位能力来源').selectOption('general-framework')
  assert(await matrix.locator('.job-matrix-list > button').count() === 8, '通用能力框架不是固定八类')
  assert(await matrix.locator('.job-source.general-framework').count() >= 8, '通用能力没有独立来源标签')
  await matrix.getByLabel('筛选岗位能力来源').selectOption('jd-explicit')
  await matrix.locator('.job-matrix-list > button').first().click()
  await matrix.locator('.job-matrix-source-card > button').click()
  await page.getByRole('dialog', { name: /AI 读取内容/ }).waitFor({ timeout: 10_000 })
  assert((await page.getByLabel('搜索 AI 读取内容').inputValue()).length > 0, '岗位来源入口没有携带 JD 原句')
  await page.getByLabel('关闭资料预览').click()

  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
  await matrix.getByLabel('筛选岗位能力来源').selectOption('all')
  const linkedRow = matrix.locator('.job-matrix-list > button').filter({ hasText: /[1-9] 张关联卡片/ }).first()
  assert(await linkedRow.count() === 1, '矩阵没有生成可追溯的能力卡片关联')
  await linkedRow.click()
  await matrix.locator('.job-matrix-evidence-card button').first().click()
  await page.getByTestId('capability-cards-workbench').waitFor()
  assert(await page.locator('.capability-card-list > button.selected').count() === 1, '关联能力卡片入口没有进入对应详情')

  await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
  await matrix.getByLabel('筛选岗位能力来源').selectOption('all')
  const missingRow = matrix.locator('.job-matrix-list > button').filter({ hasText: /证据缺口|待确认|弱依据|中等依据/ }).first()
  await missingRow.click()
  const missingButton = matrix.locator('.job-missing-list button').first()
  if (await missingButton.count()) {
    await missingButton.click()
    await matrix.getByText('系统不会替你编造', { exact: false }).waitFor()
    assert(await matrix.getByRole('button', { name: '生成准备任务' }).count() === 1, '缺失字段没有准备任务入口')
  }
  assert(!(await matrix.textContent()).includes('匹配率'), '岗位矩阵仍显示不透明匹配百分比')
  await matrix.screenshot({ path: path.join(artifactDir, 'job-capability-matrix-1366x768.png') })
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  assert(!overflow, '岗位矩阵工作台产生根页面横向溢出')
  await application.close()
  application = undefined

  const saved = JSON.parse(await readFile(path.join(profile, 'interview-state.json'), 'utf8'))
  assert(saved.schemaVersion === 10, '岗位矩阵没有保存到 Schema V10')
  assert(saved.jobCapabilities.length === 17, '岗位矩阵没有完整持久化三层共 17 项能力')

  application = await launch()
  page = await application.firstWindow()
  await openProjects(page)
  await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
  await page.getByTestId('job-capability-matrix').getByText('共 17 项', { exact: false }).waitFor()
  await page.getByTestId('job-capability-matrix').screenshot({ path: path.join(artifactDir, 'job-capability-matrix-restart-1366x768.png') })

  process.stdout.write(JSON.stringify({ passed: true, checked: [
    'JD 明确要求 5/5', 'JD 职责推断独立标记', '固定八类通用框架', '来源原句精确跳转', '能力卡片关联跳转',
    '缺失字段可进入详情和任务入口', '不显示匹配百分比', 'Schema V10 重启持久化', '1366×768 无根页面横向溢出'
  ] }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
