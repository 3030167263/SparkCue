import { _electron as electron } from 'playwright-core'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-real-followups-'))
const sourceProfile = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR?.trim() || path.join(process.env.APPDATA || '', 'interview-copilot-mvp'))
const build = process.env.E2E_EXECUTABLE?.trim() ? 'win-unpacked' : 'source'
const evidenceFile = path.join(projectDir, 'work', 'p0', 'phase-10', `real-four-followups-${build}.json`)
let application

function assert(condition, message) { if (!condition) throw new Error(message) }
async function fixture(name) { return readFile(path.join(projectDir, 'docs', 'p0', 'fixtures', name), 'utf8') }
async function state(page) { return page.evaluate(() => window.interviewApi.state.load()) }
async function waitForEvaluation(page, turnId) {
  const deadline = Date.now() + 90_000
  let lastState = 'UNKNOWN'
  while (Date.now() < deadline) {
    const session = (await state(page)).simulationSessions[0]
    lastState = session?.state ?? 'MISSING'
    if (session?.state === 'ERROR') throw new Error(`真实评估失败：${session.error?.message ?? '未知错误'}`)
    if (session && session.state !== 'EVALUATING' && session.questionRuns.some((run) => run.modelCandidates.some((candidate) => candidate.answerTurnId === turnId))) return session
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`等待评估超时：${turnId}，最后状态 ${lastState}`)
}

const scenarios = [
  { trigger: 'role-unclear', answer: '我们一起做了客服智能体项目，先访谈一线客服，再推动灰度发布。因为高风险问答需要核验，我们选择人工兜底。自动解决率从50%提高到78%，复盘时也总结了不足。' },
  { trigger: 'action-abstract', answer: '我本人是客服智能体项目的产品负责人，对项目目标、方案和最终验收负责。团队后来采用了人工兜底方案，因为高风险问答不能直接自动处理。项目通过验收，自动解决率从50%提高到78%；复盘认为仍有优化空间。' },
  { trigger: 'result-missing', answer: '我本人担任客服智能体项目的产品负责人，负责需求定义、方案推进和最终验收。我逐一访谈了26名一线客服，把访谈记录按意图归类，整理出42个高频问题；然后制定验收表，分两批安排灰度上线，逐条核查误答并设置异常转人工流程。因为高风险问答需要核验，我比较了直接自动回复与人工兜底两种方案后选择后者，理由是先控制误答风险；复盘时我计划改进灰度退出条件。目前没有可核验的上线效果数据或明确反馈。' },
  { trigger: 'decision-missing', answer: '我本人担任客服智能体项目的产品负责人，负责需求定义、方案推进和最终验收。我逐一访谈了26名一线客服，把访谈记录按意图归类，整理出42个高频问题；随后制定验收表，分两批安排灰度上线，逐条核查误答并设置异常转人工流程。上线后自动解决率从50%提高到78%，平均处理时长下降32%，这些结果来自上线前后的客服报表。复盘时我认为应更早观察客服反馈。' }
]

