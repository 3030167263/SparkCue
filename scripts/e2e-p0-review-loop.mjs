import { captureDesktop } from './lib/capture-desktop.mjs'
import { assertTextContrast } from './lib/text-contrast.mjs'
import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-review-loop-e2e-'))
const artifactDir = path.join(projectDir, 'work', 'p0', 'phase-9')
const NOW = 1_900_000_000_000
let application
const rendererErrors = []
const report = { passed: false, testKind: 'controlled-persisted-records-desktop', actualModelCalled: false, physicalVoiceValidated: false, fullPhase9Accepted: false, rendererErrors }
const evidencePath = path.join(artifactDir, `comparison-core-${process.env.E2E_EXECUTABLE?.trim() ? 'win-unpacked' : 'source'}.json`)

function assert(condition, message) { if (!condition) throw new Error(message) }
function documentSnapshot(document) {
  return { id: document.id, rootId: document.rootId, shortId: document.shortId, version: 1, name: document.name, type: document.type, contentHash: document.contentHash, content: document.content, metadata: document.metadata }
}
function source(id, kind, text, status = 'confirmed') {
  return { id, kind, originalText: text, status, source: { documentId: 'resume-review', documentRootId: 'resume-review', documentName: '结构化验收简历.md', documentVersion: 1, contentHash: 'resume-hash', page: 1, range: { start: 0, end: text.length }, quote: text } }
}
function question(id, order, name, cardIds = []) {
  const dimensions = [
    { id: 'role-clarity', label: '角色清晰度', type: 'general', weight: 34, required: true },
    { id: 'action-specificity', label: '行动具体度', type: 'general', weight: 33, required: true },
    { id: 'result-evidence', label: '结果与证据', type: 'general', weight: 33, required: true }
  ]
  return {
    id, order, question: `请说明一次${name}的真实经历。`, questionType: 'behavioral', mainDirectionId: 'direction-review', mainDirectionName: name,
    auxiliaryDirectionIds: order === 1 ? ['direction-customer'] : [],
    directionWeights: order === 1
      ? [{ directionId: 'direction-review', directionName: name, role: 'main', weight: 70 }, { directionId: 'direction-customer', directionName: '客户研究', role: 'auxiliary', weight: 30 }]
      : [{ directionId: 'direction-review', directionName: name, role: 'main', weight: 100 }],
    evaluationDimensions: dimensions,
    sources: [{ type: 'user-direction', sourceId: 'direction-review', label: '本场自定义', detail: name, quote: order === 1 ? '项目推进真实经历' : undefined }],
    capabilityCardIds: cardIds, difficulty: 'standard',
    timeBudget: { mainQuestionMs: 10_000, answerMs: 60_000, followUpMs: 40_000, totalMs: 110_000 },
    followUpRule: { maxRounds: 2, triggers: ['角色不清', '行动抽象', '结果缺失'], stopConditions: ['充分覆盖', '追问上限'] },
    coveredDimensionIds: [], uncoveredDimensionIds: dimensions.map((item) => item.id), status: 'planned'
  }
}
function plan() {
  const questions = [question('question-review-one', 1, '项目推进', ['card-review-one', 'card-review-two']), question('question-review-two', 2, '复盘改进')]
  return {
    id: 'plan-review-loop', projectId: 'project-review-loop', projectSnapshotId: 'snapshot-review-loop',
    settings: {
      projectId: 'project-review-loop', round: 'professional', durationMinutes: 10, durationPreset: 10, difficulty: 'standard',
      directions: [
        { id: 'direction-review', name: '项目推进', enabled: true, importance: 'high', sourceType: 'user-added', sourceId: 'direction-review', sourceLabel: '用户添加', historicalWeaknesses: [] },
        { id: 'direction-customer', name: '客户研究', enabled: true, importance: 'medium', sourceType: 'user-added', sourceId: 'direction-customer', sourceLabel: '用户添加', historicalWeaknesses: [] }
      ],
      advanced: { prioritizeCapabilityGaps: true, includeResumeRiskQuestions: true, repeatHistoricalWeaknesses: true, enablePressureFollowUps: true, maxQuestionMinutes: 3, evaluateExpression: false, verifyCapabilityCardConsistency: false }
    },
    questions,
    preview: { durationMinutes: 10, openingReserveMs: 30_000, closingReserveMs: 30_000, difficulty: 'standard', round: 'professional', directions: [{ id: 'direction-review', name: '项目推进', importance: 'high', questionCount: 2 }, { id: 'direction-customer', name: '客户研究', importance: 'medium', questionCount: 0 }], mainQuestionRange: { min: 2, max: 2 }, followUpRange: { min: 0, max: 4 }, sourceCounts: { jdRequirements: 0, capabilityCards: 2, historicalWeaknesses: 0 }, warnings: [], blockingIssues: [] },
    confirmedAt: NOW - 10, createdAt: NOW - 20, updatedAt: NOW - 10
  }
}
function session(id, endedAt, answerSuffix) {
  const planSnapshot = plan()
  const mainAnswer = `我担任项目负责人，我拆解任务并协调团队。${answerSuffix}`
  const followAnswer = '我选择先验证高频场景，但没有记录完整的结果数据；新增识别了 42 个意图。'
  const mainTurn = { id: `${id}-turn-main`, questionId: 'question-review-one', kind: 'main', prompt: planSnapshot.questions[0].question, actualAnswer: mainAnswer, inputMode: 'voice', voiceRecorded: true, startedAt: endedAt - 80_000, completedAt: endedAt - 25_000, durationMs: 55_000 }
  const followTurn = { id: `${id}-turn-follow`, questionId: 'question-review-one', kind: 'follow-up', prompt: '请说明当时的判断依据和可核验结果。', actualAnswer: followAnswer, inputMode: 'voice', voiceRecorded: true, startedAt: endedAt - 24_000, completedAt: endedAt - 2_000, durationMs: 22_000 }
  const evaluation = (dimensionId, coverage, evidenceQuote, answerTurnId = mainTurn.id) => ({ candidateId: `${id}-${dimensionId}`, answerTurnId, dimensionId, coverage, evidenceQuote, missingContent: coverage === 'sufficient' ? '' : `${dimensionId} 仍需补充`, followUpSuggestion: '继续追问', followUpIntent: `补足 ${dimensionId}`, quoteValid: true })
  const pending = { id: `${id}-pending`, questionId: 'question-review-one', answerTurnId: followTurn.id, statement: '识别了 42 个意图', evidenceQuote: '新增识别了 42 个意图', relatedCardId: 'card-review-two', status: 'pending-confirmation', createdAt: endedAt - 1_000 }
  return {
    id, projectId: 'project-review-loop', projectSnapshotId: 'snapshot-review-loop', planId: planSnapshot.id, planSnapshot, state: 'COMPLETED', currentQuestionIndex: 1,
    questionRuns: [
      {
        questionId: 'question-review-one', status: 'completed', answerTurns: [mainTurn, followTurn], modelCandidates: [],
        evaluations: [evaluation('role-clarity', 'partial', '我担任项目负责人'), evaluation('action-specificity', 'partial', '我拆解任务并协调团队'), evaluation('result-evidence', 'missing', '')],
        followUpDecisions: [{ id: `${id}-decision`, questionId: 'question-review-one', round: 1, decision: 'ask', trigger: 'result-missing', targetDimensionId: 'result-evidence', evidenceQuote: '我拆解任务并协调团队', reason: '缺少可核验结果。', prompt: followTurn.prompt, candidateId: `${id}-result-evidence`, createdAt: endedAt - 24_500 }],
        followUpCount: 1, availableUnusedCardFactIds: ['fact-role', 'fact-action', 'fact-result', 'fact-pending'], pendingFactIds: [pending.id], startedAt: endedAt - 80_000, completedAt: endedAt - 1_000, elapsedMs: 78_000
      },
      { questionId: 'question-review-two', status: 'cancelled', cancellationReason: 'user-ended', answerTurns: [], modelCandidates: [], evaluations: [], followUpDecisions: [], followUpCount: 0, availableUnusedCardFactIds: [], pendingFactIds: [], elapsedMs: 0 }
    ],
    pendingFacts: [pending], elapsedMs: 78_000, currentQuestionElapsedMs: 0, startedAt: endedAt - 80_000, endedAt, createdAt: endedAt - 90_000, updatedAt: endedAt
  }
}

