import { _electron as electron } from 'playwright-core'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import WebSocket from 'ws'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { startFunAsrForwarder } from './lib/funasr-passthrough.mjs'
import { waitForCondition } from './lib/wait-for-condition.mjs'
import { configureDeepSeekThroughUi } from './lib/configure-deepseek-through-ui.mjs'
import { createLegacy055ProfileThroughUi } from './lib/legacy-055-profile.mjs'

const projectDir = path.resolve(import.meta.dirname, '..')
const fixtures = path.join(projectDir, 'docs', 'p0', 'fixtures')
const evidenceDir = path.join(projectDir, 'work', 'p0', 'final')
const executable = process.env.E2E_EXECUTABLE?.trim() || createRequire(import.meta.url)('electron')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-integrated-01-30-'))
console.log(`SPARKCUE_E2E_OWNED_PROFILE ${profile}`)
const upgradeMode = process.argv.includes('--upgrade') || process.env.SPARKCUE_INTEGRATED_PROFILE_KIND === 'upgrade'
const realMode = process.argv.includes('--real')
const personalAcceptance = process.env.SPARKCUE_PERSONAL_ACCEPTANCE === '1'
const recordFile = path.join(evidenceDir, `integrated-${realMode ? 'real-' : ''}${upgradeMode ? 'upgrade-' : ''}01-30.json`)
const record = {
  generatedAt: new Date().toISOString(), profileKind: upgradeMode ? 'legacy-upgrade-isolated' : 'fresh-isolated',
  scenarioComplete: false, evidenceKind: realMode ? 'real-ui-final-acceptance' : 'controlled-ui-regression',
  clockMode: realMode ? 'wall-clock' : 'virtual-clock',
  configuration: { llmProvider: realMode ? 'deepseek' : 'mock', asrMode: realMode ? 'local-funasr' : 'demo' },
  syntheticMaterials: true, physicalMicrophoneValidated: false, humanAccuracyValidated: false,
  steps: [], rendererErrors: []
}
const realProfile = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR?.trim() || path.join(process.env.APPDATA || '', 'interview-copilot-mvp'))
const protectedFiles = ['interview-state.json', 'prompt-workspace.json', 'provider-secrets.json', 'Local State']
let originalHashes
let realProvider
let cpuForwarder
let application
let page
let legacyBaseline
let firstDirectedPracticeId
let repeatedDirectedPracticeId

function isPreserved(before, after) {
  if (Array.isArray(before)) return Array.isArray(after) && before.length === after.length && before.every((item, index) => isPreserved(item, after[index]))
  if (before && typeof before === 'object') return Boolean(after && typeof after === 'object') && Object.entries(before).every(([key, value]) => isPreserved(value, after[key]))
  return Object.is(before, after)
}

