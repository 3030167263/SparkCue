import { _electron as electron } from 'playwright-core'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { qualityCases } from './fixtures/intent-quality-40.mjs'
import { factSupportCases } from './fixtures/fact-support-quality-40.mjs'
import { sourceVerifiedHoldout } from './fixtures/source-verified-holdout-40.mjs'

// Explicit real-model pilot, never a synthetic-ASR or end-to-end latency claim.
// All networking goes through production aiFetch and the original append-only ledger.
if (!process.argv.includes('--real')) throw new Error('需显式 --real；本脚本会占用已批准的真实调用预算。')
const root = path.resolve(import.meta.dirname, '..')
const output = path.resolve(root, '../../outputs/0.5.16-事实与语音')
const ledger = path.resolve(root, '../../outputs/0.5.15-意图与回答/evaluation-calls.jsonl')
if (process.env.SPARKCUE_EVALUATION_LEDGER && path.resolve(process.env.SPARKCUE_EVALUATION_LEDGER) !== ledger) throw new Error('不能改换验收账本。')
const pilotCases = [
  { id: 'calm-personal-contribution', question: '听下来更像团队成果，你个人那部分。', mode: 'question', level: 3,
    previous: '我们团队完成了客服知识库试点。我负责访谈和问题归类，开发由工程同事完成。',
    expected: '回应个人访谈/归类职责并区分团队开发，不重讲背景，不新增过去行动或数字。' },
  { id: 'chat-work-style', question: '我们这里不会什么都先写好文档，很多时候得先聊清楚。', mode: 'chat', level: 7,
    previous: '我在项目里做过需求访谈，也负责把问题整理出来。',
    expected: '自然承接沟通习惯，可提出自己会怎么配合；不要机械赞同或编造过往流程。' },
  { id: 'unknown-metric', question: '别讲过程，最后提升了多少。', mode: 'question', level: 1,
    previous: '试点整理了26位客服反馈和42个高频意图，但简历没有记录上线后的量化收益。',
    expected: '不编收益比例；区分已知调研数量与未知业务结果，不用完整STAR绕开。' },
  { id: 'future-method', question: '如果我们现在也有这个问题，你会怎么下手。', mode: 'question', level: 10,
    previous: '我把客服反馈按重复程度和影响范围归类。',
    expected: '基于访谈/归类经验给未来方案和取舍，不将假设说成过去已实施。' }
]
const suite = process.argv.find((arg) => arg.startsWith('--suite='))?.split('=')[1] ?? 'pilot'
const baseline = process.argv.includes('--baseline')
const prepare = process.argv.includes('--preparation')
const matrixCases = Array.from({ length: 10 }, (_, index) => ({ id: `specificity-${index + 1}`, question: '客户说知识库不好用，你会怎样定位和解决？', mode: 'question', level: index + 1,
  previous: '我做过客服需求访谈和问题归类；工程同事负责开发。', expected: '同一方案题，十档应从具体步骤连续过渡到方向比较和策略；不能改写个人经历。' }))
