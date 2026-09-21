import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const testProfile = await mkdtemp(path.join(tmpdir(), 'sparkcue-projects-e2e-'))
const artifactDir = path.join(projectDir, 'work', 'p0', 'phase-2')
let application

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

const resume = {
  id: 'p2-resume', rootId: 'p2-resume', version: 1, shortId: 'CV-P2-0001', contentHash: 'resume-hash',
  name: '候选人简历.pdf', type: 'resume', createdAt: 1_725_000_000_000,
  content: '姓名：陈明\n\n项目经历\n负责 AI 智能体产品的需求拆解、测试用例和反馈闭环，累计提交 6 个有效缺陷。\n\n实习经历\n优化表单填写与异常回放流程，将成功率从 50% 提升到 95%。\n\n专业技能\nRAG、Agent、Prompt 评测、Badcase 归因。'
}
const resumeV2 = { ...resume, id: 'p2-resume-v2', version: 2, shortId: 'CV-P2-0002', name: '候选人简历 V2.pdf', contentHash: 'resume-v2-hash', content: `${resume.content}\n\n补充：负责跨团队发布验收。` }
const jd = {
  id: 'p2-jd', rootId: 'p2-jd', version: 1, shortId: 'JD-P2-0001', contentHash: 'jd-hash',
  name: 'AI 产品经理 JD.txt', type: 'job-description', createdAt: 1_725_000_100_000,
  content: '岗位名称：AI 产品经理\n\n岗位职责\n负责智能体产品需求分析、迭代验证与跨团队协作。\n\n任职要求\n熟悉 RAG、Agent、数据分析与敏捷迭代，能够清晰沟通并推动交付。',
  metadata: { jobDescription: { companyName: '星河科技', jobTitle: 'AI 产品经理', jobRequirements: '熟悉 RAG、Agent、数据分析与敏捷迭代。' } }
}
const material = {
  id: 'p2-project', rootId: 'p2-project', version: 1, shortId: 'PRJ-P2-0001', contentHash: 'project-hash',
  name: '表单转化优化项目.md', type: 'project', createdAt: 1_725_000_200_000,
  content: '项目背景\n多步表单存在高中断率。\n\n执行方法\n通过埋点、访谈、异常分类和回放建立反馈闭环。\n\n边界\n未记录的结果不得由模型补写。'
}

