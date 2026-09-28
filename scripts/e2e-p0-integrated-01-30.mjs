import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const fixtures = path.join(projectDir, 'docs', 'p0', 'fixtures')
const evidenceDir = path.join(projectDir, 'work', 'p0', 'final')
const executable = process.env.E2E_EXECUTABLE?.trim() || createRequire(import.meta.url)('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-integrated-01-30-'))
const upgradeMode = process.argv.includes('--upgrade') || process.env.SPARKCUE_INTEGRATED_PROFILE_KIND === 'upgrade'
const recordFile = path.join(evidenceDir, upgradeMode ? 'integrated-upgrade-01-30.json' : 'integrated-01-30.json')
const record = { generatedAt: new Date().toISOString(), profileKind: upgradeMode ? 'legacy-upgrade-isolated' : 'fresh-isolated', scenarioComplete: false, steps: [] }
let application
let page

function assert(condition, message) { if (!condition) throw new Error(message) }
async function answerSimulation(text) {
  const runtime = page.getByTestId('simulation-runtime')
  await runtime.getByRole('button', { name: '开始回答' }).click()
  await runtime.locator('.simulation-runtime-answer-card textarea').fill(text)
  await runtime.getByRole('button', { name: '提交并判断覆盖' }).click()
}
async function waitForSavedFormalAnswer(question, timeoutMs = 30_000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const state = await page.evaluate(() => window.interviewApi.state.load())
    if (state.sessions[0]?.answers.some((answer) => answer.question === question && answer.promptTrace?.providerRequest?.body)) return state.sessions[0]
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error('完整回答及 Prompt Trace 在等待时限内未写入本地记录')
}
async function step(number, name, action) {
  const started = Date.now()
  try {
    const detail = await action()
    const status = detail?.status === 'PARTIAL' ? 'PARTIAL' : 'VERIFIED'
    record.steps.push({ id: `E2E-${String(number).padStart(3, '0')}`, name, status, durationMs: Date.now() - started, ...(detail ? { detail } : {}) })
  } catch (error) {
    record.steps.push({ id: `E2E-${String(number).padStart(3, '0')}`, name, status: 'FAILED', durationMs: Date.now() - started, diagnostic: error instanceof Error ? error.message : String(error) })
    throw error
  } finally {
    await writeFile(recordFile, JSON.stringify(record, null, 2), 'utf8')
  }
}

