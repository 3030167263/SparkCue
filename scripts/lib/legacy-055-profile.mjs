import { _electron as electron } from 'playwright-core'
import { readFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { configureDeepSeekThroughUi } from './configure-deepseek-through-ui.mjs'
import { waitForCondition } from './wait-for-condition.mjs'
import { P0_LEGACY_055_HASH } from './p0-release-gate.mjs'

export const LEGACY_055_HASH = P0_LEGACY_055_HASH
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const execFileAsync = promisify(execFile)

// Generate genuine old-format data with the frozen pre-P0 app. No business
// objects, versions, responses or schemaVersion are written directly to JSON.
export async function createLegacy055ProfileThroughUi({ projectDir, profile, provider }) {
  const executable = path.resolve(projectDir, '../../outputs/SparkCue-Windows-x64-0.5.5-最终定稿.exe')
  const hash = createHash('sha256').update(await readFile(executable)).digest('hex')
  if (hash !== LEGACY_055_HASH) throw new Error('升级前0.5.5程序哈希不匹配，拒绝构造升级证据')
  // Playwright cannot reliably attach through the NSIS self-extracting wrapper.
  // Extract its unchanged frozen payload with an already installed test tool;
  // no rebuilding, download or installation. Own only this temporary profile.
  const resolvedProfile = path.resolve(profile)
  if (!resolvedProfile.startsWith(`${path.resolve(tmpdir())}${path.sep}`)) throw new Error('旧版运行目录必须位于隔离临时资料目录')
  const archiveDir = path.join(resolvedProfile, 'legacy-055-archive')
  const runtimeDir = path.join(resolvedProfile, 'legacy-055-runtime')
  await mkdir(archiveDir, { recursive: true })
  await mkdir(runtimeDir, { recursive: true })
  const extractor = path.join(projectDir, 'node_modules/electron-winstaller/vendor/7z-x64.exe')
  const extractionOptions = { windowsHide: true, timeout: 90_000, maxBuffer: 1_048_576 }
  await execFileAsync(extractor, ['x', executable, '$PLUGINSDIR/app-64.7z', `-o${archiveDir}`, '-y'], extractionOptions)
  await execFileAsync(extractor, ['x', path.join(archiveDir, '$PLUGINSDIR/app-64.7z'), `-o${runtimeDir}`, '-y'], extractionOptions)
  const runtimeExecutable = path.join(runtimeDir, 'SparkCue.exe')
  const runtimeExecutableSha256 = createHash('sha256').update(await readFile(runtimeExecutable)).digest('hex')
  const legacyAppAsarSha256 = createHash('sha256').update(await readFile(path.join(runtimeDir, 'resources/app.asar'))).digest('hex')
  let application
  const rendererErrors = []
  try {
    application = await electron.launch({
      executablePath: runtimeExecutable, args: [`--user-data-dir=${profile}`], cwd: projectDir,
      env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
      timeout: 90_000
    })
    const page = await application.firstWindow()
    page.on('pageerror', (error) => rendererErrors.push(error.message))
    await page.getByTestId('window-chrome').waitFor({ timeout: 30_000 })
    await configureDeepSeekThroughUi(page, provider, '升级前真实验收方案', { refreshAfterConnection: true })
    // The frozen app ignores manual questions while transcription is paused,
    // and its demo feed can concatenate later prerecorded turns. Use the
    // already running real local engine with a silent browser stream instead;
    // this seed still tests a deliberate manual question, not ASR accuracy.
    await page.locator('.sidebar nav button').filter({ hasText: '设置' }).click()
    await page.getByRole('tab', { name: '语音与设备' }).click()
    await page.getByRole('button', { name: /本地 FunASR/ }).click()
    await page.locator('label.field').filter({ has: page.getByText('运行设备', { exact: true }) }).locator('select').selectOption('cpu')
    await page.getByLabel('开始面试时自动启动', { exact: false }).uncheck()
    await page.getByRole('button', { name: /耳机 · 双通道/ }).click()
    await page.getByLabel('转写求职者声音', { exact: false }).uncheck()
    await page.evaluate(() => {
      const context = new AudioContext({ sampleRate: 16000 })
      const destination = context.createMediaStreamDestination()
      navigator.mediaDevices.getDisplayMedia = async () => destination.stream
      window.__sparkcueLegacySilentInput = { context, destination }
    })
    await application.evaluate(({ dialog }, filePaths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths })
    }, ['resume-v055.md', 'job-description-v055.md'].map((name) => path.join(projectDir, 'docs/p0/upgrade-fixtures', name)))
    await page.locator('.sidebar nav button').filter({ hasText: '资料库' }).click()
    await page.getByRole('button', { name: '导入资料' }).click()
    await page.getByText(/成功导入 2 份资料/).waitFor({ timeout: 30_000 })
    const imported = await page.evaluate(() => window.interviewApi.state.load())
    const resume = imported.documents.find((item) => item.type === 'resume')
    const jd = imported.documents.find((item) => item.type === 'job-description')
    if (!resume || !jd) throw new Error('旧版本真实导入分类不完整')
    await page.locator('.sidebar nav button').filter({ hasText: '实时面试' }).click()
    await page.getByPlaceholder('例如：产品经理').fill('AI 产品经理')
    await page.getByLabel('主简历编号').fill(resume.shortId)
    await page.getByLabel('JD 编号').fill(jd.shortId)
    await page.getByRole('button', { name: '识别并校验资料' }).click()
    await page.getByText('资料已准备就绪', { exact: true }).waitFor({ timeout: 15_000 })
    await page.getByRole('button', { name: '开始面试', exact: true }).click()
    await page.getByText('实时面试进行中', { exact: true }).waitFor()
    const question = '请根据我的资料介绍客户服务智能体项目，说明我的实际角色和已记录的结果。'
    await page.getByPlaceholder('输入测试问题…').fill(question)
    await page.getByPlaceholder('输入测试问题…').press('Enter')
    await waitForCondition(async () => {
      const state = await page.evaluate(() => window.interviewApi.state.load())
      return state.sessions.some((session) => session.answers.some((answer) => answer.question === question && answer.promptTrace?.providerRequest?.providerId === 'deepseek' && answer.answer?.trim()))
    }, { timeoutMs: 90_000, message: '旧版真实DeepSeek回答没有保存' })
    await page.getByRole('button', { name: '结束面试', exact: true }).click()
    await waitForCondition(async () => {
      const state = await page.evaluate(() => window.interviewApi.state.load())
      return state.sessions.some((session) => session.endedAt && session.answers.some((answer) => answer.question === question))
    }, { timeoutMs: 30_000, message: '旧版会话结束没有保存' })
    await application.close()
    application = undefined
    const state = JSON.parse(await readFile(path.join(profile, 'interview-state.json'), 'utf8'))
    const workspace = JSON.parse(await readFile(path.join(profile, 'prompt-workspace.json'), 'utf8'))
    const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)
    const version = workspace.versions.find((item) => item.id === scheme?.activeVersionId)
    if (state.schemaVersion !== undefined || rendererErrors.length || !version) throw new Error('旧版数据格式、Prompt版本或渲染状态不符合冻结基线')
    return {
      sourceKind: 'frozen-0.5.5-app-generated-through-ui', executableSha256: hash,
      runtimeExecutableSha256, legacyAppAsarSha256,
      sourceSchemaVersion: null, documents: state.documents, sessions: state.sessions,
      settings: state.settings, userProfile: state.userProfile, providers: state.providers,
      promptVersion: version, promptCurrentSchemeId: workspace.currentSchemeId,
      formalSessionCount: state.sessions.length,
      evidence: { rendererErrors, documentCount: state.documents.length, sessionCount: state.sessions.length,
        manualQuestionWithRealModel: true, asrAcceptance: false,
        documentHash: digest(state.documents), sessionHash: digest(state.sessions),
        userProfileHash: digest(state.userProfile), promptVersionHash: digest(version) }
    }
  } finally {
    if (application) await application.close().catch(() => undefined)
  }
}