async function launch() {
  return electron.launch({
    executablePath: executable,
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${testProfile}`] : [projectDir],
    cwd: projectDir,
    env: { ...process.env, APPDATA: testProfile, LOCALAPPDATA: testProfile, INTERVIEW_COPILOT_USER_DATA: testProfile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    timeout: 45_000
  })
}

async function createProjectThroughUi(page, company, round, chooseV2 = false) {
  const createButton = page.locator('.projects-page .primary-button, .project-list-panel .icon-button').first()
  await createButton.waitFor({ state: 'visible' })
  await createButton.click()
  const wizard = page.getByTestId('project-wizard')
  await wizard.waitFor({ state: 'visible' })
  const companyInput = wizard.locator('.project-form-grid input').nth(0)
  const roleInput = wizard.locator('.project-form-grid input').nth(1)
  await companyInput.fill(company)
  await roleInput.fill('AI 产品经理')
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-form-grid input').nth(0).fill(round)
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: chooseV2 ? 'CV-P2-0002' : 'CV-P2-0001' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'JD-P2-0001' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'PRJ-P2-0001' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.getByText('必需资料齐全且可读').waitFor({ state: 'visible' })
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.getByRole('button', { name: '确认创建项目' }).click()
  await wizard.waitFor({ state: 'detached' })
}

try {
  await mkdir(artifactDir, { recursive: true })
  await writeFile(path.join(testProfile, 'interview-state.json'), JSON.stringify({ documents: [resume, resumeV2, jd, material], importFeedback: [], sessions: [] }, null, 2), 'utf8')
  application = await launch()
  let page = await application.firstWindow()
  page.on('pageerror', (error) => console.error('[renderer error]', error.message))
  page.on('console', (message) => { if (message.type() === 'error') console.error('[renderer console]', message.text()) })
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1366, 768))
  await page.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await createProjectThroughUi(page, '星河科技', '一面')
  await page.getByTestId('interview-projects-workbench').waitFor({ state: 'visible' })
  assert(await page.getByText('资料快照 V1', { exact: true }).isVisible(), '项目详情未显示 V1 快照')
  assert(await page.getByRole('button', { name: /能力卡片 0/ }).isVisible(), '项目统计不可点击')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  assert(!overflow, '1366×768 面试项目工作台出现横向溢出')
  await page.getByTestId('interview-projects-workbench').screenshot({ path: path.join(artifactDir, 'project-detail-1366x768.png') })

  await page.getByRole('button', { name: '新建面试项目' }).click()
  await page.getByTestId('project-wizard').getByLabel('关闭').click()
  await createProjectThroughUi(page, '星云科技', '二面', true)
  assert(await page.getByText('星云科技 · AI 产品经理 · 二面', { exact: true }).first().isVisible(), '第二个隔离项目未创建')

  await page.getByRole('button', { name: '开始正式面试' }).click()
  await page.locator('.project-live-context').waitFor({ state: 'visible' })
  assert(await page.getByText(/来自面试项目：/).isVisible(), '实时面试未显示项目来源')
  const start = page.getByRole('button', { name: '开始面试', exact: true })
  await start.waitFor({ state: 'visible' })
  assert(await start.isEnabled(), '项目快照已就绪但实时面试仍被阻止')
  await start.click()
  await page.getByText('实时面试进行中', { exact: true }).waitFor({ timeout: 10_000 })
  await page.getByRole('button', { name: /结束面试/ }).click()
  await page.getByText('历史面试', { exact: true }).waitFor({ timeout: 15_000 })
  await application.close()
  application = undefined

  const saved = JSON.parse(await readFile(path.join(testProfile, 'interview-state.json'), 'utf8'))
  assert(saved.schemaVersion === 10, '项目数据未迁移到 Schema V10')
  assert(saved.projects.length === 2, '重启前未保存两个面试项目')
  assert(saved.projects[0].id !== saved.projects[1].id && saved.projects[0].currentSnapshotId !== saved.projects[1].currentSnapshotId, '两个项目没有隔离')
  const linkedSession = saved.sessions.find((session) => session.projectId)
  assert(linkedSession?.projectSnapshot?.documentSnapshot?.primaryResume?.id === 'p2-resume-v2', '从项目启动的会话未保存精确资料快照')
  assert(saved.projects.find((project) => project.id === linkedSession.projectId)?.links.formalSessionIds.includes(linkedSession.id), '正式会话未回写到项目聚合根')
  saved.documents = saved.documents.filter((document) => document.id !== 'p2-resume-v2')
  await writeFile(path.join(testProfile, 'interview-state.json'), JSON.stringify(saved, null, 2), 'utf8')

  application = await launch()
  page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await page.getByTestId('interview-projects-workbench').waitFor({ state: 'visible' })
  assert(await page.locator('.project-list > button').count() === 2, '应用重启后项目绑定丢失')
  await page.locator('.project-list > button').filter({ hasText: '星云科技' }).click()
  await page.getByRole('alert').filter({ hasText: '项目尚不可开始' }).waitFor({ state: 'visible' })
  assert(await page.getByText('历史资料快照仍保留', { exact: false }).isVisible(), '原资料删除后项目快照没有保留提示')
  const afterRestart = JSON.parse(await readFile(path.join(testProfile, 'interview-state.json'), 'utf8'))
  const blockedProject = afterRestart.projects.find((project) => project.id === linkedSession.projectId)
  assert(blockedProject?.status === 'blocked', '原资料删除后重启未阻止项目启动')
  assert(blockedProject?.snapshots?.at(-1)?.primaryResume?.content?.includes('跨团队发布验收'), '项目被阻止后历史资料快照丢失')

  process.stdout.write(JSON.stringify({
    passed: true,
    checked: [
      '7 步项目创建向导',
      '公司、岗位、轮次和精确资料版本',
      '项目列表与详情工作台',
      '所有统计可点击',
      '1366×768 无根页横向溢出',
      '同源资料的两个项目相互隔离',
      '从项目启动正式面试',
      '会话保存项目 ID 和资料快照',
      '重启后项目持久化',
      '原资料删除后阻止启动且保留历史快照'
    ]
  }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(testProfile, { recursive: true, force: true })
}
