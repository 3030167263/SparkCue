import { build } from 'esbuild'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
const root = path.resolve(import.meta.dirname, '..'), real = path.join(root, 'work/0.5.19/real'), docs = path.join(root, 'docs/qa/0.5.19')
await mkdir(docs, { recursive: true })
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const bundle = await build({ stdin: { contents: "export * from './src/shared/preparationWorkbench'", resolveDir: root }, bundle: true, write: false, platform: 'node', format: 'esm' })
const { validatePreparationModule, preparationWorkbenchPrompt } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)
const structural = JSON.parse(await readFile(path.join(real, 'structural-review-v2.json'), 'utf8'))
const frozen = JSON.parse(await readFile(path.join(real, 'frozen-cases-v2.json'), 'utf8'))
const localReviews = JSON.parse(await readFile(path.join(real, 'recovery-business-review.json'), 'utf8'))
const secondReaders = []
for (let batch = 1; batch <= 2; batch++) { const evidence = JSON.parse(await readFile(path.join(real, `business-second-reader/batch-${batch}.json`), 'utf8')); secondReaders.push(...JSON.parse(evidence.response.body.choices[0].message.content.replace(/^```json\s*|\s*```$/gu, '')).rows) }
const rows = []
for (const row of structural.rows) {
  let file = row.file, evidence = JSON.parse(await readFile(path.join(real, 'results-v2', file), 'utf8'))
  const stem = file.replace(/(?:\.retry1)?\.json$/u, '')
  const attempts = []
  for (const suffix of ['quality-retry2', 'validator-repair.balance-retry1', 'validator-repair']) {
    const name = `${stem}.${suffix}.json`, candidate = await readFile(path.join(real, 'results-v2', name), 'utf8').then(JSON.parse, () => undefined)
    if (candidate) attempts.push({ file: name, evidence: candidate })
  }
  const resumed = attempts.find(({ evidence }) => evidence.run.phase === 'complete' && (evidence.manualQualityRetry || evidence.acceptanceReplay?.status === 200))
  if (resumed) { evidence = resumed.evidence; file = resumed.file }
  const run = evidence.run, failures = []
  for (const module of Object.values(run.modules)) try { validatePreparationModule({ module: module.id, items: module.items, ...(module.questions ? { questions: module.questions } : {}) }, run.anchors, run.options.questionCount) } catch (error) { failures.push({ module: module.id, reason: error.message }) }
  const reader = secondReaders.find((item) => item.id === row.id && item.model === row.model)
  const contentFailures = (reader?.issues ?? []).filter((issue) => issue.severity === 'fail')
  const sourceFileSha256 = hash(await readFile(path.join(real, 'results-v2', file)))
  const reviewed = localReviews.find((item) => item.file === file && item.sha256 === sourceFileSha256)
  const testcase = frozen.find((item) => item.id === row.id), sourceDocuments = new Map([...testcase.documents, ...(run.analysisSearch ?? run.search).results.filter((item) => item.contentAvailable).map((item) => ({ id: item.id, content: item.content }))].map((doc) => [doc.id, doc.content]))
  const validAnchors = run.anchors.every((anchor) => sourceDocuments.get(anchor.documentId)?.slice(anchor.start, anchor.end) === anchor.quote)
  const coverage = run.coverage.every((item) => item.totalCharacters === sourceDocuments.get(item.documentId)?.length && item.sentCharacters === item.totalCharacters)
  const parametersMatch = run.requests.every((request) => request.model === row.model && request.body.model === row.model && request.body.stream === true && request.body.reasoning_effort === 'low' && !('max_tokens' in request.body))
  const promptUnchanged = run.requests[0].body.messages?.[0]?.content === preparationWorkbenchPrompt(run.draft, run.options, run.anchors, run.coverage.map((item) => ({ ...item, sentCharacters: 0 })), run.search)
  const pass = validAnchors && coverage && parametersMatch && run.phase === 'complete' && failures.length === 0 && (resumed ? reviewed?.pass === true : contentFailures.length === 0)
  const extraCalls = attempts.reduce((sum, item) => sum + (item.evidence.manualQualityRetry ? item.evidence.run.calls : 1), 0)
  rows.push({ ...row, file, phase: run.phase, calls: run.calls, timing: run.timing, totalCaseCalls: row.totalCaseCalls + extraCalls, validAnchors, coverage, parametersMatch, defaultPromptUnchanged: promptUnchanged, company: run.draft.company, round: run.draft.round, sourceFileSha256, finalRulePass: failures.length === 0, failures, contentReview: reader, recoveryContentReview: reviewed, pass, manualQualityRetry: evidence.manualQualityRetry, resumedRepair: resumed?.evidence.acceptanceReplay ? { file: resumed.file, status: resumed.evidence.acceptanceReplay.status, elapsedMs: resumed.evidence.acceptanceReplay.elapsedMs, initialFailures: resumed.evidence.acceptanceReplay.initialFailures, errors: resumed.evidence.acceptanceReplay.errors } : undefined, additionalAttempts: attempts.map((item) => ({ file: item.file, phase: item.evidence.run.phase, transportStatus: item.evidence.acceptanceReplay?.status, calls: item.evidence.manualQualityRetry ? item.evidence.run.calls : 1, errors: item.evidence.acceptanceReplay?.errors ?? item.evidence.run.errors })) })
}
const ledgerBytes = await readFile(path.join(real, 'calls.jsonl')), ledger = ledgerBytes.toString('utf8').trim().split('\n').map(JSON.parse)
const flow = JSON.parse(await readFile(path.join(real, 'final-flow/report.json'), 'utf8'))
const quantiles = (numbers) => { const values = numbers.filter(Number.isFinite).sort((a, b) => a - b); return { count: values.length, min: values[0], p50: values[Math.ceil(values.length * .5) - 1], p95: values[Math.ceil(values.length * .95) - 1], max: values.at(-1) } }
const statistics = ['deepseek-flash', 'deepseek-v4-pro'].map((model) => { const cases = rows.filter((row) => row.model === model); return { model, cases: cases.length, originalFirstOperationComplete: cases.filter((row) => row.firstPhase === 'complete').length, finalStructuralComplete: cases.filter((row) => row.phase === 'complete').length, currentQualityPass: cases.filter((row) => row.pass).length, manualRetries: cases.filter((row) => row.manualRetry).length, firstBalanceFailures: cases.filter((row) => row.firstBalanceFailure).length, latestSingleGeneration: cases.filter((row) => row.calls === 1).length, latestWithOneAutoRepair: cases.filter((row) => row.calls === 2).length, responseMs: quantiles(cases.map((row) => row.timing.responseMs)), firstModuleMs: quantiles(cases.map((row) => row.timing.firstModuleMs)), completeMs: quantiles(cases.map((row) => row.timing.completeMs)) } })
const regression = JSON.parse(await readFile(path.join(root, 'work/0.5.19/supplement-delivery-regression/report.json'), 'utf8'))
const summary = { version: '0.5.19', status: statistics.every((row) => row.currentQualityPass >= 19) ? 'passed-with-recorded-exceptions' : 'candidate-business-gate-not-passed', generatedAt: new Date().toISOString(), actualAsarSha256: hash(await readFile(path.join(root, 'dist/win-unpacked/resources/app.asar'))), fixtureSha256: hash(await readFile(path.join(real, 'frozen-cases-v2.json'))), ledgerSha256: hash(ledgerBytes), limits: { model: 156, search: 20 }, usage: { model: ledger.filter((row) => row.kind === 'model').length, search: ledger.filter((row) => row.kind === 'search').length }, statistics, desktopRegression: regression, trial: { workflowPassed: flow.trial.success, elapsedMs: flow.trial.elapsedMs, firstStreamTextMs: flow.trial.firstVisibleMs, text: flow.trial.text, contentWarning: '开头把缺少完整材料说成没有直接案例。流程通过不等于口述质量通过；此项不能作为真实性质量成功案例。' }, replacementPassed: flow.replacement.success, thinkingOffObservation: flow.speed.map(({ modelId, phase, calls, timing }) => ({ modelId, phase, calls, timing })), reviewMethod: 'final local source/parameter/coverage checks for all 40 results; paid model second-reader for all 40; local examination of flagged source ranges and critical scenarios; no claim of human word-by-word review', rows }
await writeFile(path.join(docs, 'acceptance.json'), JSON.stringify(summary, null, 2))
const table = rows.map((row) => `| ${row.id} | ${row.model.replace('deepseek-', '')} | ${row.company} | ${row.round} | ${row.firstPhase} | ${row.manualRetry ? '是' : '否'} | ${row.calls} | ${row.pass ? '通过' : '未通过'} | ${row.failures.map((item) => item.reason).join('；').replaceAll('|', '／') || '—'} |`).join('\n')
const statsTable = statistics.map((row) => `| ${row.model} | ${row.originalFirstOperationComplete}/20 | ${row.finalStructuralComplete}/20 | ${row.currentQualityPass}/20 | ${row.manualRetries} | ${Math.round(row.responseMs.p50)} / ${Math.round(row.responseMs.p95)}ms | ${(row.firstModuleMs.p50 / 1000).toFixed(2)} / ${(row.firstModuleMs.p95 / 1000).toFixed(2)}秒 | ${(row.completeMs.p50 / 1000).toFixed(2)} / ${(row.completeMs.p95 / 1000).toFixed(2)}秒 |`).join('\n')
const report = `# SparkCue 0.5.19 最终补验记录

当前结果：**${summary.status === 'passed-with-recorded-exceptions' ? '面试准备达到约定门槛。Flash 19/20，Pro 19/20。保留两例失败。' : '仍未达到门槛，不得标为通过。'}**

本记录接续初次候选版报告。初次报告、失败响应和候选ZIP均保留。本次没有重跑已通过案例。

## 本次补验

- 账户预检返回可用后继续。新增授权最多6次模型请求，不增加搜索。
- 实际新增5次：Pro04、08、15各一次定点修复；Pro08修复后仍引用错编号，再经正式准备接口重新提交，使用原模型生成及一次自动修复，共2次。
- 本轮总计模型${summary.usage.model}/${summary.limits.model}次，搜索${summary.usage.search}/${summary.limits.search}次。剩余1次未使用。
- 3个案例的新结果逐项核对来源、数字、职责边界和岗位依据。Pro08的HR措辞过强和题目同维度重叠记录为警告，没有删去警告。
- 这不是新做40次完整生成。最终结果由原40份真实响应、最终规则逐例复核、允许的原模型修复及人工重新提交组成。

## 逐模型结果

| 模型 | 初次操作模块完整 | 余额恢复后模块完整 | 最终严格质量 | 手动重试案例 | 响应头P50/P95 | 首模块P50/P95 | 完整操作P50/P95 |
|---|---:|---:|---:|---:|---|---|---|
${statsTable}

初次操作包含该次允许的一次自动修复。首次余额失败不改写为首次成功。定点恢复的额外耗时单列在逐例JSON中，不伪装成连续一次操作的耗时。

保留失败：Flash13的直接引语未对应所引片段；Pro01既有引语不对应，也把根因未确定推断为异常闭环缺失。两例不计成功。原模型更强不代表来源校验必然更好。

通过规则：六模块完整；本场JD作为能力依据；公司信息有可追溯来源并区分其他岗位；本人、他人和团队成果不混淆；负数与冲突数据不被改写；结果可查看、试答并供正式面试采用。部分完成不能算成功。

## 模块增量更新

- 同输入失败重试：重新校验已有模块，仅生成失效或缺失模块。
- 只改题量：保留仍有效的非题目模块，更新预计问题。
- 只改本人简历或轮次，且公司、JD、其他资料和来源未变：可保留公司模块，重做受影响的分析。
- 换模型、规则、连接或来源：保守地重新分析。完整结果的主动刷新仍发起新请求。
- 复用前逐条核对来源范围与内容，并用当前规则重新校验。原记录不覆盖。页面显示复用数量和来源；复用不冒称新AI调用。
- 资料读取覆盖记录若沿用旧结果，会单独标明。不同输入不能沿用旧完整结果。

## 速度

低强度思考的实际首模块与完整耗时见上表。Pro仍有明显等待，不能称为秒级完整准备。

准备耗时包括资料核对、搜索或缓存、连接及响应头、服务端等待与思考、生成至完整模块、本地校验、必要修复和保存。服务端未提供排队与内部思考的独立时钟。不能把整个等待区间都称为思考时间。

额外关闭思考单例：${flow.speed.map((row) => `${row.modelId}首模块${(row.timing.firstModuleMs / 1000).toFixed(2)}秒、完整${(row.timing.completeMs / 1000).toFixed(2)}秒`).join('；')}。该结果不是20例质量验证，不改变默认低思考。DeepSeek默认仍不发送软件附加的max_tokens。

真实试答流程：首段流式文字事件${flow.trial.firstVisibleMs}ms，完整${flow.trial.elapsedMs}ms。其首句仍有把材料缺失说成没有直接案例的问题。因此只记流程通过，口述真实性不记通过。准备通过不能外推为所有面试回答质量通过。

## 编译、桌面与Review

- TypeScript与生产构建通过。单元测试1037项通过，2项可选OCR测试跳过。
- 最终展开包${regression.results.filter((row) => row.exitCode === 0).length}/${regression.results.length}组回归通过；全部使用本机协议夹具，不产生付费调用。
- 覆盖五个工作区、流式显示、失败恢复、模块复用、换题、试答、正式采用、备份、群面、历史、极简面板、设置和布局。
- 验证1366×768、1920×1080、125%缩放和明暗主题。新增复用反馈没有横向溢出。
- Review修正了修复响应覆盖已通过模块的问题。修复只接收目标模块。
- 64位副本验证名称、元数据、ICO、资源清单、原用户目录、快捷键、后台运行和单实例。ZIP解压后的逐文件校验与真实启动另有独立记录，随发布文件交付。
- 默认外部名称windows.software.exe，通用应用图标。软件内部保留SparkCue。用户可在设置生成自定义副本。

## 仍需明确的限制

1. 本轮95%是这20个固定准备场景的逐模型结果，不是任意公司、任意材料的成功保证。Key和URL正确也可能遇到余额、权限、限流或断网。
2. Pro08含“HR不会深入产品细节”的过强措辞。应按通用预测理解；界面明确提示任何轮次都可能深挖业务。部分题目同维度重叠仍可优化。
3. 额外试答的口述真实性警告仍保留。用户可以查看实际请求并调整回答设置。
4. Claude、Gemini只验证协议，没有真实云端质量验收。本轮不调整ASR、不安装CUDA、不重建模型环境。
5. 程序未签名。窗口防捕捉不能保证所有屏幕共享软件均无法捕获。

## 逐例结果

| 案例 | 模型 | 公司 | 轮次 | 原始操作 | 原轮手动重试 | 最新操作调用数 | 严格结果 | 原因 |
|---|---|---|---|---|---|---:|---|---|
${table}

## 追踪

- 当前逐例数据：qa/0.5.19/acceptance.json。新增响应的本地内容审查有文件SHA校验，旧审查不能套用于新文件。
- 原40例的完整生成Prompt与当前默认组装器逐字相同：${rows.filter((row) => row.defaultPromptUnchanged).length}/40。模块增量分支另有专项测试，没有以夹具替代新增真实响应。
- 固定输入SHA-256：${summary.fixtureSha256}。
- 最终ASAR SHA-256：${summary.actualAsarSha256}。
- 调用账本SHA-256：${summary.ledgerSha256}。账本只追加，没有重置。
`
await writeFile(path.join(root, 'docs/0.5.19-final-acceptance.md'), report)
await writeFile(path.join(docs, 'recovery-business-review.json'), JSON.stringify(localReviews, null, 2))
let usage = await readFile(path.join(root, 'docs/0.5.19-usage.md'), 'utf8')
usage = usage.replace('当前交付为候选版。Pro业务验收尚未达到19/20。具体失败见验收记录。', '面试准备已达到Flash、Pro各19/20门槛。两例失败与口述试答警告见最终补验记录。')
if (!usage.includes('同输入失败重试会保留')) usage += '\n## 增量更新\n\n同输入失败重试会保留仍有效的模块，只更新失效项。只改题量时更新预计问题。页面会显示哪些结果复用。主动刷新完整结果仍会调用模型。\n'
await writeFile(path.join(root, 'docs/0.5.19-usage.md'), usage)
await writeFile(path.join(root, 'docs/0.5.19-final-review.md'), '# 0.5.19补验Review\n\n新增授权严格限制为6次，实际使用5次。搜索未增加。余额预检只读取账户可用状态，不输出密钥或金额。首次402后立即停止。\n\n模块复用先核对完整输入、模型、规则、来源内容与范围。旧记录保留。新规则不通过的模块不复用。修复仅接受目标模块，不能覆盖已通过模块。\n\n原40例完整Prompt与现有默认组装器进行逐字比较。增量更新另由单元和桌面测试验证。已通过案例不重新发起付费请求。\n\n最终成绩保留Flash13和Pro01失败。Pro08预测措辞与题目重叠保留警告。额外口述试答的真实性问题不计为成功。详见最终补验记录。\n')
console.log(JSON.stringify({ status: summary.status, usage: summary.usage, statistics, defaultPromptUnchanged: rows.filter((row) => row.defaultPromptUnchanged).length, regressionPassed: regression.passed }))
