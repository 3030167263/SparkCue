import { _electron as electron } from 'playwright-core'
import { copyFile, mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const packaged = process.env.E2E_EXECUTABLE?.trim()
const realDeepSeek = process.argv.includes('--real-deepseek')
const userCancel = process.argv.includes('--user-cancel')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-interrupt-'))
const evidenceFile = path.join(projectDir, 'work', 'p0', 'phase-10', `generation-${userCancel ? 'user-cancel' : 'interruption'}-${realDeepSeek ? 'deepseek-' : ''}${packaged ? 'win-unpacked' : 'source'}.json`)
const first = '请介绍一下你最近负责的实时语音产品项目。'
const second = '那你在这个项目中具体负责什么，如何推进跨团队协作？'
let application

function assert(condition, message) { if (!condition) throw new Error(message) }

try {
  await mkdir(path.dirname(evidenceFile), { recursive: true })
  let realSettings
  let realProviders
  if (realDeepSeek) {
    const sourceProfile = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR?.trim() || path.join(process.env.APPDATA || '', 'interview-copilot-mvp'))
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
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
