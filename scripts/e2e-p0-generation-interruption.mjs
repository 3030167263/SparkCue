import { _electron as electron } from 'playwright-core'
import { copyFile, mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const packaged = process.env.E2E_EXECUTABLE?.trim()
const realDeepSeek = process.argv.includes('--real-deepseek')
const userCancel = process.argv.includes('--user-cancel')
const hotControls = process.argv.includes('--hot-controls')
if (hotControls && userCancel) throw new Error('热切换与用户取消专项应独立运行')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-interrupt-'))
const evidenceFile = path.join(projectDir, 'work', 'p0', 'phase-10', `generation-${hotControls ? 'hot-controls' : userCancel ? 'user-cancel' : 'interruption'}-${realDeepSeek ? 'deepseek-' : ''}${packaged ? 'win-unpacked' : 'source'}.json`)
const first = '请介绍一下你最近负责的实时语音产品项目。'
const second = '那你在这个项目中具体负责什么，如何推进跨团队协作？'
let application
let protectedSourceProfile
let sourceHashes
const protectedFiles = ['interview-state.json', 'prompt-workspace.json', 'provider-secrets.json', 'Local State']
const hotEvidence = { passed: false, finalAcceptance: false, seededBusinessFixtures: true, physicalMicrophoneValidated: false, startedAt: new Date().toISOString(), provider: realDeepSeek ? 'deepseek' : 'mock', build: packaged ? 'win-unpacked' : 'source', input: 'manual-interviewer-turn', executionKind: 'live-hot-controls-next-turn-regression', requests: [], errors: [], rendererErrors: [] }

function assert(condition, message) { if (!condition) throw new Error(message) }
async function savedAnswer(page, question, matches = () => true) {
  const deadline = Date.now() + (realDeepSeek ? 90_000 : 15_000)
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const record = state.sessions.at(-1)?.answers?.filter((answer) => answer.question === question && matches(answer)).at(-1)
    if (record) return record
    await page.waitForTimeout(100)
  }
  throw new Error('指定轮次答案未在时限内持久化')
}
function captureControls(record) {
  return { id: record.id, question: record.question, groundingLevel: record.groundingLevel, answerLength: record.answerLength, traceGrounding: record.promptTrace?.groundingLevel, traceLength: record.promptTrace?.answerLength, provider: record.promptTrace?.model?.providerId, schemeId: record.promptTrace?.schemeId, versionId: record.promptTrace?.versionId }
}
async function checkFeedbackReadability(page, state) {
  const measurement = await page.locator('.grounding-live-feedback, .answer-length-live-feedback').evaluateAll((cards) => {
    function contrastOnWhite(color) {
      const values = color.match(/[\d.]+/g)?.map(Number) ?? []
      const linear = values.slice(0, 3).map((value) => {
        const normalized = value / 255
        return normalized <= .04045 ? normalized / 12.92 : ((normalized + .055) / 1.055) ** 2.4
      })
      return 1.05 / (.2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2] + .05)
    }
    return {
      width: innerWidth, height: innerHeight,
      horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
      cards: cards.map((card) => ({
        className: card.className,
        overflow: card.scrollWidth > card.clientWidth,
        text: [...card.querySelectorAll('strong, span')].map((element) => {
          const style = getComputedStyle(element)
          return { tag: element.tagName, color: style.color, fontSize: Number.parseFloat(style.fontSize), opacity: style.opacity, contrastOnWhite: contrastOnWhite(style.color), nonempty: Boolean(element.textContent?.trim()) }
        })
      }))
    }
  })
  hotEvidence.readability ??= []
  hotEvidence.readability.push({ state, ...measurement })
  await page.screenshot({ path: evidenceFile.replace(/\.json$/, `-${state}.png`) })
  assert(measurement.cards.length === 2 && !measurement.horizontalOverflow, '反馈卡片缺失或页面横向溢出')
  for (const card of measurement.cards) {
    assert(!card.overflow && card.text.length === 2, '反馈卡片内容横向溢出或说明缺失')
    for (const text of card.text) assert(text.nonempty && text.opacity === '1' && text.fontSize >= (text.tag === 'STRONG' ? 14 : 13) && text.contrastOnWhite >= 4.5, `反馈文字可读性未达标：${JSON.stringify(text)}`)
  }
}
async function checkFeedbackLayouts(page) {
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await application.evaluate(({ BrowserWindow }, size) => {
      const window = BrowserWindow.getAllWindows()[0]
      window.unmaximize()
      window.setContentSize(size.width, size.height)
    }, { width, height })
    await page.waitForFunction((size) => Math.abs(innerWidth-size.width/Math.min(size.width/1280,size.height/800))<=3 && Math.abs(innerHeight-size.height/Math.min(size.width/1280,size.height/800))<=3, { width, height }, { timeout: 5_000 })
    await checkFeedbackReadability(page, `ready-${width}`)
  }
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(true))
  await page.locator('.app-shell.display-expanded').waitFor({ timeout: 5_000 })
  await checkFeedbackReadability(page, 'ready-fullscreen')
  await application.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    window.setFullScreen(false)
    window.setContentSize(1586, 992)
  })
  await page.waitForFunction(() => Math.abs(innerWidth-1280)<=2 && Math.abs(innerHeight-992*1280/1586)<=3, undefined, { timeout: 5_000 })
}
async function profileHashes() {
  return Promise.all(protectedFiles.map(async (file) => createHash('sha256').update(await readFile(path.join(protectedSourceProfile, file))).digest('hex')))
}

