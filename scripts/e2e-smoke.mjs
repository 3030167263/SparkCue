import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const packagedExecutable = process.env.E2E_EXECUTABLE?.trim()
const electronExecutable = packagedExecutable || require('electron')
const testProfile = await mkdtemp(path.join(tmpdir(), 'interview-copilot-e2e-'))
const artifactDir = path.join(projectDir, 'work')
let application

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

try {
  await mkdir(artifactDir, { recursive: true })
  await writeFile(path.join(testProfile, 'interview-state.json'), JSON.stringify({
    documents: [
      {
        id: 'e2e-resume', rootId: 'e2e-resume', version: 1, shortId: 'CV-E2E-0001', contentHash: 'e2e-resume-hash',
        name: '验收候选人-简历.txt', type: 'resume', createdAt: 1_725_000_000_000,
        content: '专业技能\n产品设计、用户研究、数据分析\n\n工作经历\n负责产品需求拆解、跨团队协作和版本复盘。\n\n项目经历\n负责实时语音产品的流程优化和用户反馈闭环。'
      },
      {
        id: 'e2e-jd', rootId: 'e2e-jd', version: 1, shortId: 'JD-E2E-0001', contentHash: 'e2e-jd-hash',
        name: '验收科技-产品经理 JD.txt', type: 'job-description', createdAt: 1_725_000_100_000,
        content: '公司信息\n验收科技\n\n岗位职责\n负责产品策略、需求分析和跨团队交付。\n\n任职要求\n具备产品设计、用户研究和数据分析能力。',
        metadata: { jobDescription: { companyName: '验收科技', jobTitle: '产品经理', jobRequirements: '具备产品设计、用户研究和数据分析能力。' } }
      }
    ],
    importFeedback: [], sessions: []
  }), 'utf8')
  application = await electron.launch({
    executablePath: electronExecutable,
    args: packagedExecutable ? [`--user-data-dir=${testProfile}`] : [projectDir],
    cwd: projectDir,
    env: {
      ...process.env,
      APPDATA: testProfile,
      LOCALAPPDATA: testProfile,
      INTERVIEW_COPILOT_USER_DATA: testProfile,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
    },
    timeout: packagedExecutable ? 90_000 : 30_000
  })

  const page = await application.firstWindow()
  await application.evaluate(({ BrowserWindow }) => {
    const mainWindow = BrowserWindow.getAllWindows()[0]
    mainWindow?.setContentSize(1586, 992)
  })
  await page.waitForFunction(() => window.innerWidth === 1586 && window.innerHeight === 992, undefined, { timeout: 3_000 })
  await page.getByText('SparkCue', { exact: true }).waitFor({ timeout: 15_000 })
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.maximize())
  await page.locator('.app-shell.display-expanded').waitFor({ state: 'visible', timeout: 5_000 })
  const largeSurfaceVisual = await page.locator('.aurora-field').evaluate((node) => ({
    animation: getComputedStyle(node).animationName,
    beforeDisplay: getComputedStyle(node, '::before').display,
    afterDisplay: getComputedStyle(node, '::after').display
  }))
  assert(largeSurfaceVisual.animation === 'none', '放大窗口时未停止高开销动态背景')
  assert(largeSurfaceVisual.beforeDisplay === 'none' && largeSurfaceVisual.afterDisplay === 'none', '放大窗口时未关闭多层背景合成')
  await application.evaluate(({ BrowserWindow }) => {
    const mainWindow = BrowserWindow.getAllWindows()[0]
    mainWindow?.unmaximize()
    mainWindow?.setContentSize(1586, 992)
  })
  await page.locator('.app-shell.display-expanded').waitFor({ state: 'detached', timeout: 5_000 })
  await page.waitForFunction(() => window.innerWidth === 1586 && window.innerHeight === 992, undefined, { timeout: 3_000 })
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setFullScreen(true))
  await page.locator('.app-shell.display-expanded').waitFor({ state: 'visible', timeout: 5_000 })
  const nativeFullscreenVisual = await page.locator('.aurora-field').evaluate((node) => ({
    animation: getComputedStyle(node).animationName,
    beforeDisplay: getComputedStyle(node, '::before').display,
    afterDisplay: getComputedStyle(node, '::after').display
  }))
  assert(nativeFullscreenVisual.animation === 'none', '原生全屏时未停止高开销动态背景')
  assert(nativeFullscreenVisual.beforeDisplay === 'none' && nativeFullscreenVisual.afterDisplay === 'none', '原生全屏时未关闭多层背景合成')
  await application.evaluate(({ BrowserWindow }) => {
    const mainWindow = BrowserWindow.getAllWindows()[0]
    mainWindow?.setFullScreen(false)
    mainWindow?.setContentSize(1586, 992)
  })
  await page.locator('.app-shell.display-expanded').waitFor({ state: 'detached', timeout: 5_000 })
  await page.waitForFunction(() => window.innerWidth === 1586 && window.innerHeight === 992, undefined, { timeout: 3_000 })
  assert(await page.getByRole('button', { name: '开始面试' }).isVisible(), '实时面试页未正确加载')
  assert(await page.getByText('SparkCue', { exact: true }).isVisible(), '品牌名称未显示为 SparkCue')
  assert(await page.getByRole('img', { name: 'SparkCue 标志' }).isVisible(), '左侧 SparkCue 标志未显示')
  assert((await page.title()) === 'SparkCue · 面试思路助手', '窗口文档标题未更新为 SparkCue')

  await page.getByPlaceholder('例如：产品经理').fill('产品经理')
  const modelSelectTheme = await page.locator('.toolbar-select select').evaluate((element) => {
    const style = getComputedStyle(element)
    return { color: style.color, background: style.backgroundColor, colorScheme: style.colorScheme }
  })
  assert(modelSelectTheme.colorScheme === 'dark' && modelSelectTheme.background !== 'rgba(0, 0, 0, 0)', `首页模型下拉未应用深色高对比主题：${JSON.stringify(modelSelectTheme)}`)
  assert(await page.getByRole('button', { name: '开始面试' }).isDisabled(), '未完成资料绑定时不应允许开始面试')
  assert(await page.getByText('绑定本场简历与 JD', { exact: true }).isVisible(), '缺少资料绑定入口')
  await page.getByLabel('主简历编号').fill('CV-E2E-0001')
  await page.getByLabel('JD 编号').fill('JD-E2E-0001')
  const grounding = page.getByLabel('资料约束强度')
  assert(await grounding.inputValue() === '4', '资料约束默认不应是平衡档 4')
  assert(await page.locator('.live-grid').count() === 0, '开始面试前不应显示实时转写与 AI 聊天辅助空卡片')
  await page.getByRole('button', { name: '查看 10 档资料约束策略' }).click()
  await page.getByRole('dialog', { name: '10 档资料约束策略' }).waitFor({ timeout: 3_000 })
  assert(await page.locator('.grounding-strategy-list article').count() === 10, '资料约束策略未完整展示 10 档')
  assert(await page.getByText('预设生成策略', { exact: true }).first().isVisible(), '资料约束策略未说明模型实际使用的预设')
  await page.getByRole('dialog', { name: '10 档资料约束策略' }).screenshot({ path: path.join(artifactDir, 'e2e-grounding-strategies.png') })
  await page.getByRole('button', { name: '关闭资料约束策略' }).click()
  await grounding.fill('8')
  assert(await grounding.inputValue() === '8', '资料约束强度无法调整')
  await page.getByText('宽松模式只会显示带标记的通用练习表达，仍不会编造成你的经历。', { exact: true }).waitFor({ timeout: 3_000 })
  await grounding.fill('4')
  await page.getByRole('button', { name: '识别并校验资料' }).click()
  await page.getByText('资料已准备就绪', { exact: true }).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '开始面试' }).click()
  await page.waitForTimeout(5_000)
  const livePageText = await page.locator('body').innerText()
  assert(livePageText.includes('请先简单介绍一下你自己，以及你为什么想应聘这个岗位？'), `演示转写未出现。当前界面：${livePageText}`)
  await page.locator('.final-answer .answer-text').waitFor({ timeout: 10_000 })

  const answerText = (await page.locator('.final-answer .answer-text').textContent())?.trim() ?? ''
  assert(answerText.length > 80, `完整回答长度异常：${answerText.length}`)
  assert((await page.locator('.evidence-list blockquote').count()) > 0 || (await page.locator('.general-warning').count()) > 0, '回答未显示资料依据或通用参考边界')
  assert(await page.getByText('资料依据', { exact: true }).isVisible(), '缺少资料依据评分')
  assert(await page.getByText('可信度', { exact: true }).isVisible(), '缺少可信度评分')
  assert(await page.getByText('面试官可能继续追问', { exact: true }).isVisible(), '缺少追问预测')
  assert(await page.getByText('直接回答', { exact: true }).isVisible(), '直接回答结构未正确标记')
  const liveGrounding = page.getByLabel('资料约束强度')
  await liveGrounding.fill('1')
  await page.getByText('资料约束已生效：1/10 · 核验', { exact: true }).waitFor({ timeout: 3_000 })
  await page.getByText('已切换为“逐句核验”；正在按新策略更新当前建议。', { exact: true }).waitFor({ timeout: 3_000 })
  await page.waitForFunction(
    () => document.querySelector('.final-answer .answer-text')?.textContent?.length > 80,
    undefined,
    { timeout: 10_000 }
  )
  await page.getByText('当前建议已按此资料约束更新完成；后续生成会继续沿用。', { exact: true }).waitFor({ timeout: 10_000 })
  const strictAnswer = (await page.locator('.final-answer .answer-text').textContent())?.trim() ?? ''
  assert(strictAnswer !== answerText, '同一问题在 4/10 和 1/10 下仍复用了相同回答')
  await liveGrounding.fill('4')
  await page.getByText('资料约束已生效：4/10 · 证据', { exact: true }).waitFor({ timeout: 3_000 })
  await page.getByText('当前建议已按此资料约束更新完成；后续生成会继续沿用。', { exact: true }).waitFor({ timeout: 10_000 })
  const evidenceAnswer = (await page.locator('.final-answer .answer-text').textContent())?.trim() ?? ''
  assert(evidenceAnswer !== strictAnswer, '同一问题在 1/10 和 4/10 下仍复用了相同回答')
  const liveAnswerLength = page.getByLabel('实时回答种类')
  await liveAnswerLength.selectOption('brief')
  await page.getByText('回答种类已生效：简短提示', { exact: true }).waitFor({ timeout: 3_000 })
  await page.getByText('已切换为简短提示；正在更新当前建议。', { exact: true }).waitFor({ timeout: 3_000 })
  await page.getByText('简短提示已更新完成；后续生成会继续沿用。', { exact: true }).waitFor({ timeout: 10_000 })
  const briefAnswer = (await page.locator('.final-answer .answer-text').textContent())?.trim() ?? ''
  assert(briefAnswer !== evidenceAnswer && briefAnswer.length < evidenceAnswer.length, '实时切换回答种类未更新为更短的建议')
  assert(await page.locator('.signal-flow.listening').isVisible(), '实时监听信号未显示')
  const liquidWave = page.locator('.signal-flow [data-live-wave="true"]')
  assert(await liquidWave.isVisible(), '未渲染液态声音信号画布')
  const wavePaint = await liquidWave.evaluate(async (canvas) => {
    const checksum = () => {
      const context = canvas.getContext('2d')
      if (!context) return 0
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
      let total = 0
      for (let index = 0; index < data.length; index += 16) {
        total += data[index] * 3 + data[index + 1] * 5 + data[index + 2] * 7 + data[index + 3]
      }
      return total
    }
    const initial = checksum()
    await new Promise((resolve) => window.setTimeout(resolve, 260))
    const middle = checksum()
    await new Promise((resolve) => window.setTimeout(resolve, 260))
    return { initial, middle, later: checksum(), mode: canvas.getAttribute('data-signal-mode') }
  })
  assert(wavePaint.initial > 0 && new Set([wavePaint.initial, wavePaint.middle, wavePaint.later]).size > 1, `液态声音信号未持续绘制：${JSON.stringify(wavePaint)}`)
  await page.screenshot({ path: path.join(artifactDir, 'e2e-live-reference.png'), fullPage: false, scale: 'css' })
  await page.screenshot({ path: path.join(artifactDir, 'e2e-aurora-flow-a.png'), fullPage: false, scale: 'css' })
  await page.waitForTimeout(1_600)
  await page.screenshot({ path: path.join(artifactDir, 'e2e-aurora-flow-b.png'), fullPage: false, scale: 'css' })
  const transcriptionControl = page.getByRole('button', { name: '暂停转写' })
  await transcriptionControl.hover()
  const controlFeedback = await transcriptionControl.evaluate((element) => getComputedStyle(element, '::after').animationName)
  assert(controlFeedback.includes('control-sheen'), '暂停转写按钮缺少悬停反馈动效')

  await page.getByRole('button', { name: '暂停生成' }).click()
  assert(await page.getByText('自动生成已暂停', { exact: true }).isVisible(), '暂停自动生成未生效')
  await page.screenshot({ path: path.join(artifactDir, 'e2e-aurora-paused.png'), fullPage: false, scale: 'css' })
  const pausedAuroraState = await page.evaluate(() => ({
    main: getComputedStyle(document.querySelector('.aurora-field')).animationName,
    upper: getComputedStyle(document.querySelector('.aurora-field'), '::before').display,
    lower: getComputedStyle(document.querySelector('.aurora-field'), '::after').display,
    panelBlur: getComputedStyle(document.querySelector('.answer-panel')).backdropFilter
  }))
  assert(pausedAuroraState.main === 'none' && pausedAuroraState.upper === 'none' && pausedAuroraState.lower === 'none' && pausedAuroraState.panelBlur === 'none', `面试运行时未启用静态合成防闪屏策略：${JSON.stringify(pausedAuroraState)}`)
  await page.getByPlaceholder('输入测试问题…').fill('Tell me about your most relevant project?')
  await page.getByTitle('提交测试问题').click()
  assert(await page.getByText('Tell me about your most relevant project?', { exact: true }).isVisible(), '暂停生成时转写未继续保存')
  await page.getByRole('button', { name: '恢复生成' }).click()
  await page.locator('.transcript-item').filter({ hasText: '你在过去的项目中遇到过最有挑战的问题是什么，你是怎么解决的？' }).last().waitFor({ timeout: 8_000 })
  await page.waitForTimeout(3_000)
  await page.getByPlaceholder('输入测试问题…').fill('Tell me about a time you resolved a difficult project conflict.')
  await page.getByTitle('提交测试问题').click()
  await page.locator('.question-card strong').filter({ hasText: 'Tell me about a time you resolved a difficult project conflict.' }).waitFor({ timeout: 5_000 })
  await page.waitForTimeout(180)
  await page.screenshot({ path: path.join(artifactDir, 'e2e-question-capture.png'), fullPage: false, scale: 'css' })
  await page.getByText(/自动 · English \d+%/).waitFor({ timeout: 9_000 })
  await page.getByText('STAR answer', { exact: true }).waitFor({ timeout: 5_000 })
  const reflectionReady = await page.waitForFunction(
    () => document.querySelector('.final-answer .answer-text')?.textContent?.includes('Reflection —') ?? false,
    undefined,
    { timeout: 15_000 }
  ).then(() => true).catch(() => false)
  const streamedEnglishAnswer = (await page.locator('.final-answer .answer-text').textContent())?.trim() ?? ''
  assert(reflectionReady, `英文 STAR 回答未完成：${JSON.stringify({ question: await page.locator('.question-card strong').textContent(), answer: streamedEnglishAnswer, status: await page.locator('.status-strip').textContent() })}`)
  await page.waitForFunction(() => document.querySelectorAll('.follow-up-card li').length === 3, undefined, { timeout: 5_000 })
  assert((await page.locator('.follow-up-card li').count()) === 3, '追问预测数量不是 3 条')
  await page.getByTitle('多模型回答对比').click()
  assert(await page.getByText('多模型回答对比', { exact: true }).isVisible(), '多模型对比面板未打开')
  await page.getByRole('button', { name: '开始对比' }).click()
  await page.getByText('请先为 DeepSeek 配置 API Key', { exact: true }).waitFor({ timeout: 5_000 })
  assert((await page.locator('.comparison-result').count()) === 2, '默认对比结果不是 2 列')
  assert((await page.locator('.comparison-result.done').count()) === 1, '当前答案未进入对比结果')
  assert((await page.locator('.comparison-result.error').count()) === 1, '单模型失败未被独立显示')
  await page.locator('.comparison-panel').screenshot({ path: path.join(artifactDir, 'e2e-model-comparison.png') })
  // A newly recognised interviewer question correctly invalidates (and
  // closes) an old comparison. The test has already asserted the comparison
  // result above, so only close it when it is still the active panel.
  const comparisonClose = page.locator('.comparison-panel').getByTitle('关闭模型对比')
  if (await comparisonClose.isVisible().catch(() => false)) await comparisonClose.click()

  const transcriptCount = await page.locator('.transcript-item').count()
  await page.getByRole('button', { name: '暂停转写' }).click()
  assert(await page.getByText('转写已暂停', { exact: true }).isVisible(), '暂停转写状态未生效')
  assert(await page.locator('.signal-flow.paused').isVisible(), '暂停后声音信号未冻结')
  await page.getByPlaceholder('输入测试问题…').fill('这条暂停期间的内容不应写入')
  await page.getByTitle('提交测试问题').click()
  assert(await page.locator('.transcript-item').count() === transcriptCount, '暂停转写后仍写入了新文本')
  await page.getByRole('button', { name: '恢复转写' }).click()
  await page.getByRole('button', { name: '暂停转写' }).waitFor({ timeout: 3_000 })
  await page.waitForTimeout(240)
  await page.getByPlaceholder('输入测试问题…').fill('恢复转写验证文本')
  await page.getByTitle('提交测试问题').click()
  await page.getByText('恢复转写验证文本', { exact: true }).waitFor({ timeout: 3_000 })
  assert(await page.getByText('恢复转写验证文本', { exact: true }).isVisible(), '恢复转写后未继续写入文本')
  await page.waitForTimeout(700)
  await page.getByPlaceholder('输入测试问题…').fill('我们团队平时比较重视跨部门协作。')
  await page.getByTitle('提交测试问题').click()
  await page.getByText('AI 聊天辅助', { exact: true }).waitFor({ timeout: 5_000 })
  await page.locator('.chat-assistance-notice').waitFor({ state: 'visible', timeout: 5_000 })
  await page.getByText('聊天辅助建议（请核实后自行表达）', { exact: true }).waitFor({ timeout: 10_000 })
  await page.waitForFunction(
    () => document.querySelector('.final-answer .answer-text')?.textContent?.includes('可选表达（请核实后自行说出）') ?? false,
    undefined,
    { timeout: 10_000 }
  )
  assert((await page.locator('.final-answer .answer-text').textContent())?.includes('可选表达（请核实后自行说出）'), '聊天状态未生成透明表达建议')
  assert(!(await page.locator('.outline-card').isVisible()), '聊天状态错误保留了上一题的答案骨架')
  assert((await page.locator('.basis-badge').count()) > 0, '缺少回答来源标签')
  await page.getByTitle('收起回答详情').click()
  assert(!(await page.locator('.outline-card').isVisible()), '回答详情折叠未生效')
  assert(await page.locator('.final-answer').isVisible(), '折叠详情后不应隐藏当前完整回答')
  await page.getByTitle('展开回答详情').click()

  await page.getByRole('button', { name: '极简面板' }).click()
  assert(!(await page.locator('.sidebar').isVisible()), '极简面板未隐藏侧栏')
  assert(!(await page.locator('.transcript-panel').isVisible()), '极简面板未隐藏转写详情')
  assert(await page.locator('.answer-panel').isVisible(), '极简面板错误隐藏了答案')
  assert(!(await page.locator('.answer-panel > .panel-header').isVisible()), '极简面板未隐藏模型与详情工具栏')
  assert(!(await page.locator('.answer-badges').isVisible()), '极简面板仍显示辅助徽标')
  assert(!(await page.locator('.follow-up-card').isVisible()), '极简面板仍显示追问详情')
  assert(!(await page.locator('.general-warning').isVisible()), '极简面板仍显示资料详情提示')
  assert(await page.locator('.question-card').isVisible() && await page.locator('.final-answer').isVisible(), '极简面板未保留当前问题和完整回答')
  await page.waitForFunction(
    () => window.innerWidth <= 560 * window.devicePixelRatio && window.innerHeight <= 640 * window.devicePixelRatio,
    undefined,
    { timeout: 3_000 }
  )
  const compactViewport = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    scale: window.devicePixelRatio
  }))
  assert(
    compactViewport.width <= 560 * compactViewport.scale && compactViewport.height <= 640 * compactViewport.scale,
    `极简窗口尺寸未缩小：${JSON.stringify(compactViewport)}`
  )
  await page.screenshot({ path: path.join(artifactDir, 'e2e-compact.png'), fullPage: true })
  await page.keyboard.press('Control+Shift+M')
  assert(await page.locator('.sidebar').isVisible(), '恢复完整面板失败')
  await page.keyboard.press('Control+Shift+Space')
  assert(await page.getByRole('button', { name: '恢复生成' }).isVisible(), '暂停生成快捷键未生效')
  await page.keyboard.press('Control+Shift+Space')
  assert(await page.getByRole('button', { name: '暂停生成' }).isVisible(), '恢复生成快捷键未生效')
  await page.screenshot({ path: path.join(artifactDir, 'e2e-live.png'), fullPage: false, scale: 'css' })
  const motionState = await page.evaluate(async () => {
    const field = document.querySelector('.aurora-field')
    const snapshot = () => ({
      main: getComputedStyle(field).backgroundPosition,
      upper: getComputedStyle(field, '::before').backgroundPosition,
      lower: getComputedStyle(field, '::after').backgroundPosition
    })
    const initial = snapshot()
    await new Promise((resolve) => window.setTimeout(resolve, 750))
    return {
      aurora: getComputedStyle(field).animationName,
      upper: getComputedStyle(field, '::before').animationName,
      lower: getComputedStyle(field, '::after').animationName,
       signalMode: document.querySelector('[data-live-wave="true"]')?.getAttribute('data-signal-mode'),
      capture: document.querySelectorAll('.question-capture-flight').length,
      initial,
      later: snapshot()
    }
  })
  assert(motionState.aurora === 'none', '面试运行时主背景不应继续运行动画')
  assert(motionState.upper === 'none' && motionState.lower === 'none', '面试运行时不应保留高风险的叠加极光图层')
  assert(JSON.stringify(motionState.initial) === JSON.stringify(motionState.later), '面试运行时背景不应继续位移，避免闪屏')
  assert(motionState.signalMode, '声音状态信号动态未启用')
  assert(motionState.capture === 0, '问题不应再通过飞入动画进入 AI 卡片')

  await page.getByRole('button', { name: '资料库' }).click()
  await page.getByTestId('active-interview-dock').waitFor({ state: 'visible', timeout: 3_000 })
  assert(await page.getByText('面试资料', { exact: true }).isVisible(), '切换资料库后页面未正确显示')
  assert(await page.getByTestId('active-interview-dock').getByText(/正在|已捕获|AI 建议/).isVisible(), '切页后没有保留进行中的面试状态')
  await page.getByTestId('active-interview-dock').screenshot({ path: path.join(artifactDir, 'e2e-interview-dock.png') })
  await page.getByTestId('active-interview-dock').click()
  await page.getByRole('button', { name: '暂停转写' }).waitFor({ timeout: 3_000 })
  assert(await page.locator('.final-answer .answer-text').isVisible(), '返回实时面试后没有恢复原会话内容')

  const endInterviewStartedAt = Date.now()
  await page.getByRole('button', { name: '结束面试' }).click()
  await page.getByText('历史面试', { exact: true }).waitFor({ timeout: 3_000 })
  assert(Date.now() - endInterviewStartedAt < 1_500, '结束面试后未在 1.5 秒内进入复盘')
  assert(await page.locator('.session-exit-layer').count() === 0, '结束面试后不应显示会阻塞页面的整理遮罩')
  assert(await page.getByText('历史面试', { exact: true }).isVisible(), '历史复盘页未正确加载')
  assert(await page.getByText('综合准备度', { exact: true }).isVisible(), '缺少面试后准备度评分')
  assert(await page.getByText('评分仅反映本地记录中的转写完整度、AI 建议结构和资料支撑，不代表面试表现，也不评价未转写的真实口头回答。', { exact: true }).isVisible(), '缺少复盘评分边界说明')
  assert(await page.getByText('逐题复盘已建立', { exact: false }).isVisible(), '复盘概览未说明三类评价已关联到具体题目')
  await page.getByRole('tab', { name: /问答回合/ }).click()
  const historyAnswers = page.locator('.history-answer')
  await page.waitForFunction(() => document.querySelectorAll('.history-answer').length > 0, undefined, { timeout: 5_000 })
  assert(await historyAnswers.first().isVisible(), '结束面试后没有保留已生成的回答')
  await historyAnswers.first().getByTitle('标记为重点').click()
  assert(await historyAnswers.first().getByTitle('取消重点').isVisible(), '历史问题重点标记未保存到界面')
  assert(await historyAnswers.first().getByText('本题复盘', { exact: true }).isVisible(), '每个问答回合缺少逐题复盘')
  assert(await historyAnswers.first().getByText('建议改进', { exact: true }).isVisible(), '逐题复盘缺少具体改进项')
  await page.screenshot({ path: path.join(artifactDir, 'e2e-history-rounds.png'), fullPage: true })
  assert(await page.getByRole('button', { name: 'Markdown' }).isVisible(), '缺少 Markdown 导出入口')
  assert(await page.getByRole('button', { name: 'TXT' }).isVisible(), '缺少 TXT 导出入口')
  await page.getByRole('tab', { name: '复盘概览' }).click()
  await page.locator('.review-hero').waitFor({ state: 'visible', timeout: 3_000 })
  await page.locator('.review-hero').screenshot({ path: path.join(artifactDir, 'e2e-session-review-score.png') })
  await page.screenshot({ path: path.join(artifactDir, 'e2e-history-review.png'), fullPage: true })
  await page.getByRole('button', { name: '删除' }).click()
  assert(await page.getByRole('button', { name: '确认删除' }).isVisible(), '删除历史记录缺少二次确认')

  await page.getByRole('button', { name: '设置' }).click()
  await page.getByText('语音识别方式', { exact: true }).waitFor({ timeout: 3_000 })
  assert(await page.getByText('语音识别方式', { exact: true }).isVisible(), '设置页未正确加载')
  assert(await page.getByText('本地 FunASR', { exact: true }).isVisible(), '缺少本地 FunASR 选项')
  assert(await page.getByText('云端分片兼容', { exact: true }).isVisible(), '缺少云端分片兼容选项')
  assert(await page.getByText('云端实时流', { exact: true }).isVisible(), '缺少云端原生实时流选项')
  await page.getByText('本地 FunASR', { exact: true }).click()
  await page.getByText('准备/修复组件', { exact: true }).waitFor({ timeout: 5_000 })
  assert(await page.getByText('快速检查', { exact: true }).isVisible(), '缺少不下载模型的 FunASR 快速检查入口')
  assert(await page.getByText(/应用打开后会自动在后台准备组件并预热模型/, { exact: false }).isVisible(), '缺少 FunASR 自动预热说明')
  assert(await page.locator('.runtime-status').isVisible(), '缺少本地 FunASR 实时状态卡')
  assert(await page.getByText('异常退出后自动重启', { exact: true }).isVisible(), '缺少 FunASR 生命周期设置')
  await page.getByText('云端实时流', { exact: true }).click()
  assert(await page.locator('.realtime-note strong').getByText('OpenAI · GPT Live Transcribe', { exact: true }).isVisible(), '缺少实时流预设说明')
  const realtimePreset = page.getByLabel('实时转写预设')
  assert(await realtimePreset.inputValue() === 'openai-live', 'OpenAI 实时预设不是默认值')
  await realtimePreset.selectOption('dashscope-paraformer')
  const realtimeProtocol = page.getByLabel('流式协议')
  assert(await realtimeProtocol.inputValue() === 'dashscope-paraformer', '阿里云 Paraformer 预设未切换协议')
  assert(await page.getByLabel('WebSocket 地址').inputValue() === 'wss://dashscope.aliyuncs.com/api-ws/v1/inference', '阿里云 Paraformer 地址错误')
  assert(await page.getByLabel('模型', { exact: true }).first().inputValue() === 'paraformer-realtime-v2', '阿里云 Paraformer 模型错误')
  const protocolOptions = await realtimeProtocol.locator('option').allTextContents()
  assert(protocolOptions.includes('OpenAI Realtime'), '缺少 OpenAI Realtime 适配器')
  assert(protocolOptions.includes('阿里云 Paraformer'), '缺少阿里云 Paraformer 适配器')
  assert(protocolOptions.includes('自定义 JSON WebSocket'), '缺少自定义流式适配器')
  await realtimePreset.selectOption('openai-live')
  await page.getByText('云端分片兼容', { exact: true }).click()
  const cloudPreset = page.getByLabel('分片转写预设')
  const cloudPresetOptions = await cloudPreset.locator('option').allTextContents()
  assert(cloudPresetOptions.some((item) => item.includes('Groq')), '缺少 Groq Whisper 分片转写预设')
  assert(cloudPresetOptions.some((item) => item.includes('硅基流动')), '缺少硅基流动分片转写预设')
  await cloudPreset.selectOption('siliconflow-sensevoice')
  assert(await page.getByLabel('转写接口').inputValue() === 'https://api.siliconflow.cn/v1/audio/transcriptions', '硅基流动转写地址错误')
  assert(await page.getByLabel('模型', { exact: true }).first().inputValue() === 'FunAudioLLM/SenseVoiceSmall', 'SenseVoice 模型错误')
  assert(await page.getByText('硅基流动 API Key · 未配置', { exact: true }).isVisible(), '缺少 ASR 独立密钥入口')
  await page.locator('.settings-section').first().screenshot({ path: path.join(artifactDir, 'e2e-asr-presets.png') })
  await cloudPreset.selectOption('openai-fast')
  const autoLanguage = page.getByRole('button', { name: /自动判断/ })
  const chineseLanguage = page.getByRole('button', { name: /中文锁定/ })
  const englishLanguage = page.getByRole('button', { name: /英文锁定/ })
  assert(await autoLanguage.isVisible() && await chineseLanguage.isVisible() && await englishLanguage.isVisible(), '缺少自动、中文、英文三档语言模式')
  assert((await autoLanguage.getAttribute('class'))?.includes('selected'), '语言默认值不是自动判断')
  await englishLanguage.click()
  assert((await englishLanguage.getAttribute('class'))?.includes('selected'), '英文锁定未生效')
  await autoLanguage.click()
  assert((await autoLanguage.getAttribute('class'))?.includes('selected'), '恢复自动语言模式失败')
  await page.locator('.language-mode-block').first().screenshot({ path: path.join(artifactDir, 'e2e-language-mode.png') })
  const audioRouting = page.getByLabel('音频使用方式')
  const speakerRouting = audioRouting.getByRole('button', { name: /电脑外放 · 双通道可选/ })
  const headphoneRouting = audioRouting.getByRole('button', { name: /耳机 · 双通道/ })
  const phoneRouting = audioRouting.getByRole('button', { name: /手机\/电话 · 单麦克风/ })
  assert((await speakerRouting.getAttribute('class'))?.includes('selected'), '默认音频使用方式应为电脑外放')
  assert(!(await page.getByRole('checkbox', { name: '转写求职者声音' }).isDisabled()), '电脑外放时应允许用户按需启用求职者麦克风转写')
  await headphoneRouting.click()
  assert((await headphoneRouting.getAttribute('class'))?.includes('selected'), '耳机双通道切换未生效')
  assert(!(await page.getByRole('checkbox', { name: '转写求职者声音' }).isDisabled()), '耳机双通道下应允许启用求职者转写')
  await phoneRouting.click()
  assert((await phoneRouting.getAttribute('class'))?.includes('selected'), '手机通话单麦克风模式切换未生效')
  assert(await page.getByRole('checkbox', { name: '转写求职者声音' }).isDisabled(), '手机通话模式不应伪造候选人声道')
  const voiceprintToggle = page.getByRole('checkbox', { name: '手机模式本人声纹验证' })
  assert(await voiceprintToggle.isDisabled(), '非本地 ASR 下不应开放本地声纹验证')
  await page.getByText('本地 FunASR', { exact: true }).click()
  await page.getByText('准备/修复组件', { exact: true }).waitFor({ timeout: 5_000 })
  assert(!(await voiceprintToggle.isDisabled()), '本地 FunASR 手机模式下应允许开启本人声纹验证')
  assert(!(await voiceprintToggle.isChecked()), '本人声纹验证默认应关闭')
  await voiceprintToggle.check()
  assert(await voiceprintToggle.isChecked(), '本人声纹验证开关未保存')
  await page.getByRole('tab', { name: '模型与回答' }).click()
  assert(await page.getByText('温度（0～2）', { exact: true }).isVisible(), '缺少模型温度设置')
  assert(await page.getByText('最大输出 Token（64～8192）', { exact: true }).isVisible(), '缺少最大输出长度设置')
  assert(await page.getByText('回答偏好', { exact: true }).isVisible(), '缺少自定义回答指令')
  await page.getByRole('button', { name: '测试当前模型' }).click()
  await page.getByText('演示模型可用', { exact: true }).waitFor({ timeout: 5_000 })
  await page.getByRole('tab', { name: '实时控制' }).click()
  const opacity = page.getByLabel('窗口透明度')
  await opacity.fill('75')
  assert(await opacity.inputValue() === '75', '窗口透明度设置未保存到界面')
  await page.screenshot({ path: path.join(artifactDir, 'e2e-settings.png'), fullPage: true })

  await page.getByRole('button', { name: '资料库' }).click()
  await page.getByText('面试资料', { exact: true }).waitFor({ timeout: 3_000 })
  assert(await page.getByText('面试资料', { exact: true }).isVisible(), '资料库页面未正确加载')
  assert(await page.getByText('资料默认仅保存在本机', { exact: true }).isVisible(), '缺少本地隐私提示')
  await page.getByRole('tab', { name: '本地用户画像' }).click()
  assert(await page.getByText('可追溯的资料摘要', { exact: true }).isVisible(), '资料库未提供独立的本地用户画像入口')
  assert(await page.getByRole('button', { name: /查看.*条|查看推断依据|查看.*关联题目/ }).count() > 0, '用户画像缺少可查看详情入口')
  await page.getByRole('button', { name: /查看.*条|查看推断依据|查看.*关联题目/ }).first().click()
  await page.getByRole('dialog').waitFor({ state: 'visible', timeout: 3_000 })
  await page.getByRole('dialog').screenshot({ path: path.join(artifactDir, 'e2e-profile-detail.png') })
  await page.getByRole('button', { name: '关闭详情' }).click()
  await page.getByRole('tab', { name: '导入与 OCR' }).click()
  assert(await page.getByText('扫描 PDF 与图片 OCR', { exact: true }).isVisible(), '缺少本地 OCR 状态卡')
  assert(await page.getByRole('button', { name: '准备本地 OCR' }).isVisible(), '缺少本地 OCR 准备入口')

  await page.waitForTimeout(520)
  await page.screenshot({ path: path.join(artifactDir, 'e2e-documents.png'), fullPage: true })
  process.stdout.write(JSON.stringify({
    passed: true,
    answerCharacters: answerText.length,
    checked: ['应用启动', '放大窗口静态背景降级', '原生全屏静态背景降级', '演示转写', '液态声音信号绘制', '跨 Tab 面试悬浮窗与会话恢复', '问题识别', '中英文混说与三档锁定', '0.5 对话状态与透明聊天辅助', '问题置信度', '十档资料约束差异与热更新', '实时回答种类热切换', '首页模型下拉高对比主题', '无问题飞入动画', '暂停转写与生成', 'STAR 与直接回答结构', '追问预测', '多模型并行与独立失败', '流式答案', '依据提示与评分', '来源标签', '回答详情折叠', '极简面板与快捷键', '历史搜索与重点标记', '面试后评分与边界说明', 'Markdown/TXT 导出入口', '窗口透明度', '模型参数与连接测试', '更多 ASR 预设与 Paraformer', '手机通话单麦克风模式与本人声纹开关', '设置页', 'OCR 状态与资料库']
  }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(testProfile, { recursive: true, force: true })
}
