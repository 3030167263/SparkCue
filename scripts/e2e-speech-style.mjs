import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { waitForCondition } from './lib/wait-for-condition.mjs'

const root = path.resolve(import.meta.dirname, '..')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-style-ui-'))
const artifacts = path.resolve(process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.8/style-ui'))
const report = { passed: false, realModelQualityValidated: false, checks: [] }
const texts = [
  '我理解沟通首先要找到双方关心的重点。对我来说，把目标讲清楚往往比把方案讲得很完整更重要。比如双方在不同的信息基础上讨论时，其实很难真的做出判断。所以我会先确认哪些事情大家已经有共识，再把需要进一步验证的地方列出来。我的想法是尽量让下一步动作简单明确，这样沟通才真的推进了事情，而不是只交换意见。',
  '我理解信息不完整是很常见的情况。对我来说，一直等全部信息到齐通常会让机会过去。比如讨论一个新的方向时，我会先问哪一个假设对结果影响最大，再决定先验证哪一步。我的想法是把试错范围控制好，既能看到真实反馈，又不会一开始投入太多。所以不确定的时候我更愿意先做一个轻量验证，再根据反馈往下推进。',
  '我理解复盘需要把结果和过程放在一起看。对我来说，只讲最终结果其实很难找到改进方向。比如一个环节没有达到预期，我会先区分目标设定、执行方式和环境变化分别起了什么作用。我的想法是每次复盘留下一个明确的调整，而不是泛泛提醒大家要更努力。所以最后会确定观察什么、谁来跟进，再约一个时间回来看。',
  '其实我更倾向于把复杂事情分成几步。因为一个很大的目标往往会让人不知道从哪里开始。对我来说，最重要的是找到一件现在就能推进的事情。比如先确认问题的边界，再看看我们手头已经有什么信息。我的想法是先建立一个共同的理解，而不是直接把最后的方案说出来。所以在表达的时候，我也愿意先听对方怎么理解，再补上我自己的判断和下一步的做法。'
]
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const assert = (value, message) => { if (!value) throw new Error(message) }
let application, finalIndex = 0, captured = []
const server = createServer((request, response) => {
  let input = ''
  request.on('data', (chunk) => { input += chunk })
  request.on('end', () => { void (async () => {
    const body = JSON.parse(input)
    captured.push(body)
    // Output-stage rules are now in the System message, not the last User item.
    const tail = (body.messages ?? []).map((message) => message.content ?? '').join('\n')
    const outline = /当前输出为回答骨架|当前输出为聊天回应骨架/u.test(tail)
    const number = outline ? 0 : ++finalIndex
    response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'close' })
    if (!outline) await pause(600)
    const prose = outline ? '先明确关键问题，再给处理步骤。' : number === 1
      ? '我会先明确当前分歧在哪里，再把双方关心的限制条件说明白。\n如果还没有共识，我会先用一个小范围验证来帮助判断。'
      : '我会先把目标和判断依据说清楚，再比较可行的处理路径。\n不同方向各有适用条件，我会选择更符合当前限制的一步先验证。'
    const verified = /本轮可核验的原文片段|本轮已核验的口述事实/u.test(tail)
    // Use both true CV clauses so this fixture also reaches the existing
    // 20-character AI-draft exclusion threshold (short drafts are not samples).
    const sources = [...tail.matchAll(/^(S\d+) \[[^\]]+\] (.+)$/gmu)].filter((item) => /负责产品需求拆解与验证|整理用户反馈/u.test(item[2])).slice(0, 2).map((item) => item[1])
    const question = tail.match(/【面试官当前(?:问题|表达)】\n([^\n]+)/u)?.[1]
    const content = verified
      ? `${(sources.length ? sources : ['S1']).map((id) => `<<<F:${id}>>>`).join('\n')}\n<<<SPARKCUE_SUPPORT_V1>>>\n${JSON.stringify({ intent: { act: 'question', focus: '回应当前面试内容', questionQuote: question ?? '你' } })}`
      : prose + (outline ? '' : '\n<<<SPARKCUE_SUPPORT_V1>>>\n{"citations":[],"supplements":[]}')
    for (let offset = 0; offset < content.length && !response.destroyed; offset += 8) {
      response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: content.slice(offset, offset + 8) } }] })}\n\n`)
      await pause(10)
    }
    if (!response.destroyed) response.end('data: [DONE]\n\n')
  })().catch(() => response.destroy()) })
})
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  await mkdir(artifacts, { recursive: true })
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { activeProviderId: 'mock', asr: { mode: 'demo' } }, providers: [{ id: 'fixture-speech', name: '本地协议模型', kind: 'openai-compatible', endpoint: `http://127.0.0.1:${port}/chat/completions`, model: 'local-style-fixture', enabled: true, temperature: .25, maxOutputTokens: 900 }],
    documents: [
      { id: 'cv-style', rootId: 'cv-style', version: 1, shortId: 'CV-STYLE', name: '本人表达简历.md', type: 'resume', createdAt: 1, content: '个人信息\n姓名：测试人\n项目经历\n负责产品需求拆解与验证，并整理用户反馈。' },
      { id: 'jd-style', rootId: 'jd-style', version: 1, shortId: 'JD-STYLE', name: '本人表达岗位.md', type: 'job-description', createdAt: 1, content: '公司名称：测试公司\n岗位名称：产品经理\n负责产品规划。', metadata: { jobDescription: { companyName: '测试公司', jobTitle: '产品经理' } } }
    ], sessions: [], importFeedback: [] }))
  application = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root,
    env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 45000 })
  const page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor()
  // Synthetic credential is confined to the disposable local HTTP fixture.
  await page.evaluate(() => window.interviewApi.secrets.set('fixture-speech', 'local-fixture-key-not-a-cloud-secret'))
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: 'AI 回答', exact: true }).click()
  await page.getByRole('button', { name: '启用自然口语方案', exact: true }).click()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.prompts.load()).currentSchemeId === 'scheme-sparkcue-natural-0.5.8'), { message: 'Natural-scheme activation did not converge to the selected system scheme' })
  assert((await page.evaluate(() => window.interviewApi.prompts.load())).currentSchemeId === 'scheme-sparkcue-natural-0.5.8', 'Fast display-mode switch overwrote the newly activated scheme')
  await page.locator('.sidebar nav button').filter({ hasText: '个人中心' }).click()
  await page.getByRole('tab', { name: '表达偏好与学习' }).click()
  await page.getByLabel('本人表达工作台').waitFor()
  assert(!await page.getByLabel('自动学习本人表达').isChecked(), 'Learning default is not opt-in')
  for (const text of texts.slice(0, 3)) {
    await page.getByLabel('本人表达样本', { exact: true }).fill(text)
    await page.getByLabel('确认样本是本人表达').check()
    await page.getByRole('button', { name: '保存样本并本地学习', exact: true }).click()
    await waitForCondition(() => page.getByLabel('本人表达样本', { exact: true }).inputValue().then((value) => !value))
  }
  const first = await page.evaluate(() => window.interviewApi.speechStyle.load())
  assert(first.versions.length === 1 && first.samples.length === 3, 'Natural expression threshold or persistence failed')
  await page.getByLabel('个人表达使用模式').selectOption('personal')
  await page.getByLabel('自动学习本人表达').check()
  await page.getByLabel('个人表达默认来源').selectOption('natural')
  for (const size of [[1366, 768], [1920, 1080]]) {
    await application.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), size)
    await page.waitForTimeout(200)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Style settings horizontal overflow')
    assert(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 2), 'Style settings added root scrolling')
    assert(await page.locator('.workspace').evaluate((element) => element.scrollHeight <= element.clientHeight + 2), 'AI workspace root requires scrolling')
    await page.screenshot({ path: path.join(artifacts, `style-settings-${size.join('x')}.png`) })
  }
  report.checks.push('real UI saves three authored samples, learns locally, persists opt-in preferences and fits both viewports')
  await page.getByLabel('本人表达样本', { exact: true }).fill(texts[3])
  await page.getByLabel('确认样本是本人表达').check()
  await page.getByRole('button', { name: '保存样本并本地学习', exact: true }).click()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.speechStyle.load()).versions.length === 2))
  await page.getByRole('tab', { name: /风格版本/ }).click()
  await page.locator('.speech-style-versions article').filter({ hasText: 'V1 ·' }).getByRole('button', { name: '使用此版本' }).click()
  await waitForCondition(() => page.evaluate(async (id) => (await window.interviewApi.speechStyle.load()).activeVersionId === id, first.versions[0].id))
  const rolled = await page.evaluate(() => window.interviewApi.speechStyle.load())
  assert(JSON.stringify(rolled.versions[0]) === JSON.stringify(first.versions[0]), 'Immutable version changed during rollback')
  report.checks.push('immutable expression versions can be inspected and rolled back')
  await page.getByRole('button', { name: '实时面试', exact: true }).click()
  await page.getByLabel('主简历编号').fill('CV-STYLE')
  await page.getByLabel('JD 编号').fill('JD-STYLE')
  await page.getByRole('button', { name: '识别并校验资料', exact: true }).click()
  await page.getByText('资料已准备就绪', { exact: true }).waitFor()
  await page.getByRole('button', { name: '回答模型', exact: true }).click()
  await page.getByRole('button', { name: '面试回答模型厂商', exact: true }).click()
  await page.getByRole('option', { name: '本地协议模型', exact: true }).click()
  await page.getByRole('dialog', { name: '选择面试回答模型' }).getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '开始面试', exact: true }).click()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some((answer) => answer.promptTrace?.styleVersionId)), { timeoutMs: 20000 })
  await page.getByRole('button', { name: /暂停转写/ }).click()
  const beforeHot = (await page.evaluate(() => window.interviewApi.state.load())).sessions[0].answers
  const displayedBeforeHot = await page.locator('.final-answer .answer-text').textContent()
  assert(displayedBeforeHot?.includes('负责产品需求拆解与验证'), 'Source-verified fixture answer was not displayed before hot switch')
  await page.getByLabel('表达具体程度').fill('9')
  await page.locator('.grounding-live-feedback.ready').waitFor()
  assert((await page.locator('.final-answer .answer-text').textContent()) === displayedBeforeHot, 'Setting change changed or discarded the current answer')
  assert((await page.evaluate(() => window.interviewApi.state.load())).sessions[0].answers.length === beforeHot.length, 'Setting change implicitly generated another answer')
  await page.getByRole('button', { name: '按新设置重写', exact: true }).click()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.state.load()).sessions[0]?.answers.some((answer) => answer.groundingLevel === 9)), { timeoutMs: 10000 })
  const state = await page.evaluate(() => window.interviewApi.state.load())
  const answer = state.sessions[0].answers.findLast((answer) => answer.groundingLevel === 9)
  assert(answer.promptTrace.styleVersionId === first.versions[0].id, 'Selected personal version not in live trace')
  assert(answer.promptTrace.modules.some((module) => module.id === 'runtime-speaking-style' && module.included), 'Personal style missing from actual request')
  assert(captured.some((body) => JSON.stringify(body.messages).includes('平均每句')), 'Provider never received expression preferences')
  assert(state.sessions[0].styleExcludedAiDrafts?.length, 'AI output was not excluded from authored learning')
  await page.screenshot({ path: path.join(artifacts, 'style-live.png') })
  report.checks.push('local HTTP/SSE live request uses selected version, preserves displayed draft across hot switch and records AI exclusions')
  await page.getByRole('button', { name: /结束面试/ }).click()
  await page.getByText('历史面试', { exact: true }).waitFor()
  assert((await page.evaluate(() => window.interviewApi.speechStyle.load())).samples.length === 4, 'Demo speech contaminated authored samples')
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: 'AI 回答', exact: true }).click()
  await page.locator('.sidebar nav button').filter({ hasText: '个人中心' }).click()
  await page.getByRole('tab', { name: '表达偏好与学习' }).click()
  await page.getByRole('tab', { name: /样本（/ }).click()
  for (const sample of rolled.samples) await page.getByLabel(`纳入样本 ${sample.id}`, { exact: true }).uncheck()
  await waitForCondition(() => page.evaluate(async () => !(await window.interviewApi.speechStyle.load()).activeVersionId))
  await page.getByRole('tab', { name: '学习设置', exact: true }).click()
  await page.getByRole('button', { name: '清空个人表达', exact: true }).click()
  await page.getByRole('dialog', { name: '清空个人表达确认' }).waitFor()
  await page.getByRole('button', { name: '确认清空个人表达', exact: true }).click()
  await waitForCondition(() => page.evaluate(async () => (await window.interviewApi.speechStyle.load()).samples.length === 0))
  const cleared = await page.evaluate(() => window.interviewApi.speechStyle.load())
  const preserved = await page.evaluate(() => window.interviewApi.state.load())
  assert(!cleared.autoLearn && cleared.versions.length === 0, 'Clearing left learning data active')
  assert(preserved.documents.length === state.documents.length && preserved.sessions.length === state.sessions.length && await page.evaluate(() => window.interviewApi.secrets.has('fixture-speech')), 'Style clearing deleted unrelated data')
  report.checks.push('excluding samples triggers general-style fallback; explicit clear preserves documents, review and credentials')
  report.passed = true
} catch (error) { report.error = String(error); process.exitCode = 1; if (application) await (await application.firstWindow()).screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {}) }
finally { if (application) await application.close().catch(() => {}); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await mkdir(artifacts, { recursive: true }); await writeFile(path.join(artifacts, 'style-ui.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2)) }
