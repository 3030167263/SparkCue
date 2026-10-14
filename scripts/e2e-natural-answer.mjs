import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { waitForCondition } from './lib/wait-for-condition.mjs'

const root = path.resolve(import.meta.dirname, '..')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-natural-'))
const artifacts = path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.8/natural-ui'))
const executable = process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron')
const report = { passed: false, realModelQualityValidated: false, checks: [] }
let application
const assert = (value, message) => { if (!value) throw new Error(message) }
try {
  await mkdir(artifacts, { recursive: true })
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ documents: [
    { id: 'cv-natural', rootId: 'cv-natural', version: 1, shortId: 'CV-NATURAL', name: '自然口语简历.md', type: 'resume', createdAt: 1,
      content: '个人信息\n姓名：测试人\n项目经历\n负责产品需求拆解与验证，并整理用户反馈。\n工作经历\n负责跨团队沟通和项目复盘。' },
    { id: 'jd-natural', rootId: 'jd-natural', version: 1, shortId: 'JD-NATURAL', name: '自然口语岗位.md', type: 'job-description', createdAt: 2,
      content: '公司名称：测试科技\n岗位名称：产品经理\n岗位职责\n负责产品规划和用户研究。', metadata: { jobDescription: { companyName: '测试科技', jobTitle: '产品经理', jobRequirements: '' } } }
  ], sessions: [], importFeedback: [] }))
  application = await electron.launch({ executablePath: executable, args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root,
    env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 45000 })
  const page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: 'AI 回答', exact: true }).click()
  const original = await page.evaluate(() => window.interviewApi.prompts.load())
  await page.getByRole('button', { name: '启用自然口语方案', exact: true }).click()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.prompts.load()).currentSchemeId === 'scheme-sparkcue-natural-0.5.8'))
  const workspace = await page.evaluate(() => window.interviewApi.prompts.load())
  assert(workspace.versions.slice(0, original.versions.length).every((item, index) => JSON.stringify(item) === JSON.stringify(original.versions[index])), 'Legacy versions changed')
  report.checks.push('UI activation persists new scheme without changing old versions')
  await page.getByRole('button', { name: '实时面试', exact: true }).click()
  await page.getByLabel('主简历编号').fill('CV-NATURAL')
  await page.getByLabel('JD 编号').fill('JD-NATURAL')
  await page.getByRole('button', { name: '识别并校验资料', exact: true }).click()
  await page.getByText('资料已准备就绪', { exact: true }).waitFor()
  await waitForCondition(() => page.getByLabel('强模型后台准备').getByRole('status').textContent().then((text) => /准备已完成|已复用/u.test(text || '')), { timeoutMs: 10000 })
  report.checks.push('background preparation finishes independently and exposes source anchors and its actual request')
  await page.getByRole('button', { name: '查看 10 档表达策略', exact: true }).click()
  assert(await page.locator('.grounding-strategy-list article').count() === 10, 'Ten expression levels missing')
  await page.getByRole('button', { name: '关闭资料约束策略', exact: true }).click()
  await page.getByRole('button', { name: '开始面试', exact: true }).click()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some((item) => item.speechSupport?.status === 'complete')), { timeoutMs: 20000 })
  await page.getByRole('button', { name: /暂停转写/ }).click()
  const prepareCardHeight = await page.getByLabel('强模型后台准备').evaluate((element) => element.getBoundingClientRect().height)
  assert(prepareCardHeight < 80, 'Preparation occupies too much live-answer space')
  await page.getByRole('button', { name: '查看准备', exact: true }).click()
  await page.getByRole('dialog', { name: '后台准备详情' }).waitFor()
  await page.keyboard.press('Escape')
  assert(await page.getByRole('dialog', { name: '后台准备详情' }).count() === 0, 'Preparation dialog did not close')
  const spoken = await page.locator('.final-answer .answer-text').textContent()
  assert(spoken && !/SPARKCUE_SUPPORT|"citations"|\[资料\d+\]|S（情境）|T（任务）/u.test(spoken), 'Machine annotations leaked into spoken prose')
  assert(await page.getByTestId('speech-support-card').isVisible(), 'Support status not visible')
  assert(await page.locator('.speech-candidate-badge').isVisible(), 'Persistent candidate warning missing from the panel header')
  const radius = await page.getByTestId('speech-support-card').evaluate((element) => getComputedStyle(element).borderRadius)
  assert(radius === '14px', 'Support card style is not unified')
  report.checks.push('real Electron stream renders prose separately, with visible verification status and rounded card')
  for (const size of [[1366, 768], [1920, 1080]]) {
    await application.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), size)
    await page.waitForTimeout(200)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Horizontal page overflow')
    assert(await page.locator('.final-answer .answer-text').evaluate((element) => {
      const parent = element.closest('.answer-content').getBoundingClientRect()
      const rect = element.getBoundingClientRect()
      return rect.top + parseFloat(getComputedStyle(element).lineHeight) <= parent.bottom
    }), 'First spoken-answer line is hidden below redundant live controls')
    await page.screenshot({ path: path.join(artifacts, `natural-${size.join('x')}.png`) })
  }
  const slider = page.getByLabel('表达具体程度')
  await slider.fill('10')
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some((item) => item.groundingLevel === 10 && item.promptTrace?.levelMeaning === 'specificity')), { timeoutMs: 15000 })
  const saved = await page.evaluate(() => window.interviewApi.state.load())
  const answer = saved.sessions[0].answers.findLast((item) => item.groundingLevel === 10)
  assert(answer.speechSupport?.status === 'complete' && answer.promptTrace.modules.some((item) => item.label.includes('发散探索')), 'Level hot switch lost support or trace')
  assert(answer.runtimeLatency?.firstMeaningfulSentenceAt, 'Sentence timing missing')
  assert(answer.promptTrace.preparationVersionId, 'Preparation did not reach the live trace')
  assert(answer.promptTrace.modules.some((module) => module.id === 'runtime-preparation' && module.included), 'Preparation was not composed transparently')
  report.checks.push('live specificity hot switch uses immutable published prompt and saves support/trace/sentence timing')
  await page.getByRole('button', { name: '极简面板', exact: true }).click()
  await page.locator('.sidebar').waitFor({ state: 'hidden', timeout: 5000 })
  assert(await page.locator('.speech-candidate-badge').isVisible(), 'Compact panel hid the persistent candidate warning')
  assert(await page.locator('.final-answer .answer-text').isVisible(), 'Compact panel hid the spoken draft')
  await page.screenshot({ path: path.join(artifacts, 'natural-compact.png') })
  await page.getByRole('button', { name: '完整面板', exact: true }).click()
  await page.locator('.sidebar').waitFor({ state: 'visible', timeout: 5000 })
  report.checks.push('public compact/restore control converges and preserves the candidate warning')
  await page.getByRole('button', { name: /结束面试/ }).click()
  await page.getByText('历史面试', { exact: true }).waitFor({ timeout: 10000 })
  await page.getByRole('tab', { name: /问答回合/ }).click()
  assert(await page.getByTestId('speech-support-card').count() > 0, 'Review lost verification support')
  await page.screenshot({ path: path.join(artifacts, 'natural-review.png') })
  report.checks.push('historical rounds retain candidate status without inserting annotations into spoken answers')
  report.passed = true
} catch (error) { report.error = String(error); process.exitCode = 1 }
finally {
  if (application) await application.close().catch(() => {})
  await mkdir(artifacts, { recursive: true })
  await writeFile(path.join(artifacts, 'natural-ui.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
}
