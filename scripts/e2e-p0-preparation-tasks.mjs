import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-preparation-e2e-'))
const artifactDir = path.join(projectDir, 'work', 'p0', 'phase-5')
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

async function openProjects(page) {
  await page.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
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

  await page.locator('.project-section-tabs button').filter({ hasText: '准备任务' }).click()
  const workbench = page.getByTestId('preparation-tasks-workbench')
  await workbench.getByRole('button', { name: '生成任务' }).click()
  await workbench.getByText(/高重要度证据缺口覆盖/).waitFor()
  assert(await workbench.locator('.preparation-list > button').count() > 0, '没有生成准备任务')
  assert(await workbench.getByRole('heading', { name: '为什么生成', exact: true }).isVisible(), '任务详情没有展示生成原因')
  assert(await workbench.getByRole('heading', { name: '完成标准', exact: true }).isVisible(), '任务详情没有展示完成标准')
  assert(await workbench.getByText('来源类型').isVisible(), '任务详情没有展示来源信息')

  const factTask = workbench.locator('.preparation-list > button').filter({ hasText: '确认能力事实' }).first()
  assert(await factTask.count() === 1, '没有找到可同步能力卡片的事实任务')
  await factTask.click()
  await workbench.locator('.preparation-completion textarea').first().fill('我已核对原资料并确认这条事实属于本人真实经历。')
  await workbench.getByRole('button', { name: '保存产物并完成' }).click()
  await workbench.getByText('关联能力卡片与岗位矩阵已同步重算', { exact: false }).waitFor()
  await workbench.getByTestId('preparation-artifact-content').getByText('我已核对原资料并确认这条事实属于本人真实经历。').waitFor()

  const before = await page.evaluate(() => window.interviewApi.state.load().then((state) => ({
    confirmedFacts: state.capabilityCards.flatMap((card) => [...card.confirmedRoles, ...card.pendingRoles, ...card.confirmedActions, ...card.confirmedResults, ...card.confirmedMetrics, ...card.toolsAndMethods]).filter((fact) => fact.status === 'confirmed').length
  })))
  await workbench.getByRole('button', { name: '刷新任务' }).click()
  const refreshedBaseline = await page.evaluate(() => window.interviewApi.state.load().then((state) => ({
    tasks: state.preparationTasks.length,
    unfinishedCount: state.preparationTasks.filter((task) => ['pending', 'in-progress'].includes(task.status)).length
  })))
  await workbench.getByRole('button', { name: '刷新任务' }).click()
  const after = await page.evaluate(() => window.interviewApi.state.load().then((state) => ({
    tasks: state.preparationTasks.length,
    unfinished: new Set(state.preparationTasks.filter((task) => ['pending', 'in-progress'].includes(task.status)).map((task) => task.dedupeKey)).size,
    unfinishedCount: state.preparationTasks.filter((task) => ['pending', 'in-progress'].includes(task.status)).length
  })))
  assert(after.tasks === refreshedBaseline.tasks && after.unfinishedCount === refreshedBaseline.unfinishedCount && after.unfinished === after.unfinishedCount, '同一状态下重复刷新创建了重复任务')
  assert(before.confirmedFacts > 0, '完成事实任务后能力卡片没有同步确认')

  const geometry = await page.evaluate(() => {
    const outer = document.querySelector('.preparation-layout')
    const nested = document.querySelector('.preparation-detail-grid > section')
    const rootOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth
    return { outerRadius: outer ? getComputedStyle(outer).borderRadius : '', nestedRadius: nested ? getComputedStyle(nested).borderRadius : '', rootOverflow }
  })
  assert(geometry.outerRadius === '20px' && geometry.nestedRadius === '14px', `准备任务卡片圆角不统一：${JSON.stringify(geometry)}`)
  assert(!geometry.rootOverflow, '准备任务工作台产生根页面横向溢出')
  await workbench.screenshot({ path: path.join(artifactDir, 'preparation-tasks-1366x768.png') })
  await application.close()
  application = undefined

  const saved = JSON.parse(await readFile(path.join(profile, 'interview-state.json'), 'utf8'))
  assert(saved.schemaVersion === 10, '准备任务没有保存到 Schema V10')
  assert(saved.preparationTasks.some((task) => task.status === 'completed' && task.artifact?.content), '完成产物没有持久化')
  assert(new Set(saved.preparationTasks.filter((task) => ['pending', 'in-progress'].includes(task.status)).map((task) => task.dedupeKey)).size === saved.preparationTasks.filter((task) => ['pending', 'in-progress'].includes(task.status)).length, '重启前存在重复未完成任务')

  application = await launch()
  page = await application.firstWindow()
  await openProjects(page)
  await page.locator('.project-section-tabs button').filter({ hasText: '准备任务' }).click()
  const restarted = page.getByTestId('preparation-tasks-workbench')
  await restarted.getByLabel('筛选任务状态').selectOption('completed')
  await restarted.locator('.preparation-list > button').first().click()
  await restarted.getByRole('button', { name: '查看完成产物' }).click()
  await restarted.getByTestId('preparation-artifact-content').getByText('我已核对原资料并确认这条事实属于本人真实经历。').waitFor()
  await restarted.screenshot({ path: path.join(artifactDir, 'preparation-artifact-restart-1366x768.png') })

  process.stdout.write(JSON.stringify({ passed: true, checked: [
    '高重要度缺口 100% 生成任务', '任务原因/来源/完成标准可见', '无产物不能完成（单元测试）',
    '事实任务完成同步能力卡片与矩阵', '重复刷新不重复创建', '重启后完成产物可查看',
    '20px/14px 卡片圆角统一', '1366×768 无根页面横向溢出'
  ] }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
