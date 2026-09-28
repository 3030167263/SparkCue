import { _electron as electron } from 'playwright-core'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const sourceProfile = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR?.trim() || path.join(process.env.APPDATA || '', 'interview-copilot-mvp'))
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-deepseek-formal-'))
let application

function assert(condition, message) { if (!condition) throw new Error(message) }
async function waitForSavedAnswer(page, requireEnded = false) {
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => window.interviewApi.state.load())
    if (state.sessions.some((session) => (!requireEnded || session.endedAt) && session.answers?.some((item) => item.question.includes('智能客服') && item.answer?.trim()))) return state
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  const diagnostic = await page.evaluate(() => ({ status: document.querySelector('.status-strip')?.textContent?.trim(), question: document.querySelector('.question-card')?.textContent?.trim()?.slice(0, 180), answerLength: document.querySelector('.final-answer .answer-text')?.textContent?.trim().length ?? 0, errors: [...document.querySelectorAll('[class*="error"]')].map((element) => element.textContent?.trim().slice(0, 160)).filter(Boolean).slice(0, 5) }))
  const state = await page.evaluate(() => window.interviewApi.state.load())
  throw new Error(`正式回答未在 90 秒内持久化：${JSON.stringify({ ...diagnostic, sessions: state.sessions.map((item) => ({ answers: item.answers.length, transcripts: item.transcripts.length, endedAt: item.endedAt })) })}`)
}

try {
  for (const file of ['provider-secrets.json', 'Local State']) await copyFile(path.join(sourceProfile, file), path.join(profile, file))
  const source = JSON.parse(await readFile(path.join(sourceProfile, 'interview-state.json'), 'utf8'))
  const provider = source.providers.find((item) => item.id === 'deepseek')
  assert(provider, '缺少 DeepSeek 模型配置')
  const now = Date.now()
  const documents = [
    { id: 'formal-resume-real', rootId: 'formal-resume-real', version: 1, shortId: 'CV-FORMAL-REAL', contentHash: 'formal-resume-hash', name: '验收简历.md', type: 'resume', content: '# 项目经历\n我作为智能客服产品负责人，访谈 26 名客服，拆解 42 个高频意图，推动自动解决率从 50% 提升到 78%。', createdAt: now - 1000 },
    { id: 'formal-jd-real', rootId: 'formal-jd-real', version: 1, shortId: 'JD-FORMAL-REAL', contentHash: 'formal-jd-hash', name: '验收JD.md', type: 'job-description', content: '# 星云智研 AI 产品经理\n负责用户研究、智能产品设计和跨团队交付。', createdAt: now - 900, metadata: { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: '负责用户研究、智能产品设计和跨团队交付。', source: 'user-edited' } } }
  ]
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({
    documents, importFeedback: [], sessions: [], providers: [provider],
    settings: { ...source.settings, activeProviderId: 'deepseek', asr: { ...source.settings.asr, mode: 'demo' } }
  }), 'utf8')
  application = await electron.launch({
    executablePath: executable,
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${profile}`] : [projectDir],
    cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    timeout: 45_000
  })
  const page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
  assert(await page.evaluate(() => window.interviewApi.secrets.has('deepseek')), '隔离配置中的 DeepSeek 密钥无法解密')
  const workspace = await page.evaluate(() => window.interviewApi.prompts.load())
  const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)
  const version = workspace.versions.find((item) => item.id === scheme?.activeVersionId)
  assert(version?.snapshot.model.providerId === 'deepseek', '正式回答没有锁定到 DeepSeek 已发布方案')
  await page.getByPlaceholder('例如：产品经理').fill('AI 产品经理')
  await page.getByLabel('主简历编号').fill('CV-FORMAL-REAL')
  await page.getByLabel('JD 编号').fill('JD-FORMAL-REAL')
  await page.getByRole('button', { name: '识别并校验资料' }).click()
  await page.getByText('资料已准备就绪', { exact: true }).waitFor({ timeout: 10_000 }).catch(async (error) => {
    throw new Error(`资料预扫描未完成：${(await page.locator('.interview-binding-setup').innerText()).slice(0, 900)}`, { cause: error })
  })
  await page.getByRole('button', { name: '开始面试' }).click()
  const firstDemoDeadline = Date.now() + 10_000
  while (Date.now() < firstDemoDeadline) {
    const state = await page.evaluate(() => window.interviewApi.state.load())
    if (state.sessions.some((session) => session.transcripts?.some((item) => item.kind === 'final'))) break
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  const question = '你在智能客服项目中如何用用户研究确定优先级，并验证上线结果？'
  await page.getByPlaceholder('输入测试问题…').fill(question)
  const started = Date.now()
  await page.getByPlaceholder('输入测试问题…').press('Enter')
  await page.locator('.question-card').getByText(question, { exact: true }).waitFor({ timeout: 10_000 })
  await page.locator('.final-answer .answer-text').waitFor({ timeout: 90_000 })
  await page.waitForFunction(() => {
    const text = document.querySelector('.final-answer .answer-text')?.textContent?.trim() ?? ''
    return text.length >= 50
  }, undefined, { timeout: 90_000 })
  const answer = (await page.locator('.final-answer .answer-text').textContent())?.trim() ?? ''
  const beforeEnd = await waitForSavedAnswer(page)
  assert(beforeEnd.sessions.some((session) => session.answers?.some((item) => item.question.includes('智能客服') && item.answer?.trim())), `结束前没有持久化正式回答：${JSON.stringify(beforeEnd.sessions.map((item) => ({ answers: item.answers?.length, endedAt: item.endedAt })))}`)
  const elapsedMs = Date.now() - started
  await page.getByRole('button', { name: '结束面试' }).click()
  const saved = await waitForSavedAnswer(page, true)
  const session = saved.sessions.at(-1)
  assert(session?.answers?.some((item) => item.question.includes('智能客服') && item.answer?.trim()), `正式会话未保存本轮 DeepSeek 回答：${JSON.stringify({ sessionCount: saved.sessions.length, answers: session?.answers?.map((item) => ({ question: item.question, answerLength: item.answer?.length ?? 0 })), elapsed: saved.sessions.map((item) => ({ endedAt: item.endedAt, transcriptCount: item.transcripts?.length, answerCount: item.answers?.length })) })}`)
  const answerRecord = session.answers.find((item) => item.question.includes('智能客服'))
  assert(answerRecord.promptTrace?.providerRequest?.body && answerRecord.promptTrace.providerRequest.providerId === 'deepseek', '正式会话未保存真实请求 Trace')
  const traceText = JSON.stringify(answerRecord.promptTrace)
  assert(!/authorization|api[_-]?key|password|bearer\s+/iu.test(traceText), '正式回答请求追踪包含敏感认证字段')
  assert(answerRecord.answer.length >= answer.length, '持久化回答比屏幕上先看到的流式文本还短')
  process.stdout.write(JSON.stringify({ passed: true, provider: 'DeepSeek', model: provider.model, elapsedMs, answerLength: answerRecord.answer.length, savedSessionId: session.id, promptTraceSaved: true, sourceProfileUnmodified: true }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