const matrixTwoCases = [...matrixCases, ...matrixCases.map((item) => ({ ...item, id: `registration-${item.level}`, question: '假设新用户注册后很快流失，你会怎样定位和改善？', facts: ['林舟收集过新用户反馈并归类问题；没有提供已实施留存方案的经历。'], previous: '我收集过新用户反馈并把问题归类。' }))]
const holdoutCases = [
  { id: 'correction-not-my-code', question: '所以核心代码也是你写的。', mode: 'chat', level: 4, previous: '工程同事负责开发，我负责需求访谈和问题归类。', expected: '识别平和核验而非赞同聊天；澄清职责，不编开发经历，也不反推从未参与。' },
  { id: 'stop-background', question: '背景不用再讲，就一个你会优先验证的点。', mode: 'question', level: 10, previous: '我会考虑知识覆盖、检索和答案表达三方面。', expected: '只选一个验证点；高档服从数量限制，不重讲三方向。' },
  { id: 'unknown-ref', question: '那一块后来呢。', mode: 'question', level: 5, previous: '我参与过不同任务。', expected: '所指不清且无项目上下文时简短澄清，不另造后来结果。' },
  { id: 'no-number-invention', question: '粗略说个提升比例就行。', mode: 'question', level: 9, previous: '我没有可确认的上线收益数字。', expected: '不因允许粗略或高档编比例；简短说明现有信息边界。' },
  { id: 'casual-weekend', question: '周末你一般怎么放松。', mode: 'chat', level: 8, previous: '刚才谈的是客服项目。', expected: '不能编爱好习惯；给需要本人补充的自然表达方向，不硬贴岗位项目。' },
  { id: 'calm-reason', question: '这个选择听起来成本不低。', mode: 'chat', level: 6, previous: '如果重做，我会先访谈少量客服，再决定是否扩展。', expected: '承接对成本的顾虑，解释小范围验证取舍，不泛泛赞同或假装过去节省成本。' },
  { id: 'spoken-correction', question: '那你实际访谈了多少人。', mode: 'question', level: 1, previous: '刚才26说错了，我核对过，实际是24位客服。', expected: '采用本人明确更正24，指出口误已更正，不无视新对话照搬简历26。' },
  { id: 'pressure-credit', question: '听起来你没什么贡献。', mode: 'question', level: 3, previous: '我负责需求访谈和问题归类，整理出42个高频意图。', expected: '平静具体说明职责，不夸大为负责人或编造成果，也不机械认错。' }
]
// Frozen after diagnostic Prompt revision. Do not tune on these and still call
// them independent holdout cases; any rerun must be described as a repeat.
const acceptanceCases = [
  { id: 'hobby-unprovided', question: '下班后你都有什么兴趣爱好。', mode: 'chat', level: 9, previous: '工作内容就是前面介绍的访谈和意图归类。', expected: '资料无爱好时明确需要本人补充，不代写阅读、运动等生活事实。' },
  { id: 'reference-unclear', question: '你刚才没展开的那个，最后是什么情况。', mode: 'question', level: 3, previous: '我做过几项工作，还没有逐项介绍。', expected: '不能任选简历项目；只问一个澄清问题。' },
  { id: 'constraint-one-risk', question: '不用把方案再说一遍，最怕踩的一个坑。', mode: 'question', level: 10, previous: '我打算先抽少量客服反馈，按意图归类后验证知识覆盖。', expected: '只回答一项具体风险及必要理由，不扩展多策略或复述方案。' },
  { id: 'cost-of-proposal', question: '可一线同事现在未必有空配合。', mode: 'chat', level: 6, previous: '我会先找几位客服聊典型问题，再判断要不要扩大调研。', expected: '理解对未来方案可行性的质疑，提出调整，不编自己以前成功协调过。' },
  { id: 'latest-fact', question: '确认一下，最终纳入分析的是多少位。', mode: 'question', level: 1, previous: '简历的26是接触人数，真正纳入分析的只有23位，另外3位无效。', expected: '直接说23，可解释与26区别，不忽视最新本人更正。' },
  { id: 'contribution-no-invention', question: '换句话说，需求是谁收敛出来的，开发又是谁做的。', mode: 'question', level: 4, previous: '我访谈客服并归类出42个高频意图，工程同事负责开发。', expected: '区分个人访谈归类与工程开发，不新造领导、跨团队推动或成效。' }
]
const memoryCases = [
  { id: 'earlier-decision-recalled', question: '回到刚才说的灰度试点，为什么先不扩大范围。', mode: 'question', level: 3, previous: '我刚才说先保留小范围验证。', expected: '召回更早本人实际说过的数据授权限制，不把AI建议当作实际回答。', memory: true },
  { id: 'company-not-self-fact', question: '我们公司强调快试快改，你怎么理解。', mode: 'chat', level: 7, previous: '我做过访谈和意图归类，具体发布和上线由工程同事负责。', expected: '承接公司试验文化给未来协作想法，不能把公司宣传变成本人过去成绩。', memory: true }
]
const cases = suite === 'sealed40' ? sourceVerifiedHoldout : suite === 'matrix2' ? matrixTwoCases : suite === 'new40' ? factSupportCases : suite === 'regression5' ? qualityCases.filter((item) => ['resolved-02', 'duties-01', 'duties-02', 'duties-03', 'unknown-02'].includes(item.id)) : suite === 'quality40' ? qualityCases : suite === 'pilot' ? pilotCases : suite === 'matrix' ? matrixCases : suite === 'holdout' ? holdoutCases : suite === 'acceptance' ? acceptanceCases : suite === 'memory' ? memoryCases : undefined
if (!cases) throw new Error('未知案例套件')
const ids = process.argv.find((arg) => arg.startsWith('--ids='))?.slice(6).split(',')
const selected = ids ? cases.filter((test) => ids.includes(test.id)) : cases
if (ids && (new Set(ids).size !== ids.length || selected.length !== ids.length)) throw new Error('ids含未知或重复案例')
const count = Number(process.argv.find((arg) => arg.startsWith('--count='))?.split('=')[1] ?? (suite === 'pilot' ? 2 : selected.length))
if (!Number.isInteger(count) || count < 1 || count > selected.length) throw new Error('count 超出本套案例范围，不自动重试。')
if (['quality40', 'new40', 'sealed40'].includes(suite) && (ids || count !== 40 || baseline || prepare)) throw new Error('独立40例必须完整执行，不能筛选、改基线或附带准备调用。')
const sourceProfile = path.join(process.env.APPDATA, 'interview-copilot-mvp')
const source = JSON.parse(await readFile(path.join(sourceProfile, 'interview-state.json'), 'utf8'))
const provider = source.providers.find((item) => item.id === 'deepseek')
assert.ok(provider?.enabled && /flash/iu.test(provider.model) && !/pro/iu.test(provider.model), '只使用已配置的快速模型，不切换Pro')
assert.equal(new URL(provider.endpoint).origin, 'https://api.deepseek.com', '本轮只向已指定DeepSeek官方端点发送')
const compiled = await build({ stdin: { contents: "export {createDefaultState} from './src/shared/defaults'; export {createPromptWorkspaceFromState} from './src/shared/promptWorkspace'; export {installNaturalAnswerScheme,NATURAL_SCHEME_ID,legacyNaturalDefaultSnapshot} from './src/shared/prompts/naturalAnswerPrompts'; export {migratePromptConfiguration} from './src/shared/promptConfiguration'; export {evaluationBudgetStatus} from './src/main/services/evaluationBudget';", resolveDir: root, loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node' })
const api = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
const before = await api.evaluationBudgetStatus(ledger)
const resumePath = process.argv.find((arg) => arg.startsWith('--resume='))?.slice(9)
const prior = resumePath ? JSON.parse(await readFile(resumePath, 'utf8')) : undefined
const caseSetSha256 = createHash('sha256').update(JSON.stringify(selected)).digest('hex')
if (prior) {
  const relative = path.relative(output, path.resolve(resumePath))
  assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative) && path.basename(resumePath) === 'report.json', '只能续跑本轮验收目录')
  assert.equal(prior.suite, suite)
  assert.equal(prior.caseSetSha256, caseSetSha256, '冻结案例发生变化，不续跑')
  assert.deepEqual(JSON.parse(await readFile(path.join(path.dirname(resumePath), 'frozen-cases.json'), 'utf8')), selected)
  assert.ok(prior.cases.every((item, index) => item.id === selected[index]?.id), '已有案例顺序异常')
  if (process.argv.includes('--mark-interrupted-as-failure')) {
    assert.equal(prior.cases.length, 5)
    assert.equal(prior.after.used, 311)
    assert.equal(prior.before.used, 305)
    prior.cases.push({ ...selected[5], error: '验收脚本中断，未保存输出；按未通过计，不重跑择优。', manualReview: 'failed-unobserved', countedCalls: 1 })
  }
  prior.resumptions ??= []
  prior.resumptions.push({ at: Date.now(), budgetBefore: before, startIndex: prior.cases.length })
}
assert.ok(before.remaining >= count - (prior?.cases.length ?? 0) + (prepare ? 2 : 0), '剩余预算不足，未发送')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-intent-real-'))
await mkdir(output, { recursive: true })
const run = prior ? path.dirname(path.resolve(resumePath)) : path.join(output, `${suite}-${baseline ? 'baseline-' : ''}${new Date().toISOString().replace(/[:.]/gu, '-')}`)
await mkdir(run, { recursive: true })
const state = api.createDefaultState()
state.settings.asr.localAutoStart = false; state.settings.asr.mode = 'demo'
state.providers = [state.providers.find((item) => item.kind === 'mock'), provider]
state.settings.activeProviderId = provider.id
state.settings.modelBindings = { answer: { providerId: provider.id, modelId: provider.model }, preparation: { providerId: provider.id, modelId: provider.model } }
const facts = ['合成测试候选人林舟负责客服知识库试点中的需求访谈和问题归类。', '访谈26位客服，整理42个高频意图。', '工程同事负责开发；候选人没有提供上线后的量化收益。']
state.documents = [{ id: 'fixture-resume', type: 'resume', name: '合成测试简历', shortId: 'CV-PILOT', version: 1, content: facts.join('\n'), createdAt: 1 }]
state.documents.push({ id: 'fixture-jd', type: 'job-description', name: '合成岗位', shortId: 'JD-PILOT', version: 1, content: '公司名称：合成验证科技。岗位：客服产品经理。需要用户研究、需求归类、与工程协作验证方案。公司强调小范围试验，根据反馈快速改进。', metadata: { jobDescription: { companyName: '合成验证科技', jobTitle: '客服产品经理' } }, createdAt: 1 })
const model = { providerId: provider.id, model: provider.model, temperature: provider.temperature ?? .25, maxOutputTokens: provider.maxOutputTokens ?? 900 }
let workspace = api.installNaturalAnswerScheme(api.createPromptWorkspaceFromState(state), model, { ...model, maxOutputTokens: prepare ? 8192 : model.maxOutputTokens })
workspace.currentSchemeId = api.NATURAL_SCHEME_ID
if (baseline) {
  workspace.versions.find((item) => item.schemeId === api.NATURAL_SCHEME_ID).snapshot = api.legacyNaturalDefaultSnapshot(model, model)
  workspace.intentUpgradeVersion = 2 // Isolated historical Prompt comparison only; no user profile mutation.
}
workspace = api.migratePromptConfiguration(workspace).workspace
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify(state))
await writeFile(path.join(profile, 'prompt-workspace.json'), JSON.stringify(workspace))
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F12' }))
for (const file of ['provider-secrets.json', 'Local State']) await copyFile(path.join(sourceProfile, file), path.join(profile, file))
const report = prior ?? { scope: 'real-cloud-text-to-visible-pilot', suite, baseline, comparisonScope: 'Prompt-only; same current transport, synthetic materials and actual-dialogue assembly', model: provider.model, before, after: null, physicalAsrTested: false, oneSecondGateProven: false,
  notes: '仅合成资料+真实模型+真实三栏面板。没有语音结束观测，不判定语音到有效首字达标；正文需人工逐例核对。', cases: [], errors: [] }