try {
  await mkdir(evidenceDir, { recursive: true })
  if (upgradeMode) {
    await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({
      schemaVersion: 2,
      settings: { activeProviderId: 'mock', asr: { mode: 'demo', localAutoStart: false } },
      providers: [],
      documents: [{ id: 'legacy-resume-01', rootId: 'legacy-resume-01', version: 1, shortId: 'CV-LEGACY', contentHash: 'legacy-synthetic-hash', name: '旧版合成简历.md', type: 'resume', createdAt: 1_700_000_000_000, content: '个人概况\n旧版合成资料，仅用于验证升级后不丢失。' }],
      importFeedback: [],
      sessions: []
    }), 'utf8')
  }
  await step(1, '启动 SparkCue', async () => {
    application = await electron.launch({
      executablePath: executable,
      args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${profile}`] : [projectDir],
      cwd: projectDir,
      env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
      timeout: 45_000
    })
    page = await application.firstWindow()
    await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
    if (upgradeMode) {
      const upgraded = await page.evaluate(() => window.interviewApi.state.load())
      assert(upgraded.schemaVersion === 10 && upgraded.documents.some((item) => item.id === 'legacy-resume-01'), '旧版合成资料升级后未保留')
      return { sourceSchemaVersion: 2, targetSchemaVersion: upgraded.schemaVersion, legacyDocumentPreserved: true }
    }
  })

  await step(2, '通过 UI 导入简历、JD 和项目资料', async () => {
    const paths = ['resume.md', 'job-description.md', 'project-material.md', 'project-tools-only.md'].map((name) => path.join(fixtures, name))
    await application.evaluate(({ dialog }, filePaths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths })
    }, paths)
    await page.locator('.sidebar nav button').filter({ hasText: '资料库' }).click()
    await page.getByRole('button', { name: '导入资料' }).click()
    await page.getByText(/成功导入 4 份资料/).waitFor({ timeout: 30_000 })
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const types = state.documents.map((item) => item.type)
    assert(types.includes('resume') && types.includes('job-description') && types.includes('project'), `导入分类不完整：${types.join(',')}`)
    return { documentTypes: types }
  })

  await step(3, '创建面试项目并绑定导入资料', async () => {
    await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
    await page.locator('.projects-page .primary-button, .project-list-panel .icon-button').first().click()
    const wizard = page.getByTestId('project-wizard')
    await wizard.locator('.project-form-grid input').nth(0).fill('星云智研')
    await wizard.locator('.project-form-grid input').nth(1).fill('AI 产品经理')
    await wizard.getByRole('button', { name: '下一步' }).click()
    await wizard.locator('.project-form-grid input').nth(0).fill('一面')
    await wizard.getByRole('button', { name: '下一步' }).click()
    await wizard.locator('.project-document-choice label').filter({ hasText: 'resume.md' }).click()
    await wizard.getByRole('button', { name: '下一步' }).click()
    await wizard.locator('.project-document-choice label').filter({ hasText: 'job-description.md' }).click()
    await wizard.getByRole('button', { name: '下一步' }).click()
    await wizard.locator('.project-document-choice label').filter({ hasText: 'project-material.md' }).click()
    await wizard.locator('.project-document-choice label').filter({ hasText: 'project-tools-only.md' }).click()
    await wizard.getByRole('button', { name: '下一步' }).click()
    await wizard.getByText('必需资料齐全且可读').waitFor()
    await wizard.getByRole('button', { name: '下一步' }).click()
    await wizard.getByRole('button', { name: '确认创建项目' }).click()
    await wizard.waitFor({ state: 'detached' })
    const state = await page.evaluate(() => window.interviewApi.state.load())
    assert(state.projects.length === 1 && state.projects[0].snapshots?.length === 1, '项目或固定资料快照没有保存')
    return { projectId: state.projects[0].id }
  })

  await step(4, '生成能力卡片候选项', async () => {
    await page.locator('.project-section-tabs button').filter({ hasText: '能力卡片' }).click()
    const cards = page.getByTestId('capability-cards-workbench')
    await cards.getByRole('button', { name: '扫描并生成候选卡片' }).click()
    await cards.getByText(/个资料区块已完成本地定位校验/).waitFor({ timeout: 30_000 })
    assert(await cards.locator('.capability-card-list > button').count() >= 4, '能力卡片候选少于固定样例预期')
  })

  await step(5, '确认、待确认和拒绝候选卡片', async () => {
    const cards = page.getByTestId('capability-cards-workbench')
    await cards.getByRole('button', { name: '确认这张卡片' }).click()
    await cards.getByText('已保存用户确认内容', { exact: false }).waitFor()
    await cards.locator('.capability-card-list > button').nth(1).click()
    await cards.getByRole('button', { name: '拒绝' }).click()
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const statuses = new Set(state.capabilityCards.map((item) => item.status))
    assert(statuses.has('rejected') && (statuses.has('confirmed') || statuses.has('partial')) && statuses.has('pending'), `三种候选状态不齐：${[...statuses]}`)
    return { statuses: [...statuses] }
  })

  await step(6, '生成岗位能力矩阵', async () => {
    await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
    const matrix = page.getByTestId('job-capability-matrix')
    await matrix.getByRole('button', { name: '生成岗位匹配矩阵' }).click()
    await matrix.getByText(/明确要求 5 项、职责推断 4 项、通用框架 8 项/).waitFor()
    const state = await page.evaluate(() => window.interviewApi.state.load())
    assert(state.jobCapabilities.length === 17, '岗位矩阵不是 17 条')
  })

  await step(7, '验证三类岗位能力来源', async () => {
    const matrix = page.getByTestId('job-capability-matrix')
    for (const [source, expected] of [['jd-explicit', 5], ['jd-inferred', 4], ['general-framework', 8]]) {
      await matrix.getByLabel('筛选岗位能力来源').selectOption(source)
      assert(await matrix.locator('.job-matrix-list > button').count() === expected, `${source} 来源数量不正确`)
    }
  })

  await step(8, '验证五种匹配状态', async () => {
    const observed = new Set()
    const snapshots = []
    const capture = async (stage) => {
      const state = await page.evaluate(() => window.interviewApi.state.load())
      const strengths = [...new Set(state.jobCapabilities.map((item) => item.evidenceStrength))]
      strengths.forEach((item) => observed.add(item))
      snapshots.push({ stage, strengths })
    }
    await capture('完整卡片已确认、错误卡片已拒绝、其余待确认')
    await page.locator('.project-section-tabs button').filter({ hasText: '能力卡片' }).click()
    const cards = page.getByTestId('capability-cards-workbench')
    await cards.locator('.capability-card-list > button').filter({ hasText: 'RAG 工具速查' }).click()
    await cards.getByRole('button', { name: '确认这张卡片' }).click()
    await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
    await capture('仅技能词卡片已确认')
    await page.locator('.project-section-tabs button').filter({ hasText: '能力卡片' }).click()
    await cards.locator('.capability-card-list > button').filter({ hasText: '多轮对话实验' }).click()
    await cards.getByRole('button', { name: '确认这张卡片' }).click()
    await page.locator('.project-section-tabs button').filter({ hasText: '岗位匹配' }).click()
    await capture('行动已确认但业务结果缺失')
    const missing = ['strong', 'medium', 'weak', 'gap', 'pending'].filter((expected) => !observed.has(expected))
    return { status: missing.length ? 'PARTIAL' : 'VERIFIED', observed: [...observed], missing, snapshots }
  })

  await step(9, '自动生成准备任务', async () => {
    await page.locator('.project-section-tabs button').filter({ hasText: '准备任务' }).click()
    const tasks = page.getByTestId('preparation-tasks-workbench')
    await tasks.getByRole('button', { name: '生成任务' }).click()
    await tasks.getByText(/高重要度证据缺口覆盖/).waitFor()
    assert(await tasks.locator('.preparation-list > button').count() > 0, '没有生成准备任务')
  })

  await step(10, '完成事实补全任务并同步卡片与矩阵', async () => {
    const tasks = page.getByTestId('preparation-tasks-workbench')
    await tasks.locator('.preparation-list > button').filter({ hasText: '确认能力事实' }).first().click()
    await tasks.locator('.preparation-completion textarea').first().fill('我已逐句核对原始简历，确认这条事实属于本人经历。')
    await tasks.getByRole('button', { name: '保存产物并完成' }).click()
    await tasks.getByText('关联能力卡片与岗位矩阵已同步重算', { exact: false }).waitFor()
    const state = await page.evaluate(() => window.interviewApi.state.load())
    assert(state.preparationTasks.some((item) => item.status === 'completed' && item.artifact?.content), '事实补全产物未保存')
  })

  await step(11, '运行三题定向练习', async () => {
    await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
    const setup = page.getByTestId('directed-practice-setup')
    await setup.getByRole('button', { name: '3 题' }).click()
    await setup.getByRole('button', { name: '约 30 秒' }).click()
    await setup.getByRole('button', { name: '生成并预览题目计划' }).click()
    const plan = page.getByTestId('directed-practice-plan')
    assert(await plan.locator('.practice-plan-question').count() === 3, '没有生成严格 3 道问题')
    await plan.getByRole('button', { name: '确认并开始' }).click()
    for (let index = 0; index < 3; index += 1) {
      const running = page.getByTestId('directed-practice-running')
      await running.locator('.practice-workbench-header p').filter({ hasText: `第 ${index + 1}/3 题` }).waitFor()
      await page.waitForFunction(() => document.querySelector('[data-testid="directed-practice-running"] footer button.primary-button')?.textContent?.includes('保存并进入下一题'), undefined, { timeout: 15_000 })
      await running.locator('textarea').fill(`第 ${index + 1} 题：我先访谈一线用户、拆解需求，再与团队验证方案。实际转写的结果需要和原始资料逐项核对。`)
      await running.getByRole('button', { name: '保存并进入下一题' }).click()
    }
    await page.getByTestId('directed-practice-review').getByRole('heading', { name: '定向练习已完成' }).waitFor()
  })

  await step(12, '核验三题来源、维度、回答和复盘', async () => {
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const session = state.practiceSessions[0]
    assert(session?.status === 'completed' && session.plan.questions.length === 3 && session.responses.length === 3 && session.reviews.length === 3, '三题练习或复盘没有完整保存')
    assert(session.plan.questions.every((item) => item.sources.length > 0 && item.mainDirection && item.evaluationDimensions.length > 0), '练习题缺少来源、方向或维度')
    assert(session.responses.every((item) => item.actualAnswer?.trim()), '练习回答为空')
    assert(state.sessions.length === 0, '定向练习错误写入正式面试记录')
    return { questionCount: session.plan.questions.length, reviewCount: session.reviews.length }
  })

  await step(13, '配置 30 分钟深入模拟', async () => {
    await page.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()
    const setup = page.getByTestId('simulation-plan-setup')
    const selects = setup.locator('.simulation-field-pair select')
    await selects.nth(0).selectOption('professional')
    await selects.nth(1).selectOption('deep')
    await setup.getByRole('button', { name: '30 分钟' }).click()
    assert(await setup.getByRole('button', { name: '生成并预览模拟计划' }).isEnabled(), '模拟配置没有可用计划入口')
  })

  await step(14, '多选考察方向并预览计划', async () => {
    const setup = page.getByTestId('simulation-plan-setup')
    assert(await setup.locator('.simulation-direction-list input[type="checkbox"]:checked').count() >= 2, '没有选中多个考察方向')
    await setup.getByRole('button', { name: '生成并预览模拟计划' }).click()
    await page.getByTestId('simulation-plan-preview').getByRole('heading', { name: '结构化模拟计划' }).waitFor()
  })

  await step(15, '核验主方向和辅助方向数量并确认计划', async () => {
    const preview = page.getByTestId('simulation-plan-preview')
    const questionCount = await preview.locator('.simulation-question-plan').count()
    assert(questionCount > 0, '模拟计划没有主问题')
    assert(await preview.getByText('主方向', { exact: true }).count() === questionCount, '计划没有逐题展示一个主方向')
    await preview.getByRole('button', { name: '确认并保存计划' }).click()
    await preview.getByText('计划已锁定').waitFor()
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const plan = state.simulationPlans.at(-1)
    assert(plan?.questions.length === questionCount && plan.settings.durationMinutes === 30 && plan.settings.difficulty === 'deep', '保存的深入计划与预览不一致')
    assert(plan.questions.every((item) => item.mainDirectionId && item.auxiliaryDirectionIds.length <= 2), '主方向或最多两个辅助方向约束失败')
    return { questionCount, questionDimensions: plan.questions.map((item) => item.evaluationDimensions.map((dimension) => dimension.id)), directions: plan.settings.directions.map((item) => [item.id, item.importance]), questionDirections: plan.questions.map((item) => item.mainDirectionId) }
  })

  await step(16, '完成至少一道多维度主问题', async () => {
    const preview = page.getByTestId('simulation-plan-preview')
    await preview.getByRole('button', { name: '开始模拟' }).click()
    const runtime = page.getByTestId('simulation-runtime')
    await runtime.getByRole('heading', { name: '面试官提问' }).waitFor({ timeout: 15_000 })
    await answerSimulation('我们一起做了这个项目，整体效果还不错。')
    await runtime.getByRole('heading', { name: '进入追问' }).waitFor({ timeout: 20_000 })
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const session = state.simulationSessions.at(-1)
    const run = session?.questionRuns[0]
    assert(run?.answerTurns.length === 1 && run.modelCandidates.length === 1 && run.evaluations.length >= 3, '主问题回答没有完成多维度覆盖判断')
    return { dimensions: session.planSnapshot.questions[0].evaluationDimensions.map((item) => item.id), questionCount: session.planSnapshot.questions.length }
  })

  await step(17, '分别触发角色、行动、结果和决策四类追问', async () => {
    const runtime = page.getByTestId('simulation-runtime')
    const fullAnswer = '我担任客服智能体产品负责人。我先访谈26名一线客服，随后推动灰度发布，自动解决率从50%提升到78%。因为高风险问答需要核验，我选择人工兜底，并在复盘中总结改进方法。'
    const scenarios = [
      { trigger: 'role-unclear' },
      { trigger: 'action-abstract', answer: '我担任客服智能体产品负责人。因为目标是控制风险，我选择人工兜底，自动解决率从50%提升到78%。复盘发现这项工作仍有改进空间。' },
      { trigger: 'result-missing', answer: '我担任客服智能体产品负责人。我先访谈一线客服，再与团队推进试点。因为高风险场景需要核验，我选择人工兜底。复盘发现方法可以迭代。' },
      { trigger: 'decision-missing', answer: '我担任客服智能体产品负责人。我先访谈一线客服，随后推动灰度发布，自动解决率从50%提升到78%。复盘发现方法可以迭代。' }
    ]
    const observed = []
    for (let index = 0; index < scenarios.length; index += 1) {
      const scenario = scenarios[index]
      if (index > 0) {
        await runtime.getByRole('button', { name: '进入下一题' }).click()
        await runtime.getByRole('heading', { name: '面试官提问' }).waitFor()
        await answerSimulation(scenario.answer)
        await runtime.getByRole('heading', { name: '进入追问' }).waitFor({ timeout: 20_000 })
      }
      const checked = await page.evaluate(() => window.interviewApi.state.load())
      const session = checked.simulationSessions.at(-1)
      const run = session.questionRuns[index]
      const actual = run.followUpDecisions.find((item) => item.decision === 'ask')?.trigger
      assert(actual === scenario.trigger, `第 ${index + 1} 题追问类型应为 ${scenario.trigger}，实际为 ${actual || '无'}`)
      observed.push(actual)
      for (let round = 0; round < 3; round += 1) {
        const before = await page.evaluate(() => window.interviewApi.state.load())
        const previousTurns = before.simulationSessions.at(-1).questionRuns[index].answerTurns.length
        await answerSimulation(fullAnswer)
        await page.waitForFunction(async ({ questionIndex, turnCount }) => {
          const saved = await window.interviewApi.state.load()
          const current = saved.simulationSessions.at(-1)
          return current.questionRuns[questionIndex].answerTurns.length > turnCount && ['FOLLOW_UP', 'NEXT_QUESTION'].includes(current.state)
        }, { questionIndex: index, turnCount: previousTurns }, { timeout: 20_000 })
        const latest = await page.evaluate(() => window.interviewApi.state.load())
        if (latest.simulationSessions.at(-1)?.state === 'NEXT_QUESTION') break
      }
      await runtime.getByRole('heading', { name: '本题已结束', level: 2 }).waitFor({ timeout: 20_000 })
    }
    return { triggers: observed }
  })

  await step(18, '验证追问轮次不超过深入难度上限 3', async () => {
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const session = state.simulationSessions.at(-1)
    const counts = session.questionRuns.filter((run) => run.status === 'completed').map((run) => run.followUpCount)
    assert(counts.length >= 4 && counts.every((count) => count > 0 && count <= 3), `深入难度追问上限违规：${counts.join(',')}`)
    assert(session.questionRuns.slice(0, 4).every((run) => run.followUpDecisions.filter((item) => item.decision === 'ask').every((item) => item.trigger && item.targetDimensionId && item.reason && item.prompt)), '追问缺少原因或维度追踪')
    return { followUpCounts: counts }
  })

  await step(19, '验证回答充分时提前停止追问', async () => {
    const runtime = page.getByTestId('simulation-runtime')
    await runtime.getByRole('button', { name: '进入下一题' }).click()
    await runtime.getByRole('heading', { name: '面试官提问' }).waitFor()
    const before = await page.evaluate(() => window.interviewApi.state.load())
    const active = before.simulationSessions.at(-1)
    const planned = active.planSnapshot.questions[active.currentQuestionIndex]
    const cardNames = planned.capabilityCardIds.map((id) => before.capabilityCards.find((card) => card.id === id)?.name).filter(Boolean)
    await answerSimulation(`我担任客服智能体产品负责人。我先访谈26名一线客服，随后推动灰度发布，自动解决率从50%提升到78%。因为高风险问答需要核验，我选择人工兜底，并在复盘中总结改进方法。${cardNames.length ? `这与已核对资料中的${cardNames.join('、')}相对应。` : ''}`)
    await page.waitForFunction(async () => {
      const saved = await window.interviewApi.state.load()
      const current = saved.simulationSessions.at(-1)
      return current.questionRuns[4].answerTurns.length > 0 && ['FOLLOW_UP', 'NEXT_QUESTION'].includes(current.state)
    }, undefined, { timeout: 20_000 })
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const run = state.simulationSessions.at(-1).questionRuns[4]
    assert(run.status === 'completed' && run.followUpCount === 0 && run.followUpDecisions.at(-1)?.decision === 'stop', `充分回答后没有提前结束追问：${JSON.stringify({ state: state.simulationSessions.at(-1).state, cardNames, evaluations: run.evaluations.map((item) => [item.dimensionId, item.coverage]), decisions: run.followUpDecisions.map((item) => [item.trigger, item.reason]) })}`)
    return { followUpCount: run.followUpCount, stoppedReason: run.followUpDecisions.at(-1).reason }
  })

  await step(20, '验证单题超时后低优先级题取消、高优先级题保留', async () => {
    await page.getByTestId('structured-simulation-review').getByRole('button', { name: '再次模拟' }).click()
    const setup = page.getByTestId('simulation-plan-setup')
    await setup.getByRole('heading', { name: '先配置，再查看完整计划' }).waitFor()
    const directions = setup.locator('.simulation-direction-list article')
    const importance = await directions.evaluateAll((nodes) => nodes.map((node) => node.querySelector('select')?.value))
    const highIndex = importance.indexOf('high')
    const lowIndex = importance.indexOf('low')
    assert(highIndex >= 0 && lowIndex >= 0, '缺少可用于超时重排的高、低优先级方向')
    for (let index = 0; index < importance.length; index += 1) {
      if (index !== highIndex && index !== lowIndex) await directions.nth(index).locator('input[type="checkbox"]').uncheck()
    }
    await setup.locator('.simulation-field-pair select').nth(1).selectOption('deep')
    await setup.getByRole('button', { name: '30 分钟' }).click()
    await setup.getByRole('button', { name: '生成并预览模拟计划' }).click()
    const preview = page.getByTestId('simulation-plan-preview')
    await preview.getByRole('button', { name: '确认并保存计划' }).click()
    await preview.getByText('计划已锁定').waitFor()
    const savedPlan = (await page.evaluate(() => window.interviewApi.state.load())).simulationPlans[0]
    const directionMap = new Map(savedPlan.settings.directions.map((item) => [item.id, item.importance]))
    assert(savedPlan.questions.some((item) => directionMap.get(item.mainDirectionId) === 'low') && savedPlan.questions.some((item) => directionMap.get(item.mainDirectionId) === 'high'), `超时重排计划没有同时安排高低优先级问题：${JSON.stringify({ planCount: (await page.evaluate(() => window.interviewApi.state.load())).simulationPlans.length, enabled: savedPlan.settings.directions.filter((item) => item.enabled).map((item) => [item.name, item.importance]), questions: savedPlan.questions.map((item) => [item.mainDirectionId, directionMap.get(item.mainDirectionId)]) })}`)
    await preview.getByRole('button', { name: '开始模拟' }).click()
    const runtime = page.getByTestId('simulation-runtime')
    await runtime.getByRole('button', { name: '开始回答' }).click()
    await runtime.locator('.simulation-runtime-answer-card textarea').fill('我们一起做了客服智能体项目，整体效果还不错。')
    await page.evaluate(() => {
      const originalNow = Date.now
      window.__sparkcueTestOriginalNow = originalNow
      Date.now = () => originalNow() + 28 * 60_000
    })
    await runtime.getByRole('button', { name: '提交并判断覆盖' }).click()
    await page.waitForFunction(async () => {
      const saved = await window.interviewApi.state.load()
      const session = saved.simulationSessions[0]
      return session.questionRuns[0].answerTurns.length > 0 && ['FOLLOW_UP', 'NEXT_QUESTION', 'COMPLETED'].includes(session.state)
    }, undefined, { timeout: 20_000 })
    const after = await page.evaluate(() => window.interviewApi.state.load())
    const session = after.simulationSessions[0]
    const priorities = new Map(session.planSnapshot.settings.directions.map((item) => [item.id, item.importance]))
    const lowCancelled = session.planSnapshot.questions.filter((item) => priorities.get(item.mainDirectionId) === 'low' && item.status === 'cancelled' && item.cancellationReason === 'low-priority')
    const highRetained = session.planSnapshot.questions.filter((item) => priorities.get(item.mainDirectionId) === 'high' && item.status !== 'cancelled')
    assert(lowCancelled.length > 0 && highRetained.length > 0, `超时重排未保留高优先级并取消低优先级：${JSON.stringify(session.planSnapshot.questions.map((item) => [priorities.get(item.mainDirectionId), item.status, item.cancellationReason]))}`)
    if (session.state !== 'COMPLETED') {
      await runtime.getByRole('button', { name: '结束模拟' }).click()
      await runtime.getByRole('button', { name: '确认结束' }).click()
    }
    await page.evaluate(() => {
      Date.now = window.__sparkcueTestOriginalNow
      delete window.__sparkcueTestOriginalNow
    })
    return { virtualOverrunMinutes: 28, lowCancelled: lowCancelled.length, highRetained: highRetained.length }
  })

  await step(21, '完成模拟并查看逐题复盘', async () => {
    const sessions = (await page.evaluate(() => window.interviewApi.state.load())).simulationSessions
    const original = sessions.find((item) => item.state === 'COMPLETED' && item.planSnapshot.questions.length === 5)
    assert(original && original.questionRuns.filter((item) => item.status === 'completed').length === 5, '首场五题模拟未完整结束')
    const review = page.getByTestId('structured-simulation-review')
    await review.getByLabel('选择模拟复盘记录').selectOption(original.id)
    await review.getByRole('heading', { name: '本场模拟已完成' }).waitFor({ timeout: 20_000 })
    await page.waitForFunction(async (id) => Boolean((await window.interviewApi.state.load()).simulationSessions.find((item) => item.id === id)?.review), original.id, { timeout: 20_000 })
    assert(await review.locator('.structured-review-question').count() === 5, '逐题复盘没有展示五道主问题')
    await review.getByText('完整问答环节').first().waitFor()
    return { sessionId: original.id, questionCount: 5 }
  })

  await step(22, '核验每个有结论的评价维度都定位到实际回答原句', async () => {
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const original = state.simulationSessions.find((item) => item.state === 'COMPLETED' && item.planSnapshot.questions.length === 5)
    const checked = []
    for (const question of original.review.questions) {
      for (const dimension of question.dimensions) {
        assert(dimension.evidenceQuote && question.answerTurns.some((turn) => turn.actualAnswer.includes(dimension.evidenceQuote)), `第 ${question.order} 题 ${dimension.dimensionId} 的维度结论缺少可定位回答原句`)
        checked.push(`${question.order}:${dimension.dimensionId}`)
      }
    }
    assert(checked.length >= 15, '实际回答原句覆盖的评价维度不足')
    return { dimensionCount: checked.length }
  })

  await step(23, '验证未覆盖必考维度生成或关联准备任务', async () => {
    const review = page.getByTestId('structured-simulation-review')
    const before = await page.evaluate(() => window.interviewApi.state.load())
    const overrunSession = before.simulationSessions.find((item) => item.planSnapshot.settings.directions.filter((direction) => direction.enabled).length === 2)
    assert(overrunSession, '未找到真实超时模拟记录')
    await review.getByLabel('选择模拟复盘记录').selectOption(overrunSession.id)
    await page.waitForFunction(async (id) => Boolean((await window.interviewApi.state.load()).simulationSessions.find((item) => item.id === id)?.review), overrunSession.id, { timeout: 20_000 })
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const session = state.simulationSessions.find((item) => item.id === overrunSession.id)
    const checks = []
    for (const question of session.review.questions) {
      const uncovered = question.dimensions.filter((dimension) => dimension.required && dimension.coverage !== 'sufficient')
      if (!uncovered.length) continue
      const linked = question.preparationTaskIds.map((id) => state.preparationTasks.find((task) => task.id === id)).filter(Boolean)
      assert(linked.length >= uncovered.length, `第 ${question.order} 题有 ${uncovered.length} 个必考维度未覆盖，但只关联 ${linked.length} 项任务`)
      assert(linked.every((task) => task.occurrences.some((item) => item.sourceId === session.id && item.questionId === question.questionId)), `第 ${question.order} 题任务发生记录未关联本场真实问答`)
      checks.push({ question: question.order, uncovered: uncovered.map((item) => item.dimensionId), linkedTasks: linked.length })
    }
    assert(checks.length > 0, '模拟记录没有产生可验证的未覆盖必考维度')
    return { uncoveredChecks: checks }
  })

  await step(24, '完成一项回流任务并再次练习同一方向', async () => {
    const before = await page.evaluate(() => window.interviewApi.state.load())
    const overrun = before.simulationSessions.find((item) => item.planSnapshot.settings.directions.filter((direction) => direction.enabled).length === 2)
    const mainDirection = overrun.review.questions[0].mainDirectionName
    const task = before.preparationTasks.find((item) => item.origin.sourceId === overrun.id && item.status === 'pending' && item.type === 'answer-preparation')
    assert(task, '没有可完成的模拟复盘回答准备任务')
    await page.locator('.project-section-tabs button').filter({ hasText: '准备任务' }).click()
    const tasks = page.getByTestId('preparation-tasks-workbench')
    await tasks.locator('.preparation-list > button').filter({ hasText: task.title }).first().click()
    await tasks.locator('.preparation-completion textarea').first().fill('已核对主简历与项目资料。真实角色是产品负责人；回答时先说明本人行动，再说明验证结果，不会补写未经确认的成绩。')
    await tasks.getByRole('button', { name: '保存产物并完成' }).click()
    await page.waitForFunction(async (id) => (await window.interviewApi.state.load()).preparationTasks.find((item) => item.id === id)?.status === 'completed', task.id)
    await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
    const priorReview = page.getByTestId('directed-practice-review')
    if (await priorReview.count()) await priorReview.getByRole('button', { name: '再次练习' }).click()
    const setup = page.getByTestId('directed-practice-setup')
    await setup.getByPlaceholder('例如：跨团队项目推进').fill(mainDirection)
    await setup.getByRole('button', { name: '3 题' }).click()
    await setup.getByRole('button', { name: '生成并预览题目计划' }).click()
    const plan = page.getByTestId('directed-practice-plan')
    const previewState = await page.evaluate(() => window.interviewApi.state.load())
    const newPlan = previewState.practiceSessions[0]?.plan
    assert(newPlan?.questions.length === 3 && newPlan.questions.every((item) => item.mainDirection === mainDirection), '再次练习没有固定到同一主方向')
    await plan.getByRole('button', { name: '确认并开始' }).click()
    for (let index = 0; index < 3; index += 1) {
      const running = page.getByTestId('directed-practice-running')
      await running.locator('.practice-workbench-header p').filter({ hasText: `第 ${index + 1}/3 题` }).waitFor()
      await page.waitForFunction(() => document.querySelector('[data-testid="directed-practice-running"] footer button.primary-button')?.textContent?.includes('保存并进入下一题'), undefined, { timeout: 15_000 })
      await running.locator('textarea').fill(`再次练习第${index + 1}题：我担任产品负责人，先核对简历中的真实职责，再访谈用户、拆解问题，并验证方案的实际效果。`)
      await running.getByRole('button', { name: '保存并进入下一题' }).click()
    }
    await page.getByTestId('directed-practice-review').getByRole('heading', { name: '定向练习已完成' }).waitFor()
    const after = await page.evaluate(() => window.interviewApi.state.load())
    assert(after.practiceSessions[0].status === 'completed' && after.practiceSessions[0].responses.length === 3, '同方向再次练习没有完整保存')
    return { completedTaskId: task.id, direction: mainDirection, practiceQuestions: 3 }
  })

  await step(25, '查看两场模拟的真实记录比较', async () => {
    await page.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()
    const review = page.getByTestId('structured-simulation-review')
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const second = state.simulationSessions.find((item) => item.planSnapshot.settings.directions.filter((direction) => direction.enabled).length === 2)
    await review.getByLabel('选择模拟复盘记录').selectOption(second.id)
    const comparison = page.getByTestId('simulation-practice-comparison')
    await comparison.getByText('再次练习真实记录比较').waitFor({ timeout: 20_000 })
    await comparison.getByText('只展示事实差异，不推断进步').waitFor()
    assert(await comparison.locator('article').count() >= 5, '比较缺少充分维度、用时、追问、卡片事实和任务数据')
    return { sessionCount: state.simulationSessions.length, comparisonMetrics: await comparison.locator('article').count() }
  })

  await step(26, '从同一面试项目启动实时面试', async () => {
    await page.getByRole('button', { name: '开始正式面试' }).click()
    await page.locator('.project-live-context').waitFor({ state: 'visible', timeout: 10_000 })
    await page.getByText(/来自面试项目：/).waitFor()
    const start = page.getByRole('button', { name: '开始面试', exact: true })
    assert(await start.isEnabled(), '项目固定资料快照齐全但实时面试启动被阻断')
    await start.click()
    await page.getByText('实时面试进行中', { exact: true }).waitFor({ timeout: 12_000 })
    const state = await page.evaluate(() => window.interviewApi.state.load())
    assert(state.sessions[0]?.projectId === state.projects[0]?.id, '正式面试没有绑定当前面试项目')
    return { projectId: state.sessions[0].projectId, formalSessionId: state.sessions[0].id }
  })

  await step(27, '检查转写、回答、请求追踪、暂停恢复与历史复盘', async () => {
    const manualQuestion = '请介绍一次你亲自推动项目落地并验证效果的经历。'
    await page.getByPlaceholder('输入测试问题…').fill(manualQuestion)
    await page.getByPlaceholder('输入测试问题…').press('Enter')
    await page.locator('.final-answer .answer-text').waitFor({ timeout: 20_000 })
    await waitForSavedFormalAnswer(manualQuestion)
    await page.getByRole('button', { name: '暂停转写' }).click()
    await page.getByText('转写已暂停', { exact: true }).waitFor()
    await page.getByRole('button', { name: '恢复转写' }).click()
    await page.getByRole('button', { name: '暂停转写' }).waitFor()
    await page.getByRole('button', { name: '暂停生成' }).click()
    await page.getByRole('button', { name: '恢复生成' }).click()
    const running = await page.evaluate(() => window.interviewApi.state.load())
    await page.getByRole('button', { name: '结束面试' }).click()
    await page.getByText('历史面试', { exact: true }).waitFor({ timeout: 10_000 })
    await waitForSavedFormalAnswer(manualQuestion)
    await page.getByRole('tab', { name: /问答回合/ }).click()
    const answer = page.locator('.history-answer').first()
    await answer.waitFor({ timeout: 10_000 })
    await answer.getByRole('button', { name: '查看 AI 请求' }).click()
    await page.locator('.prompt-trace-dialog').waitFor({ state: 'visible' })
    await page.getByRole('button', { name: '关闭 AI 请求详情' }).click()
    const saved = await page.evaluate(() => window.interviewApi.state.load())
    const formal = saved.sessions.find((session) => session.id === running.sessions[0].id)
    assert(formal?.projectSnapshot && formal.answers.some((answer) => answer.promptTrace?.providerRequest?.body), '历史复盘缺少项目资料快照或 Prompt Trace')
    return { status: 'PARTIAL', formalSessionId: formal.id, transcriptCount: formal.transcripts.length, answerCount: formal.answers.length, promptTrace: true, limitation: '本连续脚本使用人工输入验证面试 UI 链路，未在同一条用例中注入真实麦克风/系统音频；真实 FunASR 另有独立基准且 P95 未达 1 秒。' }
  })

  const backupPath = path.join(profile, 'sparkcue-full-backup.json')
  let backupSnapshot
  await step(28, '通过界面导出完整业务备份', async () => {
    await application.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, backupPath)
    await page.locator('.sidebar nav button').filter({ hasText: '设置' }).click()
    await page.getByRole('tab', { name: '数据与隐私' }).click()
    await page.getByRole('tab', { name: '备份与恢复' }).click()
    await page.getByRole('button', { name: '选择保存位置' }).click()
    await page.getByText('完整本地备份已导出。').waitFor({ timeout: 15_000 })
    const backup = JSON.parse(await readFile(backupPath, 'utf8'))
    assert(backup.manifest?.kind === 'sparkcue-full-backup', '导出文件不是完整 SparkCue 备份')
    for (const key of ['documents', 'projects', 'capabilityCards', 'jobCapabilities', 'preparationTasks', 'practiceSessions', 'simulationPlans', 'simulationSessions', 'sessions', 'promptSchemes', 'promptVersions']) {
      assert(backup.manifest.counts[key] > 0, `备份缺少 ${key}`)
    }
    assert(!/\bsk-[A-Za-z0-9_-]{16,}/u.test(JSON.stringify(backup)), '备份包含疑似 API Key')
    backupSnapshot = {
      counts: backup.manifest.counts,
      documentIds: backup.state.documents.map((item) => item.id),
      projectIds: backup.state.projects.map((item) => item.id),
      sessionIds: backup.state.sessions.map((item) => item.id),
      promptSchemeIds: backup.promptWorkspace.schemes.map((item) => item.id)
    }
    return { counts: backupSnapshot.counts, secretExcluded: true }
  })

  await step(29, '在隔离测试目录确认清除全部业务数据', async () => {
    assert(path.resolve(profile).startsWith(`${path.resolve(tmpdir())}${path.sep}`), '清除操作目标不是临时测试目录')
    await page.getByRole('tab', { name: '清除数据' }).click()
    await page.getByRole('button', { name: '查看并确认删除' }).click()
    await page.getByRole('alertdialog', { name: '确认删除全部本地业务数据' }).getByRole('button', { name: '确认删除' }).click()
    await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
    const deadline = Date.now() + 20_000
    let state
    while (Date.now() < deadline) {
      try { state = await page.evaluate(() => window.interviewApi.state.load()) } catch { await new Promise((resolve) => setTimeout(resolve, 250)); continue }
      if (state.documents.length === 0 && state.projects.length === 0 && state.sessions.length === 0) break
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    assert(state.documents.length === 0 && state.projects.length === 0 && state.capabilityCards.length === 0 && state.jobCapabilities.length === 0 && state.preparationTasks.length === 0 && state.practiceSessions.length === 0 && state.simulationSessions.length === 0 && state.sessions.length === 0, '清除后仍有业务记录')
    return { isolatedProfile: true, businessStateEmpty: true }
  })

  await step(30, '通过界面导入备份并逐项核对恢复结果', async () => {
    await application.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
    }, backupPath)
    await page.locator('.sidebar nav button').filter({ hasText: '设置' }).click()
    await page.getByRole('tab', { name: '数据与隐私' }).click()
    await page.getByRole('tab', { name: '备份与恢复' }).click()
    await page.getByRole('button', { name: '选择备份文件' }).click()
    const deadline = Date.now() + 20_000
    let state
    while (Date.now() < deadline) {
      try { state = await page.evaluate(() => window.interviewApi.state.load()) } catch { await new Promise((resolve) => setTimeout(resolve, 250)); continue }
      if (state.documents.length === backupSnapshot.counts.documents && state.sessions.length === backupSnapshot.counts.sessions) break
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    const checks = ['documents', 'projects', 'capabilityCards', 'jobCapabilities', 'preparationTasks', 'practiceSessions', 'simulationPlans', 'simulationSessions', 'sessions']
    for (const key of checks) assert(state[key].length === backupSnapshot.counts[key], `${key} 恢复数量不一致`)
    assert(JSON.stringify(state.documents.map((item) => item.id)) === JSON.stringify(backupSnapshot.documentIds), '资料 ID 未原样恢复')
    assert(JSON.stringify(state.projects.map((item) => item.id)) === JSON.stringify(backupSnapshot.projectIds), '项目 ID 未原样恢复')
    assert(JSON.stringify(state.sessions.map((item) => item.id)) === JSON.stringify(backupSnapshot.sessionIds), '会话 ID 未原样恢复')
    const prompts = await page.evaluate(() => window.interviewApi.prompts.load())
    assert(JSON.stringify(prompts.schemes.map((item) => item.id)) === JSON.stringify(backupSnapshot.promptSchemeIds), 'Prompt 方案未原样恢复')
    return { restoredCounts: backupSnapshot.counts, idsPreserved: true }
  })

  record.steps.push({ id: 'E2E-031', name: '在商业签名便携版上重复核心场景', status: 'BLOCKED', detail: '当前没有可用商业代码签名证书；未签名测试构建不能替代本步骤。' })
  await writeFile(recordFile, JSON.stringify(record, null, 2), 'utf8')
  process.stdout.write(JSON.stringify({ integratedRunCompleted: true, verifiedSteps: record.steps.filter((item) => item.status === 'VERIFIED').length, partialSteps: record.steps.filter((item) => item.status === 'PARTIAL').map((item) => item.id), blockedSteps: record.steps.filter((item) => item.status === 'BLOCKED').map((item) => item.id), finalAcceptance: false }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  const resolvedProfile = path.resolve(profile)
  if (resolvedProfile.startsWith(`${path.resolve(tmpdir())}${path.sep}`)) await rm(resolvedProfile, { recursive: true, force: true })
}