function assert(condition, message) { if (!condition) throw new Error(message) }
async function profileHashes() {
  return Promise.all(protectedFiles.map(async (file) => createHash('sha256').update(await readFile(path.join(realProfile, file))).digest('hex')))
}
async function requireExistingCpuAsr(endpoint = 'ws://127.0.0.1:10095') {
  // UI starts from its normal default endpoint. Refuse before opening the app
  // if it is not already ready, so selecting local mode cannot run an installer.
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(endpoint, 'binary', { handshakeTimeout: 8_000 })
    let settled = false
    const finish = (error, device) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.terminate()
      if (error) reject(error)
      else resolve(device)
    }
    const timer = setTimeout(() => finish(new Error('真实完整流程需要已运行的CPU FunASR（127.0.0.1:10095）；本脚本不安装或下载组件。')), 8_000)
    socket.on('open', () => socket.send(JSON.stringify({ diagnostics: true })))
    socket.on('error', () => finish(new Error('现有CPU FunASR未就绪；不使用演示音频替代，也不自动安装。')))
    socket.on('close', () => finish(new Error('CPU FunASR诊断尚未返回便关闭连接')))
    socket.on('message', (bytes) => {
      try {
        const data = JSON.parse(bytes.toString())
        if (data.type !== 'diagnostic') return
        if (data.runtime_device !== 'cpu') finish(new Error('本次仅允许既有CPU运行环境'))
        else finish(undefined, data.runtime_device)
      } catch { /* Only a valid diagnostic proves readiness. */ }
    })
  })
}
async function configureRealModelThroughUi() {
  return configureDeepSeekThroughUi(page, realProvider)
}
async function prepareRealAudioThroughUi() {
  await requireExistingCpuAsr()
  await page.locator('.sidebar nav button').filter({ hasText: '设置' }).click()
  await page.getByRole('tab', { name: '语音与设备' }).click()
  await page.getByRole('button', { name: /本地 FunASR/ }).click()
  await page.locator('label.field').filter({ has: page.getByText('运行设备', { exact: true }) }).locator('select').selectOption('cpu')
  await page.getByLabel('开始面试时自动启动', { exact: false }).uncheck()
  await page.getByRole('button', { name: /耳机 · 双通道/ }).click()
  await page.getByLabel('转写求职者声音', { exact: false }).uncheck()
  const audio = await readFile(path.join(projectDir, 'work', 'phase10-tts-question.wav'))
  record.audioSha256 = createHash('sha256').update(audio).digest('hex')
  await page.evaluate(async (base64) => {
    const context = new AudioContext({ sampleRate: 16000 })
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
    const buffer = await context.decodeAudioData(bytes.buffer)
    const destination = context.createMediaStreamDestination()
    navigator.mediaDevices.getDisplayMedia = async () => destination.stream
    window.__sparkcueIntegratedAudio = async () => {
      await context.resume()
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(destination)
      source.start()
    }
  }, audio.toString('base64'))
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
}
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
async function waitForSavedState(accept, message, timeoutMs = 30_000) {
  return waitForCondition(async () => accept(await page.evaluate(() => window.interviewApi.state.load())), { timeoutMs, message })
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
  if (realMode) {
    // The existing test CPU engine listens on 10196. A transparent bridge lets
    // normal UI select its default endpoint without preparation or DB writes.
    // If 10095 is occupied, use it only after a real CPU diagnostic succeeds.
    await requireExistingCpuAsr('ws://127.0.0.1:10196')
    try {
      cpuForwarder = await startFunAsrForwarder({ backend: 'ws://127.0.0.1:10196', port: 10095 })
      record.asrForwarder = { backend: 'ws://127.0.0.1:10196', endpoint: cpuForwarder.endpoint, responseMutation: false }
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error
    }
    record.cpuAsrPreflight = await requireExistingCpuAsr()
    originalHashes = await profileHashes()
    const source = JSON.parse(await readFile(path.join(realProfile, 'interview-state.json'), 'utf8'))
    realProvider = source.providers.find((item) => item.id === 'deepseek')
    assert(realProvider?.kind !== 'mock' && realProvider?.model && realProvider?.endpoint, '真实DeepSeek配置缺失')
    // Only encrypted credentials and the OS encryption metadata are copied.
    // No current business objects or Prompt versions are seeded into fresh data.
    for (const file of ['provider-secrets.json', 'Local State']) await copyFile(path.join(realProfile, file), path.join(profile, file))
    record.build = { executableSha256: createHash('sha256').update(await readFile(executable)).digest('hex') }
    if (process.env.E2E_EXECUTABLE?.trim()) record.build.appAsarSha256 = createHash('sha256').update(await readFile(path.join(path.dirname(executable), 'resources', 'app.asar'))).digest('hex')
  }
  if (upgradeMode && realMode) {
    record.upgradePreparation = { status: 'IN_PROGRESS', source: 'frozen-0.5.5-payload' }
    await writeFile(recordFile, JSON.stringify(record, null, 2), 'utf8')
    legacyBaseline = await createLegacy055ProfileThroughUi({ projectDir, profile, provider: realProvider })
    record.upgradePreparation.status = 'VERIFIED'
    record.upgradeBaseline = { sourceKind: legacyBaseline.sourceKind, executableSha256: legacyBaseline.executableSha256, runtimeExecutableSha256: legacyBaseline.runtimeExecutableSha256, legacyAppAsarSha256: legacyBaseline.legacyAppAsarSha256, sourceSchemaVersion: legacyBaseline.sourceSchemaVersion, ...legacyBaseline.evidence }
  } else if (upgradeMode) {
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
      args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${profile}`] : [projectDir, `--user-data-dir=${profile}`],
      cwd: projectDir,
      env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
      timeout: 45_000
    })
    page = await application.firstWindow()
    page.on('pageerror', (error) => record.rendererErrors.push(error.message))
    await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
    if (legacyBaseline) {
      const upgraded = await page.evaluate(() => window.interviewApi.state.load())
      const workspace = await page.evaluate(() => window.interviewApi.prompts.load())
      assert(upgraded.schemaVersion === 10, '真实旧版状态没有迁移到当前结构')
      for (const key of ['documents', 'sessions', 'settings', 'userProfile']) assert(isPreserved(legacyBaseline[key], upgraded[key]), `真实0.5.5升级没有完整保留${key}`)
      const oldProvider = legacyBaseline.providers.find((item) => item.id === legacyBaseline.settings.activeProviderId)
      const upgradedProvider = upgraded.providers.find((item) => item.id === oldProvider?.id)
      assert(oldProvider && isPreserved(oldProvider, upgradedProvider), '升级改变了当前模型连接或生成参数')
      assert(workspace.currentSchemeId === legacyBaseline.promptCurrentSchemeId, '升级改变了原当前Prompt方案')
      const version = workspace.versions.find((item) => item.id === legacyBaseline.promptVersion.id)
      assert(JSON.stringify(version) === JSON.stringify(legacyBaseline.promptVersion), '升级覆盖了旧版不可变Prompt版本')
      record.upgradeBaseline.migrationPreserved = ['documents', 'sessions', 'settings', 'userProfile', 'promptCurrentVersion', 'activeModel']
      record.upgradeBaseline.targetSchemaVersion = upgraded.schemaVersion
    }
    if (realMode) await configureRealModelThroughUi()
    if (upgradeMode) {
      if (legacyBaseline) return record.upgradeBaseline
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
    await cards.getByText(/张候选卡片/).waitFor({ timeout: 30_000 })
    assert(await cards.locator('.capability-card-list > button').count() >= 4, '能力卡片候选少于固定样例预期')
    if (realMode) {
      const state = await page.evaluate(() => window.interviewApi.state.load())
      assert(state.capabilityCards.some((card) => card.extractionSource === 'model-assisted'), '真实流程没有模型辅助能力提取')
    }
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
    await matrix.getByText(/明确要求 5 项、职责推断 4 项/).waitFor()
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
    await tasks.getByRole('button', { name: /^(生成任务|刷新任务)$/ }).click()
    await tasks.getByText(/高重要度证据缺口覆盖/).waitFor()
    assert(await tasks.locator('.preparation-list > button').count() > 0, '没有生成准备任务')
  })

  await step(10, '完成事实补全任务并同步卡片与矩阵', async () => {
    const tasks = page.getByTestId('preparation-tasks-workbench')
    await tasks.locator('.preparation-list > button').filter({ hasText: '确认能力事实' }).first().click()
    await tasks.locator('.preparation-completion textarea').first().fill('我已逐句核对原始简历，确认这条事实属于本人经历。')
    await tasks.getByRole('button', { name: '保存产物并完成' }).click()
    await tasks.getByText('已保存完成材料并刷新待办', { exact: false }).waitFor()
    const state = await page.evaluate(() => window.interviewApi.state.load())
    assert(state.preparationTasks.some((item) => item.status === 'completed' && item.artifact?.content), '事实补全产物未保存')
  })

  await step(11, '运行三题定向练习', async () => {
    await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
    const setup = page.getByTestId('directed-practice-setup')
    await setup.getByRole('button', { name: '3 题' }).click()
    await setup.getByRole('button', { name: '约 30 秒' }).click()
    await setup.locator('.practice-setup-footer > button').click()
    const plan = page.getByTestId('directed-practice-plan')
    await plan.waitFor({ timeout: 30_000 })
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
    firstDirectedPracticeId = session.id
    assert(session?.status === 'completed' && session.plan.questions.length === 3 && session.responses.length === 3 && session.reviews.length === 3, '三题练习或复盘没有完整保存')
    assert(session.plan.questions.every((item) => item.sources.length > 0 && item.mainDirection && item.evaluationDimensions.length > 0), '练习题缺少来源、方向或维度')
    assert(session.responses.every((item) => item.actualAnswer?.trim()), '练习回答为空')
    assert(state.sessions.length === (legacyBaseline?.formalSessionCount ?? 0), '定向练习错误写入正式面试记录或丢失旧会话')
    if (realMode) {
      const review = page.getByTestId('directed-practice-review')
      await review.getByRole('button', { name: '生成建议' }).first().click()
      await review.locator('.practice-ai-coach-result').first().waitFor({ timeout: 90_000 })
      const saved = (await page.evaluate(() => window.interviewApi.state.load())).practiceSessions.find((item) => item.id === session.id)
      assert(saved.reviews[0].aiCoach?.providerId === 'deepseek', '练习建议没有经真实DeepSeek持久化')
      assert(saved.reviews[0].aiCoach.strengths.every((item) => saved.reviews[0].actualAnswer.includes(item.evidenceQuote)), '练习建议缺少实际回答引文')
    }
    return { questionCount: session.plan.questions.length, reviewCount: session.reviews.length }
  })

  await step(13, '配置 30 分钟深入模拟', async () => {
    await page.locator('.project-section-tabs button').filter({ hasText: '模拟面试' }).click()
    const setup = page.getByTestId('simulation-plan-setup')
    const selects = setup.locator('.simulation-field-pair select')
    await selects.nth(0).selectOption('professional')
    await selects.nth(1).selectOption('deep')
    await setup.getByRole('button', { name: '30 分钟' }).click()
    assert(await setup.locator('.simulation-setup-footer > button').isEnabled(), '模拟配置没有可用计划入口')
  })

  await step(14, '多选考察方向并预览计划', async () => {
    const setup = page.getByTestId('simulation-plan-setup')
    assert(await setup.locator('.simulation-direction-list input[type="checkbox"]:checked').count() >= 2, '没有选中多个考察方向')
    await setup.locator('.simulation-setup-footer > button').click()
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
    const fullAnswer = realMode
      ? '我本人担任客服智能体项目的产品负责人，负责需求定义、方案推进和最终验收。我逐一访谈了26名一线客服，把访谈记录按意图归类，整理出42个高频问题；随后制定验收表，分两批安排灰度上线，逐条核查误答并设置异常转人工流程。上线后自动解决率从50%提高到78%，平均处理时长下降32%，这些结果来自上线前后的客服报表。因为高风险问答需要核验，我比较了直接自动回复与人工兜底两种方案后选择后者，理由是先控制误答风险；复盘时我计划改进灰度退出条件，并更早观察客服反馈。'
      : '我担任客服智能体产品负责人。我先访谈26名一线客服，随后推动灰度发布，自动解决率从50%提升到78%。因为高风险问答需要核验，我选择人工兜底，并在复盘中总结改进方法。'
    const scenarios = [
      { trigger: 'role-unclear' },
      { trigger: 'action-abstract', answer: realMode ? '我本人是客服智能体项目的产品负责人，对项目目标、方案和最终验收负责。团队后来采用了人工兜底方案，因为高风险问答不能直接自动处理。项目通过验收，自动解决率从50%提高到78%；复盘认为仍有优化空间。' : '我担任客服智能体产品负责人。因为目标是控制风险，我选择人工兜底，自动解决率从50%提升到78%。复盘发现这项工作仍有改进空间。' },
      { trigger: 'result-missing', answer: realMode ? '我本人担任客服智能体项目的产品负责人，负责需求定义、方案推进和最终验收。我逐一访谈了26名一线客服，把访谈记录按意图归类，整理出42个高频问题；然后制定验收表，分两批安排灰度上线，逐条核查误答并设置异常转人工流程。因为高风险问答需要核验，我比较了直接自动回复与人工兜底两种方案后选择后者，理由是先控制误答风险；复盘时我计划改进灰度退出条件。目前没有可核验的上线效果数据或明确反馈。' : '我担任客服智能体产品负责人。我先访谈一线客服，再与团队推进试点。因为高风险场景需要核验，我选择人工兜底。复盘发现方法可以迭代。' },
      { trigger: 'decision-missing', answer: realMode ? '我本人担任客服智能体项目的产品负责人，负责需求定义、方案推进和最终验收。我逐一访谈了26名一线客服，把访谈记录按意图归类，整理出42个高频问题；随后制定验收表，分两批安排灰度上线，逐条核查误答并设置异常转人工流程。上线后自动解决率从50%提高到78%，平均处理时长下降32%，这些结果来自上线前后的客服报表。复盘时我认为应更早观察客服反馈。' : '我担任客服智能体产品负责人。我先访谈一线客服，随后推动灰度发布，自动解决率从50%提升到78%。复盘发现方法可以迭代。' }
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
        const submittedAt = Date.now()
        await answerSimulation(fullAnswer)
        const evaluatedState = await waitForSavedState((saved) => {
          const current = saved.simulationSessions.at(-1)
          const checkedRun = current.questionRuns[index]
          const lastTurn = checkedRun.answerTurns.at(-1)
          return checkedRun.answerTurns.length > previousTurns
            && lastTurn?.actualAnswer === fullAnswer && lastTurn.completedAt >= submittedAt
            && checkedRun.modelCandidates.some((candidate) => candidate.answerTurnId === lastTurn?.id)
            && ['FOLLOW_UP', 'NEXT_QUESTION'].includes(current.state)
            ? current.state : false
        }, '本轮追问回答的实际评估未完成')
        console.log(`Integrated follow-up Q${index + 1} round${round + 1}: ${evaluatedState}`)
        if (evaluatedState === 'NEXT_QUESTION') break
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
    const sufficientAnswer = realMode
      ? '我担任客户服务智能体的产品负责人，负责需求拆解、方案设计和验收，并协调8人的算法、工程、设计与运营团队。首先，我访谈26名一线客服，将反馈拆成42个核心意图和失败样本标签；然后设计RAG检索、答案置信度与人工兜底流程，明确高风险问题不自动回复。我建立离线评测集、每周Badcase复盘和灰度监控面板，协调2名算法工程师、3名工程师、1名设计师和1名运营同学完成两轮灰度，由我根据面板数据决定扩量或回滚。关键取舍是没有直接追求全自动回复，而是保留人工兜底，因为高风险政策问题误答会影响用户，先保障可控性再扩量。连续灰度4周后扩大到全部试点团队，自动解决率从50%提升到78%，平均处理时长下降32%，这些是灰度监控的前后对比指标，不是我个人独立创造的团队成果。复盘后我会继续利用每周错误样本来核验意图、修正检索和验收用例；资料没有绝对人力成本和个人绩效评级，我不会补写这些数字。'
      : '我担任客服智能体产品负责人。我先访谈26名一线客服，随后推动灰度发布，自动解决率从50%提升到78%。因为高风险问答需要核验，我选择人工兜底，并在复盘中总结改进方法。'
    await answerSimulation(`${sufficientAnswer}${cardNames.length ? `这与已核对资料中的${cardNames.join('、')}相对应。` : ''}`)
    await waitForSavedState((saved) => {
      const current = saved.simulationSessions.at(-1)
      const checkedRun = current.questionRuns[4]
      return checkedRun.answerTurns.length > 0
        && checkedRun.modelCandidates.some((candidate) => candidate.answerTurnId === checkedRun.answerTurns.at(-1)?.id)
        && ['FOLLOW_UP', 'NEXT_QUESTION', 'COMPLETED'].includes(current.state)
    }, '充分回答后的评估未完成')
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
    await setup.locator('.simulation-setup-footer > button').click()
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
    if (realMode) {
      const started = Date.now()
      while (Date.now() - started < 28 * 60_000) {
        await page.waitForTimeout(Math.min(50_000, 28 * 60_000 - (Date.now() - started)))
        assert(!page.isClosed() && await runtime.getByRole('button', { name: '提交并判断覆盖' }).isVisible(), '真实单题计时期间运行界面丢失')
        assert(!record.rendererErrors.length, '真实单题计时期间发生渲染错误')
        console.log(`Real overrun wall-clock: ${Date.now() - started}ms / 1680000ms`)
      }
      record.overrunWallClockMs = Date.now() - started
    } else {
      await page.evaluate(() => {
        const originalNow = Date.now
        window.__sparkcueTestOriginalNow = originalNow
        Date.now = () => originalNow() + 28 * 60_000
      })
    }
    await runtime.getByRole('button', { name: '提交并判断覆盖' }).click()
    await waitForSavedState((saved) => {
      const session = saved.simulationSessions[0]
      const checkedRun = session.questionRuns[0]
      return checkedRun.answerTurns.length > 0
        && checkedRun.modelCandidates.some((candidate) => candidate.answerTurnId === checkedRun.answerTurns.at(-1)?.id)
        && ['FOLLOW_UP', 'NEXT_QUESTION', 'COMPLETED'].includes(session.state)
    }, '实际超时回答的评估未完成')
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
    if (!realMode) await page.evaluate(() => {
      Date.now = window.__sparkcueTestOriginalNow
      delete window.__sparkcueTestOriginalNow
    })
    return { clockMode: record.clockMode, ...(realMode ? { actualOverrunMs: record.overrunWallClockMs } : { virtualOverrunMinutes: 28 }), lowCancelled: lowCancelled.length, highRetained: highRetained.length }
  })

  await step(21, '完成模拟并查看逐题复盘', async () => {
    const sessions = (await page.evaluate(() => window.interviewApi.state.load())).simulationSessions
    const original = sessions.find((item) => item.state === 'COMPLETED' && item.planSnapshot.questions.length === 5)
    assert(original && original.questionRuns.filter((item) => item.status === 'completed').length === 5, '首场五题模拟未完整结束')
    const review = page.getByTestId('structured-simulation-review')
    await review.getByLabel('选择模拟复盘记录').selectOption(original.id)
    await review.getByRole('heading', { name: '本场模拟已完成' }).waitFor({ timeout: 20_000 })
    await waitForSavedState((saved) => Boolean(saved.simulationSessions.find((item) => item.id === original.id)?.review), '原场次复盘未保存')
    assert(await review.locator('.structured-review-question').count() === 5, '逐题复盘没有展示五道主问题')
    await review.getByText('完整问答环节').first().waitFor()
    return { sessionId: original.id, questionCount: 5 }
  })

  await step(22, '核验评价原句依据并区分未评价记录', async () => {
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const original = state.simulationSessions.find((item) => item.state === 'COMPLETED' && item.planSnapshot.questions.length === 5)
    const checked = [], unassessed = []
    for (const question of original.review.questions) {
      for (const dimension of question.dimensions) {
        const quality = question.qualityAssessments?.find((item) => item.dimensionId === dimension.dimensionId)
        if (dimension.evidenceQuote) {
          assert(question.answerTurns.some((turn) => (!dimension.answerTurnId || dimension.answerTurnId === turn.id) && turn.actualAnswer.includes(dimension.evidenceQuote)), `第 ${question.order} 题 ${dimension.dimensionId} 的维度引用无法定位到对应回答`)
        } else {
          assert(dimension.coverage === 'missing' && dimension.missingContent?.trim(), `第 ${question.order} 题 ${dimension.dimensionId} 无依据却给出覆盖结论`)
          if (quality?.source === 'local-unassessed') unassessed.push(`${question.order}:${dimension.dimensionId}`)
        }
        for (const criterion of quality?.criteria ?? []) {
          if (!['fulfilled', 'partial'].includes(criterion.status)) continue
          assert(quality.source === 'model' && criterion.quoteValid && criterion.evidence.length > 0 && criterion.evidence.every((evidence) => question.answerTurns.some((turn) => turn.id === evidence.answerTurnId && evidence.quote && turn.actualAnswer.includes(evidence.quote))), `第 ${question.order} 题 ${dimension.dimensionId} 的质量结论缺少对应原句`)
        }
        checked.push(`${question.order}:${dimension.dimensionId}`)
      }
    }
    assert(checked.length >= 15, '实际回答原句覆盖的评价维度不足')
    return { dimensionCount: checked.length, unassessedDimensionCount: unassessed.length, note: '未评价不强造引文或等级；有覆盖/质量结论则必须有对应实际原句。' }
  })

  await step(23, '验证未覆盖必考维度生成或关联准备任务', async () => {
    const review = page.getByTestId('structured-simulation-review')
    const before = await page.evaluate(() => window.interviewApi.state.load())
    const overrunSession = before.simulationSessions.find((item) => item.planSnapshot.settings.directions.filter((direction) => direction.enabled).length === 2)
    assert(overrunSession, '未找到真实超时模拟记录')
    await review.getByLabel('选择模拟复盘记录').selectOption(overrunSession.id)
    await waitForSavedState((saved) => Boolean(saved.simulationSessions.find((item) => item.id === overrunSession.id)?.review), '超时场次复盘未保存')
    const state = await page.evaluate(() => window.interviewApi.state.load())
    const session = state.simulationSessions.find((item) => item.id === overrunSession.id)
    const checks = []
    let unassessedCount = 0
    for (const question of session.review.questions) {
      const uncovered = question.dimensions.filter((dimension) => {
        if (question.qualityAssessments?.find((item) => item.dimensionId === dimension.dimensionId)?.source === 'local-unassessed') { unassessedCount++; return false }
        return dimension.required && dimension.coverage !== 'sufficient'
      })
      if (!uncovered.length) continue
      const linked = question.preparationTaskIds.map((id) => state.preparationTasks.find((task) => task.id === id)).filter(Boolean)
      assert(linked.length >= uncovered.length, `第 ${question.order} 题有 ${uncovered.length} 个必考维度未覆盖，但只关联 ${linked.length} 项任务`)
      assert(linked.every((task) => task.occurrences.some((item) => item.sourceId === session.id && item.questionId === question.questionId)), `第 ${question.order} 题任务发生记录未关联本场真实问答`)
      checks.push({ question: question.order, uncovered: uncovered.map((item) => item.dimensionId), linkedTasks: linked.length })
    }
    if (!checks.length && personalAcceptance && !realMode && unassessedCount > 0) {
      assert(!state.preparationTasks.some((task) => task.origin.sourceId === session.id && task.answerCriterion), '演示模型未评价，却创建了语义质量任务')
      return { status: 'PARTIAL', unassessedCount, limitation: 'Mock 未进行语义评价，核验不伪造质量任务；新质量任务回流未在此连续用例验证。旧记录任务回流另由 review-loop 专项验证。' }
    }
    assert(checks.length > 0, '模拟记录没有产生可验证的未覆盖必考维度')
    return { uncoveredChecks: checks }
  })

  await step(24, '完成一项回流任务并再次练习同一方向', async () => {
    const before = await page.evaluate(() => window.interviewApi.state.load())
    const prior = before.practiceSessions.find((item) => item.id === firstDirectedPracticeId)
    assert(prior?.status === 'completed', '没有找到第11～12步完成的定向练习')
    const mainDirection = prior.plan.primaryDirection
    const task = before.preparationTasks.find((item) => item.origin.sourceId === prior.id && item.status === 'pending' && item.type === 'answer-preparation')
    if (!task) assert(personalAcceptance && !realMode && prior.reviews.every((review) => !review.qualityApplied), '没有可完成的同方向定向练习回流任务')
    if (task) {
      await page.locator('.project-section-tabs button').filter({ hasText: '准备任务' }).click()
      const tasks = page.getByTestId('preparation-tasks-workbench')
      await tasks.locator('.preparation-list > button').filter({ hasText: task.title }).first().click()
      await tasks.locator('.preparation-completion textarea').first().fill('已核对主简历与项目资料。真实角色是产品负责人；回答时先说明本人行动，再说明验证结果，不会补写未经确认的成绩。')
      await tasks.getByRole('button', { name: '保存产物并完成' }).click()
      await waitForSavedState((saved) => saved.preparationTasks.find((item) => item.id === task.id)?.status === 'completed', '回流任务未完成持久化')
    }
    await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
    const priorReview = page.getByTestId('directed-practice-review')
    if (await priorReview.count()) await priorReview.getByRole('button', { name: '再次练习' }).click()
    const setup = page.getByTestId('directed-practice-setup')
    await setup.getByPlaceholder('例如：跨团队项目推进').fill(mainDirection)
    await setup.getByRole('button', { name: '3 题' }).click()
    await setup.locator('.practice-setup-footer > button').click()
    const plan = page.getByTestId('directed-practice-plan')
    await plan.waitFor({ timeout: 30_000 })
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
    repeatedDirectedPracticeId = after.practiceSessions[0].id
    return { ...(task ? { completedTaskId: task.id } : { status: 'PARTIAL', limitation: '同方向再次练习及保存已验证；演示模型没有质量任务，未伪造或完成不存在的任务。' }), direction: mainDirection, practiceQuestions: 3, previousId: prior.id, currentId: repeatedDirectedPracticeId }
  })

  await step(25, '查看第24步同方向再次定向练习的真实记录比较', async () => {
    await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
    const review = page.getByTestId('directed-practice-review')
    const state = await page.evaluate(() => window.interviewApi.state.load())
    await review.getByLabel('查看历史练习').selectOption(repeatedDirectedPracticeId)
    const comparison = page.getByTestId('directed-practice-comparison')
    await comparison.getByText('再次练习真实记录比较').waitFor({ timeout: 20_000 })
    await comparison.getByText('只展示事实差异，不推断进步').waitFor()
    assert(await comparison.getAttribute('data-previous-id') === firstDirectedPracticeId && await comparison.getAttribute('data-current-id') === repeatedDirectedPracticeId, '比较的不是第11～12步与第24步的同一对练习')
    const dimensionCount = await comparison.locator('[data-testid="comparison-dimension"]').count()
    if (!dimensionCount) {
      assert(personalAcceptance && !realMode && state.practiceSessions.filter((item) => [firstDirectedPracticeId, repeatedDirectedPracticeId].includes(item.id)).every((item) => item.reviews.every((review) => !review.qualityApplied)), '没有逐项显示上次薄弱维度和本次原始回答')
      await comparison.getByText('上次共同方向没有可核验的部分或未覆盖项；未考察或依据无法核验的维度不据此判为已覆盖。', { exact: true }).waitFor()
    }
    await comparison.getByTestId('comparison-card-changes').waitFor()
    await comparison.getByTestId('comparison-open-tasks').waitFor()
    return { ...(!dimensionCount ? { status: 'PARTIAL', limitation: '两次记录身份及卡片/任务入口验证；没有语义等级，不伪造弱项改善。' } : {}), sessionCount: state.practiceSessions.length, previousId: firstDirectedPracticeId, currentId: repeatedDirectedPracticeId, dimensionCount }
  })

  await step(26, '从同一面试项目启动实时面试', async () => {
    if (realMode) await prepareRealAudioThroughUi()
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
    const manualQuestion = realMode ? '请介绍一下你最近负责的项目以及你解决了什么问题。' : '请介绍一次你亲自推动项目落地并验证效果的经历。'
    if (realMode) {
      await page.getByText('FunASR：已连接', { exact: true }).waitFor({ timeout: 30_000 })
      await page.evaluate(() => window.__sparkcueIntegratedAudio())
    } else {
      await page.getByPlaceholder('输入测试问题…').fill(manualQuestion)
      await page.getByPlaceholder('输入测试问题…').press('Enter')
    }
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
    if (realMode) {
      const result = formal.answers.find((answer) => answer.question === manualQuestion)
      assert(formal.transcripts.some((item) => item.kind === 'final' && item.speaker === 'interviewer'), '实际FunASR转写未保存')
      assert(result.promptTrace.providerRequest.providerId === 'deepseek', '正式请求并非真实DeepSeek')
      assert(result.runtimeLatency?.asrMode === 'local-funasr', '缺少真实ASR请求时序')
      const stages = ['audioStartedAt', 'asrPartialAt', 'asrStableAt', 'questionFinalizedAt', 'contextReadyAt', 'promptAssembledAt', 'llmRequestAt', 'firstTokenAt', 'fullResponseAt']
      assert(stages.every((key) => Number.isFinite(result.runtimeLatency[key])), '真实正式回答的九阶段时序不完整')
      return { formalSessionId: formal.id, transcriptCount: formal.transcripts.length, answerCount: formal.answers.length, promptTrace: true, audioSource: 'synthetic-pcm-through-web-audio', manualQuestionSubmitted: false,
        requestId: result.runtimeLatency.requestId, stageTimings: Object.fromEntries(stages.map((key) => [key, result.runtimeLatency[key]])),
        providerId: result.promptTrace.providerRequest.providerId, finalQuestionMatches: formal.transcripts.some((item) => item.kind === 'final' && item.text === result.question) }
    }
    return { status: 'PARTIAL', formalSessionId: formal.id, transcriptCount: formal.transcripts.length, answerCount: formal.answers.length, promptTrace: true, limitation: '本连续脚本使用人工输入验证面试 UI 链路，未在同一条用例中注入真实麦克风/系统音频，也不测试云端。已有 FunASR 基准单独记录；按最新用户要求，本地一秒仅为优化目标，不是本轮阻断阈值。' }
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
    await Promise.all([
      page.waitForEvent('domcontentloaded', { timeout: 30_000 }),
      page.getByRole('alertdialog', { name: '确认删除全部本地业务数据' }).getByRole('button', { name: '确认删除' }).click()
    ])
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
    await Promise.all([
      page.waitForEvent('domcontentloaded', { timeout: 30_000 }),
      page.getByRole('button', { name: '选择备份文件' }).click()
    ])
    await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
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
  record.scenarioComplete = record.steps.filter((item) => /^E2E-0(?:0[1-9]|[12]\d|30)$/.test(item.id)).length === 30
  record.personalAcceptancePassed = personalAcceptance && record.scenarioComplete && record.steps.every((item) => item.status === 'VERIFIED' || item.status === 'PARTIAL' && ['E2E-023', 'E2E-024', 'E2E-025', 'E2E-027'].includes(item.id) || item.id === 'E2E-031' && item.status === 'BLOCKED')
  if (personalAcceptance) assert(record.personalAcceptancePassed, '个人版综合回归包含未声明的缺口或未完成步骤')
  await writeFile(recordFile, JSON.stringify(record, null, 2), 'utf8')
  process.stdout.write(JSON.stringify({ integratedRunCompleted: true, personalAcceptancePassed: record.personalAcceptancePassed, verifiedSteps: record.steps.filter((item) => item.status === 'VERIFIED').length, partialSteps: record.steps.filter((item) => item.status === 'PARTIAL').map((item) => item.id), blockedSteps: record.steps.filter((item) => item.status === 'BLOCKED').map((item) => item.id), finalAcceptance: false }, null, 2))
} catch (error) {
  record.error = error instanceof Error ? error.message : String(error)
  if (realMode && page && !page.isClosed()) {
    // Read-only synthetic-fixture diagnostics; never copy settings or secrets.
    record.failureSimulation = await page.evaluate(async () => {
      const session = (await window.interviewApi.state.load()).simulationSessions.at(-1)
      return session ? { state: session.state, questions: session.planSnapshot.questions, runs: session.questionRuns } : null
    }).catch(() => null)
  }
  process.exitCode = 1
  throw error
} finally {
  if (application) await application.close().catch(() => undefined)
  const resolvedProfile = path.resolve(profile)
  if (resolvedProfile.startsWith(`${path.resolve(tmpdir())}${path.sep}`)) await rm(resolvedProfile, { recursive: true, force: true })
  if (cpuForwarder) {
    record.forwardedAudioFrames = cpuForwarder.forwardedFrames
    await cpuForwarder.close()
  }
  if (realMode) {
    if (originalHashes) {
      record.sourceProfileUnmodified = JSON.stringify(originalHashes) === JSON.stringify(await profileHashes())
      if (!record.sourceProfileUnmodified) process.exitCode = 1
    }
    record.finishedAt = new Date().toISOString()
    await writeFile(recordFile, JSON.stringify(record, null, 2), 'utf8')
  }
}