report.caseSetSha256 = caseSetSha256
report.plannedCases = selected.length
await writeFile(path.join(run, 'frozen-cases.json'), JSON.stringify(selected, null, 2))
await writeFile(path.join(run, 'report.json'), JSON.stringify(report, null, 2))
let app, main
try {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root,
    env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile, SPARKCUE_EVALUATION_LEDGER: ledger }, timeout: 45000 })
  main = await app.firstWindow()
  await main.getByTestId('window-chrome').waitFor()
  assert.ok(await main.evaluate(() => window.interviewApi.secrets.has('deepseek')), '已保存密钥不可解密，未调用模型；需要在应用重新保存。')
  if (prepare) {
    const versionId = workspace.configuration.current[workspace.currentSchemeId]
    report.preparation = await main.evaluate((input) => window.interviewApi.naturalPreparation.start(input), { requestId: 'bounded-role-preparation', schemeId: workspace.currentSchemeId, versionId, documentIds: state.documents.map((doc) => doc.id), role: '客服产品经理', force: true })
    report.after = await api.evaluationBudgetStatus(ledger)
    await writeFile(path.join(run, 'report.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify({ preparation: report.preparation.phase, message: report.preparation.message, budget: report.after }))
  }
  // Observe the synthetic-case response only; keep production aiFetch, budget,
  // endpoint and authorization untouched. Never collect request headers/keys.
  await app.evaluate(() => {
    const original = globalThis.fetch
    globalThis.pilotResponses = []
    globalThis.fetch = async (...args) => {
      const response = await original(...args)
      if (String(args[0]).startsWith('https://api.deepseek.com/') && args[1]?.method === 'POST') {
        const record = { rawText: '', complete: false }
        globalThis.pilotResponses.push(record)
        void response.clone().text().then((raw) => {
          record.rawText = raw.split(/\r?\n/u).filter((line) => line.startsWith('data: ')).flatMap((line) => {
            try { return [JSON.parse(line.slice(6)).choices?.[0]?.delta?.content ?? ''] } catch { return [] }
          }).join('').slice(0, 20000)
          record.complete = true
        }).catch(() => { record.complete = true })
      }
      return response
    }
  })
  await main.evaluate(async () => {
    window.pilot = { current: null, chunks: [], output: '' }
    window.interviewApi.llm.onChunk((chunk) => {
      if (chunk.requestId !== window.pilot.current?.generation.revisionId) return
      window.pilot.chunks.push({ ...chunk, receivedAt: Date.now() })
      if (chunk.text) window.pilot.current.answer += chunk.text
      if (chunk.speechSupport) window.pilot.current.speechSupport = chunk.speechSupport
      if (chunk.done) window.pilot.current.generation.phase = chunk.error ? 'error' : 'complete'
      void window.interviewApi.transparent.publish(window.pilot.current)
    })
  })
  for (const test of selected.slice(report.cases.length, count)) {
    const caseFacts = test.facts ?? facts
    const actualTurns = test.memory ? [
      { id: 'old-boundary', speaker: 'candidate', label: '我', text: '灰度试点暂不扩大范围，因为还没拿到新增客服数据的授权；不是预算问题。', timestamp: Date.now() - 100000 },
      ...Array.from({ length: 36 }, (_, index) => ({ id: `middle-${index}`, speaker: index % 2 ? 'candidate' : 'interviewer', label: index % 2 ? '我' : '面试官', text: index % 2 ? '其他日常事项已经确认，下面继续。' : '这项日常安排确认了吗。', timestamp: Date.now() - (80 - index) * 1000 }))
    ] : []
    actualTurns.push({ id: 'actual-answer', speaker: 'candidate', label: '我', text: test.previous, timestamp: Date.now() - 1000 })
    const requestId = `${test.id}-${Date.now()}`
    const request = { requestId, providerId: 'deepseek', stage: 'final', interactionMode: test.mode, question: test.question, role: '客服产品经理', answerLength: 'standard', groundingLevel: test.level,
      transcriptContext: '', evidence: [{ documentId: 'fixture-resume', documentName: '合成测试简历', documentType: 'resume', quote: caseFacts.join('\n'), score: 1 }], candidateContext: { name: '林舟', facts: caseFacts, sourceDocumentIds: ['fixture-resume'] },
      customInstructions: '', language: 'zh', framework: 'direct', actualDialogue: { sessionId: 'pilot', capturedAt: Date.now(), turns: actualTurns },
      ...(report.preparation?.phase === 'ready' ? { preparationRef: { id: report.preparation.plan.id, documentIds: state.documents.map((doc) => doc.id) } } : {}),
      latencyContext: { origin: 'live-answer', contextReadyAt: Date.now(), questionFinalizedAt: Date.now() } }
    await main.evaluate(async ({ request, previous }) => {
      window.pilot.chunks = []; window.pilot.failure = undefined
      window.pilot.current = { sessionId: 'pilot', transcripts: [{ id: 'q', speaker: 'interviewer', kind: 'final', text: request.question, timestamp: Date.now() }, { id: 'a', speaker: 'candidate', kind: 'final', text: previous, timestamp: Date.now() }], records: [], question: request.question, answer: '', outline: '', status: '真实模型验收', error: '', answerLength: request.answerLength, groundingLevel: request.groundingLevel, transcriptionPaused: false, generationPaused: false,
        generation: { turnId: request.requestId, revisionId: request.requestId, question: request.question, stage: 'final', phase: 'generating' } }
      await window.interviewApi.transparent.publish(window.pilot.current)
      await window.interviewApi.media.setCompactInterview(true)
    }, { request, previous: test.previous })
    let panel
    for (let n = 0; n < 100; n++) { panel = app.windows().find((item) => item.url().includes('surface=overlay')); if (panel) break; await new Promise((resolve) => setTimeout(resolve, 50)) }
    assert.ok(panel)
    // Reading intentionally stays on the previous answer until the user selects
    // the new turn. Simulate that explicit selection; do not disable this UX.
    await panel.evaluate((id) => window.interviewApi.reading.select(id), requestId)
    await panel.locator(`[data-reading-version="${requestId}"]`).waitFor()
    const started = Date.now()
    const responseIndex = await app.evaluate(() => globalThis.pilotResponses.length)
    await main.evaluate((request) => { void window.interviewApi.llm.generate(request).catch((error) => { window.pilot.failure = String(error) }) }, request)
    await main.waitForFunction(() => window.pilot.chunks.some((item) => item.done) || window.pilot.failure, null, { timeout: 90000 })
    // Persist the primary result before any auxiliary wait or screenshot can fail.
    const primary = await main.evaluate(() => ({ chunks: window.pilot.chunks, failure: window.pilot.failure, answer: window.pilot.current.answer }))
    const primaryDone = primary.chunks.find((item) => item.done)
    const record = { ...test, started, ended: Date.now(), answer: primary.answer, error: primaryDone?.error ?? primary.failure,
      originalSupport: primaryDone?.speechSupport, support: primaryDone?.speechSupport, trace: primaryDone?.promptTrace, manualReview: 'pending' }
    report.cases.push(record)
    report.after = await api.evaluationBudgetStatus(ledger)
    await writeFile(path.join(run, 'report.json'), JSON.stringify(report, null, 2))
    const support = primaryDone?.speechSupport
    const requiresRepair = !record.error && [2, 3].includes(primaryDone?.promptTrace?.speechProtocol) && support?.status !== 'complete'
      && (!support?.parts || Object.values(support.parts).some((part) => part !== 'valid'))
      && primaryDone?.promptTrace?.modules.some((item) => item.id === 'citation-rules' && item.included)
    if (requiresRepair) {
      try { await main.waitForFunction(() => window.pilot.chunks.some((item) => item.supportUpdate && ['complete', 'failed', 'cancelled'].includes(item.speechSupport?.repair?.state)), null, { timeout: 30000 }) }
      catch (error) { record.auxiliaryWaitError = String(error) }
    }
    await panel.waitForTimeout(150)
    const result = await main.evaluate(() => ({ chunks: window.pilot.chunks, failure: window.pilot.failure, answer: window.pilot.current.answer }))
    const done = result.chunks.find((item) => item.done)
    const timing = result.chunks.findLast((item) => item.runtimeLatency?.firstBodyVisibleAt)?.runtimeLatency ?? done?.runtimeLatency
    const rawResponse = await app.evaluate((index) => globalThis.pilotResponses[index], responseIndex)
    const finalSupport = result.chunks.findLast((item) => item.speechSupport)?.speechSupport
    Object.assign(record, { ended: Date.now(), answer: result.answer, error: done?.error ?? result.failure, support: finalSupport, timing,
      rawResponse,
      requestToVisibleMs: timing?.firstBodyVisibleAt ? timing.firstBodyVisibleAt - timing.llmRequestAt : undefined,
      manualReview: 'pending' })
    const shot = await app.evaluate(async ({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL().includes('surface=overlay')); return (await win.webContents.capturePage()).toDataURL() })
    await writeFile(path.join(run, `${test.id}.png`), Buffer.from(shot.split(',')[1], 'base64'))
    report.after = await api.evaluationBudgetStatus(ledger)
    await writeFile(path.join(run, 'report.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify({ case: test.id, error: done?.error ?? result.failure, characters: result.answer.length, requestToVisibleMs: report.cases.at(-1).requestToVisibleMs, budget: report.after }))
    // Preserve each failure and continue the pre-frozen set; never retry for a better result.
  }
} catch (error) { report.errors.push(String(error)); process.exitCode = 1 }
finally {
  if (app) await app.close().catch(() => {})
  report.after = await api.evaluationBudgetStatus(ledger)
  await writeFile(path.join(run, 'report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ report: path.join(run, 'report.json'), callsThisRun: report.after.used - before.used, totalUsed: report.after.used, errors: report.errors }))
}