try {
  await mkdir(path.dirname(evidenceFile), { recursive: true })
  let realSettings
  let realProviders
  if (realDeepSeek) {
    const sourceProfile = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR?.trim() || path.join(process.env.APPDATA || '', 'interview-copilot-mvp'))
    if (hotControls) {
      protectedSourceProfile = sourceProfile
      sourceHashes = await profileHashes()
    }
    for (const file of ['provider-secrets.json', 'Local State', 'prompt-workspace.json']) await copyFile(path.join(sourceProfile, file), path.join(profile, file))
    const source = JSON.parse(await readFile(path.join(sourceProfile, 'interview-state.json'), 'utf8'))
    const provider = source.providers.find((item) => item.id === 'deepseek')
    const workspace = JSON.parse(await readFile(path.join(profile, 'prompt-workspace.json'), 'utf8'))
    const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)
    const version = workspace.versions.find((item) => item.id === scheme?.activeVersionId)
    assert(provider && version?.snapshot?.model?.providerId === 'deepseek', '当前已发布方案未配置 DeepSeek，停止真实请求')
    realProviders = [provider]
    realSettings = { ...source.settings, activeProviderId: 'deepseek', answerLength: 'detailed', asr: { ...source.settings.asr, mode: 'demo' } }
  }
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({
    documents: [
      { id: 'resume-interrupt', rootId: 'resume-interrupt', version: 1, shortId: 'CV-INTERRUPT', contentHash: 'resume-interrupt-hash', name: '测试简历.md', type: 'resume', content: '工作经历\n负责产品需求拆解、跨团队协作和版本复盘。\n项目经历\n负责实时语音产品的流程优化和用户反馈闭环。', createdAt: 1_800_000_000_000 },
      { id: 'jd-interrupt', rootId: 'jd-interrupt', version: 1, shortId: 'JD-INTERRUPT', contentHash: 'jd-interrupt-hash', name: '测试 JD.md', type: 'job-description', content: '公司：验收科技。岗位：产品经理。职责：产品策略、需求分析、跨团队交付。', createdAt: 1_800_000_001_000, metadata: { jobDescription: { companyName: '验收科技', jobTitle: '产品经理' } } }
    ],
    ...(realProviders ? { providers: realProviders, settings: realSettings } : {}),
    importFeedback: [], sessions: []
  }), 'utf8')
  application = await electron.launch({
    executablePath: packaged || require('electron'),
    args: packaged ? [`--user-data-dir=${profile}`] : [projectDir],
    cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    timeout: packaged ? 90_000 : 30_000
  })
  const page = await application.firstWindow()
  if (hotControls) page.on('pageerror', (error) => hotEvidence.rendererErrors.push(error.message))
  await page.getByTestId('window-chrome').waitFor({ timeout: 15_000 })
  if (realDeepSeek) assert(await page.evaluate(() => window.interviewApi.secrets.has('deepseek')), '隔离目录中的 DeepSeek 密钥无法解密')
  await page.getByPlaceholder('例如：产品经理').fill('产品经理')
  await page.getByLabel('主简历编号').fill('CV-INTERRUPT')
  await page.getByLabel('JD 编号').fill('JD-INTERRUPT')
  await page.getByRole('button', { name: '识别并校验资料' }).click()
  await page.getByText('资料已准备就绪', { exact: true }).waitFor({ timeout: 10_000 })
  await page.getByRole('button', { name: '开始面试', exact: true }).click()
  const input = page.getByPlaceholder('输入测试问题…')
  await input.fill(first)
  await input.press('Enter')
  await page.locator('.question-card strong').filter({ hasText: first }).waitFor({ timeout: 10_000 })
  await page.waitForFunction(() => (document.querySelector('.final-answer .answer-text')?.textContent?.trim().length ?? 0) > 10, undefined, { timeout: realDeepSeek ? 60_000 : 10_000 })
  const partial = (await page.locator('.final-answer .answer-text').textContent())?.trim() ?? ''
  if (hotControls) {
    const original = await savedAnswer(page, first)
    hotEvidence.requests.push(captureControls(original))
    const lengthControl = page.getByRole('button', { name: '实时回答种类' })
    await lengthControl.click()
    await page.getByRole('listbox', { name: '实时回答种类' }).getByRole('option', { name: '要点提示', exact: true }).click()
    await page.getByLabel('资料约束强度').fill('7')
    await page.locator('.grounding-live-feedback.ready').waitFor({ timeout: 5_000 })
    await checkFeedbackReadability(page, 'next-request-ready')
    await checkFeedbackLayouts(page)
    const unchanged = await savedAnswer(page, first)
    assert(unchanged.id === original.id && unchanged.groundingLevel === original.groundingLevel && unchanged.answerLength === original.answerLength, '设置变化自动改写了当前回答')
    await page.getByRole('button', { name: '按新设置重写', exact: true }).click()
    const refreshed = await savedAnswer(page, first, (record) => record.groundingLevel === 7 && record.answerLength === 'brief')
    hotEvidence.requests.push(captureControls(refreshed))
    await input.fill(second)
    await input.press('Enter')
    const next = await savedAnswer(page, second)
    hotEvidence.requests.push(captureControls(next))
    assert(next.groundingLevel === 7 && next.answerLength === 'brief' && next.promptTrace?.groundingLevel === 7 && next.promptTrace?.answerLength === 'brief', `当前建议更新后，下一轮仍使用旧参数：${JSON.stringify(captureControls(next))}`)
    await lengthControl.click()
    await page.getByRole('listbox', { name: '实时回答种类' }).getByRole('option', { name: '展开说明', exact: true }).click()
    await page.getByLabel('资料约束强度').fill('1')
    await page.getByRole('button', { name: '按新设置重写', exact: true }).click()
    await savedAnswer(page, second, (record) => record.groundingLevel === 1 && record.answerLength === 'detailed')
    const third = '请说明你在项目中如何分析需求并验证结果。'
    await input.fill(third)
    await input.press('Enter')
    const reverted = await savedAnswer(page, third)
    hotEvidence.requests.push(captureControls(reverted))
    assert(reverted.groundingLevel === 1 && reverted.answerLength === 'detailed' && reverted.promptTrace?.groundingLevel === 1 && reverted.promptTrace?.answerLength === 'detailed', '反向热切换后的新问题未使用新参数')
    const retained = await savedAnswer(page, first, (record) => record.id === original.id)
    assert(JSON.stringify(captureControls(retained)) === JSON.stringify(captureControls(original)), '热切换修改了已保存历史请求')
    // Submit a new turn without explicitly waiting for the control refresh.
    // The old-turn refresh must never replace or cancel that new question.
    const fourth = '你如何排定下一版本的需求优先级？'
    await lengthControl.click()
    await page.getByRole('listbox', { name: '实时回答种类' }).getByRole('option', { name: '要点提示', exact: true }).click()
    await input.fill(fourth)
    await input.press('Enter')
    const immediate = await savedAnswer(page, fourth)
    hotEvidence.requests.push(captureControls(immediate))
    assert(immediate.answerLength === 'brief' && immediate.promptTrace?.answerLength === 'brief', '立即切换的新问题未使用简短提示')
    await page.waitForTimeout(1_000)
    assert((await page.locator('.question-card strong').textContent()) === fourth, '上一题的热切换计时器覆盖了最新问题')
    hotEvidence.immediateTurnAfterSwitchValidated = true
    assert(!hotEvidence.rendererErrors.length, '热切换过程出现渲染错误')
    hotEvidence.passed = true
    console.log(`live hot controls passed: ${evidenceFile}`)
  } else {
    if (userCancel) {
      await page.getByRole('button', { name: '暂停生成' }).click()
      await page.getByRole('button', { name: '恢复生成' }).waitFor({ timeout: 5_000 })
      await page.waitForTimeout(1_500)
      const cancelledState = await page.evaluate(() => window.interviewApi.state.load())
      assert(!(cancelledState.sessions.at(-1)?.answers ?? []).some((answer) => answer.question === first), '用户取消后旧答案仍保存为最终答案')
      await page.getByRole('button', { name: '恢复生成' }).click()
    }
    await input.fill(second)
    await input.press('Enter')
    await page.locator('.question-card strong').filter({ hasText: second }).waitFor({ timeout: 10_000 })
    let observed = false
    const deadline = Date.now() + (realDeepSeek ? 90_000 : 15_000)
    while (Date.now() < deadline) {
      const candidateState = await page.evaluate(() => window.interviewApi.state.load())
      if (candidateState.sessions.at(-1)?.answers?.some((answer) => answer.question === second)) {
        observed = true
        break
      }
      await page.waitForTimeout(100)
    }
    assert(observed, '新追问未在等待时限内保存答案')
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const answers = state.sessions.at(-1)?.answers ?? []
    assert(!answers.some((answer) => answer.question === first), '被打断的旧答案错误保存为最终答案')
    assert(answers.filter((answer) => answer.question === second).length === 1, `新追问未恰好保存一次答案：${JSON.stringify(answers.map((answer) => answer.question))}`)
    await writeFile(evidenceFile, JSON.stringify({ passed: true, provider: realDeepSeek ? 'deepseek' : 'mock', input: 'manual-interviewer-turn', interruption: userCancel ? 'user-paused-generation' : 'new-interviewer-turn', build: packaged ? 'win-unpacked' : 'source', firstQuestion: first, secondQuestion: second, interruptedPartialCharacters: partial.length, savedAnswers: answers.map((answer) => answer.question) }, null, 2), 'utf8')
    console.log(`generation interruption passed: ${evidenceFile}`)
  }
} catch (error) {
  if (hotControls) {
    hotEvidence.errors.push(error instanceof Error ? error.message : String(error))
  }
  throw error
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
  if (hotControls) {
    if (sourceHashes) {
      try {
        hotEvidence.sourceProfileUnmodified = JSON.stringify(sourceHashes) === JSON.stringify(await profileHashes())
        assert(hotEvidence.sourceProfileUnmodified, '原配置或加密密钥发生变化，本次专项不能验收')
      } catch (error) {
        hotEvidence.passed = false
        hotEvidence.errors.push(error instanceof Error ? error.message : String(error))
        process.exitCode = 1
      }
    }
    hotEvidence.finishedAt = new Date().toISOString()
    await writeFile(evidenceFile, JSON.stringify(hotEvidence, null, 2), 'utf8')
  }
}