const resumeText = '# 结构化验收简历\n\n我担任项目负责人，负责拆解任务并协调团队，推动项目按期上线。'.repeat(6)
const jdText = '# 产品经理 JD\n\n负责用户研究、需求拆解、跨团队推进与结果验证，要求基于真实经历说明角色、行动和结果。'.repeat(6)
const resume = { id: 'resume-review', rootId: 'resume-review', version: 1, shortId: 'CV-REVIEW', contentHash: 'resume-hash', name: '结构化验收简历.md', type: 'resume', content: resumeText, createdAt: NOW - 100 }
const jd = { id: 'jd-review', rootId: 'jd-review', version: 1, shortId: 'JD-REVIEW', contentHash: 'jd-hash', name: '产品经理 JD.md', type: 'job-description', content: jdText, createdAt: NOW - 90, metadata: { jobDescription: { companyName: '星河科技', jobTitle: '产品经理', jobRequirements: jdText } } }
const snapshot = { id: 'snapshot-review-loop', revision: 1, reason: 'created', primaryResume: documentSnapshot(resume), supplementaryResumes: [], jobDescription: documentSnapshot(jd), workMaterials: [], capturedAt: NOW - 80 }
const project = {
  id: 'project-review-loop', name: '星河科技 · 产品经理 · 结构化验收', companyName: '星河科技', targetRole: '产品经理', round: '专业面',
  binding: { primaryResumeId: resume.id, supplementaryResumeIds: [], jobDescriptionId: jd.id, status: 'ready', analyzedAt: NOW - 80, issues: [] },
  workMaterialIds: [], status: 'ready', issues: [], currentSnapshotId: snapshot.id, snapshots: [snapshot],
  links: { capabilityCardIds: ['card-review-one', 'card-review-two'], jobMatrixIds: [], preparationTaskIds: [], practiceSessionIds: [], simulationPlanIds: ['plan-review-loop'], simulationSessionIds: ['session-review-new', 'session-review-old'], formalSessionIds: [] },
  createdAt: NOW - 80, updatedAt: NOW
}
const cards = [
  { id: 'card-review-one', projectId: project.id, projectSnapshotId: snapshot.id, name: '项目推进', status: 'confirmed', confirmedRoles: [source('fact-role', 'role', '我担任项目负责人')], pendingRoles: [], confirmedActions: [source('fact-action', 'action', '我拆解任务并协调团队')], confirmedResults: [source('fact-result', 'result', '项目按期上线')], confirmedMetrics: [], toolsAndMethods: [], unknowns: [], capabilityDirections: ['项目推进'], questionTypes: ['行为题'], sourceAnchors: [], completeness: 80, extractionSource: 'local-rules', extractionWarnings: [], createdAt: NOW - 70, updatedAt: NOW - 70 },
  { id: 'card-review-two', projectId: project.id, projectSnapshotId: snapshot.id, name: '客户研究', status: 'partial', confirmedRoles: [], pendingRoles: [source('fact-pending', 'role', '客户研究责任范围待确认', 'pending')], confirmedActions: [], confirmedResults: [], confirmedMetrics: [], toolsAndMethods: [], unknowns: ['责任范围'], capabilityDirections: ['客户研究'], questionTypes: ['项目题'], sourceAnchors: [], completeness: 30, extractionSource: 'local-rules', extractionWarnings: [], createdAt: NOW - 60, updatedAt: NOW - 60 }
]

