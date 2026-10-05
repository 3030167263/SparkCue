import { _electron as electron } from 'playwright-core'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const sourceProfile = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR?.trim() || path.join(process.env.APPDATA || '', 'interview-copilot-mvp'))
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-deepseek-practice-'))
const evidenceFile = path.join(projectDir, 'work', 'p0', 'phase-6', `practice-deepseek-history-${process.env.E2E_EXECUTABLE?.trim() ? 'win-unpacked' : 'source'}.json`)
const protectedFiles = ['interview-state.json', 'prompt-workspace.json', 'provider-secrets.json', 'Local State']
const startedAt = new Date().toISOString()
let application
let sourceHashes

function assert(condition, message) { if (!condition) throw new Error(message) }
async function profileHashes() {
  return Promise.all(protectedFiles.map(async (file) => createHash('sha256').update(await readFile(path.join(sourceProfile, file))).digest('hex')))
}
async function launch() {
  return electron.launch({
    executablePath: executable,
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${profile}`] : [projectDir],
    cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    timeout: 45_000
  })
}
async function openPractice(page) {
  await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
}

try {
  sourceHashes = await profileHashes()
  for (const file of ['provider-secrets.json', 'Local State']) await copyFile(path.join(sourceProfile, file), path.join(profile, file))
  const source = JSON.parse(await readFile(path.join(sourceProfile, 'interview-state.json'), 'utf8'))
  const provider = source.providers.find((item) => item.id === 'deepseek')
  assert(provider, '缺少 DeepSeek 模型配置')
  const now = Date.now()
  const resume = '# 简历\n我负责智能客服产品，访谈了 26 位客服，梳理 42 个高频意图，并推动上线后复盘。'
  const jd = '# 星云智研 AI 产品经理\n负责用户研究、产品优先级与跨团队交付。'
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({
    documents: [
      { id: 'practice-real-resume', rootId: 'practice-real-resume', version: 1, shortId: 'CV-PRACTICE-REAL', contentHash: 'practice-real-resume-hash', name: '练习验收简历.md', type: 'resume', content: resume, createdAt: now - 1000 },
      { id: 'practice-real-jd', rootId: 'practice-real-jd', version: 1, shortId: 'JD-PRACTICE-REAL', contentHash: 'practice-real-jd-hash', name: '练习验收JD.md', type: 'job-description', content: jd, createdAt: now - 900, metadata: { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: jd } } }
    ], importFeedback: [], sessions: [], providers: [provider], settings: { ...source.settings, activeProviderId: 'deepseek', asr: { ...source.settings.asr, mode: 'demo' } }
  }), 'utf8')

  application = await launch()
  let page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
  assert(await page.evaluate(() => window.interviewApi.secrets.has('deepseek')), '隔离配置中的 DeepSeek 密钥无法解密')
  await page.locator('.sidebar nav button').filter({ hasText: '面试准备' }).click()
  await page.locator('.projects-page .primary-button, .project-list-panel .icon-button').first().click()
  const wizard = page.getByTestId('project-wizard')
  await wizard.locator('.project-form-grid input').nth(0).fill('星云智研')
  await wizard.locator('.project-form-grid input').nth(1).fill('AI 产品经理')
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-form-grid input').nth(0).fill('一面')
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'CV-PRACTICE-REAL' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.locator('.project-document-choice label').filter({ hasText: 'JD-PRACTICE-REAL' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.getByRole('button', { name: '下一步' }).click()
  await wizard.getByRole('button', { name: '确认创建项目' }).click()
  await wizard.waitFor({ state: 'detached' })
  await page.locator('.project-section-tabs button').filter({ hasText: '定向练习' }).click()
  const setup = page.getByTestId('directed-practice-setup')
  await setup.getByRole('button', { name: '3 题' }).click()
  await setup.getByRole('button', { name: '生成并预览题目计划' }).click()
  await page.getByTestId('directed-practice-plan').getByRole('button', { name: '确认并开始' }).click()
  const answers = [
    '我访谈了 26 位客服，梳理高频意图，并推动上线后复盘。',
    '我先整理用户需求，再与研发确认优先级和交付范围。',
    '上线后我会看用户反馈和关键指标，再决定下一版的改进。'
  ]
  for (const [index, answer] of answers.entries()) {
    const running = page.getByTestId('directed-practice-running')
    await running.locator('.practice-workbench-header p').filter({ hasText: `第 ${index + 1}/3 题` }).waitFor({ timeout: 15_000 })
    await running.locator('textarea').fill(answer)
    await running.getByRole('button', { name: '保存并进入下一题' }).click()
  }
  const review = page.getByTestId('directed-practice-review')
  await review.getByRole('heading', { name: '定向练习已完成' }).waitFor()
  const before = await page.evaluate(() => window.interviewApi.state.load())
  const session = before.practiceSessions.at(-1)
  assert(session?.reviews?.length === 3, '没有 3 道真实回答的逐题复盘')
  const taskIds = session.reviews.map((item) => item.preparationTaskIds.join(','))
  await review.getByRole('button', { name: '生成建议' }).first().click()
  const outcome = await Promise.race([
    review.locator('.practice-ai-coach-result').first().waitFor({ timeout: 90_000 }).then(() => 'result'),
    review.locator('[role="alert"]').first().waitFor({ timeout: 90_000 }).then(() => 'error')
  ])
  if (outcome === 'error') throw new Error(`真实练习点评未显示：${(await review.locator('[role="alert"]').first().textContent())?.trim()}`)
  const after = await page.evaluate(() => window.interviewApi.state.load())
  const saved = after.practiceSessions.find((item) => item.id === session.id)
  const ai = saved?.reviews?.[0]?.aiCoach
  assert(ai?.providerId === 'deepseek' && ai.model === provider.model, '真实模型建议未写入练习复盘')
  assert(ai.strengths.length + ai.improvements.length > 0, '模型没有返回可用的补充建议')
  assert(ai.strengths.every((item) => saved.reviews[0].actualAnswer.includes(item.evidenceQuote)), '模型优点的证据无法在用户原话中定位')
  assert(saved.reviews.map((item) => item.preparationTaskIds.join(',')).every((item, index) => item === taskIds[index]), '模型建议改动了规则层准备任务')
  const reviewId = saved.reviews[0].id
  await application.close()
  application = undefined

  application = await launch()
  page = await application.firstWindow()
  await openPractice(page)
  await page.getByTestId('directed-practice-review').locator('.practice-ai-coach-result').first().waitFor({ timeout: 15_000 })
  const restarted = await page.evaluate(() => window.interviewApi.state.load())
  assert(restarted.practiceSessions.find((item) => item.id === session.id)?.reviews.some((item) => item.id === reviewId && item.aiCoach?.providerId === 'deepseek'), '重启后 AI 补充建议丢失')
  const restoredReview = page.getByTestId('directed-practice-review')
  await restoredReview.getByRole('button', { name: '再次练习' }).click()
  const repeatedSetup = page.getByTestId('directed-practice-setup')
  const direction = saved.plan.primaryDirection
  assert(await repeatedSetup.getByLabel('本次主方向').inputValue() === direction, '真实模型点评后的再次练习方向丢失')
  assert((await repeatedSetup.locator('.practice-previous-card').innerText()).includes(saved.id), '真实点评后历史摘要没有引用原始记录')
  await repeatedSetup.getByLabel('本次主方向').fill('未练习的隔离方向')
  assert(await repeatedSetup.locator('.practice-previous-card').count() === 0, '真实点评后未练习方向错误继承薄弱项')
  await repeatedSetup.getByLabel('本次主方向').fill(direction)
  await repeatedSetup.getByRole('button', { name: '生成并预览题目计划' }).click()
  await page.getByTestId('directed-practice-plan').waitFor()
  const repeatedState = await page.evaluate(() => window.interviewApi.state.load())
  const repeated = repeatedState.practiceSessions.find((item) => item.status === 'planned')
  assert(repeated?.plan.previousWeakDimensions.length > 0 && repeated.plan.previousWeakDimensions.every((item) => item.sourceSessionId === saved.id), '真实点评后再次练习计划没有采用正确历史来源')
  assert(JSON.stringify(repeatedState.practiceSessions.find((item) => item.id === saved.id)) === JSON.stringify(saved), '预览历史问题改动了原练习记录')
  const sourceProfileUnmodified = JSON.stringify(sourceHashes) === JSON.stringify(await profileHashes())
  assert(sourceProfileUnmodified, '原用户资料、方案或加密密钥发生变化')
  const result = { passed: true, finalAcceptance: false, startedAt, finishedAt: new Date().toISOString(), provider: 'DeepSeek', model: provider.model, input: 'manual-actual-answer', seededDocuments: true, asrAcceptance: false, reviewedQuestions: saved.reviews.length, coachedQuestionId: saved.reviews[0].questionId, strengths: ai.strengths.length, improvements: ai.improvements.length, tasksUnchanged: true, persistedAfterRestart: true, sourceProfileUnmodified, historySourceSessionId: saved.id, repeatedSessionId: repeated.id }
  await mkdir(path.dirname(evidenceFile), { recursive: true })
  await writeFile(evidenceFile, JSON.stringify(result, null, 2), 'utf8')
  process.stdout.write(JSON.stringify(result, null, 2))
} catch (error) {
  await mkdir(path.dirname(evidenceFile), { recursive: true })
  const diagnostic = (error instanceof Error ? error.message : String(error)).replace(/\bsk-[a-z\d_-]{10,}\b/giu, '[REDACTED]').replace(/Bearer\s+\S+/giu, 'Bearer [REDACTED]')
  await writeFile(evidenceFile, JSON.stringify({ passed: false, finalAcceptance: false, startedAt, finishedAt: new Date().toISOString(), errors: [diagnostic] }, null, 2), 'utf8')
  throw new Error(diagnostic)
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
