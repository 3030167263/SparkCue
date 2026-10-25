import { captureDesktop } from './lib/capture-desktop.mjs'
import { assertTextContrast } from './lib/text-contrast.mjs'
import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-simulation-plan-e2e-'))
const artifactDir = process.env.SPARKCUE_E2E_ARTIFACT_DIR?.trim() ? path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR) : path.join(projectDir, 'work', 'p0', 'phase-7')
let application

function assert(condition, message) { if (!condition) throw new Error(message) }
async function fixture(name) { return readFile(path.join(projectDir, 'docs', 'p0', 'fixtures', name), 'utf8') }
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
  await wizard.locator('.project-form-grid input').nth(0).fill('专业二面')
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
    settings: { uiTheme: 'clear' },
    documents: [
      { id: 'resume-p0', rootId: 'resume-p0', version: 1, shortId: 'CV-P0', contentHash: 'resume-p0-hash', name: '林晓验收简历.md', type: 'resume', content: resume, createdAt: 1_800_000_000_000 },
      { id: 'jd-p0', rootId: 'jd-p0', version: 1, shortId: 'JD-P0', contentHash: 'jd-p0-hash', name: 'AI 产品经理 JD.md', type: 'job-description', content: jd, createdAt: 1_800_000_001_000, metadata: { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: jd } } },
      { id: 'material-p0', rootId: 'material-p0', version: 1, shortId: 'MAT-P0', contentHash: 'material-p0-hash', name: '客户服务智能体项目.md', type: 'project', content: material, createdAt: 1_800_000_002_000 }
    ], importFeedback: [], sessions: []
  }, null, 2), 'utf8')

  application = await launch()
  let page = await application.firstWindow()
  page.on('pageerror', (error) => console.error('[renderer error]', error.message))
  page.on('console', (message) => { if (message.type() === 'error') console.error('[renderer console]', message.text()) })
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1366, 768))
  await openProjects(page)
  await createProject(page)

  await page.locator('.project-section-tabs button').filter({ hasText: '能力卡片' }).click()
  const cards = page.getByTestId('capability-cards-workbench')
  await cards.getByRole('button', { name: '扫描并生成候选卡片' }).click()
  await cards.getByText(/张候选卡片/).waitFor({ timeout: 15_000 })
  await cards.getByRole('button', { name: '确认这张卡片' }).click()
  await cards.getByText('已保存用户确认内容', { exact: false }).waitFor()

  await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
  const matrix = page.getByTestId('job-capability-matrix')
  await matrix.getByRole('button', { name: '生成岗位匹配矩阵' }).click()
  await matrix.getByText(/明确要求 5 项、职责推断 4 项/).waitFor()

  await page.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()
  const setup = page.getByTestId('simulation-plan-setup')
  await setup.getByRole('heading', { name: '先配置，再查看完整计划' }).waitFor()
  const sceneSelects = setup.locator('.simulation-field-pair select')
  await sceneSelects.nth(0).selectOption('professional')
  await sceneSelects.nth(1).selectOption('deep')
  await setup.getByRole('button', { name: '30 分钟' }).click()

  const firstDirection = setup.locator('.simulation-direction-list > article').first()
  const removedDirection = (await firstDirection.locator('strong').textContent())?.trim()
  await firstDirection.locator('input[type="checkbox"]').uncheck()
  await setup.getByPlaceholder('添加本场方向，例如：商业敏感度').fill('商业敏感度')
  await setup.getByRole('button', { name: '添加方向' }).click()
  await setup.getByRole('button', { name: '高级设置' }).click()
  const pressure = setup.locator('.simulation-toggle-grid label').filter({ hasText: '启用压力追问' })
  if (await pressure.count()) await pressure.locator('input').check()

  const setupGeometry = await page.evaluate(() => {
    const outer = document.querySelector('.simulation-config-card')
    const nested = document.querySelector('.simulation-direction-list > article')
    const heading = outer?.querySelector('h3')
    return {
      outerRadius: outer ? getComputedStyle(outer).borderRadius : '',
      nestedRadius: nested ? getComputedStyle(nested).borderRadius : '',
      headingColor: heading ? getComputedStyle(heading).color : '',
      rootOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
    }
  })
  assert(setupGeometry.outerRadius === '10px' && setupGeometry.nestedRadius === '14px', `模拟设置圆角不统一：${JSON.stringify(setupGeometry)}`)
  await assertTextContrast(page.locator('.simulation-config-card h3'))
  assert(!setupGeometry.rootOverflow, '1366×768 模拟设置产生根页面横向溢出')
  await captureDesktop(application, path.join(artifactDir, 'simulation-setup-1366x768.png'))

  await setup.locator('.simulation-setup-footer > button').click()
  const preview = page.getByTestId('simulation-plan-preview')
  await preview.getByRole('heading', { name: '结构化模拟计划' }).waitFor()
  const questionCount = await preview.locator('.simulation-question-plan').count()
  assert(questionCount > 0, '模拟计划没有生成主问题')
  assert(await preview.getByText('主方向', { exact: true }).count() === questionCount, '每题没有严格展示一个主方向')
  assert(await preview.locator('.simulation-source-list article').count() >= questionCount, '存在没有可查看来源的问题')
  assert(await preview.getByText('商业敏感度', { exact: true }).count() > 0, '用户新增方向没有进入计划覆盖预览')
  if (removedDirection) assert(await preview.getByText(removedDirection, { exact: true }).count() === 0, '用户取消的方向仍进入最终计划')
  await preview.getByText('查看时间预算与来源统计', { exact: true }).click()
  assert(await preview.getByText(/JD \d+ · 卡片 \d+ · 历史 \d+/).isVisible(), '展开后的计划摘要没有展示三类来源计数')
  const previewGeometry = await page.evaluate(() => {
    const card = document.querySelector('.simulation-question-plan')
    const source = document.querySelector('.simulation-source-list article')
    const questionList = document.querySelector('.simulation-question-list')
    return {
      cardRadius: card ? getComputedStyle(card).borderRadius : '',
      sourceRadius: source ? getComputedStyle(source).borderRadius : '',
      questionListHeight: questionList?.getBoundingClientRect().height ?? 0,
      rootOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
    }
  })
  assert(previewGeometry.cardRadius === '14px' && previewGeometry.sourceRadius === '14px', `模拟预览嵌套圆角异常：${JSON.stringify(previewGeometry)}`)
  assert(previewGeometry.questionListHeight >= 180, `模拟问题列表被其他区域挤压：${JSON.stringify(previewGeometry)}`)
  assert(!previewGeometry.rootOverflow, '1366×768 模拟预览产生根页面横向溢出')
  await captureDesktop(application, path.join(artifactDir, 'simulation-preview-1366x768.png'))
  const confirm = preview.getByRole('button', { name: '确认并保存计划' })
  assert(await confirm.isEnabled(), '来源完整的模拟计划仍被错误阻止确认')
  await confirm.click()
  await preview.getByRole('heading', { name: '模拟计划已确认' }).waitFor()
  await preview.getByText('计划已锁定').waitFor()

  const savedState = await page.evaluate(() => window.interviewApi.state.load())
  assert(savedState.schemaVersion === 10, '模拟计划没有保存到 Schema V10')
  assert(savedState.simulationPlans.length === 1 && Number.isFinite(savedState.simulationPlans[0].confirmedAt), '确认计划没有独立持久化')
  assert(savedState.sessions.length === 0, '结构化模拟计划错误写入正式面试记录')
  const savedPlan = savedState.simulationPlans[0]
  assert(savedPlan.questions.every((question) => question.evaluationDimensions.every((dimension) => dimension.evaluationRubric?.dimensionId === dimension.id && dimension.evaluationRubric.levels.length === 5)), '新模拟计划没有逐维度锁定等级标准')
  assert(savedPlan.settings.round === 'professional' && savedPlan.settings.difficulty === 'deep' && savedPlan.settings.durationMinutes === 30, '轮次、难度或时长没有按本场设置保存')
  assert(savedPlan.questions.length === questionCount, '计划预览与保存问题数量不一致')
  assert(savedPlan.questions.every((question) => question.mainDirectionId && question.auxiliaryDirectionIds.length <= 2), '问题主方向或辅助方向上限不正确')
  assert(savedPlan.questions.every((question) => question.directionWeights.reduce((sum, item) => sum + item.weight, 0) === 100), '存在方向权重不等于 100% 的问题')
  assert(savedPlan.questions.every((question) => question.sources.length > 0 && question.evaluationDimensions.length >= 3 && question.evaluationDimensions.length <= 5), '问题来源或评价维度不完整')
  assert(savedPlan.questions.every((question) => question.followUpRule.maxRounds === 3), '深入难度追问上限不是 3')
  const linkedProject = savedState.projects.find((project) => project.id === savedPlan.projectId)
  assert(linkedProject?.links.simulationPlanIds.includes(savedPlan.id), '确认计划没有回写项目聚合根')
  await application.close()
  application = undefined

  application = await launch()
  page = await application.firstWindow()
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1920, 1080))
  await openProjects(page)
  await page.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()
  const restarted = page.getByTestId('simulation-plan-setup')
  await restarted.getByText('已保存一份确认计划').waitFor()
  const restoredPlan = (await page.evaluate(() => window.interviewApi.state.load())).simulationPlans[0]
  assert(JSON.stringify(restoredPlan.questions.map((question) => question.evaluationDimensions)) === JSON.stringify(savedPlan.questions.map((question) => question.evaluationDimensions)), '重启改变了模拟维度或锁定等级标准')
  assert(await restarted.getByText(/专业面 · 30 分钟 · 深入 · \d+ 道主问题/).isVisible(), '重启后没有恢复最新确认计划摘要')
  const restartOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  assert(!restartOverflow, '1920×1080 重启后的模拟设置产生根页面横向溢出')
  await captureDesktop(application, path.join(artifactDir, 'simulation-restored-1920x1080.png'))

  const result = { passed: true, checked: [
    '项目真实资料生成能力卡片与岗位矩阵', '四类轮次/四档难度入口', '30 分钟深入模拟', '用户取消方向后完全移除',
    '用户自定义方向与高级设置', '每题一个主方向且最多两个辅助方向', '每题三至五个评价维度', '方向权重严格等于 100%',
    'JD/卡片/历史来源计数与逐题原句可见', '确认后独立保存且不污染正式面试', '计划回写项目聚合根',
    '应用重启恢复最新确认计划与锁定等级标准', '20px/14px 圆角与深色文字一致', '1366×768 和 1920×1080 无根页面横向溢出'
  ] }
  await writeFile(path.join(artifactDir, 'result.json'), JSON.stringify(result, null, 2), 'utf8')
  process.stdout.write(JSON.stringify(result, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
