import { _electron as electron } from 'playwright-core'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
import { waitForCondition } from './lib/wait-for-condition.mjs'

const root = path.resolve(import.meta.dirname, '..')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-intent-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.15/intent-strategy')
await mkdir(artifacts, { recursive: true })
const compiled = await build({ stdin: { contents: "export {createDefaultState} from './src/shared/defaults'; export {createPromptWorkspaceFromState} from './src/shared/promptWorkspace'; export {installNaturalAnswerScheme,legacyNaturalDefaultSnapshot,NATURAL_SCHEME_ID} from './src/shared/prompts/naturalAnswerPrompts'; export {migratePromptConfiguration} from './src/shared/promptConfiguration';", resolveDir: root, loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node' })
const api = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
const requests = []
const currentInput = body => body.messages?.map(message => message.content.match(/【面试官当前(?:问题|表达)】\n([\s\S]*?)(?=\n\n【|$)/u)?.[1]?.trim()).find(Boolean) ?? ''
let conceptFixture = false
let taskFixture = ''
let taskMissingPart = false
let eventFixture = false
let needsInputFixture = false
let missingSupportFixture = false
let quantityFixture = false
let perspectiveFixture = false
let syntaxFixture = ''
let introductionFixture = ''
let repairCalls = 0
const question = '我听下来这更像团队的结果，你个人那部分。'
const priorQuestion = '请说明你在需求拆解与验证中负责的工作。'
const prose = '我负责产品需求拆解与验证。'
const method = { text: '如果继续处理类似问题，我会先明确验证标准，再逐项核对反馈。', kind: 'method', basis: 'general', anchor: '', reason: '明确采用未来语气的通用方法' }
const server = http.createServer(async (req, res) => {
  let raw = ''; for await (const data of req) raw += data
  const body = JSON.parse(raw); requests.push(body)
  if (body.stream === false) {
    repairCalls++
    if (repairCalls === 1) { res.writeHead(503, { 'Content-Type': 'application/json' }); res.end('{"error":"synthetic repair failure"}'); return }
    const input = JSON.parse(body.messages[0].content.split('输入JSON：\n')[1])
    await new Promise((resolve) => setTimeout(resolve, 450))
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ citations: [], supplements: input.answer.includes(method.text) ? [method] : [], needsInput: input.needsInput, intent: { act: 'question', focus: '本人测试工作', questionQuote: input.question } }) } }] }))
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'close' })
  const factsOnly = body.messages.some((message) => message.content.includes('本轮独立补充权限：仅已确认事实'))
  const typedFact = needsInputFixture && body.messages.some((message) => message.content.includes('书面确认') && message.content.includes('8000'))
  const units = body.messages.flatMap((message) => [...message.content.matchAll(/^(S\d+) \[[^\]]+\] (.+)$/gmu)].map((match) => ({ id: match[1], text: match[2] })))
  const unit = units.find((item) => item.text === '我负责产品需求拆解与验证')
  if (!unit && !needsInputFixture) await writeFile(path.join(artifacts, 'fixture-source-diagnostic.json'), JSON.stringify({ units, messages: body.messages }, null, 2))
  const salaryUnits = units.filter((item) => item.text.includes('8000元') || item.text.includes('10000到12000元'))
  const selectedBody = typedFact ? salaryUnits.map((item) => `<<<F:${item.id}>>>\n`).join('') : unit ? `<<<F:${unit.id}>>>\n` : ''
  const taskBody = taskFixture === 'first-step' ? '<<<P:action>>>我会先收集这一轮返工的记录，按原因分类。\n<<<P:completion>>>之后再执行改进方案。\n' : `<<<T:q1>>>${selectedBody}${taskMissingPart ? '' : '<<<T:q2>>><<<G>>>验收帮助核对交付是否符合预期。\n'}`
  let response = taskFixture ? taskBody + '<<<SPARKCUE_SUPPORT_V1>>>\n' + JSON.stringify({ intent: { act: 'question', focus: '本轮回答范围', questionQuote: taskFixture === 'first-step' ? '只给第一步' : '你个人负责了什么' } }) : conceptFixture ? '我的看法是可选范围变大后，工具边界就更容易混淆。\n我会先按任务分组，再用误调用样本检查。\n<<<SPARKCUE_SUPPORT_V1>>>\n' + JSON.stringify({ intent: { act: 'question', focus: '工具选择边界与验证', questionQuote: '如何理解' } }) : typedFact ? selectedBody + '\n<<<SPARKCUE_SUPPORT_V1>>>\n' + JSON.stringify({ citations: [], supplements: [], needsInput: [], intent: { act: 'question', focus: '薪资信息', questionQuote: '目前薪资是多少' } }) : needsInputFixture
    ? '<<<SPARKCUE_NEEDS_INPUT_V1>>>\n请补充当前薪资与预期范围。\n<<<SPARKCUE_SUPPORT_V1>>>\n' + JSON.stringify({ citations: [], supplements: [], needsInput: ['请补充当前薪资与预期范围。'], intent: { act: 'question', focus: '薪资信息', questionQuote: '目前薪资是多少' } })
    : missingSupportFixture ? selectedBody : selectedBody + '\n<<<SPARKCUE_SUPPORT_V1>>>\n' + JSON.stringify({ citations: [], supplements: [], needsInput: [], intent: { act: 'challenge', focus: '个人贡献与团队结果的边界', questionQuote: currentInput(body) === priorQuestion ? '需求拆解' : body.messages.at(-1)?.content.includes('具体怎么验证') ? '具体怎么验证' : '你个人那部分' } })
  if (eventFixture) response = units.filter(item => item.text.startsWith('在星舟项目中，')).map(item => `<<<F:${item.id}>>>\n`).join('') + '<<<SPARKCUE_SUPPORT_V1>>>\n' + JSON.stringify({ intent: { act: 'question', focus: '原文项目中的本人行动', questionQuote: currentInput(body).includes('SC项目') ? 'SC项目' : '你个人干的那部分' } })
  if (quantityFixture) response = '<<<SPARKCUE_NEEDS_INPUT_V1>>>请再确认维护数量。'
  if (perspectiveFixture) response = '我同意这个说法。\n我首先会怀疑交接信息没有对齐。\n<<<SPARKCUE_SUPPORT_V1>>>\n' + JSON.stringify({ intent: { act: 'chat', focus: '当前观点', questionQuote: '边界讲清楚' } })
  if (syntaxFixture) response = (syntaxFixture === 'role' ? '我在槐溪项目是测试成员，核对16个阈值。' : '在槐溪项目中，我核对16个阈值。') + '<<<SPARKCUE_SUPPORT_V1>>>\n' + JSON.stringify({ intent: { act: 'question', focus: '原文角色与行动', questionQuote: '槐溪项目' } })
  if (syntaxFixture === 'actions') response = '我亲手做的是两块：一是维护了8条用例，二是核对了6份反馈。<<<SPARKCUE_SUPPORT_V1>>>\n' + JSON.stringify({ intent: { act: 'question', focus: '本人两项原文行动', questionQuote: '星舟项目' } })
  if (syntaxFixture === 'sheets') response = '在槐溪项目中，我对照18张记录表。<<<SPARKCUE_SUPPORT_V1>>>\n' + JSON.stringify({ intent: { act: 'question', focus: '原文记录表数量', questionQuote: '几张记录表' } })
  if (syntaxFixture === 'role-context') response = '我在槐溪项目担任测试成员，主要做的是核对16个阈值。<<<SPARKCUE_SUPPORT_V1>>>\n' + JSON.stringify({ intent: { act: 'question', focus: '本人行动', questionQuote: '你本人做了什么' } })
  if (taskFixture === 'first-step' && currentInput(body) === '说得更直白一点。') response = taskBody + '<<<SPARKCUE_SUPPORT_V1>>>\n' + JSON.stringify({ intent: { act: 'follow-up', focus: '第一步的直白表达', questionQuote: '说得更直白一点' } })
  if (introductionFixture) {
    const selection = [units.find(item => item.text.startsWith('我叫')), ...units.filter(item => item.text.startsWith('在星舟项目中，')).slice(0, 2)].filter(Boolean)
    response = selection.map(item => `<<<F:${item.id}>>>`).join('') + (introductionFixture === 'complete' ? '<<<G>>>我理解这个岗位需要先核对业务口径，再讨论流程改进。\n' : '') + '<<<SPARKCUE_SUPPORT_V1>>>\n' + JSON.stringify({ intent: { act: 'question', focus: '经历与岗位的联系', questionQuote: '自我介绍' } })
  }
  for (let i = 0; i < response.length && !res.destroyed; i += 8) {
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: response.slice(i, i + 8) } }] })}\n\n`)
    await new Promise((resolve) => setTimeout(resolve, 90))
  }
  if (!res.destroyed) res.end('data: [DONE]\n\n')
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const state = api.createDefaultState()
state.settings.asr.mode = 'demo'; state.settings.asr.localAutoStart = false
state.providers.push({ id: 'local-intent', name: '意图协议夹具', kind: 'openai-compatible', endpoint: `http://127.0.0.1:${server.address().port}/v1/chat/completions`, model: 'fixture-intent', temperature: 0, maxOutputTokens: 900, enabled: true })
state.settings.activeProviderId = 'local-intent'
state.settings.modelBindings = { answer: { providerId: 'local-intent', modelId: 'fixture-intent' }, preparation: { providerId: 'mock', modelId: 'demo-interview-model' } }
state.documents = [
  { id: 'cv', shortId: 'CV-INTENT', version: 1, name: '合成简历', type: 'resume', createdAt: 1, content: '个人信息\n姓名：测试人\n项目经历\n负责产品需求拆解与验证，并整理用户反馈。\n工作经历\n参与跨团队沟通与功能验收。' },
  { id: 'jd', shortId: 'JD-INTENT', version: 1, name: '合成岗位', type: 'job-description', createdAt: 1, content: '公司名称：合成科技\n岗位名称：产品经理\n岗位职责\n负责用户研究和跨团队协作。', metadata: { jobDescription: { companyName: '合成科技', jobTitle: '产品经理' } } }
]
state.documents[0].content += '\n项目经历\n项目：星舟（简称 SC）\n我维护8条用例。\n我核对6份反馈。\n项目：星海\n我协调3次联调。\n项目：星湖\n我维护8条用例。'
if (process.argv.includes('--source-syntax') || process.argv.includes('--literal-counts')) state.documents[0].content += '\n项目经历  槐溪项目 · 测试成员 2025.01 – 2025.03 • 我核对16个阈值。'
if (process.argv.includes('--literal-counts')) state.documents[0].content += ' • 我对照18张记录表。'
const model = { providerId: 'local-intent', model: 'fixture-intent', temperature: 0, maxOutputTokens: 900 }
const prep = { ...model, providerId: 'mock', model: 'demo-interview-model' }
let old = api.installNaturalAnswerScheme(api.createPromptWorkspaceFromState(state, 1), model, prep, 2)
old.currentSchemeId = api.NATURAL_SCHEME_ID; old.versions.at(-1).snapshot = api.legacyNaturalDefaultSnapshot(model, prep)
old = api.migratePromptConfiguration(old, 3).workspace
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify(state))
await writeFile(path.join(profile, 'prompt-workspace.json'), JSON.stringify(old))
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F12' }))
const report = { passed: false, paidCalls: 0, realModelQualityValidated: false, checks: [], errors: [], geometry: [] }
let app, page, mainWindowId
async function resizeMain(width, height, zoom) {
  const native = await app.evaluate(({ BrowserWindow }, value) => {
    const win = BrowserWindow.fromId(value.id)
    win.setContentSize(value.width, value.height); win.webContents.setZoomFactor(value.zoom)
    return { id: win.id, contentSize: win.getContentSize(), url: win.webContents.getURL() }
  }, { id: mainWindowId, width, height, zoom })
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  return native
}
async function captureMain(name) {
  const image = await app.evaluate(async ({ BrowserWindow }, id) => {
    const win = BrowserWindow.fromId(id); win.show(); win.focus(); win.webContents.invalidate()
    await win.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    return (await win.webContents.capturePage(undefined, { stayAwake: true })).toDataURL()
  }, mainWindowId)
  await writeFile(path.join(artifacts, name), Buffer.from(image.split(',')[1], 'base64'))
}
async function selectPanelVersion(panel, question) {
  await waitForCondition(async () => (await panel.evaluate(() => window.interviewApi.transparent.current())).readingSession.versions.some(version => version.question === question && version.kind === 'answer' && version.phase === 'complete'))
  await panel.evaluate(async question => { const state = await window.interviewApi.transparent.current(); const version = state.readingSession.versions.find(item => item.question === question && item.kind === 'answer' && item.phase === 'complete'); await window.interviewApi.reading.select(version.id) }, question)
}
try {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root,
    env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 45000 })
  page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', (error) => report.errors.push(error.message))
  mainWindowId = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => !win.webContents.getURL().includes('surface=overlay')).id)
  await page.getByTestId('window-chrome').waitFor()
  await page.evaluate(() => window.interviewApi.secrets.set('local-intent', 'local-protocol-fixture-not-a-cloud-key'))
  const upgraded = await page.evaluate(() => window.interviewApi.prompts.load())
  assert.deepEqual(upgraded.versions, old.versions)
  assert.equal(upgraded.intentUpgradeVersion, 6)
  assert.equal(await page.getByLabel('本轮方法推演', { exact: true }).inputValue(), 'facts-first-inference')
  report.checks.push('startup-upgrades-current-rules-but-preserves-original-versions')
  await page.getByLabel('主简历编号', { exact: true }).fill('CV-INTENT')
  await page.getByLabel('JD 编号', { exact: true }).fill('JD-INTENT')
  await page.getByRole('button', { name: '识别并校验资料', exact: true }).click()
  await page.getByText('资料已准备就绪', { exact: true }).waitFor()
  await page.getByRole('button', { name: '开始面试', exact: true }).click()
  // A personal-part follow-up needs an actual previous interviewer turn.
  // Do not let the fixture silently supply a project from the resume.
  await page.getByPlaceholder('输入测试问题…').fill(priorQuestion)
  await page.getByTitle('提交测试问题', { exact: true }).click()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === '请说明你在需求拆解与验证中负责的工作。' && item.answer.includes('需求拆解与验证'))), { timeoutMs: 15000 })
  await page.getByPlaceholder('输入测试问题…').fill(question)
  await page.getByTitle('提交测试问题', { exact: true }).click()
  // Outline and final are separate requests. Change controls only after the
  // final request has frozen its configuration, not while outline is running.
  await waitForCondition(() => requests.some(body => currentInput(body) === question && !body.messages.some(message => message.content.includes('当前输出为回答骨架：'))), { timeoutMs: 15000 })
  await waitForCondition(() => page.locator('.final-answer .answer-text').textContent().then((text) => Boolean(text?.includes('负责产品需求拆解与验证'))), { timeoutMs: 15000 })
  const beforeCount = requests.length
  await page.getByLabel('本轮方法推演', { exact: true }).selectOption('facts-only')
  await page.getByText('已保存，下一次回答使用；当前答案不变', { exact: true }).waitFor()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some((item) => item.question.includes('你个人那部分') && item.speechSupport?.intent)), { timeoutMs: 20000 })
  const first = await page.evaluate(() => window.interviewApi.state.load())
  const saved = first.sessions[0].answers.find((item) => item.question.includes('你个人那部分') && item.speechSupport?.intent)
  assert.equal(saved.promptTrace.supplementPolicy, 'facts-first-inference')
  assert.equal(requests.length, beforeCount)
  assert.equal(saved.answer.trim(), prose)
  assert.ok(saved.promptTrace.modules.find((item) => item.id === 'interviewer-intent' && item.included))
  assert.ok(!saved.answer.includes('SPARKCUE') && !saved.answer.includes('questionQuote'))
  report.checks.push('policy-hot-switch-does-not-cancel-or-rewrite-current-stream', 'saved-intent-and-actual-request-trace-match-frozen-policy')
  await page.getByText('本轮意图理解（可纠正的模型判断）', { exact: true }).click()
  for (const [width, height, zoom] of [[1366, 768, 1], [1920, 1080, 1], [1366, 768, 1.25]]) {
    await resizeMain(width, height, zoom)
    await page.waitForTimeout(200)
    const geometry = await page.evaluate(() => { const toolbar = document.querySelector('.live-toolbar'), field = document.querySelector('.inference-control'); return { overflow: document.documentElement.scrollWidth > innerWidth + 1, fieldRight: field.getBoundingClientRect().right, width: innerWidth, toolbarHeight: toolbar.getBoundingClientRect().height } })
    assert.equal(geometry.overflow, false); assert.ok(geometry.fieldRight <= geometry.width + 1)
    const prepVisible = await page.evaluate(() => {
      const region = document.querySelector('.live-runtime-context').getBoundingClientRect()
      const button = document.querySelector('.preparation-runtime-link').getBoundingClientRect()
      return button.top >= region.top && button.bottom <= region.bottom
    })
    assert.equal(prepVisible, true, 'workbench entry must not be clipped by toolbar growth')
    report.geometry.push({ width, height, zoom, ...geometry })
    await captureMain(`intent-${width}-${zoom}.png`)
  }
  await resizeMain(1366, 768, 1)
  await page.getByPlaceholder('输入测试问题…').fill('请继续说明你个人那部分，具体怎么验证？')
  await page.getByTitle('提交测试问题', { exact: true }).click()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some((item) => item.promptTrace?.supplementPolicy === 'facts-only')), { timeoutMs: 20000 })
  const after = await page.evaluate(() => window.interviewApi.state.load())
  assert.equal(after.sessions[0].answers.find((item) => item.id === saved.id).promptTrace.supplementPolicy, 'facts-first-inference')
  report.checks.push('next-request-uses-new-policy-and-historical-trace-unchanged')
  const beforePanelCalls = requests.length
  await page.getByRole('button', { name: '极简面板', exact: true }).click()
  await waitForCondition(() => app.windows().some((win) => win !== page && win.url().includes('surface=overlay')))
  const panel = app.windows().find((win) => win !== page && win.url().includes('surface=overlay'))
  await page.evaluate(async () => { const { settings } = await window.interviewApi.reading.status(); await window.interviewApi.reading.configure({ ...settings, scope: 'panel', shortcuts: { inference: 'Alt+I', 'answer-now': 'Alt+A' } }) })
  await panel.locator('.reader-feed').focus(); await panel.keyboard.press('Alt+I')
  await waitForCondition(async () => (await panel.evaluate(() => window.interviewApi.transparent.current())).inferencePolicy === 'facts-first-inference')
  assert.equal(requests.length, beforePanelCalls)
  assert.equal(await panel.locator('.transparent-column').count(), 3)
  assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  await panel.screenshot({ path: path.join(artifacts, 'intent-transparent.png') })
  await panel.keyboard.press('Control+Shift+M')
  await page.getByLabel('本轮方法推演', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('本轮方法推演', { exact: true }).inputValue(), 'facts-first-inference')
  report.checks.push('transparent-panel-policy-hot-switch-preserves-three-column-reader-and-answer')
  if (process.argv.includes('--support-repair')) {
    missingSupportFixture = true
    await page.getByPlaceholder('输入测试问题…').fill('你个人的测试工作再具体说一点。')
    await page.getByTitle('提交测试问题', { exact: true }).click()
    await page.getByRole('button', { name: '重试补齐', exact: true }).waitFor()
    await page.locator('.final-answer .answer-text').scrollIntoViewIfNeeded()
    await waitForCondition(() => page.evaluate(async () => Boolean((await window.interviewApi.state.load()).sessions[0].answers.find((item) => item.question.startsWith('你个人的测试工作'))?.promptTrace?.runtimeLatency?.firstBodyVisibleAt)), { timeoutMs: 10000 })
    const beforeRepair = await page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0].answers.find((item) => item.question.startsWith('你个人的测试工作')))
    assert.ok(beforeRepair.speechSupport.repair.trace, beforeRepair.speechSupport.repair.message)
    assert.equal(beforeRepair.answer.trim(), prose)
    assert.equal(beforeRepair.speechSupport.repair.state, 'failed')
    await page.getByRole('button', { name: '重试补齐', exact: true }).click()
    await page.locator('.sidebar nav button').filter({ hasText: '设置' }).click()
    await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0].answers.some((item) => item.question.startsWith('你个人的测试工作') && item.speechSupport?.repair?.state === 'complete')), { timeoutMs: 15000 })
    const afterRepair = await page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0].answers.find((item) => item.question.startsWith('你个人的测试工作')))
    assert.equal(afterRepair.answer, beforeRepair.answer)
    assert.deepEqual(afterRepair.promptTrace, beforeRepair.promptTrace)
    assert.equal(afterRepair.speechSupport.repair.trace.providerRequest.model, 'fixture-intent')
    assert.equal(repairCalls, 2)
    await page.locator('.sidebar nav button').filter({ hasText: '实时面试' }).click()
    await page.getByText('辅助信息已补齐', { exact: true }).waitFor()
    await page.getByText('辅助信息已补齐', { exact: true }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(artifacts, 'support-repaired-main.png') })
    report.checks.push('missing-support-fails-once-retries-with-frozen-context-and-recovers-after-navigation-without-rewriting-prose')
    missingSupportFixture = false
  }
  needsInputFixture = true
  await page.getByPlaceholder('输入测试问题…').fill('目前薪资是多少，预期涨幅是多少？')
  await page.getByTitle('提交测试问题', { exact: true }).click()
  await page.getByTestId('speech-needs-input').getByText('请补充当前薪资与预期范围。', { exact: true }).waitFor()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some((item) => item.question.startsWith('目前薪资') && !item.answer && item.speechSupport?.needsInput?.length)), { timeoutMs: 20000 })
  assert.equal(await page.locator('.final-answer .answer-text').count(), 0)
  assert.ok(!(await page.locator('.answer-content').innerText()).includes('SPARKCUE_'))
  await page.getByTestId('speech-needs-input').scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(artifacts, 'needs-input-main.png') })
  await page.getByRole('button', { name: /极简面板/ }).first().click()
  await waitForCondition(async () => (await panel.evaluate(() => window.interviewApi.transparent.current())).readingSession.versions.some((version) => version.needsInput?.length))
  await panel.evaluate(async () => { const state = await window.interviewApi.transparent.current(); const version = state.readingSession.versions.find((item) => item.needsInput?.length); await window.interviewApi.reading.select(version.id) })
  await panel.getByLabel('需要补充', { exact: true }).waitFor()
  const beforeImmediate = requests.length
  await panel.locator('.reader-feed').focus(); await panel.keyboard.press('Alt+A')
  await panel.waitForTimeout(2700)
  assert.equal(requests.length, beforeImmediate, '没有当前语音文字时，立即回答不能凭旧问题伪造新调用')
  assert.equal(await panel.locator('[data-reading-version]').innerText(), '')
  await panel.screenshot({ path: path.join(artifacts, 'needs-input-transparent.png') })
  await panel.keyboard.press('Control+Shift+M')
  report.checks.push('unknown-personal-information-is-separate-in-main-panel-history-and-three-column-reader')
  await page.getByRole('button', { name: '立即回答', exact: true }).click()
  await page.waitForTimeout(2700)
  assert.equal(requests.length, beforeImmediate)
  report.checks.push('manual-answer-fallback-in-both-panels-does-not-send-an-empty-or-stale-question')
  await page.getByLabel('补充本场已确认的信息', { exact: true }).fill('当前月薪是8000元，期望范围为10000到12000元。')
  await page.getByRole('button', { name: '补充并重写', exact: true }).click()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some((item) => item.answer.includes('8000元'))), { timeoutMs: 20000 })
  const confirmedState = await page.evaluate(() => window.interviewApi.state.load())
  assert.equal(confirmedState.sessions[0].confirmedAnswerFacts.length, 1)
  assert.ok(!confirmedState.sessions[0].transcripts.some((item) => item.text.includes('8000')))
  assert.ok(confirmedState.sessions[0].answers.some((item) => item.question.startsWith('目前薪资') && !item.answer && item.speechSupport?.needsInput?.length))
  report.checks.push('typed-confirmed-detail-is-used-on-explicit-rewrite-without-changing-transcript-or-original-answer')
  // New policy regression: a concept question containing 你 must not fall back to a resume fact.
  needsInputFixture = false; conceptFixture = true
  await page.getByPlaceholder('输入测试问题…').fill('你如何理解skill过多且难以保持准确调用的情况？')
  await page.getByTitle('提交测试问题', { exact: true }).click()
  await page.getByTestId('effective-answer-policy').filter({ hasText: '专业理解' }).waitFor()
  assert.ok((await page.locator('.final-answer .answer-text').innerText()).includes('工具边界'))
  assert.ok(!(await page.locator('.final-answer .answer-text').innerText()).includes('简历'))
  const conceptQuestion = '你如何理解skill过多且难以保持准确调用的情况？'
  await waitForCondition(() => page.evaluate(async question => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === question && item.speechSupport?.intent), conceptQuestion))
  const conceptAnswer = await page.evaluate(async question => (await window.interviewApi.state.load()).sessions[0].answers.find(item => item.question === question && item.speechSupport?.intent), conceptQuestion)
  const conceptContract = conceptAnswer.promptTrace.modules.find(item => item.id === 'runtime-spoken-task-contract')
  assert.ok(conceptContract?.included)
  assert.equal(conceptAnswer.promptTrace.spokenTaskContract.parts[0].kind, 'concept')
  assert.ok(conceptAnswer.promptTrace.spokenTaskContract.parts[0].planSlots.length > 0)
  const conceptTransport = requests.findLast(body => currentInput(body) === conceptQuestion)
  assert.ok(conceptTransport.messages.some(message => message.content.includes(conceptContract.content)))
  assert.deepEqual(conceptAnswer.promptTrace.providerRequest.body, conceptTransport)
  assert.deepEqual(conceptAnswer.speechSupport.sourceCheck.planCoverage[0].slots.map(slot => slot.id), conceptAnswer.promptTrace.spokenTaskContract.parts[0].planSlots)
  report.checks.push('single-concept-contract-reaches-real-local-transport-and-saved-trace')
  await page.locator('.final-answer .answer-text').scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(artifacts, '0521-concept-main.png') })
  await page.getByRole('button', { name: /极简面板/ }).first().click()
  await waitForCondition(async () => (await panel.evaluate(() => window.interviewApi.transparent.current())).answer.includes('工具边界'))
  await panel.screenshot({ path: path.join(artifacts, '0521-concept-panel.png') })
  await panel.keyboard.press('Control+Shift+M')
  report.checks.push('concept-with-you-keeps-knowledge-and-methods-in-main-and-panel-with-frozen-policy')
  await page.getByLabel('本轮方法推演', { exact: true }).selectOption('facts-only')
  await page.getByText('已保存，下一次回答使用；当前答案不变', { exact: true }).waitFor()
  await page.getByPlaceholder('输入测试问题…').fill('你如何理解工作流边界？')
  await page.getByTitle('提交测试问题', { exact: true }).click()
  await page.getByTestId('speech-needs-input').getByText('回答权限与资料', { exact: true }).waitFor()
  assert.ok((await page.getByTestId('speech-needs-input').innerText()).includes('开启通用知识与方法'))
  assert.equal(await page.getByLabel('补充本场已确认的信息', { exact: true }).count(), 0)
  assert.equal(await page.locator('.final-answer .answer-text').count(), 0)
  const permissionState = await page.evaluate(() => window.interviewApi.state.load())
  assert.equal(permissionState.sessions[0].answers.find(item => item.question === '你如何理解工作流边界？').speechSupport.gapType, 'permission')
  await page.getByTestId('speech-needs-input').scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(artifacts, '0521-permission-main.png') })
  report.checks.push('knowledge-permission-has-its-own-guidance-without-claiming-personal-experience-or-showing-a-fact-editor')
  conceptFixture = false
  await page.getByLabel('本轮方法推演', { exact: true }).selectOption('facts-first-inference')
  await page.getByText('已保存，下一次回答使用；当前答案不变', { exact: true }).waitFor()
  taskFixture = 'first-step'
  const firstStepQuestion = '如果交付频繁返工，你会怎么处理？只给第一步。'
  await page.getByPlaceholder('输入测试问题…').fill(firstStepQuestion)
  await page.getByTitle('提交测试问题', { exact: true }).click()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === '如果交付频繁返工，你会怎么处理？只给第一步。' && item.speechSupport?.sourceCheck?.taskCoverage)))
  assert.equal((await page.locator('.final-answer .answer-text').innerText()).trim(), '我会先收集这一轮返工的记录，按原因分类。')
  const taskCard = page.getByTestId('spoken-task-coverage')
  if (!(await taskCard.evaluate(element => element.open))) await taskCard.locator('summary').click()
  await taskCard.getByText('已收到关联段落。', { exact: true }).waitFor()
  assert.ok(!(await page.getByTestId('speech-support-card').innerText()).includes('未通过来源核验'))
  for (const [width, height, zoom] of [[1366, 768, 1], [1920, 1080, 1], [1366, 768, 1.25]]) {
    const native = await resizeMain(width, height, zoom)
    await taskCard.scrollIntoViewIfNeeded()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    assert.ok(!native.url.includes('surface=overlay'))
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, devicePixelRatio }))
    report.geometry.push({ scope: 'spoken-task', requested: { width, height, zoom }, native, viewport })
    await captureMain(`0521-task-${width}-${zoom}.png`)
  }
  await resizeMain(1366, 768, 1)
  const taskState = await page.evaluate(() => window.interviewApi.state.load())
  const firstStepAnswer = taskState.sessions[0].answers.find(item => item.question === firstStepQuestion)
  assert.equal(firstStepAnswer.promptTrace.spokenTaskContract.firstStepOnly, true)
  assert.deepEqual(firstStepAnswer.promptTrace.spokenTaskContract, firstStepAnswer.speechSupport.sourceCheck.taskCoverage.contract)
  assert.ok(firstStepAnswer.promptTrace.modules.some(item => item.id === 'runtime-spoken-task-contract' && item.included))
  await page.getByRole('button', { name: /极简面板/ }).first().click()
  await waitForCondition(async () => (await panel.evaluate(() => window.interviewApi.transparent.current())).answer.includes('这一轮返工'))
  await selectPanelVersion(panel, firstStepQuestion)
  await waitForCondition(() => panel.locator('[data-reading-version]').innerText().then(text => text.includes('这一轮返工')))
  assert.ok(!(await panel.evaluate(() => window.interviewApi.transparent.current())).answer.includes('执行改进'))
  await panel.screenshot({ path: path.join(artifacts, '0521-task-panel.png') })
  await panel.keyboard.press('Control+Shift+M')
  taskFixture = 'compound'
  if (process.argv.includes('--introduction')) {
    taskFixture = 'first-step'
    await page.getByPlaceholder('输入测试问题…').fill('说得更直白一点。')
    await page.getByTitle('提交测试问题', { exact: true }).click()
    await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === '说得更直白一点。' && item.speechSupport?.intent)))
    const followup = await page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0].answers.find(item => item.question === '说得更直白一点。' && item.speechSupport?.intent))
    assert.equal(followup.promptTrace.effectiveAnswerPolicy.inheritedQuestion, true)
    assert.equal(followup.promptTrace.effectiveAnswerPolicy.question, firstStepQuestion)
    assert.equal(followup.promptTrace.spokenTaskContract.firstStepOnly, true)
    assert.equal(followup.answer.trim(), '我会先收集这一轮返工的记录，按原因分类。')
    report.checks.push('plain-rephrase-followup-retains-actual-first-step-question-and-frozen-task')
    taskFixture = 'compound'
  }
  const compoundQuestion = '你个人负责了什么？你如何理解验收？'
  await page.getByPlaceholder('输入测试问题…').fill(compoundQuestion)
  await page.getByTitle('提交测试问题', { exact: true }).click()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === '你个人负责了什么？你如何理解验收？' && item.speechSupport?.sourceCheck?.taskCoverage?.parts.every(part => part.status === 'received'))))
  if (!(await taskCard.evaluate(element => element.open))) await taskCard.locator('summary').click()
  assert.equal(await taskCard.getByText('已收到关联段落。', { exact: true }).count(), 2)
  await taskCard.scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(artifacts, '0521-task-compound.png') })
  taskMissingPart = true
  await page.getByPlaceholder('输入测试问题…').fill(compoundQuestion + '请分开回应。')
  await page.getByTitle('提交测试问题', { exact: true }).click()
  await page.getByText('本轮问题尚未逐项关联到回答。请展开回应情况，核对是否漏答；可按当前设置重写。', { exact: true }).waitFor()
  const missingState = await page.evaluate(() => window.interviewApi.state.load())
  assert.equal(missingState.sessions[0].answers.find(item => item.question.endsWith('请分开回应。')).speechSupport.status, 'partial')
  taskFixture = ''
  report.checks.push('task-contract-is-visible-in-trace-and-used-in-main-and-transparent-reader', 'first-step-scope-survives-desktop-persistence-without-false-source-warning', 'compound-task-coverage-and-missing-part-guidance-are-preserved')
  eventFixture = true
  const eventQuestion = 'SC项目当时你本人做了什么？'
  await page.getByPlaceholder('输入测试问题…').fill(eventQuestion)
  await page.getByTitle('提交测试问题', { exact: true }).click()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === 'SC项目当时你本人做了什么？' && item.speechSupport?.sourceCheck?.used.length === 2)))
  assert.equal((await page.locator('.final-answer .answer-text').innerText()).trim(), '在星舟项目中，我维护8条用例，核对6份反馈。')
  await page.locator('.final-answer .answer-text').scrollIntoViewIfNeeded()
  await captureMain('0521-event-main.png')
  await page.getByText('本地来源核验：采用2条原文', { exact: true }).click()
  assert.equal(await page.getByText('所属原文事件：星舟（原文简称：SC）', { exact: true }).count(), 2)
  await page.getByText('所属原文事件：星舟（原文简称：SC）', { exact: true }).first().scrollIntoViewIfNeeded()
  await captureMain('0521-event-source.png')
  await page.getByRole('button', { name: /极简面板/ }).first().click()
  await selectPanelVersion(panel, eventQuestion)
  await waitForCondition(() => panel.locator('[data-reading-version]').innerText().then(text => text.includes('在星舟项目中，我维护8条用例，核对6份反馈。')))
  assert.ok(!(await panel.locator('[data-reading-version]').innerText()).includes('星海'))
  await panel.screenshot({ path: path.join(artifacts, '0521-event-panel.png') })
  await panel.keyboard.press('Control+Shift+M')
  const eventState = await page.evaluate(() => window.interviewApi.state.load())
  assert.ok(eventState.sessions[0].answers.find(item => item.question === eventQuestion).speechSupport.sourceCheck.used.every(item => item.eventScope.title === '星舟' && item.eventScope.aliases.includes('SC')))
  const eventCheck = eventState.sessions[0].answers.find(item => item.question === eventQuestion).speechSupport.sourceCheck
  assert.equal(eventCheck.factCompositions[0].text, '在星舟项目中，我维护8条用例，核对6份反馈。')
  assert.deepEqual(eventCheck.factCompositions[0].factIds, eventCheck.used.map(item => item.id))
  await page.getByText(`同句采用：${eventCheck.factCompositions[0].factIds.join('、')}`, { exact: true }).scrollIntoViewIfNeeded()
  await captureMain('0521-event-composition-source.png')
  eventFixture = false
  report.checks.push('source-project-headings-survive-the-real-pre-interview-scan', 'declared-alias-selects-complete-own-actions-with-original-source-anchors', 'contextual-speech-is-readable-in-main-and-the-selected-transparent-reading-version')
  if (process.argv.includes('--task-perspective')) {
    eventFixture = true
    const ownQuestion = '我想再听清楚你个人干的那部分。'
    await page.getByPlaceholder('输入测试问题…').fill(ownQuestion)
    await page.getByTitle('提交测试问题', { exact: true }).click()
    await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === '我想再听清楚你个人干的那部分。' && item.speechSupport?.sourceCheck?.used.length === 2)))
    const ownAnswer = await page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0].answers.find(item => item.question === '我想再听清楚你个人干的那部分。'))
    assert.equal(ownAnswer.promptTrace.effectiveAnswerPolicy.kind, 'experience')
    assert.equal(ownAnswer.promptTrace.effectiveAnswerPolicy.actionRequests[0].requiresAntecedent, true)
    assert.ok(ownAnswer.speechSupport.sourceCheck.used.every(unit => unit.eventScope.title === '星舟'))
    assert.equal(ownAnswer.answer.trim(), '在星舟项目中，我维护8条用例，核对6份反馈。')
    eventFixture = false
    perspectiveFixture = true
    await page.getByPlaceholder('输入测试问题…').fill('我们很看重把边界讲清楚，你怎么看？')
    await page.getByTitle('提交测试问题', { exact: true }).click()
    await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === '我们很看重把边界讲清楚，你怎么看？' && item.speechSupport?.intent)))
    const viewAnswer = await page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0].answers.find(item => item.question === '我们很看重把边界讲清楚，你怎么看？'))
    assert.equal(viewAnswer.answer.trim(), '我同意这个说法。\n我首先会怀疑交接信息没有对齐。')
    assert.deepEqual(viewAnswer.speechSupport.sourceCheck.rejected, [])
    assert.equal(viewAnswer.promptTrace.effectiveAnswerPolicy.kind, 'opinion')
    await page.locator('.final-answer .answer-text').scrollIntoViewIfNeeded()
    await captureMain('0521-current-perspective.png')
    perspectiveFixture = false
    report.checks.push('neutral-personal-action-followup-keeps-actual-event-and-action-request-in-history', 'current-opinion-and-forward-looking-hypothesis-are-not-rejected-as-unknown-experience')
  }
  if (process.argv.includes('--verified-quantity')) {
    quantityFixture = true
    const quantityQuestion = '只说数量，SC项目维护了几条用例？'
    await page.getByPlaceholder('输入测试问题…').fill(quantityQuestion)
    await page.getByTitle('提交测试问题', { exact: true }).click()
    await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === '只说数量，SC项目维护了几条用例？' && item.speechSupport?.verifiedBody?.kind === 'known-quantity')))
    assert.equal((await page.locator('.final-answer .answer-text').innerText()).trim(), '8条。')
    const notice = page.getByText('模型未给出可用正文。本题数量已从唯一对应的已核验片段恢复。可展开“本地来源核验”查看原文。', { exact: true })
    await notice.scrollIntoViewIfNeeded()
    await captureMain('0521-verified-quantity.png')
    report.checks.push('verified-quantity-is-visible-with-provenance-notice-and-retained-in-history')
    quantityFixture = false
  }
  if (process.argv.includes('--source-syntax')) {
    syntaxFixture = 'role'
    const roleQuestion = '槐溪项目你担任什么角色，做了什么？'
    await page.getByPlaceholder('输入测试问题…').fill(roleQuestion)
    await page.getByTitle('提交测试问题', { exact: true }).click()
    await waitForCondition(() => page.evaluate(async question => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === question && item.speechSupport?.intent), roleQuestion))
    const roleAnswer = await page.evaluate(async question => (await window.interviewApi.state.load()).sessions[0].answers.find(item => item.question === question && item.speechSupport?.intent), roleQuestion)
    assert.equal(roleAnswer.answer.trim(), '我在槐溪项目担任测试成员，核对16个阈值。')
    assert.equal(roleAnswer.speechSupport.sourceCheck.used.length, 2)
    assert.equal(roleAnswer.speechSupport.sourceCheck.factCompositions[0].factIds.length, 2)
    assert.deepEqual(roleAnswer.speechSupport.sourceCheck.rejected, [])
    await page.locator('.final-answer .answer-text').scrollIntoViewIfNeeded()
    await captureMain('0521-role-action.png')
    syntaxFixture = 'quantity'
    const quantityQuestion = '只报数量，槐溪项目核对了几个阈值？'
    await page.getByPlaceholder('输入测试问题…').fill(quantityQuestion)
    await page.getByTitle('提交测试问题', { exact: true }).click()
    await waitForCondition(() => page.evaluate(async question => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === question && item.speechSupport?.intent), quantityQuestion))
    const scalar = await page.evaluate(async question => (await window.interviewApi.state.load()).sessions[0].answers.find(item => item.question === question && item.speechSupport?.intent), quantityQuestion)
    assert.equal(scalar.answer.trim(), '16个。')
    assert.equal(scalar.speechSupport.verifiedBody, undefined)
    assert.equal(scalar.speechSupport.sourceCheck.factProjections[0].text, '16个')
    assert.ok(scalar.speechSupport.sourceCheck.used[0].quote.includes('16个阈值'))
    await page.getByText('本地来源核验：采用1条原文', { exact: true }).click()
    await page.getByText('按本题要求只显示数量：16个', { exact: true }).scrollIntoViewIfNeeded()
    await captureMain('0521-quantity-projection.png')
    await page.getByText('按本题要求只显示数量：16个', { exact: true }).locator('..').screenshot({ path: path.join(artifacts, '0521-quantity-projection-detail.png') })
    syntaxFixture = ''
    report.checks.push('role-and-own-action-are-composed-with-both-source-spans-retained', 'quantity-only-normal-stream-keeps-source-and-projection-without-false-recovery-notice')
  }
  if (process.argv.includes('--action-presentations')) {
    syntaxFixture = 'actions'
    const actionQuestion = '星舟项目中，你本人做了哪些工作？'
    await page.getByPlaceholder('输入测试问题…').fill(actionQuestion)
    await page.getByTitle('提交测试问题', { exact: true }).click()
    await waitForCondition(() => page.evaluate(async question => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === question && item.speechSupport?.intent), actionQuestion))
    const actionAnswer = await page.evaluate(async question => (await window.interviewApi.state.load()).sessions[0].answers.find(item => item.question === question && item.speechSupport?.intent), actionQuestion)
    assert.equal(actionAnswer.answer.trim(), '在星舟项目中，我维护8条用例，核对6份反馈。')
    assert.deepEqual(actionAnswer.speechSupport.sourceCheck.rejected, [])
    assert.equal(actionAnswer.speechSupport.sourceCheck.used.length, 2)
    await page.locator('.final-answer .answer-text').scrollIntoViewIfNeeded()
    await captureMain('0521-action-presentations-main.png')
    await page.getByRole('button', { name: /极简面板/ }).first().click()
    await waitForCondition(async () => (await panel.evaluate(() => window.interviewApi.transparent.current())).answer.includes('维护8条用例，核对6份反馈'))
    await panel.screenshot({ path: path.join(artifacts, '0521-action-presentations-panel.png') })
    await panel.keyboard.press('Control+Shift+M')
    syntaxFixture = ''
    report.checks.push('source-derived-action-presentation-reaches-main-panel-and-saved-history')
  }
  if (process.argv.includes('--responsibility-scope')) {
    eventFixture = true
    for (const scopeQuestion of ['SC项目里，你实际负责的是哪一块？', '星舟项目那时你自己的事情，先给我讲清楚。']) {
    await page.getByPlaceholder('输入测试问题…').fill(scopeQuestion)
    await page.getByTitle('提交测试问题', { exact: true }).click()
    await waitForCondition(() => page.evaluate(async question => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === question && item.speechSupport?.intent), scopeQuestion))
    const scoped = await page.evaluate(async question => (await window.interviewApi.state.load()).sessions[0].answers.find(item => item.question === question && item.speechSupport?.intent), scopeQuestion)
    assert.equal(scoped.promptTrace.effectiveAnswerPolicy.kind, 'experience')
    assert.equal(scoped.answer.trim(), '在星舟项目中，我维护8条用例，核对6份反馈。')
    assert.deepEqual(scoped.speechSupport.sourceCheck.rejected, [])
    assert.ok(scoped.speechSupport.sourceCheck.used.every(unit => /^我(?!们)/u.test(unit.baseText ?? unit.text)))
    const transport = requests.findLast(body => currentInput(body) === scopeQuestion)
    assert.deepEqual(scoped.promptTrace.providerRequest.body, transport)
    await page.locator('.final-answer .answer-text').scrollIntoViewIfNeeded()
    await captureMain(scopeQuestion.startsWith('SC') ? '0521-responsibility-scope-main.png' : '0521-own-work-main.png')
    }
    eventFixture = false
    report.checks.push('responsibility-copula-and-alias-keep-only-personal-actions-in-actual-transport', 'ordinary-personal-work-directive-uses-real-source-actions')
  }
  if (process.argv.includes('--literal-counts')) {
    syntaxFixture = 'sheets'
    for (const [question, expected] of [['只说数量，槐溪项目对照了几张记录表？', '18张。'], ['不要只说数量，槐溪项目对照了几张记录表？', '在槐溪项目中，我对照18张记录表。']]) {
      await page.getByPlaceholder('输入测试问题…').fill(question)
      await page.getByTitle('提交测试问题', { exact: true }).click()
      await waitForCondition(() => page.evaluate(async q => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === q && item.speechSupport?.intent), question))
      const result = await page.evaluate(async q => (await window.interviewApi.state.load()).sessions[0].answers.find(item => item.question === q && item.speechSupport?.intent), question)
      assert.equal(result.answer.trim(), expected)
      assert.equal(result.speechSupport.verifiedBody, undefined)
      assert.equal(result.speechSupport.sourceCheck.used[0].quote, '我对照18张记录表')
      assert.equal(result.promptTrace.effectiveAnswerPolicy.kind, 'personal-fact')
      assert.deepEqual(result.promptTrace.providerRequest.body, requests.findLast(body => currentInput(body) === question))
      await page.locator('.final-answer .answer-text').scrollIntoViewIfNeeded()
      await captureMain(expected === '18张。' ? '0521-literal-count-main.png' : '0521-not-quantity-only-main.png')
    }
    syntaxFixture = ''
    report.checks.push('literal-count-normal-stream-keeps-exact-measure-and-provenance', 'negated-quantity-only-keeps-full-source-sentence')
  }
  if (process.argv.includes('--introduction')) {
    if (process.argv.includes('--candidate-content')) {
      syntaxFixture = 'role-context'
      const question = '槐溪项目你本人做了什么？'
      await page.getByPlaceholder('输入测试问题…').fill(question)
      await page.getByTitle('提交测试问题', { exact: true }).click()
      await waitForCondition(() => page.evaluate(async q => (await window.interviewApi.state.load()).sessions[0]?.answers.some(answer => answer.question === q && answer.speechSupport?.intent), question))
      const answer = await page.evaluate(async q => (await window.interviewApi.state.load()).sessions[0].answers.find(answer => answer.question === q && answer.speechSupport?.intent), question)
      assert.equal(answer.answer.trim(), '在槐溪项目中，我核对16个阈值。')
      assert.equal(answer.speechSupport.sourceCheck.used.length, 1)
      assert.deepEqual(answer.speechSupport.sourceCheck.rejected, [])
      assert.ok(answer.promptTrace.spokenTaskContract)
      assert.ok(answer.promptTrace.modules.some(module => module.id === 'runtime-spoken-task-contract' && module.included))
      assert.deepEqual(answer.promptTrace.providerRequest.body, requests.findLast(body => currentInput(body) === question))
      await page.locator('.final-answer .answer-text').scrollIntoViewIfNeeded()
      await captureMain('0521-candidate-content-context-main.png')
      syntaxFixture = ''
      report.checks.push('factual-request-shares-output-contract-and-keeps-verified-role-as-nonspoken-context')
    }
    introductionFixture = 'complete'
    const introQuestion = '请做个自我介绍，让我知道你为什么适合这个岗位。'
    await page.getByPlaceholder('输入测试问题…').fill(introQuestion)
    await page.getByTitle('提交测试问题', { exact: true }).click()
    await waitForCondition(() => page.evaluate(async question => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === question && item.speechSupport?.intent), introQuestion))
    const introduction = await page.evaluate(async question => (await window.interviewApi.state.load()).sessions[0].answers.find(item => item.question === question && item.speechSupport?.intent), introQuestion)
    assert.equal(introduction.speechSupport.sourceCheck.introduction.kind, 'structure-only')
    assert.deepEqual(introduction.speechSupport.sourceCheck.introduction.missing, [])
    assert.ok(introduction.answer.includes('核对业务口径'))
    assert.ok(introduction.promptTrace.spokenTaskContract.introduction.wantsConnection)
    await page.locator('.final-answer .answer-text').scrollIntoViewIfNeeded()
    await captureMain('0521-introduction-main.png')
    await page.getByRole('button', { name: /极简面板/ }).first().click()
    await selectPanelVersion(panel, introQuestion)
    await waitForCondition(() => panel.locator('[data-reading-version]').innerText().then(text => text.includes('核对业务口径')))
    await panel.keyboard.press('Control+Shift+M')
    introductionFixture = 'missing'
    const missingQuestion = '请再做个自我介绍。'
    await page.getByPlaceholder('输入测试问题…').fill(missingQuestion)
    await page.getByTitle('提交测试问题', { exact: true }).click()
    await waitForCondition(() => page.evaluate(async question => (await window.interviewApi.state.load()).sessions[0]?.answers.some(item => item.question === question && item.speechSupport?.intent), missingQuestion))
    const missing = await page.evaluate(async question => (await window.interviewApi.state.load()).sessions[0].answers.find(item => item.question === question && item.speechSupport?.intent), missingQuestion)
    assert.equal(missing.speechSupport.status, 'partial')
    assert.deepEqual(missing.speechSupport.sourceCheck.introduction.missing, ['connection'])
    assert.ok(missing.answer.includes('维护8条用例'))
    const composition = page.getByTestId('introduction-composition')
    await composition.locator('summary').click()
    await composition.scrollIntoViewIfNeeded()
    assert.ok((await composition.innerText()).includes('尚未收到连接经历与岗位的表达'))
    await captureMain('0521-introduction-missing.png')
    introductionFixture = ''
    report.checks.push('introduction-uses-same-visible-source-plan-in-main-panel-and-saved-trace', 'introduction-fact-list-retains-body-and-missing-connection-guidance')
  }
  await page.getByRole('button', { name: /结束面试/ }).click()
  await page.getByText('历史面试', { exact: true }).waitFor()
  await page.getByRole('tab', { name: /问答回合/ }).click()
  assert.ok(await page.getByText('本轮意图理解（可纠正的模型判断）', { exact: true }).count() > 0)
  assert.ok(await page.getByTestId('spoken-task-coverage').count() > 0)
  await page.locator('.sidebar nav button').filter({ hasText: '设置' }).click()
  await page.getByRole('tab', { name: 'AI 回答', exact: true }).click()
  await page.getByRole('button', { name: '上下文与输出', exact: true }).click()
  await page.getByLabel('面试官意图与承接规则正文', { exact: true }).scrollIntoViewIfNeeded()
  assert.ok((await page.getByLabel('面试官意图与承接规则正文', { exact: true }).inputValue()).includes('当前明确要求优先于档位和详尽度'))
  report.checks.push('intent-visible-in-history-and-editable-in-existing-workbench')
  assert.deepEqual(report.errors, []); report.passed = true
} catch (error) { report.error = error.stack; if (page) await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {}); process.exitCode = 1 }
finally { if (app) await app.close().catch(() => {}); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await writeFile(path.join(artifacts, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2)) }