async function launch() {
  return electron.launch({
    executablePath: executable,
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${profile}`] : [projectDir],
    cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    timeout: 45_000
  })
}
async function waitForReview(page, id) {
  await page.waitForFunction(async (sessionId) => Boolean((await window.interviewApi.state.load()).simulationSessions.find((item) => item.id === sessionId)?.review), id, { timeout: 15_000 })
}

try {
  await mkdir(artifactDir, { recursive: true })
  report.build = process.env.E2E_EXECUTABLE?.trim() ? 'win-unpacked' : 'source'
  report.executable = executable
  const buildFile = report.build === 'win-unpacked' ? path.join(path.dirname(executable), 'resources', 'app.asar') : path.join(projectDir, 'out', 'renderer', 'index.html')
  report.buildFile = buildFile
  report.buildSha256 = createHash('sha256').update(await readFile(buildFile)).digest('hex').toUpperCase()
  application = await launch()
  const page = await application.firstWindow()
  page.on('pageerror', (error) => rendererErrors.push(error.message))
  await page.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  await page.evaluate(async (fixtures) => {
    const state = await window.interviewApi.state.load()
    await window.interviewApi.state.save({
      ...state, settings: { ...state.settings, uiTheme: 'clear' }, documents: fixtures.documents, projects: [fixtures.project], capabilityCards: fixtures.cards,
      jobCapabilities: [], preparationTasks: [], practiceSessions: [], simulationPlans: [fixtures.plan], simulationSessions: fixtures.sessions, sessions: []
    })
  }, { documents: [resume, jd], project, cards, plan: plan(), sessions: [session('session-review-new', NOW, '然后我先推动需求。'), session('session-review-old', NOW - 100_000, '我先推动需求。')] })
  await page.reload()
  await page.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1366, 768))
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await page.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()

  let review = page.getByTestId('structured-simulation-review')
  await review.getByRole('heading', { name: '本场模拟已完成' }).waitFor({ timeout: 15_000 })
  await waitForReview(page, 'session-review-new')
  await review.getByText('不提供不可解释的综合分数').waitFor()
  await review.getByText('完整问答环节').waitFor()
  await review.getByText('我的实际回答', { exact: false }).first().waitFor()
  // These controlled legacy records have coverage observations, not modern
  // model quality grades. Keep the distinction explicit in the UI assertion.
  await review.getByRole('heading', { name: '旧版覆盖提示 · 非质量等级', exact: true }).waitFor()
  assert(await review.locator('.structured-review-dimensions article').count() === 3, '旧记录缺少三个维度的覆盖与证据提示')
  await review.getByText('能力卡片事实使用情况').waitFor()
  await review.getByText('准备任务回流').waitFor()
  const firstGeometry = await review.evaluate((root) => {
    const outer = root.querySelector('.structured-review-question')
    const nested = root.querySelector('.structured-review-question-body > section')
    const action = root.querySelector('.structured-review-header .primary-button')
    const select = root.querySelector('.structured-review-header select')
    return {
      outer: outer ? getComputedStyle(outer).borderRadius : '',
      nested: nested ? getComputedStyle(nested).borderRadius : '',
      actionFits: action ? action.scrollHeight <= action.clientHeight + 2 && getComputedStyle(action).whiteSpace === 'nowrap' : false,
      selectBackground: select ? getComputedStyle(select).backgroundColor : '',
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
    }
  })
  assert(firstGeometry.outer === '20px' && firstGeometry.nested === '14px', `复盘圆角不统一：${JSON.stringify(firstGeometry)}`)
  assert(firstGeometry.actionFits, '1366×768 再次模拟按钮发生换行')
  await assertTextContrast(review.getByLabel('选择模拟复盘记录'))
  assert(!firstGeometry.overflow, '1366×768 逐题复盘产生根页面横向溢出')
  await captureDesktop(application, path.join(artifactDir, 'structured-review-1366x768.png'))

  await review.getByLabel('选择模拟复盘记录').selectOption('session-review-old')
  await waitForReview(page, 'session-review-old')
  await review.getByLabel('选择模拟复盘记录').selectOption('session-review-new')
  review = page.getByTestId('structured-simulation-review')
  const comparison = page.getByTestId('simulation-practice-comparison')
  await comparison.getByText('再次练习真实记录比较').waitFor({ timeout: 15_000 })
  await comparison.getByText('只展示事实差异，不推断进步').waitFor()
  assert(await comparison.getByTestId('comparison-direction').count() === 1, '比较混入未实际作答的其他方向')
  assert(await comparison.getByTestId('comparison-dimension').count() === 3, '比较遗漏上次薄弱维度')
  await comparison.getByRole('heading', { name: '角色清晰度：部分 → 部分', exact: true }).waitFor()
  await comparison.getByRole('heading', { name: '结果与证据：未覆盖 → 未覆盖', exact: true }).waitFor()
  const timeMetric = comparison.locator('.comparison-metrics article').first()
  assert((await timeMetric.innerText()).match(/77\.0 秒/gu)?.length === 2, '实际作答55秒+22秒被整场78秒替代')
  assert((await comparison.locator('.comparison-metrics article').nth(1).innerText()).match(/1 次/gu)?.length === 2, '实际追问次数错误')
  const roleDimension = comparison.getByTestId('comparison-dimension').filter({ hasText: '角色清晰度' })
  await roleDimension.locator('summary').click()
  assert(await roleDimension.locator('.comparison-answer-reference').count() === 2, '无法查看两次实际回答')
  assert((await roleDimension.innerText()).includes('依据原句：我担任项目负责人'), '比较未展示可定位原句')
  await comparison.getByText('上次：session-review-old', { exact: false }).waitFor()
  await comparison.getByText('本次：session-review-new', { exact: false }).waitFor()
  const cardChanges = comparison.getByTestId('comparison-card-changes')
  await cardChanges.getByText('至少一次历史记录没有保存卡片字段快照；无法核验新增或完成字段，不使用当前卡片倒推过去。', { exact: true }).waitFor()
  assert(await cardChanges.locator('article').count() === 0, '旧记录没有卡片快照，却倒推了历史字段变化')
  const comparisonGeometry = await comparison.evaluate((root) => ({
    outerRadius: getComputedStyle(root).borderRadius,
    nestedRadius: getComputedStyle(root.querySelector('.comparison-dimension')).borderRadius,
    smallFont: parseFloat(getComputedStyle(root.querySelector('.comparison-record-ids')).fontSize),
    visibleTextMinimumFont: Math.min(...[...root.querySelectorAll('*')].filter((element) => element.getClientRects().length
      && [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim()))
      .map((element) => parseFloat(getComputedStyle(element).fontSize))),
    undersizedTexts: [...root.querySelectorAll('*')].filter((element) => element.getClientRects().length
      && [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim())
      && parseFloat(getComputedStyle(element).fontSize) < 13)
      .map((element) => ({ tag: element.tagName, className: element.className, fontSize: getComputedStyle(element).fontSize, text: element.textContent.slice(0, 120) })),
    rootHorizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
    rootVerticalOverflow: document.documentElement.scrollHeight > document.documentElement.clientHeight + 2,
    internallyScrollable: root.closest('.structured-review-list').scrollHeight > root.closest('.structured-review-list').clientHeight
  }))
  assert(comparisonGeometry.outerRadius === '20px' && comparisonGeometry.nestedRadius === '14px', '比较卡片圆角层级不统一')
  assert(comparisonGeometry.smallFont >= 13, '比较说明文字低于13px')
  report.comparisonGeometry1366 = comparisonGeometry
  assert(comparisonGeometry.visibleTextMinimumFont >= 13, `比较内部仍有过小文字：${JSON.stringify(comparisonGeometry)}`)
  assert(!comparisonGeometry.rootHorizontalOverflow && !comparisonGeometry.rootVerticalOverflow && comparisonGeometry.internallyScrollable, `比较展开破坏内部滚动：${JSON.stringify(comparisonGeometry)}`)
  await captureDesktop(application, path.join(artifactDir, 'comparison-core-1366.png'))
  report.comparisonGeometry1366 = comparisonGeometry

  const questionHeaders = review.locator('.structured-review-question-head')
  report.questionGeometryBeforeClick = await questionHeaders.nth(1).evaluate((button) => ({
    buttonHeight: button.getBoundingClientRect().height,
    cardHeight: button.parentElement.getBoundingClientRect().height,
    scrollContainerHeight: button.closest('.structured-review-list').clientHeight,
    scrollContainerContentHeight: button.closest('.structured-review-list').scrollHeight
  }))
  await questionHeaders.nth(1).click()
  await review.getByText('本题没有候选人真实转写，因此不评价表达质量或实际作答，也不会生成虚构回答。').waitFor()
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1920, 1080))
  await captureDesktop(application, path.join(artifactDir, 'structured-review-comparison-1920x1080.png'))
  await review.locator('.structured-review-list').evaluate((element) => { element.scrollTop = 0 })
  const largeGeometry = await comparison.evaluate((root) => ({
    radius: getComputedStyle(root).borderRadius,
    minimumFont: Math.min(...[...root.querySelectorAll('*')].filter((element) => element.getClientRects().length
      && [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim()))
      .map((element) => parseFloat(getComputedStyle(element).fontSize))),
    rootHorizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
    rootVerticalOverflow: document.documentElement.scrollHeight > document.documentElement.clientHeight + 2
  }))
  assert(largeGeometry.radius === '20px' && largeGeometry.minimumFont >= 13 && !largeGeometry.rootHorizontalOverflow && !largeGeometry.rootVerticalOverflow, `1920比较几何异常：${JSON.stringify(largeGeometry)}`)
  report.comparisonGeometry1920 = largeGeometry
  await captureDesktop(application, path.join(artifactDir, 'comparison-core-1920.png'))

  const saved = await page.evaluate(() => window.interviewApi.state.load())
  const sessions = saved.simulationSessions.filter((item) => item.projectId === 'project-review-loop')
  assert(saved.schemaVersion === 10, 'Phase 9 数据未保存到 Schema V10')
  assert(sessions.length === 2 && sessions.every((item) => item.review?.questions.length === item.planSnapshot.questions.length), '两次真实模拟没有形成完整逐题复盘')
  assert(sessions.every((item) => item.review.questions[1].dimensions.length === 0), '无候选人转写的题目被错误评价')
  assert(saved.preparationTasks.length > 0, '复盘没有生成准备任务')
  assert(saved.preparationTasks.some((task) => task.occurrences.length === 2), '重复缺口没有合并并追加发生记录')
  assert(saved.preparationTasks.every((task) => ['fact-completion', 'answer-preparation', 'expression-practice'].includes(task.type)), '复盘生成了不允许的任务类型')
  assert(sessions.every((item) => item.pendingFacts.every((fact) => fact.status === 'pending-confirmation')), '复盘把待确认事实写成了已确认事实')
  assert(saved.capabilityCards.find((item) => item.id === 'card-review-two')?.pendingRoles[0]?.status === 'pending', '复盘篡改了能力卡片事实')
  assert(!await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), '1920×1080 逐题复盘产生根页面横向溢出')
  const openTaskText = await comparison.getByTestId('comparison-open-tasks').innerText()
  const linkedOpenTasks = saved.preparationTasks.filter((task) => task.projectId === project.id && !['completed', 'dismissed'].includes(task.status)
    && sessions.some((item) => item.review.questions[0].preparationTaskIds.includes(task.id)))
  assert(linkedOpenTasks.length > 0 && linkedOpenTasks.every((task) => openTaskText.includes(task.id) && openTaskText.includes(task.reason)), '比较遗漏待处理任务的编号或具体原因')
  report.comparedSessionIds = ['session-review-old', 'session-review-new']
  report.openTaskIds = linkedOpenTasks.map((task) => task.id)
  report.actualAnswerDurationMs = { previous: 77_000, current: 77_000 }
  report.followUps = { previous: 1, current: 1 }
  await application.close()
  application = await launch()
  const restartedPage = await application.firstWindow()
  restartedPage.on('pageerror', (error) => rendererErrors.push(error.message))
  await restartedPage.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  await restartedPage.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await restartedPage.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()
  const restoredComparison = restartedPage.getByTestId('simulation-practice-comparison')
  await restoredComparison.getByText('再次练习真实记录比较').waitFor({ timeout: 15_000 })
  assert((await restoredComparison.innerText()).includes('上次：session-review-old') && (await restoredComparison.innerText()).includes('本次：session-review-new'), '重启后比较记录对发生改变')
  const restored = await restartedPage.evaluate(() => window.interviewApi.state.load())
  assert(JSON.stringify(restored.simulationSessions) === JSON.stringify(saved.simulationSessions), '重新打开比较修改了历史模拟记录')
  assert(JSON.stringify(restored.preparationTasks) === JSON.stringify(saved.preparationTasks), '重新打开比较修改了准备任务')
  assert(rendererErrors.length === 0, `渲染异常：${rendererErrors.join('；')}`)
  report.restartPreserved = true
  report.passed = true
  await writeFile(evidencePath, JSON.stringify(report, null, 2), 'utf8')

  process.stdout.write(JSON.stringify({ passed: true, checked: [
    '逐题展示主问题、追问、方向与来源', '真实候选人回答原文', '充分/部分/未覆盖与原句证据',
    '已使用/可用未表达/待澄清卡片事实', '复盘任务自动回流', '无综合表现分数且有完整度免责声明',
    '无转写题目不生成表达或实际作答评价', '同题同维度重复缺口合并并追加次数',
    '两次真实记录仅做事实差异比较', '待确认新事实不写回能力卡片', '1366×768 与 1920×1080 统一圆角且无根页面横向溢出'
  ] }, null, 2))
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error)
  await mkdir(artifactDir, { recursive: true })
  await writeFile(evidencePath, JSON.stringify(report, null, 2), 'utf8')
  throw error
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
