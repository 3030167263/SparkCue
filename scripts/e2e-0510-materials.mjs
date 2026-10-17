import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '..'), profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-0510-materials-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work', '0.5.10', 'materials')
await mkdir(artifacts, { recursive: true })
const resume = '姓名：合成候选人\n项目经历\n我负责用户访谈，整理需求，制定验收标准，与研发协作验证功能。\n教育经历\n测试大学，本科。\n技能\n需求分析、数据分析、跨团队协作。'
const material = '这是他人案例，仅用于准备留存分析的考察方向，不能当成本人经历。\n'.repeat(400)
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ documents: [
  { id: 'cv', shortId: 'CV-UI', name: '主简历（合成）', type: 'resume', content: resume, createdAt: 1 },
  { id: 'jd', shortId: 'JD-UI', name: '产品岗位（合成）', type: 'job-description', content: '公司名称：星云智研科技有限公司\n岗位名称：产品经理\n岗位职责：负责产品需求、用户访谈、数据与留存分析、跨团队协作。任职要求：有清晰表达和问题解决思路。', metadata: { jobDescription: { companyName: '星云智研科技有限公司', jobTitle: '产品经理', jobRequirements: '' } }, createdAt: 1 },
  { id: 'mat', name: '参考案例与可能考察方向', type: 'other', content: material, createdAt: 1 }
], sessions: [], importFeedback: [] }))
let app
const errors = [], checks = []
async function until(read, predicate, message) { const end = Date.now() + 20000; while (Date.now() < end) { const value = await read(); if (predicate(value)) return value; await new Promise((resolve) => setTimeout(resolve, 100)) } throw new Error(message) }
try {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [`--user-data-dir=${profile}`] : [root], cwd: root, env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }, timeout: 45000 })
  const page = await app.firstWindow()
  page.on('pageerror', (error) => errors.push(error.message))
  await page.getByTestId('window-chrome').waitFor()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1366, 768))
  await page.getByLabel('主简历编号', { exact: true }).fill('CV-UI')
  await page.getByLabel('JD 编号', { exact: true }).fill('JD-UI')
  await page.getByRole('button', { name: '识别并校验资料', exact: true }).click()
  await page.getByText('资料已准备就绪', { exact: true }).waitFor()
  await page.getByRole('navigation', { name: '本场准备分区' }).getByRole('button', { name: /补充材料/ }).click()
  const materials = page.getByRole('region', { name: '补充材料', exact: true })
  assert.equal(await materials.getByRole('checkbox').count(), 1)
  await materials.getByRole('checkbox').check()
  assert.equal((await page.evaluate(() => window.interviewApi.aiTasks.list())).some((task) => task.purpose === 'materials'), false)
  await materials.getByRole('button', { name: '查看材料', exact: true }).click()
  await page.getByRole('dialog', { name: '补充材料详情', exact: true }).waitFor()
  assert.equal(await page.getByRole('dialog').locator('pre').textContent(), material)
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
  await materials.getByRole('button', { name: '应用材料并准备', exact: true }).click()
  const tasks = await until(() => page.evaluate(() => window.interviewApi.aiTasks.list()), (rows) => rows.some((task) => task.purpose === 'materials' && task.phase === 'complete'), 'material preparation did not complete')
  const receipt = tasks.find((task) => task.purpose === 'materials')
  assert.equal(receipt.actualCalls, 0)
  assert.ok(receipt.totalChunks >= 2); assert.equal(receipt.completedChunks, receipt.totalChunks)
  checks.push('only-non-resume-jd-selectable-explicit-apply-full-detail-and-chunk-coverage')
  await page.screenshot({ path: path.join(artifacts, 'materials-prepared-1366.png') })
  await page.getByRole('button', { name: '开始面试', exact: true }).click()
  await until(() => page.evaluate(() => window.interviewApi.state.load()), (state) => state.sessions.some((session) => !session.endedAt), 'interview not started')
  const state = await until(() => page.evaluate(() => window.interviewApi.state.load()), (state) => state.sessions.some((session) => session.answers.some((answer) => answer.promptTrace?.modules.some((module) => module.id === 'runtime-materials' && module.included))), 'actual answer has no material trace')
  const session = state.sessions.find((session) => !session.endedAt)
  assert.deepEqual(session.binding.supplementaryMaterialIds, ['mat'])
  assert.equal(session.bindingSnapshot.supplementaryMaterials[0].content, material)
  const trace = session.answers.find((answer) => answer.promptTrace?.modules.some((module) => module.id === 'runtime-materials' && module.included)).promptTrace
  assert.ok(trace.messages.some((message) => message.content.includes('补充材料仅是参考')))
  assert.equal(trace.modules.find((module) => module.id === 'runtime-candidate-facts').content.includes('他人案例'), false)
  checks.push('real-live-answer-hydrates-materials-without-promoting-personal-facts-and-saves-snapshot')
  await page.screenshot({ path: path.join(artifacts, 'materials-running-1366.png') })
  await page.getByRole('button', { name: '结束面试', exact: true }).click()
  await until(() => page.evaluate(() => window.interviewApi.state.load()), (state) => state.sessions.every((session) => session.endedAt), 'interview end did not persist')
  await page.getByRole('button', { name: '实时面试', exact: true }).click()
  await page.getByRole('navigation', { name: '本场准备分区' }).getByRole('button', { name: /补充材料/ }).click()
  await page.locator('.ai-task-compact-trigger').filter({ hasText: '补充材料准备' }).click()
  await page.getByRole('button', { name: '补充材料准备厂商', exact: true }).click()
  await page.getByRole('option', { name: 'DeepSeek', exact: true }).click()
  await page.getByRole('dialog', { name: '补充材料准备与调用记录', exact: true }).getByRole('button', { name: '关闭', exact: true }).click()
  await materials.getByRole('button', { name: '应用材料并准备', exact: true }).click()
  await until(() => page.evaluate(() => window.interviewApi.aiTasks.list()), (rows) => rows.some((task) => task.purpose === 'materials' && task.phase === 'failed'), 'missing-key failure not reported')
  assert.equal(await page.getByRole('button', { name: '开始面试', exact: true }).isEnabled(), true)
  await page.getByRole('button', { name: '开始面试', exact: true }).click()
  await until(() => page.evaluate(() => window.interviewApi.state.load()), (state) => state.sessions.some((session) => !session.endedAt && session.answers.some((answer) => answer.promptTrace?.modules.some((module) => module.id === 'runtime-materials' && module.content.includes('准备未完成、失败或已过期')))), 'failed preparation blocked raw retrieval')
  await page.getByRole('button', { name: '结束面试', exact: true }).click()
  checks.push('missing-key-material-failure-still-starts-interview-and-retrieves-originals')
  assert.deepEqual(errors, [])
  await writeFile(path.join(artifacts, 'result.json'), JSON.stringify({ ok: true, profile, checks, errors, receipt }, null, 2))
  console.log(JSON.stringify({ ok: true, artifacts, checks }))
} catch (error) { await writeFile(path.join(artifacts, 'failure.json'), JSON.stringify({ ok: false, profile, checks, errors, message: String(error) }, null, 2)); if (app) await (await app.firstWindow()).screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {}); throw error }
finally { if (app) await app.close().catch(() => {}) }
