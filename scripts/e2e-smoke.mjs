import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { waitForCondition } from './lib/wait-for-condition.mjs'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const packagedExecutable = process.env.E2E_EXECUTABLE?.trim()
const electronExecutable = packagedExecutable || require('electron')
const testProfile = await mkdtemp(path.join(tmpdir(), 'interview-copilot-e2e-'))
const artifactDir = process.env.SPARKCUE_E2E_ARTIFACT_DIR?.trim() ? path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR) : path.join(projectDir, 'work')
let application
let finishing = false
const personalAcceptance = process.env.SPARKCUE_PERSONAL_ACCEPTANCE === '1'
const visualLimitations = []
function verifyVisualTarget(condition, message) {
  if (condition) return
  if (!personalAcceptance) throw new Error(message)
  visualLimitations.push(message)
  console.warn(`[personal-candidate limitation] ${message}`)
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

try {
  await mkdir(artifactDir, { recursive: true })
  await writeFile(path.join(testProfile, 'interview-state.json'), JSON.stringify({
    documents: [
      {
        id: 'e2e-resume', rootId: 'e2e-resume', version: 1, shortId: 'CV-E2E-0001', contentHash: 'e2e-resume-hash',
        name: '验收候选人-简历.pdf', type: 'resume', createdAt: 1_725_000_000_000,
        content: '专业技能\n产品设计、用户研究、数据分析\n\n工作经历\n负责产品需求拆解、跨团队协作和版本复盘。\n\n项目经历\n负责实时语音产品的流程优化和用户反馈闭环。'
      },
      {
        id: 'e2e-jd', rootId: 'e2e-jd', version: 1, shortId: 'JD-E2E-0001', contentHash: 'e2e-jd-hash',
        name: '验收科技-产品经理 JD.txt', type: 'job-description', createdAt: 1_725_000_100_000,
        content: '公司信息\n验收科技\n\n岗位职责\n负责产品策略、需求分析和跨团队交付。\n\n任职要求\n具备产品设计、用户研究和数据分析能力。',
        metadata: { jobDescription: { companyName: '验收科技', jobTitle: '产品经理', jobRequirements: '具备产品设计、用户研究和数据分析能力。' } }
      },
      {
        id: 'e2e-portfolio', rootId: 'e2e-portfolio', version: 1, shortId: 'PF-E2E-0001', contentHash: 'e2e-portfolio-hash',
        name: '作品集首页截图.png', type: 'portfolio', createdAt: 1_725_000_200_000,
        content: '图片 OCR：展示用户研究、信息架构和关键流程设计成果。'
      },
      {
        id: 'e2e-project', rootId: 'e2e-project', version: 1, shortId: 'PRJ-E2E-0001', contentHash: 'e2e-project-hash',
        name: '实时语音项目复盘.md', type: 'project', createdAt: 1_725_000_300_000,
        content: '# 实时语音项目\n\n负责问题识别、回答生成与体验复盘。'
      },
      {
        id: 'e2e-supplement', rootId: 'e2e-supplement', version: 1, shortId: 'SUP-E2E-0001', contentHash: 'e2e-supplement-hash',
        name: '补充项目经历.docx', type: 'other', createdAt: 1_725_000_400_000,
        content: '补充的项目经历与跨团队协作说明。'
      }
    ],
    importFeedback: [], sessions: [], settings: { uiTheme: 'clear', asr: { mode: 'demo', localAutoStart: false } }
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
  application.on('close', () => { if (!finishing) console.error('[electron] application closed during E2E') })
  page.on('close', () => { if (!finishing) console.error('[renderer] main page closed during E2E') })
  page.on('pageerror', (error) => console.error('[renderer error]', error.message))
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) console.error(`[renderer ${message.type()}]`, message.text())
  })
  await application.evaluate(({ BrowserWindow }) => {
    const mainWindow = BrowserWindow.getAllWindows()[0]
    mainWindow?.setContentSize(1586, 992)
  })
  await page.waitForFunction(() => window.innerWidth === 1586 && window.innerHeight === 992, undefined, { timeout: 3_000 })
  await page.getByTestId('window-chrome').getByText('SparkCue', { exact: true }).waitFor({ timeout: 15_000 })
  const promptWorkspace = await page.evaluate(() => window.interviewApi.prompts.load())
  assert(promptWorkspace.schemaVersion === 1 && promptWorkspace.schemes.length >= 1 && promptWorkspace.versions.length >= 1, '0.5.5 Prompt 工作区未完成首次迁移')
  const activePromptScheme = promptWorkspace.schemes.find((scheme) => scheme.id === promptWorkspace.currentSchemeId)
  const activePromptVersion = promptWorkspace.versions.find((version) => version.id === activePromptScheme?.activeVersionId)
  assert(promptWorkspace.templateRevision === 'sparkcue-0.5.5-default-v1' && activePromptVersion?.templateRevision === 'sparkcue-0.5.5-default-v1', '新安装未启用 0.5.5 正式系统模板')
  assert(activePromptVersion.snapshot.groundingPrompts['5'].prompt.includes('## 资料使用') && !promptWorkspace.templateUpdate, '十档正式 Prompt 内容或新安装更新状态错误')
  await page.evaluate((workspace) => window.interviewApi.prompts.save(workspace), promptWorkspace)
  const persistedPromptWorkspace = JSON.parse(await readFile(path.join(testProfile, 'prompt-workspace.json'), 'utf8'))
  assert(persistedPromptWorkspace.mode === 'basic' && persistedPromptWorkspace.reviewBeforeSend === false && persistedPromptWorkspace.currentSchemeId === promptWorkspace.currentSchemeId, 'Prompt 工作区普通模式或发送前审阅默认值未通过 IPC 原子保存')
  assert(!(await readdir(testProfile)).some((name) => name.endsWith('.tmp')), 'Prompt 工作区原子保存遗留临时文件')
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.maximize())
  await page.locator('.app-shell.display-expanded').waitFor({ state: 'visible', timeout: 5_000 })
  const expandedFluid = page.getByTestId('fluid-ink-backdrop')
  assert(await expandedFluid.isVisible(), '放大窗口后全局液态画布未保留')
  assert(['webgl', 'canvas'].includes(await expandedFluid.getAttribute('data-fluid-renderer')), '放大窗口后流体画布未选择可用渲染器')
  await application.evaluate(({ BrowserWindow }) => {
    const mainWindow = BrowserWindow.getAllWindows()[0]
    mainWindow?.unmaximize()
    mainWindow?.setContentSize(1586, 992)
  })
  await page.locator('.app-shell.display-expanded').waitFor({ state: 'detached', timeout: 5_000 })
  await page.waitForFunction(() => window.innerWidth === 1586 && window.innerHeight === 992, undefined, { timeout: 3_000 })
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setFullScreen(true))
  await page.locator('.app-shell.display-expanded').waitFor({ state: 'visible', timeout: 5_000 })
  assert(await expandedFluid.isVisible(), '原生全屏后全局液态画布未保留')
  await application.evaluate(({ BrowserWindow }) => {
    const mainWindow = BrowserWindow.getAllWindows()[0]
    mainWindow?.setFullScreen(false)
    mainWindow?.setContentSize(1586, 992)
  })
  await page.locator('.app-shell.display-expanded').waitFor({ state: 'detached', timeout: 5_000 })
  await page.waitForFunction(() => window.innerWidth === 1586 && window.innerHeight === 992, undefined, { timeout: 3_000 })
  assert(await page.getByRole('button', { name: '开始面试' }).isVisible(), '实时面试页未正确加载')
  assert(await page.getByText('SparkCue', { exact: true }).first().isVisible(), '品牌名称未显示为 SparkCue')
  assert(await page.getByRole('img', { name: 'SparkCue 标志' }).isVisible(), '左侧 SparkCue 标志未显示')
  assert((await page.title()) === 'SparkCue · 为面试来点灵感', '窗口文档标题未更新为 SparkCue')
  assert(await page.getByTestId('window-chrome').isVisible(), '沉浸式窗口顶框未显示')
  assert(await page.getByRole('button', { name: '最小化窗口' }).isVisible(), '窗口最小化按钮未显示')
  assert(await page.getByRole('button', { name: /最大化窗口|还原窗口/ }).isVisible(), '窗口最大化按钮未显示')
  assert(await page.getByRole('button', { name: '关闭窗口' }).isVisible(), '窗口关闭按钮未显示')
  const windowChromeTheme = await page.getByTestId('window-chrome').evaluate((element) => {
    const style = getComputedStyle(element)
    return { background: style.backgroundColor, borderWidth: style.borderBottomWidth, position: style.position, blur: style.backdropFilter }
  })
  assert(windowChromeTheme.background.startsWith('rgba(') && windowChromeTheme.position === 'absolute' && windowChromeTheme.blur.includes('blur') && windowChromeTheme.borderWidth === '0px', `沉浸式顶框未融入全局液态画布：${JSON.stringify(windowChromeTheme)}`)
  const fluidBackdrop = page.getByTestId('fluid-ink-backdrop')
  assert(await fluidBackdrop.isVisible(), '根页面全局液态画布未显示')
  const fluidRenderer = await fluidBackdrop.getAttribute('data-fluid-renderer')
  assert(['webgl', 'canvas'].includes(fluidRenderer), `未启用 WebGL2 或 Canvas 降级渲染器：${fluidRenderer}`)
  const fluidSimulation = await fluidBackdrop.getAttribute('data-fluid-simulation')
  assert(fluidSimulation === (fluidRenderer === 'webgl' ? 'stable-fluid' : 'reference-smoke-fallback'), `流体渲染路径标记错误：${fluidSimulation}`)
  assert(await fluidBackdrop.getAttribute('data-fluid-sources') === '7', '流体画布未启用七组独立丝状水墨流')
  const fluidScene = await fluidBackdrop.evaluate((element) => ({
    state: element.dataset.fluidState,
    generation: Number(element.dataset.fluidStateGeneration ?? 0),
    windowMs: Number(element.dataset.fluidStateWindowMs ?? 0),
    until: Number(element.dataset.fluidStateUntil ?? 0)
  }))
  assert(Boolean(fluidScene.state) && fluidScene.generation >= 1 && fluidScene.windowMs >= 45_000 && fluidScene.until > 0, `流体背景未建立 45–75 秒随机长周期状态：${JSON.stringify(fluidScene)}`)
  const fluidInstance = await fluidBackdrop.getAttribute('data-fluid-instance')
  assert(Boolean(fluidInstance) && Boolean(await fluidBackdrop.getAttribute('data-fluid-seed')), '流体背景没有使用加密随机种子或稳定实例标识')
  await page.waitForFunction(() => document.querySelector('[data-testid="fluid-ink-backdrop"]')?.getAttribute('data-fluid-reference') === 'purple-white-fluid-reference', undefined, { timeout: 5_000 })
  for (const quality of ['performance', 'balanced', 'high']) {
    await fluidBackdrop.evaluate((element, requestedQuality) => element.dispatchEvent(new CustomEvent('fluid-quality-request', { detail: requestedQuality })), quality)
    await page.waitForFunction((expected) => document.querySelector('[data-testid="fluid-ink-backdrop"]')?.getAttribute('data-fluid-quality') === expected, quality, { timeout: 1_000 })
  }
  // This gate measures foreground presentation, not Chromium's intentional
  // background throttling when another test/application has taken focus.
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.focus())
  await page.bringToFront()
  await page.waitForTimeout(1_000)
  const performanceStart = await fluidBackdrop.evaluate((element) => ({ frame: Number(element.dataset.fluidFrame ?? 0), at: performance.now() }))
  await page.waitForTimeout(5_000)
  const performanceEnd = await fluidBackdrop.evaluate((element) => ({
    frame: Number(element.dataset.fluidFrame ?? 0),
    at: performance.now(),
    fps: Number(element.dataset.fluidFps ?? 0),
    quality: element.dataset.fluidQuality,
    frameTime: Number(element.dataset.fluidFrameTime ?? 0),
    p95: Number(element.dataset.fluidFrameP95 ?? 0),
    visibility: document.visibilityState, focused: document.hasFocus()
  }))
  const measuredFluidFps = (performanceEnd.frame - performanceStart.frame) * 1_000 / (performanceEnd.at - performanceStart.at)
  assert(measuredFluidFps > 0 && performanceEnd.fps > 0 && ['high', 'balanced', 'performance'].includes(performanceEnd.quality), `流体未持续绘制或质量状态无效：${JSON.stringify({ measuredFluidFps, ...performanceEnd })}`)
  verifyVisualTarget(measuredFluidFps >= 58 && performanceEnd.fps >= 58 && performanceEnd.p95 <= 20.5, `流体未稳定达到 60Hz 自适应目标：${JSON.stringify({ measuredFluidFps, ...performanceEnd })}`)
  const fluidSamples = []
  for (let sample = 0; sample < 4; sample += 1) {
    if (sample) await page.waitForTimeout(10_000)
    const frame = await fluidBackdrop.evaluate((element) => Number(element.dataset.fluidFrame ?? 0))
    const paint = (await fluidBackdrop.screenshot()).toString('base64')
    fluidSamples.push({ frame, paint })
  }
  assert(fluidSamples.every((sample, index) => index === 0 || sample.frame > fluidSamples[index - 1].frame), `30 秒采样期间帧计数未持续增长：${JSON.stringify(fluidSamples.map(({ frame }) => frame))}`)
  assert(new Set(fluidSamples.map(({ paint }) => paint)).size === 4, '第 0、10、20、30 秒的烟墨画面出现重复')
  let continuityFrame = fluidSamples.at(-1).frame
  const verifyFluidContinuity = async (label) => {
    await page.waitForFunction((previous) => Number(document.querySelector('[data-testid="fluid-ink-backdrop"]')?.getAttribute('data-fluid-frame') ?? 0) > previous, continuityFrame, { timeout: 2_000 })
    const current = await fluidBackdrop.evaluate((element) => ({ instance: element.dataset.fluidInstance, frame: Number(element.dataset.fluidFrame ?? 0) }))
    assert(current.instance === fluidInstance && current.frame > continuityFrame, `${label}切页后背景实例被替换或帧计数归零：${JSON.stringify(current)}`)
    continuityFrame = current.frame
  }
  await fluidBackdrop.screenshot({ path: path.join(artifactDir, 'e2e-fluid-ink-ambient.png') })
  const chromeAndSidebar = await page.evaluate(() => ['.window-chrome', '.sidebar'].map((selector) => {
    const style = getComputedStyle(document.querySelector(selector))
    return { selector, background: style.backgroundColor, borderRight: style.borderRightWidth, borderBottom: style.borderBottomWidth, blur: style.backdropFilter }
  }))
  assert(chromeAndSidebar.every((surface) => surface.background.startsWith('rgba(') && surface.blur.includes('blur')), `顶框或侧栏仍使用不透明白底：${JSON.stringify(chromeAndSidebar)}`)
  assert(chromeAndSidebar[0].background === chromeAndSidebar[1].background && chromeAndSidebar[0].blur === chromeAndSidebar[1].blur, `顶框与侧栏没有使用同一个状态无关玻璃令牌：${JSON.stringify(chromeAndSidebar)}`)
  assert(chromeAndSidebar.find((surface) => surface.selector === '.sidebar')?.borderRight === '0px', `侧栏仍保留硬分割线：${JSON.stringify(chromeAndSidebar)}`)
  const globalCanvas = await page.evaluate(() => ['.app-shell', '.workspace', '.view-frame-live', '.live-page'].map((selector) => ({ selector, background: getComputedStyle(document.querySelector(selector)).backgroundColor })))
  assert(globalCanvas.every((surface) => surface.background === 'rgba(0, 0, 0, 0)'), `根页面容器仍遮住全局流体背景：${JSON.stringify(globalCanvas)}`)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForFunction(() => document.querySelector('[data-testid="fluid-ink-backdrop"]')?.getAttribute('data-motion') === 'reduced', undefined, { timeout: 3_000 })
  const reducedBefore = await fluidBackdrop.evaluate((element) => ({ bitmap: element.toDataURL('image/png'), frame: element.dataset.fluidFrame }))
  await page.waitForTimeout(360)
  const reducedAfter = await fluidBackdrop.evaluate((element) => ({ bitmap: element.toDataURL('image/png'), frame: element.dataset.fluidFrame }))
  assert(reducedBefore.bitmap === reducedAfter.bitmap && reducedBefore.frame === reducedAfter.frame, '减少动态效果启用后，流体画布仍在绘制')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.waitForFunction(() => document.querySelector('[data-testid="fluid-ink-backdrop"]')?.getAttribute('data-motion') === 'active', undefined, { timeout: 3_000 })

  const interactionSystem = await page.evaluate(() => {
    const primary = document.querySelector('.primary-button')
    const navigation = document.querySelector('nav button')
    const view = document.querySelector('.view-frame-live')
    const bindingLabel = document.querySelector('.binding-fields label')
    return {
      font: primary ? getComputedStyle(primary).fontFamily : '',
      buttonTransition: primary ? getComputedStyle(primary).transitionProperty : '',
      navTransition: navigation ? getComputedStyle(navigation).transitionProperty : '',
      viewAnimation: view ? getComputedStyle(view).animationName : '',
      bindingLabelSize: bindingLabel ? Number.parseFloat(getComputedStyle(bindingLabel).fontSize) : 0
    }
  })
  assert(interactionSystem.font.includes('Microsoft YaHei UI'), `未加载 Windows 中文界面字体栈：${interactionSystem.font}`)
  assert(interactionSystem.buttonTransition.includes('transform') && interactionSystem.navTransition.includes('transform'), `按钮或导航缺少按下反馈过渡：${JSON.stringify(interactionSystem)}`)
  assert(interactionSystem.viewAnimation === 'none', `页面切换出现已取消的整页填充或位移动画：${interactionSystem.viewAnimation}`)
  assert(interactionSystem.bindingLabelSize >= 11, `资料绑定说明文字仍过小：${interactionSystem.bindingLabelSize}px`)

  const roleField = page.getByLabel('目标岗位')
  await roleField.focus()
  await page.waitForFunction(() => {
    const input = document.querySelector('[aria-label="目标岗位"]')
    const outer = input?.closest('.role-input')
    if (!(input instanceof HTMLElement) || !(outer instanceof HTMLElement)) return false
    const inputRect = input.getBoundingClientRect()
    const outerRect = outer.getBoundingClientRect()
    const outerShadow = getComputedStyle(outer).boxShadow
    return Math.abs(inputRect.height - outerRect.height) <= 2
      && Math.abs(inputRect.right - outerRect.right) <= 16
      && /0px 0px 0px 3px/.test(outerShadow)
  }, undefined, { timeout: 2_000 })
  const roleGeometry = await roleField.evaluate((input) => {
    const outer = input.closest('.role-input')
    const inputStyle = getComputedStyle(input)
    const outerStyle = getComputedStyle(outer)
    const inputRect = input.getBoundingClientRect()
    const outerRect = outer.getBoundingClientRect()
    return {
      heightGap: Math.abs(inputRect.height - outerRect.height),
      rightGap: Math.abs(inputRect.right - outerRect.right),
      inputBorder: inputStyle.borderWidth,
      inputBackground: inputStyle.backgroundColor,
      inputShadow: inputStyle.boxShadow,
      outerShadow: getComputedStyle(outer).boxShadow,
      outerHeight: outerStyle.height
    }
  })
  assert(roleGeometry.heightGap <= 2 && roleGeometry.rightGap <= 16 && roleGeometry.inputBorder === '0px' && roleGeometry.inputBackground === 'rgba(0, 0, 0, 0)' && roleGeometry.inputShadow === 'none' && roleGeometry.outerShadow.includes('3px') && roleGeometry.outerHeight === '40px', `目标岗位仍存在框中框或尺寸未吻合：${JSON.stringify(roleGeometry)}`)
  const modelSelect = page.getByRole('button', { name: '回答模型' })
  await modelSelect.click()
  const modelMenu = page.getByRole('listbox', { name: '回答模型' })
  await modelMenu.waitFor({ state: 'visible' })
  const modelMenuTheme = await modelMenu.evaluate((element) => {
    const style = getComputedStyle(element)
    return { background: style.backgroundColor, blur: style.backdropFilter, radius: style.borderRadius, shadow: style.boxShadow }
  })
  assert(modelMenuTheme.background.startsWith('rgba(') && modelMenuTheme.blur.includes('24px') && Number.parseFloat(modelMenuTheme.radius) >= 16 && modelMenuTheme.shadow !== 'none', `模型下拉未使用紫白雾玻璃：${JSON.stringify(modelMenuTheme)}`)
  await page.screenshot({ path: path.join(artifactDir, 'e2e-model-glass-select.png'), fullPage: false, scale: 'css' })
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  await modelMenu.waitFor({ state: 'detached', timeout: 1_000 })
  await modelSelect.click()
  await page.getByRole('option', { name: 'DeepSeek', exact: true }).click()
  assert(await modelSelect.getAttribute('data-value') === 'deepseek', '模型下拉没有更新 activeProviderId')
  await modelSelect.click()
  await page.getByRole('option', { name: '演示模型（无需密钥）', exact: true }).click()
  const answerSelect = page.getByRole('button', { name: '回答种类' })
  await answerSelect.click()
  const answerMenu = page.getByRole('listbox', { name: '回答种类' })
  await answerMenu.waitFor({ state: 'visible' })
  await page.getByRole('option', { name: '标准 · 30 秒', exact: true }).click()
  assert(await answerSelect.getAttribute('data-value') === 'standard', '回答下拉没有更新 answerLength')
  await answerSelect.click()
  await page.getByRole('option', { name: '详细 · 60 秒', exact: true }).click()
  const mistToolbarSurfaces = await page.locator('.role-input, .toolbar-select, .answer-length-control').evaluateAll((elements) => elements.map((element) => {
    const style = getComputedStyle(element)
    return { background: style.backgroundColor, backgroundImage: style.backgroundImage, opacity: style.opacity, blur: style.backdropFilter }
  }))
  assert(mistToolbarSurfaces.every((surface) => surface.background.startsWith('rgba(') && surface.backgroundImage === 'none' && surface.opacity === '1' && surface.blur.includes('blur')), `首页顶部控件未使用轻薄玻璃材质：${JSON.stringify(mistToolbarSurfaces)}`)
  const readyComposition = await page.evaluate(() => {
    const read = (selector) => {
      const element = document.querySelector(selector)
      if (!element) return null
      const style = getComputedStyle(element)
      return { background: style.backgroundColor, image: style.backgroundImage, border: style.borderTopColor, radius: style.borderTopLeftRadius, blur: style.backdropFilter }
    }
    return {
      setup: read('.interview-binding-setup'),
      fields: read('.binding-fields'),
      status: read('.binding-ready-state'),
      action: read('.binding-analysis-row'),
      toolbar: read('.live-ready .live-toolbar'),
      sidebar: read('.sidebar')
    }
  })
  assert(readyComposition.setup?.background.startsWith('rgba(') && readyComposition.setup.background !== 'rgb(255, 255, 255)' && readyComposition.setup.radius === '28px' && readyComposition.setup.image === 'none' && readyComposition.setup.blur.includes('blur'), `准备页主容器未成为中等透明薄雾玻璃基座：${JSON.stringify(readyComposition)}`)
  assert(readyComposition.fields?.background === 'rgba(255, 255, 255, 0.34)' && readyComposition.fields.radius === '20px' && readyComposition.fields.blur.includes('blur'), `主简历/JD 未成为核心输入岛：${JSON.stringify(readyComposition)}`)
  assert(readyComposition.action?.background === 'rgba(250, 247, 255, 0.34)' && readyComposition.action.radius === '18px', `资料识别区未成为轻量反馈操作岛：${JSON.stringify(readyComposition)}`)
  assert(readyComposition.toolbar?.background.startsWith('rgba(') && readyComposition.toolbar.background !== 'rgb(255, 255, 255)' && readyComposition.toolbar.image === 'none' && readyComposition.toolbar.blur.includes('blur') && readyComposition.sidebar?.background === chromeAndSidebar[1].background && readyComposition.sidebar.image === 'none' && readyComposition.sidebar.blur === chromeAndSidebar[1].blur, `顶栏或侧栏未融入统一无方向玻璃层：${JSON.stringify(readyComposition)}`)
  assert(await page.getByRole('button', { name: '开始面试' }).isDisabled(), '未完成资料绑定时不应允许开始面试')
  assert(await page.getByText('绑定本场简历与 JD', { exact: true }).isVisible(), '缺少资料绑定入口')
  await page.evaluate(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })
  await page.screenshot({ path: path.join(artifactDir, 'e2e-live-setup-mist-initial.png'), fullPage: false, scale: 'css' })
  await page.getByPlaceholder('例如：产品经理').fill('产品经理')
  await page.getByLabel('主简历编号').fill('CV-E2E-0001')
  await page.getByLabel('JD 编号').fill('JD-E2E-0001')
  const supplementaryResumeSurface = await page.locator('.supplementary-resumes label').first().evaluate((element) => {
    const style = getComputedStyle(element)
    return { background: style.backgroundColor, backgroundImage: style.backgroundImage, opacity: style.opacity }
  })
  assert(supplementaryResumeSurface.background !== 'rgb(255, 255, 255)' && supplementaryResumeSurface.backgroundImage === 'none' && supplementaryResumeSurface.opacity === '1', `补充简历未使用无方向轻量资料架材质：${JSON.stringify(supplementaryResumeSurface)}`)
  await page.screenshot({ path: path.join(artifactDir, 'e2e-live-setup-opaque.png'), fullPage: false, scale: 'css' })
  const grounding = page.getByLabel('资料约束强度')
  assert(await grounding.inputValue() === '4', '资料约束默认不应是平衡档 4')
  assert(await page.locator('.live-grid').count() === 0, '开始面试前不应显示实时转写与 AI 聊天辅助空卡片')
  await page.getByRole('button', { name: '查看 10 档资料约束策略' }).click()
  await page.getByRole('dialog', { name: '10 档资料约束策略' }).waitFor({ timeout: 3_000 })
  const groundingLayerTheme = await page.locator('.grounding-strategy-layer').evaluate((element) => {
    const style = getComputedStyle(element)
    return { background: style.backgroundColor, backdropFilter: style.backdropFilter }
  })
  assert(groundingLayerTheme.background.startsWith('rgba(') && groundingLayerTheme.backdropFilter.includes('blur'), `弹窗周围没有半透明模糊遮罩：${JSON.stringify(groundingLayerTheme)}`)
  await page.screenshot({ path: path.join(artifactDir, 'e2e-grounding-overlay.png'), fullPage: false, scale: 'css' })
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
  const runningChromeAndSidebar = await page.evaluate(() => ['.window-chrome', '.sidebar'].map((selector) => {
    const style = getComputedStyle(document.querySelector(selector))
    return { selector, background: style.backgroundColor, borderRight: style.borderRightWidth, borderBottom: style.borderBottomWidth, blur: style.backdropFilter }
  }))
  assert(JSON.stringify(runningChromeAndSidebar) === JSON.stringify(chromeAndSidebar), `进入面试后顶框或侧栏材质发生变化：${JSON.stringify({ ready: chromeAndSidebar, running: runningChromeAndSidebar })}`)
  assert(await fluidBackdrop.getAttribute('data-fluid-instance') === fluidInstance, '进入面试后全局背景实例被重建')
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
  await page.getByText('资料约束已生效：1/10 · 完全约束', { exact: true }).waitFor({ timeout: 3_000 })
  await page.getByText('已切换为“完全资料约束”；正在按新策略更新当前建议。', { exact: true }).waitFor({ timeout: 3_000 })
  await page.waitForFunction(
    () => document.querySelector('.final-answer .answer-text')?.textContent?.length > 80,
    undefined,
    { timeout: 10_000 }
  )
  await page.getByText('当前建议已按此资料约束更新完成；后续生成会继续沿用。', { exact: true }).waitFor({ timeout: 10_000 })
  const strictAnswer = (await page.locator('.final-answer .answer-text').textContent())?.trim() ?? ''
  assert(strictAnswer !== answerText, '同一问题在 4/10 和 1/10 下仍复用了相同回答')
  await liveGrounding.fill('4')
  await page.getByText('资料约束已生效：4/10 · 轻度扩展', { exact: true }).waitFor({ timeout: 3_000 })
  await page.getByText('当前建议已按此资料约束更新完成；后续生成会继续沿用。', { exact: true }).waitFor({ timeout: 10_000 })
  const evidenceAnswer = (await page.locator('.final-answer .answer-text').textContent())?.trim() ?? ''
  assert(evidenceAnswer !== strictAnswer, '同一问题在 1/10 和 4/10 下仍复用了相同回答')
  const liveAnswerLength = page.getByRole('button', { name: '实时回答种类' })
  await liveAnswerLength.click()
  await page.getByRole('listbox', { name: '实时回答种类' }).getByRole('option', { name: '简短提示', exact: true }).click()
  assert(await liveAnswerLength.getAttribute('data-value') === 'brief', '面试中回答种类没有更新为简短提示')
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
  await page.screenshot({ path: path.join(artifactDir, 'e2e-fluid-flow-a.png'), fullPage: false, scale: 'css' })
  await page.waitForTimeout(2_400)
  await page.screenshot({ path: path.join(artifactDir, 'e2e-fluid-flow-b.png'), fullPage: false, scale: 'css' })
  const transcriptionControl = page.getByRole('button', { name: '暂停转写' })
  await transcriptionControl.hover()
  const controlFeedback = await transcriptionControl.evaluate((element) => getComputedStyle(element, '::after').animationName)
  assert(controlFeedback.includes('control-sheen'), '暂停转写按钮缺少悬停反馈动效')

  await page.getByRole('button', { name: '暂停生成' }).click()
  assert(await page.getByText('自动生成已暂停', { exact: true }).isVisible(), '暂停自动生成未生效')
  await page.screenshot({ path: path.join(artifactDir, 'e2e-aurora-paused.png'), fullPage: false, scale: 'css' })
  const pausedFluidState = await page.evaluate(() => ({
    obsoleteAuroraNodes: document.querySelectorAll('.aurora-field, .aurora-echo').length,
    instance: document.querySelector('[data-testid="fluid-ink-backdrop"]')?.getAttribute('data-fluid-instance'),
    flow: document.querySelector('[data-testid="fluid-ink-backdrop"]')?.getAttribute('data-flow'),
    panelBlur: getComputedStyle(document.querySelector('.answer-panel')).backdropFilter
  }))
  assert(pausedFluidState.obsoleteAuroraNodes === 0 && pausedFluidState.instance === fluidInstance && pausedFluidState.flow === 'quiet' && pausedFluidState.panelBlur.includes('blur'), `面试运行时背景被旧极光覆盖或玻璃层失效：${JSON.stringify(pausedFluidState)}`)
  await page.getByPlaceholder('输入测试问题…').fill('Tell me about your most relevant project?')
  await page.getByTitle('提交测试问题').click()
  assert(await page.getByText('Tell me about your most relevant project?', { exact: true }).isVisible(), '暂停生成时转写未继续保存')
  await page.getByRole('button', { name: '恢复生成' }).click()
  // Manual input owns the demo session from this point; prerecorded turns
  // must not resume later and overwrite the user's deliberate next question.
  await page.waitForTimeout(1_000)
  assert(await page.locator('.transcript-item').filter({ hasText: 'Tell me about your most relevant project?' }).count() > 0, '手动提问未保留在转写中')
  // Full STAR/Reflection is a detailed-answer check. The earlier brief control
  // now correctly applies to later turns, so choose detailed through the UI;
  // do not rely on the old stale callback silently ignoring the selection.
  await liveAnswerLength.click()
  await page.getByRole('listbox', { name: '实时回答种类' }).getByRole('option', { name: '详细 · 60 秒', exact: true }).click()
  assert(await liveAnswerLength.getAttribute('data-value') === 'detailed', '完整英文 STAR 测试没有明确选中60秒回答')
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
  const englishRecord = await waitForCondition(async () => {
    const state = await page.evaluate(() => window.interviewApi.state.load())
    return state.sessions.at(-1)?.answers?.filter((record) => record.question === 'Tell me about a time you resolved a difficult project conflict.').at(-1)
  }, { timeoutMs: 15_000, message: '完整英文 STAR 流式结束后未保存实际记录' })
  assert(englishRecord.answerLength === 'detailed' && englishRecord.promptTrace?.answerLength === 'detailed', `完整英文 STAR 的实际记录或请求未使用选中的60秒配置：${JSON.stringify({ answerLength: englishRecord.answerLength, traceLength: englishRecord.promptTrace?.answerLength })}`)
  await page.getByTitle('查看 AI 实际收到的内容').click()
  const liveTraceDialog = page.locator('.prompt-trace-dialog')
  await liveTraceDialog.waitFor({ state: 'visible', timeout: 5_000 })
  assert(await liveTraceDialog.getByText('结构化模块', { exact: true }).isVisible(), '实时面试请求详情没有结构化模块视图')
  assert(await liveTraceDialog.getByText('已发送', { exact: true }).count() > 0, '实时面试请求详情没有标出已发送模块')
  await liveTraceDialog.getByRole('button', { name: '阶段时延' }).click()
  assert(await liveTraceDialog.getByText('完整回答已返回', { exact: true }).isVisible(), '实时面试请求详情没有记录完成状态')
  assert(await liveTraceDialog.locator('.runtime-latency-grid article.recorded').count() >= 6, '实时面试没有记录问题、上下文、请求和回答阶段时延')
  const recordedStageTime = (await liveTraceDialog.locator('.runtime-latency-grid article.recorded small').first().textContent())?.trim() ?? ''
  assert(/^\d{2}:\d{2}:\d{2}\.\d{3}$/.test(recordedStageTime), `阶段时延时间戳未显示完整时分秒：${recordedStageTime}`)
  assert(await liveTraceDialog.getByText('模型请求发出', { exact: true }).isVisible() && await liveTraceDialog.getByText('首 Token', { exact: true }).isVisible() && await liveTraceDialog.getByText('完整回答', { exact: true }).isVisible(), '实时面试阶段时延缺少模型请求、首 Token 或完整回答节点')
  await liveTraceDialog.screenshot({ path: path.join(artifactDir, 'e2e-live-runtime-latency.png') })
  await liveTraceDialog.getByRole('button', { name: '脱敏原始请求' }).click()
  const liveRawRequest = await liveTraceDialog.locator('.prompt-trace-raw pre').textContent()
  assert(liveRawRequest?.includes('mock://sparkcue') && liveRawRequest.includes('messages'), '实时面试请求详情没有展示真实 Mock 请求体')
  assert(!/api[_-]?key|authorization|password|bearer\s+/iu.test(liveRawRequest ?? ''), '实时面试请求详情泄露敏感字段')
  await liveTraceDialog.screenshot({ path: path.join(artifactDir, 'e2e-live-prompt-trace.png') })
  await page.getByRole('button', { name: '关闭 AI 请求详情' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.follow-up-card li').length === 3, undefined, { timeout: 5_000 })
  assert((await page.locator('.follow-up-card li').count()) === 3, '追问预测数量不是 3 条')
  await page.getByTitle('多模型回答对比').click()
  assert(await page.getByText('多模型回答对比', { exact: true }).isVisible(), '多模型对比面板未打开')
  await page.getByRole('button', { name: '开始对比' }).click({ force: true })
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
  await page.locator('.transcript-item').getByText('恢复转写验证文本', { exact: true }).first().waitFor({ timeout: 3_000 })
  assert(await page.locator('.transcript-item').getByText('恢复转写验证文本', { exact: true }).first().isVisible(), '恢复转写后未继续写入文本')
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
  // The public control awaits native window sizing before React persists the
  // mode. Observe UI convergence instead of asserting in the click's IPC gap.
  await page.locator('.sidebar').waitFor({ state: 'hidden', timeout: 3000 })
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
  ).catch(async (error) => {
    console.error('Compact viewport failure', await page.evaluate(() => ({ width: innerWidth, height: innerHeight, scale: devicePixelRatio })), await application.evaluate(({ BrowserWindow }) => ({ bounds: BrowserWindow.getAllWindows()[0].getBounds(), maximized: BrowserWindow.getAllWindows()[0].isMaximized(), fullScreen: BrowserWindow.getAllWindows()[0].isFullScreen() })))
    await page.screenshot({ path: path.join(artifactDir, 'e2e-compact-failure.png') })
    throw error
  })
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
  await page.waitForFunction(() => {
    const fluid = document.querySelector('[data-testid="fluid-ink-backdrop"]')
    return fluid?.getAttribute('data-motion') === 'active'
      && Number(fluid.getAttribute('data-fluid-frame') ?? 0) > 30
  }, undefined, { timeout: 5_000 })
  await page.waitForTimeout(1_000)
  const motionState = await page.evaluate(async () => {
    const fluid = document.querySelector('[data-testid="fluid-ink-backdrop"]')
    const initialFrame = Number(fluid?.getAttribute('data-fluid-frame') ?? 0)
    const startedAt = performance.now()
    await new Promise((resolve) => window.setTimeout(resolve, 2_000))
    return {
      fluidMode: fluid?.getAttribute('data-flow'),
      fluidRenderer: fluid?.getAttribute('data-fluid-renderer'),
      fluidFps: Number(fluid?.getAttribute('data-fluid-fps') ?? 0),
      fluidQuality: fluid?.getAttribute('data-fluid-quality'),
      initialFrame,
      laterFrame: Number(fluid?.getAttribute('data-fluid-frame') ?? 0),
      elapsed: performance.now() - startedAt,
      signalMode: document.querySelector('[data-live-wave="true"]')?.getAttribute('data-signal-mode'),
      capture: document.querySelectorAll('.question-capture-flight').length,
    }
  })
  const quietMeasuredFps = (motionState.laterFrame - motionState.initialFrame) * 1_000 / motionState.elapsed
  assert(motionState.fluidMode === 'quiet' && quietMeasuredFps > 0 && ['high', 'balanced', 'performance'].includes(motionState.fluidQuality) && ['webgl', 'canvas'].includes(motionState.fluidRenderer), `面试进行中流体模式、绘制或质量状态无效：${JSON.stringify({ quietMeasuredFps, ...motionState })}`)
  verifyVisualTarget(quietMeasuredFps >= 58, `面试进行中未达到 60Hz 静谧流速目标：${JSON.stringify({ quietMeasuredFps, ...motionState })}`)
  assert(motionState.laterFrame > motionState.initialFrame, '面试进行中流体画布没有保留低速流动')
  assert(motionState.signalMode, '声音状态信号动态未启用')
  assert(motionState.capture === 0, '问题不应再通过飞入动画进入 AI 卡片')
  const liveGlassSurfaces = await page.evaluate(() => ['.live-page', '.live-grid', '.transcript-panel', '.answer-panel', '.live-action-dock'].map((selector) => {
    const style = getComputedStyle(document.querySelector(selector))
    return { selector, background: style.backgroundColor, image: style.backgroundImage, blur: style.backdropFilter }
  }))
  assert(
    liveGlassSurfaces.slice(0, 2).every((surface) => surface.background === 'rgba(0, 0, 0, 0)') &&
      liveGlassSurfaces.slice(2).every((surface) => surface.background !== 'rgb(255, 255, 255)' && surface.image === 'none' && surface.blur.includes('blur')),
    `实时面试仍回退成实体白底：${JSON.stringify(liveGlassSurfaces)}`
  )

  await page.getByRole('button', { name: '资料库' }).click()
  await page.getByTestId('active-interview-dock').waitFor({ state: 'visible', timeout: 3_000 })
  await verifyFluidContinuity('进行中面试进入资料库')
  assert(await page.getByText('面试资料', { exact: true }).isVisible(), '切换资料库后页面未正确显示')
  assert(await page.locator('.view-frame-documents').evaluate((element) => getComputedStyle(element).backgroundColor === 'rgba(0, 0, 0, 0)'), '资料库根页面未接入全局流体背景')
  const crossPageSidebar = await page.locator('.sidebar').evaluate((element) => {
    const style = getComputedStyle(element)
    return { background: style.backgroundColor, borderRight: style.borderRightWidth, blur: style.backdropFilter }
  })
  assert(crossPageSidebar.background === chromeAndSidebar[1].background && crossPageSidebar.borderRight === '0px' && crossPageSidebar.blur === chromeAndSidebar[1].blur, `面试中切换页面后侧栏材质发生变化：${JSON.stringify(crossPageSidebar)}`)
  const interviewDock = page.getByTestId('active-interview-dock')
  assert(
    await page.locator('.app-shell.has-active-interview.has-interview-dock').count() === 1
      && await interviewDock.getByText(/收音与转写仍在继续|会话已保留/).isVisible(),
    '切页后没有保留进行中的面试状态'
  )
  await page.getByTestId('active-interview-dock').screenshot({ path: path.join(artifactDir, 'e2e-interview-dock.png') })
  await page.getByTestId('active-interview-dock').click()
  await page.getByRole('button', { name: '暂停转写' }).waitFor({ timeout: 3_000 })
  await verifyFluidContinuity('资料库恢复实时面试')
  assert(await page.locator('.final-answer .answer-text').isVisible(), '返回实时面试后没有恢复原会话内容')

  const endInterviewStartedAt = Date.now()
  await page.getByRole('button', { name: '结束面试' }).click()
  await page.getByText('历史面试', { exact: true }).waitFor({ timeout: 10_000 })
  assert(Date.now() - endInterviewStartedAt < 1_500, '结束面试后未在 1.5 秒内进入复盘')
  assert(await page.locator('.session-exit-layer').count() === 0, '结束面试后不应显示会阻塞页面的整理遮罩')
  assert(await page.getByText('历史面试', { exact: true }).isVisible(), '历史复盘页未正确加载')
  assert(await page.locator('.view-frame-history').evaluate((element) => getComputedStyle(element).backgroundColor === 'rgba(0, 0, 0, 0)'), '历史复盘根页面未接入全局流体背景')
  assert(await page.getByText('综合准备度', { exact: true }).isVisible(), '缺少面试后准备度评分')
  assert(await page.getByText('评分仅反映本地记录中的转写完整度、AI 建议结构和资料支撑，不代表面试表现，也不评价未转写的真实口头回答。', { exact: true }).isVisible(), '缺少复盘评分边界说明')
  assert(await page.getByText('逐题复盘已建立', { exact: false }).isVisible(), '复盘概览未说明三类评价已关联到具体题目')
  const historyGlassCoverage = await page.evaluate(() => ['.history-list-panel', '.review-hero', '.review-locator'].map((selector) => {
    const style = getComputedStyle(document.querySelector(selector))
    return { selector, background: style.backgroundColor, image: style.backgroundImage, blur: style.backdropFilter }
  }))
  assert(historyGlassCoverage.every((surface) => surface.background !== 'rgb(255, 255, 255)' && surface.image === 'none' && surface.blur.includes('blur')), `复盘页仍存在实体白色卡片或方向性渐变：${JSON.stringify(historyGlassCoverage)}`)
  await page.getByRole('tab', { name: /问答回合/ }).click()
  const historyAnswers = page.locator('.history-answer')
  await page.waitForFunction(() => document.querySelectorAll('.history-answer').length > 0, undefined, { timeout: 5_000 })
  assert(await historyAnswers.first().isVisible(), '结束面试后没有保留已生成的回答')
  await historyAnswers.first().getByRole('button', { name: '查看 AI 请求' }).click()
  const historyTraceDialog = page.locator('.prompt-trace-dialog')
  await historyTraceDialog.waitFor({ state: 'visible', timeout: 5_000 })
  assert(await historyTraceDialog.getByText(/V\d+/).first().isVisible(), '历史复盘请求详情没有保留方案版本')
  await historyTraceDialog.getByRole('button', { name: '阶段时延' }).click()
  assert(await historyTraceDialog.getByText('完整回答已返回', { exact: true }).isVisible(), '历史复盘没有恢复当时保存的运行阶段时延')
  assert(await historyTraceDialog.locator('.runtime-latency-grid article.recorded').count() >= 6, '历史复盘保存的运行阶段时延不完整')
  await historyTraceDialog.getByRole('button', { name: '脱敏原始请求' }).click()
  assert((await historyTraceDialog.locator('.prompt-trace-raw pre').textContent())?.includes('messages'), '历史复盘没有恢复当时保存的真实请求体')
  await page.getByRole('button', { name: '关闭 AI 请求详情' }).click()
  const historyState = JSON.parse(await readFile(path.join(testProfile, 'interview-state.json'), 'utf8'))
  const persistedAnswers = historyState.sessions.flatMap((session) => session.answers ?? [])
  assert(persistedAnswers.some((item) => item.promptTrace?.providerRequest?.body), '正式回答的 Prompt Trace 没有写入本地复盘')
  const persistedComparisons = persistedAnswers.flatMap((item) => item.comparisons ?? [])
  assert(persistedComparisons.length >= 2 && persistedComparisons.every((item) => item.promptTrace?.providerRequest?.body), '多模型对比结果没有逐模型保存 Prompt Trace')
  assert(!/api[_-]?key|authorization|password|bearer\s+/iu.test(JSON.stringify(persistedAnswers.map((item) => item.promptTrace))), '本地复盘 Prompt Trace 包含敏感字段')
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
  await verifyFluidContinuity('历史复盘进入设置')
  assert(await page.getByText('语音识别方式', { exact: true }).isVisible(), '设置页未正确加载')
  assert(await page.locator('.view-frame-settings').evaluate((element) => getComputedStyle(element).backgroundColor === 'rgba(0, 0, 0, 0)'), '设置根页面未接入全局流体背景')
  assert(await page.getByText('本地 FunASR', { exact: true }).isVisible(), '缺少本地 FunASR 选项')
  assert(await page.getByText('云端分片兼容', { exact: true }).isVisible(), '缺少云端分片兼容选项')
  assert(await page.getByText('云端实时流', { exact: true }).isVisible(), '缺少云端原生实时流选项')
  const settingsGlassCoverage = await page.evaluate(() => ['.settings-section', '.choice-card'].map((selector) => {
    const element = document.querySelector(selector)
    const style = element ? getComputedStyle(element) : null
    return { selector, exists: Boolean(element), background: style?.backgroundColor, image: style?.backgroundImage, blur: style?.backdropFilter }
  }))
  assert(settingsGlassCoverage.every((surface) => surface.exists && surface.background !== 'rgb(255, 255, 255)' && surface.image === 'none' && surface.blur?.includes('blur')), `设置页仍存在实体白色卡片或方向性渐变：${JSON.stringify(settingsGlassCoverage)}`)
  await page.getByText('本地 FunASR', { exact: true }).click()
  await page.getByText('准备/修复组件', { exact: true }).waitFor({ timeout: 5_000 })
  const settingsNestedGlass = await page.evaluate(() => ['.local-runtime-card', '.runtime-status'].map((selector) => {
    const element = document.querySelector(selector)
    const style = element ? getComputedStyle(element) : null
    return { selector, exists: Boolean(element), background: style?.backgroundColor, image: style?.backgroundImage, blur: style?.backdropFilter }
  }))
  assert(settingsNestedGlass.every((surface) => surface.exists && surface.background !== 'rgb(255, 255, 255)' && surface.image === 'none' && surface.blur?.includes('blur')), `设置页嵌套状态卡仍存在实体白色卡片或方向性渐变：${JSON.stringify(settingsNestedGlass)}`)
  // Visual progress QA must not depend on (or initiate) actual model downloads.
  // Wait for the initial status read, then deliver a deterministic IPC fixture.
  await page.waitForFunction(() => document.querySelector('.funasr-runtime-card .runtime-status small')?.textContent !== '正在检查本地组件状态…')
  const asrFixture = await page.evaluate(async () => (await window.interviewApi.state.load()).settings.asr)
  await application.evaluate(({ BrowserWindow }, settings) => {
    BrowserWindow.getAllWindows()[0].webContents.send('localAsr:statusEvent', { state: 'starting', device: settings.localDevice, endpoint: settings.localEndpoint,
      message: '仅供UI验收的阶段进度，不启动或下载模型', progress: { phase: 'installing-pytorch', current: 3, total: 6 } })
  }, asrFixture)
  await page.locator('.funasr-runtime-card .runtime-progress').waitFor()
  const funasrCardGeometry = await page.evaluate(() => {
    const outer = document.querySelector('.funasr-runtime-card')
    const nested = [...document.querySelectorAll('.funasr-runtime-card :is(.runtime-status, .toggle-row, .security-note)')]
    const outerStyle = outer ? getComputedStyle(outer) : null
    return {
      exists: Boolean(outer),
      outerRadius: Number.parseFloat(outerStyle?.borderTopLeftRadius ?? '0'),
      outerOverflow: outerStyle?.overflow,
      clipped: outer ? outer.scrollWidth > outer.clientWidth + 1 : true,
      progressText: [...document.querySelectorAll('.funasr-runtime-card .runtime-progress :is(span,b)')].map((element) => ({
        color: getComputedStyle(element).color, fontSize: Number.parseFloat(getComputedStyle(element).fontSize)
      })),
      nested: nested.map((element) => {
        const style = getComputedStyle(element)
        return {
          className: element.className,
          radius: Number.parseFloat(style.borderTopLeftRadius),
          borderTop: Number.parseFloat(style.borderTopWidth),
          borderRight: Number.parseFloat(style.borderRightWidth),
          borderBottom: Number.parseFloat(style.borderBottomWidth),
          borderLeft: Number.parseFloat(style.borderLeftWidth)
        }
      })
    }
  })
  assert(funasrCardGeometry.exists && funasrCardGeometry.outerRadius >= 20 && funasrCardGeometry.outerOverflow === 'hidden' && !funasrCardGeometry.clipped, `本地 FunASR 外层卡片圆角或裁剪异常：${JSON.stringify(funasrCardGeometry)}`)
  assert(funasrCardGeometry.nested.length >= 4 && funasrCardGeometry.nested.every((card) => card.radius >= 14 && card.borderTop >= .65 && card.borderRight >= .65 && card.borderBottom >= .65 && card.borderLeft >= .65), `本地 FunASR 内部卡片仍有直角或缺边：${JSON.stringify(funasrCardGeometry.nested)}`)
  assert(funasrCardGeometry.progressText.length === 2 && funasrCardGeometry.progressText.every((text) => text.color === 'rgb(36, 27, 75)' && text.fontSize >= 13), `本地 FunASR 进度文字仍沿用深色主题低对比颜色：${JSON.stringify(funasrCardGeometry.progressText)}`)
  await page.locator('.funasr-runtime-card').screenshot({ path: path.join(artifactDir, 'e2e-funasr-card-rounded.png') })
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
  await page.getByRole('tab', { name: '转写与回答语言', exact: true }).click()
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
  const lowerSettingsCards = page.locator('.settings-section > .language-mode-block, .settings-section > .toggle-row')
  const readLowerSettingsTheme = () => lowerSettingsCards.evaluateAll((elements) => elements.map((element) => {
    const style = getComputedStyle(element)
    return {
      radius: Number.parseFloat(style.borderTopLeftRadius),
      borderTop: Number.parseFloat(style.borderTopWidth),
      borderRight: Number.parseFloat(style.borderRightWidth),
      borderBottom: Number.parseFloat(style.borderBottomWidth),
      borderLeft: Number.parseFloat(style.borderLeftWidth),
      paddingTop: Number.parseFloat(style.paddingTop),
      paddingBottom: Number.parseFloat(style.paddingBottom),
      background: style.backgroundColor,
      backgroundImage: style.backgroundImage,
      blur: style.backdropFilter,
      clipped: element.scrollWidth > element.clientWidth + 1
    }
  }))
  const lowerSettingsTheme = await readLowerSettingsTheme()
  assert(lowerSettingsTheme.length >= 1, '转写与回答语言页缺少语言卡片')
  await page.getByRole('tab', { name: '收音与说话人', exact: true }).click()
  const audioSettingsTheme = await readLowerSettingsTheme()
  assert(audioSettingsTheme.length >= 4, '收音与说话人页缺少音频或三个开关卡片')
  lowerSettingsTheme.push(...audioSettingsTheme)
  assert(lowerSettingsTheme.every((card) => card.radius >= 18 && card.borderTop >= .65 && card.borderRight >= .65 && card.borderBottom >= .65 && card.borderLeft >= .65 && card.paddingTop >= 18 && card.paddingBottom >= 18 && card.background !== 'rgb(255, 255, 255)' && card.backgroundImage === 'none' && card.blur.includes('blur') && !card.clipped), `设置页下半段卡片仍被切平、缺边、裁字或带方向性渐变：${JSON.stringify(lowerSettingsTheme)}`)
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
  await page.getByRole('tab', { name: '识别服务', exact: true }).click()
  await page.getByText('本地 FunASR', { exact: true }).click()
  await page.getByText('准备/修复组件', { exact: true }).waitFor({ timeout: 5_000 })
  await page.getByRole('tab', { name: '收音与说话人', exact: true }).click()
  assert(!(await voiceprintToggle.isDisabled()), '本地 FunASR 手机模式下应允许开启本人声纹验证')
  assert(!(await voiceprintToggle.isChecked()), '本人声纹验证默认应关闭')
  await voiceprintToggle.check()
  assert(await voiceprintToggle.isChecked(), '本人声纹验证开关未保存')
  await page.getByRole('tab', { name: '模型连接' }).click()
  assert(await page.getByText('回答规则已集中管理', { exact: true }).isVisible(), '模型连接没有指向唯一回答配置入口')
  assert(await page.getByLabel('连接默认模型').isEditable(), '连接默认模型不可编辑')
  await page.getByRole('button', { name: '测试当前模型' }).click()
  await page.getByText('演示模型可用', { exact: true }).waitFor({ timeout: 5_000 })
  await page.getByRole('tab', { name: 'AI 回答' }).click()
  await page.getByText('Prompt 与资料使用规则', { exact: true }).waitFor({ timeout: 5_000 })
  assert(await page.getByText('当前正式配置', { exact: true }).isVisible(), '普通模式没有显示当前正式方案摘要')
  assert(await page.getByRole('checkbox', { name: '发送前审阅' }).isChecked() === false, '发送前审阅默认应关闭')
  assert(await page.getByRole('button', { name: '查看 AI 将收到什么' }).isVisible(), '普通模式缺少请求透明化入口')
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1366, 768))
  await page.waitForFunction(() => window.innerWidth === 1366 && window.innerHeight === 768, undefined, { timeout: 5_000 })
  const basicPromptLayout = await page.evaluate(() => {
    const shell = document.querySelector('.prompt-settings-shell')
    const workspace = document.querySelector('.prompt-basic-workspace')
    return {
      rootHorizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      shellHorizontalOverflow: shell ? shell.scrollWidth > shell.clientWidth + 1 : true,
      workspaceHorizontalOverflow: workspace ? workspace.scrollWidth > workspace.clientWidth + 1 : true,
      workspaceOverflowY: workspace ? getComputedStyle(workspace).overflowY : ''
    }
  })
  assert(!basicPromptLayout.rootHorizontalOverflow && !basicPromptLayout.shellHorizontalOverflow && !basicPromptLayout.workspaceHorizontalOverflow && basicPromptLayout.workspaceOverflowY === 'auto', `1366×768 普通模式发生溢出或没有保持工作台内部滚动：${JSON.stringify(basicPromptLayout)}`)
  await page.locator('.prompt-settings-shell').screenshot({ path: path.join(artifactDir, 'e2e-prompt-basic-1366x768.png') })
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1586, 992))
  await page.waitForFunction(() => window.innerWidth === 1586 && window.innerHeight === 992, undefined, { timeout: 5_000 })
  await page.getByRole('group', { name: 'AI 回答设置显示模式' }).scrollIntoViewIfNeeded()
  await page.getByRole('button', { name: '高级模式' }).click()
  await page.getByRole('button', { name: '方案概览' }).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '方案概览' }).click()
  assert(await page.getByText(/已应用到实时面试|方案可用，等待应用/).isVisible(), 'AI 方案未显示运行时同步状态')
  await page.getByRole('button', { name: '新建', exact: true }).click()
  const schemeNameInput = page.getByLabel('AI 方案名称')
  await schemeNameInput.fill('E2E 产品经理方案')
  await page.getByRole('dialog', { name: '新建 AI 方案' }).getByRole('button', { name: '确认', exact: true }).click()
  await page.getByText('新方案已创建并应用。', { exact: true }).waitFor({ timeout: 5_000 })
  await page.getByLabel('方案默认资料约束').selectOption('6')
  await page.getByLabel('方案默认回答长度').selectOption('standard')
  await page.getByLabel('方案最大输出 Token').fill('1200')
  await page.getByRole('button', { name: '保存草稿', exact: true }).click()
  await page.getByText(/草稿已保存到本机/).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: 'AI 将看到什么' }).click()
  await page.getByRole('button', { name: /未发布草稿/ }).click()
  assert(await page.getByText('这里只模拟本次请求', { exact: true }).isVisible(), 'AI 请求预览缺少本次预览影响范围说明')
  assert(await page.getByText('本轮场景', { exact: true }).isVisible() && await page.getByText('回答控制', { exact: true }).isVisible() && await page.getByText('测试资料', { exact: true }).isVisible(), 'AI 请求预览缺少场景、回答控制或测试资料分组')
  const promptPreviewHelp = await page.locator('.prompt-preview-controls :is(input, select, textarea)').evaluateAll((controls) => controls.map((control) => {
    const describedBy = control.getAttribute('aria-describedby')
    const help = describedBy ? document.getElementById(describedBy) : null
    return {
      label: control.getAttribute('aria-label'),
      describedBy,
      help: help?.textContent?.trim() ?? '',
      visible: Boolean(help && help.getClientRects().length)
    }
  }))
  assert(promptPreviewHelp.length === 10 && promptPreviewHelp.every((item) => item.describedBy && item.visible && item.help.length >= 20), `AI 请求预览仍有输入项缺少清晰的常驻用途说明：${JSON.stringify(promptPreviewHelp)}`)
  await page.getByLabel('Prompt 预览问题').fill('请介绍一次最相关的产品经历。')
  await page.getByLabel('Prompt 预览资料约束').selectOption('6')
  assert((await page.locator('#prompt-preview-grounding-help').textContent())?.includes('当前 6 档'), '资料约束说明没有随档位动态更新')
  const verifyPromptPreviewViewport = async (width, height, label) => {
    await application.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height), { width, height })
    await page.waitForFunction((size) => window.innerWidth === size.width && window.innerHeight === size.height, { width, height }, { timeout: 5_000 })
    const layout = await page.evaluate(() => {
      const shell = document.querySelector('.prompt-settings-shell')
      const pane = document.querySelector('.prompt-editor-pane')
      const paneStyle = pane ? getComputedStyle(pane) : null
      return {
        viewportWidth: window.innerWidth,
        rootHorizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        shellHorizontalOverflow: shell ? shell.scrollWidth > shell.clientWidth + 1 : true,
        paneHorizontalOverflow: pane ? pane.scrollWidth > pane.clientWidth + 1 : true,
        paneOverflowY: paneStyle?.overflowY,
        paneCanScroll: pane ? pane.scrollHeight > pane.clientHeight : false
      }
    })
    assert(!layout.rootHorizontalOverflow && !layout.shellHorizontalOverflow && !layout.paneHorizontalOverflow && layout.paneOverflowY === 'auto' && layout.paneCanScroll, `${label} 下 AI 请求预览发生横向溢出或没有保持工作台内部滚动：${JSON.stringify(layout)}`)
    await page.locator('.prompt-settings-shell').screenshot({ path: path.join(artifactDir, `e2e-prompt-preview-${width}x${height}.png`) })
  }
  await verifyPromptPreviewViewport(1366, 768, '1366×768')
  await verifyPromptPreviewViewport(1920, 1080, '1920×1080')
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1586, 992))
  await page.waitForFunction(() => window.innerWidth === 1586 && window.innerHeight === 992, undefined, { timeout: 5_000 })
  await page.getByRole('button', { name: '查看 AI 将收到的内容' }).click()
  await page.getByText('草稿预览', { exact: true }).waitFor({ timeout: 5_000 })
  assert(await page.getByText('此草稿不会用于正式面试；发布为新版本后才能生效。', { exact: true }).isVisible(), '未发布草稿预览缺少隔离说明')
  await page.getByText(/配置上限 1200 Token/).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '脱敏原始请求' }).click()
  const draftRawRequest = await page.locator('.prompt-trace-raw pre').textContent()
  assert(draftRawRequest?.includes('"max_tokens": 520'), '草稿预览没有展示标准回答本次实际发送的 Token 上限')
  assert(!/api[_-]?key|authorization|password|bearer\s+/iu.test(draftRawRequest ?? ''), '设置页脱敏请求仍包含敏感字段')
  await page.getByRole('button', { name: '版本历史' }).click()
  await page.getByRole('button', { name: '发布新版本', exact: true }).click()
  await page.getByLabel('版本修改备注').fill('Phase 7 E2E：发布正式模型与回答配置')
  await page.getByRole('dialog', { name: '发布新版本' }).getByRole('button', { name: '发布新版本', exact: true }).click()
  await page.getByText(/已发布 E2E 产品经理方案 V2/).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '方案概览' }).click()
  await page.getByRole('button', { name: '应用到实时面试', exact: true }).click()
  await page.getByText('AI 方案已应用到实时面试。', { exact: true }).waitFor({ timeout: 5_000 })
  const schemeRuntimeState = JSON.parse(await readFile(path.join(testProfile, 'interview-state.json'), 'utf8'))
  assert(schemeRuntimeState.settings.groundingLevel === 6 && schemeRuntimeState.settings.answerLength === 'standard', 'AI 方案未同步资料约束与回答长度')
  assert(schemeRuntimeState.providers.find((provider) => provider.id === 'mock')?.maxOutputTokens === 1200, 'AI 方案未同步模型生成参数')
  await page.getByRole('button', { name: '重命名', exact: true }).click()
  await page.getByLabel('AI 方案名称').fill('E2E 已重命名方案')
  await page.getByRole('dialog', { name: '重命名方案' }).getByRole('button', { name: '确认', exact: true }).click()
  await page.getByText('方案名称已保存；历史版本名称不会被改写。', { exact: true }).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '复制当前', exact: true }).click()
  await page.getByLabel('AI 方案名称').fill('E2E 方案副本')
  await page.getByRole('dialog', { name: '复制当前方案' }).getByRole('button', { name: '确认', exact: true }).click()
  await page.getByText('当前方案已复制并应用。', { exact: true }).waitFor({ timeout: 5_000 })
  await page.locator('.prompt-settings-shell').screenshot({ path: path.join(artifactDir, 'e2e-prompt-scheme-manager.png') })
  await page.getByRole('button', { name: '删除方案', exact: true }).click()
  await page.getByRole('dialog', { name: '删除方案' }).getByRole('button', { name: '确认删除', exact: true }).click()
  await page.getByText('自定义方案已删除；如果删除的是当前方案，已安全切回 SparkCue 默认方案。', { exact: true }).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '10 档规则' }).click()
  assert(await page.getByText('系统默认', { exact: true }).first().isVisible(), 'AI 回答页未区分系统默认方案')
  const groundingPromptEditor = page.getByLabel('松紧度 5 Prompt')
  assert(await groundingPromptEditor.isVisible() && await groundingPromptEditor.isEditable(), '系统默认 Prompt 应支持编辑时自动复制，不应锁死输入框')
  const systemPromptBeforeEditing = await groundingPromptEditor.inputValue()
  await page.getByRole('button', { name: '编辑为我的方案' }).click()
  await page.getByText('我的 Prompt 方案', { exact: true }).waitFor({ timeout: 3_000 })
  assert(await groundingPromptEditor.isEditable(), '创建用户副本后 Prompt 编辑器仍为只读')
  await groundingPromptEditor.fill(`${systemPromptBeforeEditing}\n\n## E2E 草稿补充\n只用于验证草稿保存，不改变正式回答链路。`)
  assert(await page.getByText(/格式建议|格式检查通过/).first().isVisible(), 'Prompt 轻量格式检查未显示')
  await page.getByRole('button', { name: 'Prompt 模块' }).click()
  await page.getByRole('button', { name: /助手角色/ }).click()
  const assistantModuleEditor = page.getByLabel('助手角色 Prompt')
  await assistantModuleEditor.fill(`${await assistantModuleEditor.inputValue()} 请保持表达自然。`)
  await page.getByRole('button', { name: '保存草稿' }).click()
  await page.getByText(/草稿已保存到本机/).waitFor({ timeout: 5_000 })
  const savedPromptWorkspace = JSON.parse(await readFile(path.join(testProfile, 'prompt-workspace.json'), 'utf8'))
  const savedUserScheme = savedPromptWorkspace.schemes.find((scheme) => scheme.id === savedPromptWorkspace.currentSchemeId)
  const savedSystemScheme = savedPromptWorkspace.schemes.find((scheme) => scheme.id === 'scheme-sparkcue-default')
  assert(savedUserScheme?.source === 'user-custom' && savedUserScheme?.draft, '系统方案编辑未生成独立用户草稿')
  assert(!savedSystemScheme?.draft, '系统默认方案被错误写入草稿')
  const savedSystemVersion = savedPromptWorkspace.versions.find((version) => version.id === savedSystemScheme.activeVersionId)
  assert(savedSystemVersion.snapshot.groundingPrompts['5'].prompt === systemPromptBeforeEditing, '编辑用户副本后系统默认 Prompt 被覆盖')
  assert(savedUserScheme.draft.snapshot.groundingPrompts['5'].prompt.includes('E2E 草稿补充'), '十档 Prompt 草稿未持久化')
  assert(savedUserScheme.draft.snapshot.modules.find((module) => module.id === 'assistant-role')?.content.includes('请保持表达自然'), 'Prompt 模块草稿未持久化')
  await page.getByRole('button', { name: 'AI 将看到什么' }).click()
  await page.getByRole('button', { name: /未发布草稿/ }).click()
  await page.getByLabel('Prompt 预览资料约束').selectOption('5')
  await page.getByRole('button', { name: '查看 AI 将收到的内容' }).click()
  await page.getByText('草稿预览', { exact: true }).waitFor({ timeout: 5_000 })
  assert((await page.locator('.prompt-trace-viewer').textContent())?.includes('E2E 草稿补充'), '草稿预览没有读取未发布的档位 Prompt')
  await page.getByRole('button', { name: /当前发布版本/ }).click()
  await page.getByRole('button', { name: '查看 AI 将收到的内容' }).click()
  await page.getByText(/正式 V\d+/, { exact: false }).waitFor({ timeout: 5_000 })
  assert(!(await page.locator('.prompt-trace-viewer').textContent())?.includes('E2E 草稿补充'), '正式版本预览错误读取了未发布草稿')

  const promptTestSessionsBefore = JSON.parse(await readFile(path.join(testProfile, 'interview-state.json'), 'utf8')).sessions.length
  await page.getByRole('button', { name: 'Prompt 测试' }).click()
  await page.getByRole('button', { name: /未发布草稿/ }).click()
  await page.getByText('安全沙盒', { exact: true }).waitFor({ timeout: 5_000 })
  assert(await page.getByText('点击生成会真实调用模型', { exact: true }).isVisible(), 'Prompt 测试缺少真实调用与配额提示')
  assert(await page.getByText(/不会写入面试记录或历史复盘/).isVisible(), 'Prompt 测试缺少正式记录隔离说明')
  const promptTestHelp = await page.locator('.prompt-test-workspace :is(input:not([type="checkbox"]), select, textarea)').evaluateAll((controls) => controls.map((control) => {
    const describedBy = control.getAttribute('aria-describedby')
    const help = describedBy ? document.getElementById(describedBy) : null
    return {
      label: control.getAttribute('aria-label'),
      describedBy,
      help: help?.textContent?.trim() ?? '',
      visible: Boolean(help && help.getClientRects().length)
    }
  }))
  assert(promptTestHelp.length === 11 && promptTestHelp.every((item) => item.describedBy && item.visible && item.help.length >= 12), `Prompt 测试仍有输入项缺少清晰的常驻说明：${JSON.stringify(promptTestHelp)}`)
  await page.waitForFunction(() => document.querySelector('[aria-label="Prompt 测试主简历"]')?.value === 'e2e-resume' && document.querySelector('[aria-label="Prompt 测试岗位 JD"]')?.value === 'e2e-jd', undefined, { timeout: 5_000 })
  await page.getByLabel('Prompt 测试问题').fill('请结合资料介绍一次最相关的实时语音产品经历。')
  await page.getByLabel('Prompt 测试目标岗位').fill('AI 产品经理')
  await page.getByLabel('Prompt 测试资料约束').selectOption('5')
  await page.getByLabel('Prompt 测试回答种类').selectOption('brief')
  await page.locator('.prompt-test-document-list label').filter({ hasText: '实时语音项目复盘.md' }).click()
  assert(await page.getByText('已选择 3 份', { exact: true }).isVisible(), 'Prompt 测试没有正确选择主简历、JD 与补充资料')

  const verifyPromptTestViewport = async (width, height, label) => {
    await application.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height), { width, height })
    await page.waitForFunction((size) => window.innerWidth === size.width && window.innerHeight === size.height, { width, height }, { timeout: 5_000 })
    const layout = await page.evaluate(() => {
      const shell = document.querySelector('.prompt-settings-shell')
      const pane = document.querySelector('.prompt-editor-pane')
      const workbench = document.querySelector('.prompt-test-workspace')
      const paneStyle = pane ? getComputedStyle(pane) : null
      return {
        rootHorizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        shellHorizontalOverflow: shell ? shell.scrollWidth > shell.clientWidth + 1 : true,
        paneHorizontalOverflow: pane ? pane.scrollWidth > pane.clientWidth + 1 : true,
        workbenchHorizontalOverflow: workbench ? workbench.scrollWidth > workbench.clientWidth + 1 : true,
        paneOverflowY: paneStyle?.overflowY,
        paneCanScroll: pane ? pane.scrollHeight > pane.clientHeight : false
      }
    })
    assert(!layout.rootHorizontalOverflow && !layout.shellHorizontalOverflow && !layout.paneHorizontalOverflow && !layout.workbenchHorizontalOverflow && layout.paneOverflowY === 'auto' && layout.paneCanScroll, `${label} 下 Prompt 测试发生横向溢出或没有保持工作台内部滚动：${JSON.stringify(layout)}`)
    await page.locator('.prompt-settings-shell').screenshot({ path: path.join(artifactDir, `e2e-prompt-test-${width}x${height}.png`) })
  }
  await verifyPromptTestViewport(1366, 768, '1366×768')
  await verifyPromptTestViewport(1920, 1080, '1920×1080')
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1586, 992))
  await page.waitForFunction(() => window.innerWidth === 1586 && window.innerHeight === 992, undefined, { timeout: 5_000 })

  await page.getByRole('button', { name: '生成测试回答' }).click()
  await page.getByText('测试回答已完成', { exact: true }).waitFor({ timeout: 10_000 })
  const draftTestAnswer = await page.locator('.prompt-test-result pre').textContent()
  assert((draftTestAnswer?.trim().length ?? 0) >= 30, '未发布草稿测试没有收到流式回答')
  await page.getByRole('button', { name: '查看本次 AI 请求' }).click()
  assert((await page.locator('.prompt-test-trace').textContent())?.includes('E2E 草稿补充'), 'Prompt 测试没有使用未发布草稿')
  assert((await page.locator('.prompt-test-trace').textContent())?.includes('验收候选人-简历.pdf'), 'Prompt 测试没有把所选简历资料放入实际请求')
  await page.locator('.prompt-test-trace').getByRole('button', { name: '脱敏原始请求' }).click()
  const promptTestRawRequest = await page.locator('.prompt-test-trace .prompt-trace-raw pre').textContent()
  assert(promptTestRawRequest?.includes('AI 产品经理') && promptTestRawRequest.includes('实时语音产品'), 'Prompt 测试的脱敏原始请求缺少岗位或问题')
  assert(!/api[_-]?key|authorization|password|bearer\s+/iu.test(promptTestRawRequest ?? ''), 'Prompt 测试的脱敏原始请求仍包含敏感字段')
  assert(JSON.parse(await readFile(path.join(testProfile, 'interview-state.json'), 'utf8')).sessions.length === promptTestSessionsBefore, 'Prompt 测试错误写入了正式面试记录')

  await page.getByRole('button', { name: '重新测试' }).click()
  await page.getByLabel('Prompt 测试回答种类').selectOption('detailed')
  await page.getByRole('button', { name: '生成测试回答' }).click()
  await page.getByRole('button', { name: '停止生成' }).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '停止生成' }).click()
  await page.getByText('测试生成已停止', { exact: true }).waitFor({ timeout: 5_000 })
  assert(await page.getByText(/已生成的内容和请求快照仍保留/).isVisible(), 'Prompt 测试取消后没有保留已有结果与快照')

  await page.getByRole('button', { name: /当前发布版本/ }).click()
  await page.getByLabel('Prompt 测试回答种类').selectOption('brief')
  await page.getByRole('button', { name: '生成测试回答' }).click()
  await page.getByText('测试回答已完成', { exact: true }).waitFor({ timeout: 10_000 })
  await page.getByRole('button', { name: '查看本次 AI 请求' }).click()
  assert(!(await page.locator('.prompt-test-trace').textContent())?.includes('E2E 草稿补充'), '已发布版本测试错误读取了未发布草稿')
  assert(JSON.parse(await readFile(path.join(testProfile, 'interview-state.json'), 'utf8')).sessions.length === promptTestSessionsBefore, '多次 Prompt 测试污染了正式面试或复盘记录')
  await page.locator('.prompt-settings-shell').screenshot({ path: path.join(artifactDir, 'e2e-prompt-test-result.png') })
  await page.locator('.prompt-settings-shell').screenshot({ path: path.join(artifactDir, 'e2e-prompt-editor.png') })

  // Phase 9: ordinary mode and the live pre-send review must share the exact
  // assembled trace while keeping the model untouched until confirmation.
  await page.getByRole('tab', { name: '语音与设备' }).click()
  await page.getByRole('tab', { name: '识别服务', exact: true }).click()
  await page.getByText('演示模式', { exact: true }).click()
  await page.getByRole('tab', { name: '收音与说话人', exact: true }).click()
  await speakerRouting.click()
  await page.getByRole('tab', { name: 'AI 回答' }).click()
  await page.getByRole('button', { name: '普通模式' }).click()
  await page.getByText('当前正式配置', { exact: true }).waitFor({ timeout: 5_000 })
  const reviewBeforeSend = page.getByRole('checkbox', { name: '发送前审阅' })
  await reviewBeforeSend.check()
  await page.getByText(/发送前审阅已开启/).waitFor({ timeout: 5_000 })
  await page.getByRole('button', { name: '实时面试' }).click()
  assert(await page.locator('.live-scheme-pill').getByText(/V\d+/).isVisible(), '面试准备页没有展示当前 AI 方案版本')
  await page.getByRole('button', { name: '开始面试' }).click()
  const sendReviewDialog = page.getByRole('dialog', { name: '确认发送 AI 请求' })
  await sendReviewDialog.waitFor({ state: 'visible', timeout: 12_000 })
  await sendReviewDialog.screenshot({ path: path.join(artifactDir, 'e2e-prompt-send-review.png') })
  assert(await page.getByText('等待确认后发送', { exact: true }).isVisible(), '发送前审阅没有进入明确的等待确认状态')
  assert(await page.locator('.final-answer').count() === 0, '用户确认前模型已经返回正式回答')
  assert(await page.locator('.live-runtime-identity').getByText(/V\d+/).isVisible(), '面试进行中没有展示当前 AI 方案版本')
  await sendReviewDialog.getByRole('button', { name: '脱敏原始请求' }).click()
  const reviewedRawRequest = await sendReviewDialog.locator('.prompt-trace-raw pre').textContent()
  assert(reviewedRawRequest?.includes('messages') && !/api[_-]?key|authorization|password|bearer\s+/iu.test(reviewedRawRequest), '发送前审阅没有展示正确脱敏的实际请求')
  await sendReviewDialog.getByRole('button', { name: '确认发送并生成' }).click()
  await page.locator('.final-answer .answer-text').waitFor({ timeout: 10_000 })
  await page.getByPlaceholder('输入测试问题…').fill('请说明发送前审阅的取消流程。')
  await page.getByPlaceholder('输入测试问题…').press('Enter')
  await sendReviewDialog.waitFor({ state: 'visible', timeout: 8_000 })
  await sendReviewDialog.getByRole('button', { name: '取消本次回答' }).click()
  await sendReviewDialog.waitFor({ state: 'detached', timeout: 3_000 })
  assert(await page.getByText('正在听取面试官', { exact: true }).isVisible(), '取消发送前审阅后没有恢复聆听状态')
  await page.getByRole('button', { name: '结束面试' }).click()
  await page.getByText('历史面试', { exact: true }).waitFor({ timeout: 10_000 })
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('tab', { name: 'AI 回答' }).click()
  await page.getByRole('checkbox', { name: '发送前审阅' }).uncheck()
  await page.getByText(/发送前审阅已关闭/).waitFor({ timeout: 5_000 })
  await page.getByRole('tab', { name: '实时控制' }).click()
  const opacity = page.getByLabel('窗口透明度')
  assert(await opacity.isDisabled(), '沉浸式白底下窗口透明度应锁定为不透明')
  assert(await opacity.inputValue() === '100', '沉浸式白底下窗口透明度应保持 100%')
  await page.getByRole('tab', { name: '数据与隐私' }).click()
  const privacyDisclosure = page.getByTestId('privacy-disclosure')
  await privacyDisclosure.waitFor({ state: 'visible', timeout: 5_000 })
  assert(await privacyDisclosure.getByText('本地数据与第三方发送范围', { exact: true }).isVisible(), '数据与隐私页没有统一说明本地和第三方发送范围')
  assert(await privacyDisclosure.getByText('当前语音识别', { exact: true }).isVisible() && await privacyDisclosure.getByText('当前回答模型', { exact: true }).isVisible(), '数据与隐私页没有显示当前实际服务')
  assert(await privacyDisclosure.getByText('始终保存在本机', { exact: true }).isVisible() && await privacyDisclosure.getByText('不会进入任何 AI 请求', { exact: true }).isVisible(), '数据与隐私页缺少本机保留或永不发送的边界')
  const privacyCards = await privacyDisclosure.locator('.privacy-current-services article, .privacy-scope-grid article').evaluateAll((cards) => cards.map((card) => {
    const style = getComputedStyle(card)
    return { radius: parseFloat(style.borderTopLeftRadius), background: style.backgroundColor, image: style.backgroundImage }
  }))
  assert(privacyCards.length === 7 && privacyCards.every((card) => card.radius === 14 && card.background !== 'rgb(255, 255, 255)' && card.image === 'none'), `隐私说明卡片未保持统一 14px 嵌套玻璃样式：${JSON.stringify(privacyCards)}`)
  await privacyDisclosure.screenshot({ path: path.join(artifactDir, 'e2e-data-privacy-scope.png') })
  await page.screenshot({ path: path.join(artifactDir, 'e2e-settings.png'), fullPage: true })

  await page.getByRole('button', { name: '资料库' }).click()
  await page.getByText('面试资料', { exact: true }).waitFor({ timeout: 3_000 })
  assert(await page.getByText('面试资料', { exact: true }).isVisible(), '资料库页面未正确加载')
  assert(await page.getByText('资料默认仅保存在本机', { exact: true }).isVisible(), '缺少本地隐私提示')
  assert(await page.getByRole('img', { name: 'PDF 文档：PDF' }).count() >= 1, 'PDF 资料缺少可识别的文件图标预览')
  assert(await page.getByRole('img', { name: 'Word 文档：DOCX' }).count() >= 1, 'Word 资料缺少可识别的文件图标预览')
  assert(await page.getByRole('img', { name: '图片文件：图片' }).count() >= 1, '图片资料缺少可识别的文件图标预览')
  assert(await page.getByRole('img', { name: 'Markdown 文档：MD' }).count() >= 1, 'Markdown 资料缺少可识别的文件图标预览')
  const documentSurface = await page.locator('.document-card').first().evaluate((element) => {
    const style = getComputedStyle(element)
    return { background: style.backgroundColor, backgroundImage: style.backgroundImage, opacity: style.opacity }
  })
  assert(documentSurface.background !== 'rgb(255, 255, 255)' && documentSurface.backgroundImage === 'none' && documentSurface.opacity === '1', `资料卡片未使用无方向云母数据表面：${JSON.stringify(documentSurface)}`)
  const documentGlassCoverage = await page.evaluate(() => ['.document-collection', '.document-card'].map((selector) => {
    const style = getComputedStyle(document.querySelector(selector))
    return { selector, background: style.backgroundColor, image: style.backgroundImage, blur: style.backdropFilter }
  }))
  assert(documentGlassCoverage.every((surface) => surface.background !== 'rgb(255, 255, 255)' && surface.image === 'none' && surface.blur.includes('blur')), `资料库仍存在实体白色卡片或方向性渐变：${JSON.stringify(documentGlassCoverage)}`)
  await page.screenshot({ path: path.join(artifactDir, 'e2e-documents-library.png'), fullPage: true })
  await page.getByRole('button', { name: '查看内容' }).first().click()
  const documentPreview = page.getByRole('dialog').filter({ hasText: 'AI 读取内容' })
  await documentPreview.waitFor({ state: 'visible', timeout: 3_000 })
  await page.screenshot({ path: path.join(artifactDir, 'e2e-document-preview-overlay.png'), fullPage: false, scale: 'css' })
  const previewTheme = await documentPreview.evaluate((element) => {
    const style = getComputedStyle(element)
    const title = element.querySelector('h2')
    return { background: style.backgroundColor, backgroundImage: style.backgroundImage, opacity: style.opacity, titleColor: title ? getComputedStyle(title).color : '' }
  })
  assert(previewTheme.background !== 'rgb(255, 255, 255)' && previewTheme.backgroundImage === 'none' && previewTheme.opacity === '1' && previewTheme.titleColor === 'rgb(36, 27, 75)', `资料预览未使用无方向高可读云母表面：${JSON.stringify(previewTheme)}`)
  await documentPreview.screenshot({ path: path.join(artifactDir, 'e2e-document-preview-content.png') })
  await documentPreview.getByRole('button', { name: '关闭资料预览' }).click()
  await page.getByRole('button', { name: '经历画像', exact: true }).click()
  assert(await page.getByText('可追溯的资料摘要', { exact: true }).isVisible(), '资料库未提供独立的本地用户画像入口')
  assert(await page.getByRole('button', { name: /查看.*条|查看推断依据|查看.*关联题目/ }).count() > 0, '用户画像缺少可查看详情入口')
  await page.screenshot({ path: path.join(artifactDir, 'e2e-documents-profile.png'), fullPage: true })
  await page.getByRole('button', { name: /查看.*条|查看推断依据|查看.*关联题目/ }).first().click()
  await page.getByRole('dialog').waitFor({ state: 'visible', timeout: 3_000 })
  const profilePreviewTheme = await page.getByRole('dialog').evaluate((element) => {
    const style = getComputedStyle(element)
    const title = element.querySelector('h2')
    return { background: style.backgroundColor, backgroundImage: style.backgroundImage, opacity: style.opacity, titleColor: title ? getComputedStyle(title).color : '' }
  })
  assert(profilePreviewTheme.background !== 'rgb(255, 255, 255)' && profilePreviewTheme.backgroundImage === 'none' && profilePreviewTheme.opacity === '1' && profilePreviewTheme.titleColor === 'rgb(36, 27, 75)', `用户画像详情未使用无方向高可读云母表面：${JSON.stringify(profilePreviewTheme)}`)
  await page.getByRole('dialog').screenshot({ path: path.join(artifactDir, 'e2e-profile-detail.png') })
  await page.getByRole('button', { name: '关闭详情' }).click({ force: true })
  await page.getByRole('button', { name: '资料库', exact: true }).click()
  await page.getByRole('tab', { name: '导入与 OCR' }).click()
  assert(await page.getByText('扫描 PDF 与图片 OCR', { exact: true }).isVisible(), '缺少本地 OCR 状态卡')
  assert(await page.getByRole('button', { name: '准备本地 OCR' }).isVisible(), '缺少本地 OCR 准备入口')

  await page.waitForTimeout(520)
  await page.screenshot({ path: path.join(artifactDir, 'e2e-documents.png'), fullPage: true })
  // This is a foreground animation gate. Long multi-page checks can lose native
  // focus even while document.hidden stays false; Chromium then throttles an
  // occluded window to ~1 FPS. Restore focus, without altering product settings.
  await application.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    if (window.isMinimized()) window.restore()
    window.show(); window.focus()
  })
  await page.waitForFunction(() => document.hasFocus(), undefined, { timeout: 5_000 })
  if (await fluidBackdrop.getAttribute('data-fluid-renderer') === 'webgl') {
    await fluidBackdrop.dispatchEvent('webglcontextlost', { cancelable: true })
    await page.waitForFunction(() => document.querySelector('[data-testid="fluid-ink-backdrop"]')?.getAttribute('data-fluid-renderer') === 'canvas', undefined, { timeout: 3_000 })
  }
  await page.waitForFunction(() => document.querySelector('[data-testid="fluid-ink-backdrop"]')?.getAttribute('data-fluid-reference') === 'purple-white-fluid-reference', undefined, { timeout: 5_000 })
  // Context loss includes one-time Canvas/image initialization. Measure two
  // steady windows after recovery. Strict release retains the 58 FPS gate;
  // personal acceptance records a performance limitation, not a rendering success claim.
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="fluid-ink-backdrop"]')?.getAttribute('data-fluid-fps') ?? 0) >= 58, undefined, { timeout: 8_000 }).catch((error) => { if (!personalAcceptance) throw error; verifyVisualTarget(false, 'Canvas 恢复后未在 8 秒内稳定到 58 FPS。') })
  const firstRecoveredFrame = Number(await page.getByTestId('fluid-ink-backdrop').getAttribute('data-fluid-frame'))
  await page.waitForFunction(({ frame, personal }) => {
    const element = document.querySelector('[data-testid="fluid-ink-backdrop"]')
    return Number(element?.getAttribute('data-fluid-frame') ?? 0) >= frame + 60
      && (personal || Number(element?.getAttribute('data-fluid-fps') ?? 0) >= 58)
  }, { frame: firstRecoveredFrame, personal: personalAcceptance }, { timeout: 8_000 })
  const canvasFallbackState = await page.getByTestId('fluid-ink-backdrop').evaluate((element) => ({
    renderer: element.dataset.fluidRenderer,
    simulation: element.dataset.fluidSimulation,
    instance: element.dataset.fluidInstance,
    frame: Number(element.dataset.fluidFrame ?? 0),
    fps: Number(element.dataset.fluidFps ?? 0),
    quality: element.dataset.fluidQuality
  }))
  assert(canvasFallbackState.renderer === 'canvas' && canvasFallbackState.simulation === 'reference-smoke-fallback' && canvasFallbackState.instance === fluidInstance && canvasFallbackState.frame > continuityFrame && canvasFallbackState.fps > 0, `Canvas 连续烟羽降级路径未保持实例或连续绘制：${JSON.stringify(canvasFallbackState)}`)
  verifyVisualTarget(canvasFallbackState.fps >= 58, `Canvas 未稳定达到60Hz：${JSON.stringify(canvasFallbackState)}`)
  await page.getByTestId('fluid-ink-backdrop').screenshot({ path: path.join(artifactDir, 'e2e-fluid-canvas-fallback.png') })
  process.stdout.write(JSON.stringify({
    passed: true,
    acceptanceMode: personalAcceptance ? 'personal-candidate' : 'strict',
    strictVisualPerformancePassed: visualLimitations.length === 0,
    visualLimitations,
    funasrProgressScope: 'deterministic IPC visual fixture, not a real model preparation test',
    answerCharacters: answerText.length,
    checked: ['应用启动', '0.5.5 Prompt 工作区迁移与原子保存', '普通与高级模式持久化', '发送前审阅默认关闭', '发送前审阅确认与取消', '面试准备和进行中方案版本可见', '十档正式 Prompt 模板与新安装激活状态', '正式回答只读取已发布版本', '设置页正式/草稿请求预览隔离', 'Prompt 测试真实资料选择', 'Prompt 测试草稿与正式版本隔离', 'Prompt 测试流式生成与取消', 'Prompt 测试请求追踪与敏感字段脱敏', 'Prompt 测试不写入面试或复盘记录', 'Prompt 测试 1366×768 与 1920×1080 工作台布局', '统一 Prompt 组装与供应商真实请求体', '实时回答 Prompt Trace', '历史复盘 Prompt Trace 追溯', '请求体敏感字段脱敏', 'AI 方案新建、复制、重命名与删除', '方案模型、Token、回答长度和资料约束联动', '不可用模型发布后阻断且不静默切换', 'API Key 与 Prompt 方案隔离', '系统 Prompt 只读与用户草稿隔离', '十档 Prompt 和模块编辑持久化', 'Prompt 格式检查建议', '全窗口 WebGL2 稳定流体与无拼块 Canvas 降级', '高/平衡/性能三档自适应质量', '前台 60Hz 与 P95 帧间隔', '第四张参考图加载与七组随机烟墨流', '0/10/20/30 秒画面不重复', '45–75 秒宏观状态与最近四态避让', '减少动态效果冻结画布', '顶框与侧栏同令牌半透融入', '面试准备/运行/跨页侧栏材质一致', '全局玻璃无方向性斜纹', '目标岗位单一焦点环与 40px 控件统一', '模型和回答紫白雾玻璃下拉及键盘操作', '设置下半段完整圆角卡与可读文案', '跨根页面背景实例和帧计数连续', '面试进行中 60Hz 静谧流速', '演示转写', '液态声音信号绘制', '跨 Tab 面试悬浮窗与会话恢复', '问题识别', '中英文混说与三档锁定', '0.5 对话状态与透明聊天辅助', '问题置信度', '十档资料约束差异与热更新', '实时回答种类热切换', '补充简历轻量资料架', '资料库、复盘、设置和弹层的全局中等透明卡片', '无问题飞入动画', '暂停转写与生成', 'STAR 与直接回答结构', '追问预测', '多模型并行与独立失败', '流式答案', '依据提示与评分', '来源标签', '回答详情折叠', '极简面板与快捷键', '历史搜索与重点标记', '面试后评分与边界说明', 'Markdown/TXT 导出入口', '窗口透明度', '模型参数与连接测试', '更多 ASR 预设与 Paraformer', '手机通话单麦克风模式与本人声纹开关', '设置页', 'OCR 状态与资料库']
  }, null, 2))
} catch (error) {
  // Keep strict failures as failures, with enough state to diagnose frame
  // recovery instead of rerunning away an intermittent timeout.
  const buildFile = packagedExecutable ? path.join(path.dirname(packagedExecutable), 'resources', 'app.asar') : path.join(projectDir, 'out', 'renderer', 'index.html')
  const buildSha256 = await readFile(buildFile).then((bytes) => createHash('sha256').update(bytes).digest('hex').toUpperCase()).catch(() => null)
  const page = application ? await application.firstWindow().catch(() => undefined) : undefined
  const fluidState = page ? await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="fluid-ink-backdrop"]')
    return { visible: !document.hidden, focused: document.hasFocus(), reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      renderer: canvas?.getAttribute('data-fluid-renderer'), fps: canvas?.getAttribute('data-fluid-fps'),
      frameP95: canvas?.getAttribute('data-fluid-frame-p95'), frame: canvas?.getAttribute('data-fluid-frame'),
      quality: canvas?.getAttribute('data-fluid-quality'), motion: canvas?.getAttribute('data-motion') }
  }).catch(() => null) : null
  await writeFile(path.join(artifactDir, `e2e-smoke-failure-${packagedExecutable ? 'win-unpacked' : 'source'}.json`), JSON.stringify({
    passed: false, observedAt: new Date().toISOString(), buildFile, buildSha256,
    error: String(error).replace(/\bsk-[A-Za-z0-9_-]+\b/gu, '[redacted]'), fluidState
  }, null, 2), 'utf8').catch(() => undefined)
  throw error
} finally {
  finishing = true
  if (application) await application.close().catch(() => undefined)
  await rm(testProfile, { recursive: true, force: true })
}