try {
  await mkdir(path.dirname(evidenceFile), { recursive: true })
  for (const file of ['provider-secrets.json', 'Local State']) await copyFile(path.join(sourceProfile, file), path.join(profile, file))
  const source = JSON.parse(await readFile(path.join(sourceProfile, 'interview-state.json'), 'utf8'))
  const provider = source.providers.find((item) => item.id === 'deepseek')
  assert(provider, '缺少 DeepSeek 配置')
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({
    documents: [
      { id: 'resume-followup', rootId: 'resume-followup', version: 1, shortId: 'CV-P0', contentHash: 'resume-followup-hash', name: '验收简历.md', type: 'resume', content: await fixture('resume.md'), createdAt: 1_800_000_000_000 },
      { id: 'jd-followup', rootId: 'jd-followup', version: 1, shortId: 'JD-P0', contentHash: 'jd-followup-hash', name: 'AI 产品经理 JD.md', type: 'job-description', content: await fixture('job-description.md'), createdAt: 1_800_000_001_000, metadata: { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: await fixture('job-description.md') } } },
      { id: 'material-followup', rootId: 'material-followup', version: 1, shortId: 'MAT-P0', contentHash: 'material-followup-hash', name: '项目资料.md', type: 'project', content: await fixture('project-material.md'), createdAt: 1_800_000_002_000 }
    ], providers: [provider], settings: { ...source.settings, activeProviderId: 'deepseek', asr: { ...source.settings.asr, mode: 'demo' } }, importFeedback: [], sessions: []
  }), 'utf8')

  application = await electron.launch({
    executablePath: executable,
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${profile}`] : [projectDir],
    cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    timeout: 45_000
  })
  const page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  assert(await page.evaluate(() => window.interviewApi.secrets.has('deepseek')), '隔离目录中的 DeepSeek 密钥无法解密')
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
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
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.getByRole('button', { name: '确认创建项目' }).click()
  await wizard.waitFor({ state: 'detached' })

  await page.locator('.project-section-tabs button').filter({ hasText: '能力卡片' }).click()
  const cards = page.getByTestId('capability-cards-workbench')
  await cards.getByRole('button', { name: '扫描并生成候选卡片' }).click()
  await cards.getByText(/个资料区块已完成本地定位校验/).waitFor({ timeout: 60_000 })
  await cards.getByRole('button', { name: '确认这张卡片' }).click()
  await cards.getByText('已保存用户确认内容', { exact: false }).waitFor()
  await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
  await page.getByTestId('job-capability-matrix').getByRole('button', { name: '生成岗位匹配矩阵' }).click()
  await page.getByTestId('job-capability-matrix').getByText(/明确要求 5 项、职责推断 4 项、通用框架 8 项/).waitFor()
  await page.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()
  const setup = page.getByTestId('simulation-plan-setup')
  const selects = setup.locator('.simulation-field-pair select')
  await selects.nth(0).selectOption('professional')
  await selects.nth(1).selectOption('deep')
  await setup.getByRole('button', { name: '30 分钟' }).click()
  await setup.getByRole('button', { name: '生成并预览模拟计划' }).click()
  const preview = page.getByTestId('simulation-plan-preview')
  await preview.getByRole('button', { name: '确认并保存计划' }).click()
  const plan = (await state(page)).simulationPlans.at(-1)
  assert(plan?.questions.length >= 4, `真实追问需要至少 4 道计划题，实际 ${plan?.questions.length ?? 0}`)
  assert(plan.questions.slice(0, 4).every((question) => ['role-clarity', 'action-specificity', 'result-evidence', 'decision-reasoning'].every((id) => question.evaluationDimensions.some((dimension) => dimension.id === id))), '前四题没有全部包含角色、行动、结果和决策维度')
  await preview.getByRole('button', { name: '开始模拟' }).click()

  const observed = []
  for (let index = 0; index < scenarios.length; index += 1) {
    const runtime = page.getByTestId('simulation-runtime')
    await runtime.getByRole('heading', { name: '面试官提问' }).waitFor({ timeout: 15_000 })
    const before = (await state(page)).simulationSessions[0]
    assert(before.currentQuestionIndex === index, `当前题号错位：预期 ${index}，实际 ${before.currentQuestionIndex}`)
    await runtime.getByRole('button', { name: '开始回答' }).click()
    await runtime.locator('.simulation-runtime-answer-card textarea').fill(scenarios[index].answer)
    await runtime.getByRole('button', { name: '提交并判断覆盖' }).click()
    const turnId = await page.evaluate(async (questionIndex) => {
      const deadline = Date.now() + 10_000
      while (Date.now() < deadline) {
        const session = (await window.interviewApi.state.load()).simulationSessions[0]
        const turn = session.questionRuns[questionIndex].answerTurns.at(-1)
        if (turn) return turn.id
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      return ''
    }, index)
    assert(turnId, `第 ${index + 1} 题回答没有保存`)
    const session = await waitForEvaluation(page, turnId)
    const run = session.questionRuns[index]
    const candidate = run.modelCandidates.find((item) => item.answerTurnId === turnId)
    const decision = run.followUpDecisions.find((item) => item.candidateId === candidate?.id)
    const actual = decision?.trigger ?? 'none'
    const dimensionCoverage = run.evaluations.map((item) => ({ id: item.dimensionId, coverage: item.coverage, quoteValid: item.quoteValid }))
    observed.push({ question: index + 1, expected: scenarios[index].trigger, actual, providerId: candidate?.providerId, source: candidate?.source, dimensionCoverage, decisionReason: decision?.reason ?? '' })
    assert(candidate?.source === 'model' && candidate.providerId === 'deepseek', `第 ${index + 1} 题未使用真实 DeepSeek 评估`)
    assert(actual === scenarios[index].trigger, `第 ${index + 1} 题追问类型应为 ${scenarios[index].trigger}，实际 ${actual}；维度 ${JSON.stringify(dimensionCoverage)}`)
    assert(decision?.targetDimensionId && decision.reason && decision.prompt, `第 ${index + 1} 题追问缺少来源、原因或题目`)
    assert(run.evaluations.every((item) => item.coverage === 'missing' || item.quoteValid), `第 ${index + 1} 题存在没有原句依据的覆盖判断`)
    await runtime.locator('.simulation-runtime-question-card h3').filter({ hasText: decision.prompt }).waitFor({ timeout: 10_000 })
    await runtime.getByRole('button', { name: '跳过本题' }).click()
    await runtime.getByRole('button', { name: '进入下一题' }).waitFor({ timeout: 15_000 })
    if (index < scenarios.length - 1) await runtime.getByRole('button', { name: '进入下一题' }).click()
  }

  const result = { passed: true, provider: 'DeepSeek', build, observed, generatedAt: new Date().toISOString() }
  await writeFile(evidenceFile, JSON.stringify(result, null, 2), 'utf8')
  process.stdout.write(JSON.stringify(result, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
