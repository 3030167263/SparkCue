import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '..')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-history-learning-'))
const artifacts = path.join(root, 'work', 'entry-group', 'history-learning')
await mkdir(artifacts, { recursive: true })
const texts = [
  '我理解这个问题需要先明确目标，再比较几种不同的做法。对我来说，沟通中最重要的是把双方关心的重点说清楚，所以我会先确认哪些事情已经达成共识，再解释需要补充验证的地方。这样下一步可以简单一些，也能避免因为信息不同而反复争论。',
  '具体来说，我通常会先了解对方为什么有这个判断，再说明我的想法。比如在信息不完整的时候，我会把假设写出来，找一个小范围验证的方法。对我来说，不是等所有信息都有了才行动，而是先确定哪个问题对结果影响最大，再决定下一步。',
  '我的想法是复盘的时候先把结果和过程分开看，再找到一个能调整的动作。其实只讲最终结果很难看出问题在哪里，所以我会解释当时有哪些限制，为什么这样判断，以及哪些证据后来证明需要改变。下一次再面对类似情况，就能更清楚地选择方法。'
]
let app
try {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [`--user-data-dir=${profile}`] : [root], cwd: root, env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile }, timeout: 45000 })
  const page = await app.firstWindow(), errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.getByTestId('window-chrome').waitFor()
  const state = await page.evaluate(() => window.interviewApi.state.load())
  const session = { id: 'old-natural', title: '旧面试学习样例', targetRole: '产品经理', startedAt: 1, endedAt: 2, asrMode: 'local-funasr', documentIds: [], answers: [], transcripts: texts.map((text, i) => ({ id: `history-t${i}`, text, speaker: 'candidate', kind: 'final', timestamp: i + 1, ...(i < 2 ? { speakerVerification: 'separate-channel' } : {}) })) }
  state.sessions = [session]
  await page.evaluate((state) => window.interviewApi.state.save(state), state)
  await page.reload(); await page.getByTestId('window-chrome').waitFor()
  await page.getByRole('button', { name: '历史复盘', exact: true }).click()
  await page.getByRole('button', { name: '学习我的表达', exact: true }).click()
  await page.getByLabel('历史表达学习').waitFor()
  assert.equal(await page.getByLabel('选择历史面试 old-natural').isChecked(), true)
  await page.getByRole('button', { name: '预览历史表达样本' }).click()
  await page.getByLabel('纳入历史发言 history-t0').waitFor()
  assert.equal((await page.evaluate(() => window.interviewApi.speechStyle.load())).samples.length, 0)
  for (let i = 0; i < 3; i++) await page.getByLabel(`纳入历史发言 history-t${i}`).check()
  assert.equal(await page.getByRole('button', { name: '导入 3 条并本地学习' }).isDisabled(), true)
  await page.getByLabel('确认历史样本是本人原创表达').check()
  await page.getByRole('button', { name: '导入 3 条并本地学习' }).click()
  await page.getByText(/已完成本地导入：/).waitFor()
  const learned = await page.evaluate(() => window.interviewApi.speechStyle.load())
  assert.equal(learned.samples.length, 3)
  assert.equal(learned.autoLearn, false)
  assert(learned.activeVersionId)
  assert.deepEqual((await page.evaluate(() => window.interviewApi.state.load())).sessions[0], session)
  await page.getByRole('tab', { name: '可选 AI 分析', exact: true }).click()
  await page.getByRole('button', { name: '查看分析将发送什么' }).click()
  await page.getByLabel('表达分析发送预览').waitFor()
  assert.equal(await page.getByRole('button', { name: '确认并分析表达' }).isDisabled(), true)
  await page.getByLabel('允许本次表达分析发送样本').check()
  await page.getByRole('button', { name: '确认并分析表达' }).click()
  await page.getByRole('button', { name: '采用并启用本人表达' }).waitFor()
  const analyzed = await page.evaluate(() => window.interviewApi.speechStyle.load())
  assert.equal(analyzed.activeVersionId, learned.activeVersionId)
  const original = JSON.stringify(analyzed.versions.at(-1))
  await page.getByRole('button', { name: '编辑建议', exact: true }).click()
  await page.getByLabel('表达建议 1', { exact: true }).fill('先用简短的结论回应，再自然解释理由和下一步。')
  await page.getByRole('button', { name: '保存为新的表达版本', exact: true }).click()
  await page.getByLabel('编辑表达建议').waitFor({ state: 'hidden' })
  const editedCandidate = (await page.evaluate(() => window.interviewApi.speechStyle.load())).versions.at(-1)
  await page.getByTestId(`speech-analysis-version-${editedCandidate.id}`).getByRole('button', { name: '采用并启用本人表达' }).click()
  await page.getByText(/已采用此版本并启用本人表达/).waitFor()
  const adopted = await page.evaluate(() => window.interviewApi.speechStyle.load())
  assert.equal(adopted.mode, 'personal')
  assert.equal(adopted.activeVersionId, editedCandidate.id)
  assert.equal(adopted.versions.at(-1).analysis.editedByUser, true)
  assert.equal(JSON.stringify(adopted.versions.find((version) => version.id === analyzed.versions.at(-1).id)), original)
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height])
    await page.screenshot({ path: path.join(artifacts, `analysis-${width}.png`), scale: 'css' })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  }
  assert.deepEqual(errors, [])
  await writeFile(path.join(artifacts, 'result.json'), JSON.stringify({ ok: true, mockOnly: true, checks: ['review-shortcut', 'explicit-historical-import', 'legacy-identity-confirmation', 'original-history-preserved', 'cloud-consent-preview', 'analysis-not-auto-adopted', 'immutable-user-edited-version', 'personal-mode-adoption', 'two-viewport-layout'], errors }, null, 2))
  console.log('History learning E2E passed:', artifacts)
} finally { if (app) await app.close() }
