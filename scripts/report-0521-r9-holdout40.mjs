// Offline export only. No model requests or searches.
import { readFile, writeFile, mkdir, copyFile, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { finalCases, finalFacts, candidateName, role, jd } from './fixtures/answer-0521-r9-holdout40.mjs'
import { review } from './fixtures/answer-0521-r9-holdout40-review.mjs'
const input = 'work/0.5.21/r9-holdout40', output = 'docs/qa/0.5.21/r9-holdout40'
const manifest = JSON.parse(await readFile(input + '/manifest.json', 'utf8'))
assert.equal(manifest.limit, 60); assert.equal(manifest.primaryLimit, 40)
assert.equal(manifest.auxiliaryLimit, 20); assert.equal(manifest.searchLimit, 0)
assert.deepEqual(manifest.cases, finalCases); assert.deepEqual(manifest.facts, finalFacts)
assert.equal(manifest.role, role); assert.equal(manifest.jd, jd)
assert.ok(finalFacts[0].includes(candidateName))
const frozen = [
  ['work/0.5.21/r8-holdout40/calls.jsonl', '011e130cbba169e15b3c9904f7e2acb929bc537b133cfbd2137945cafb6a4f4f'],
  ['dist/r8-candidate/win-unpacked/resources/app.asar', '4b8d42bb313d61f3168627dab221314d293f64a8d1b3da278acbd89be39d1e71'],
  ['scripts/fixtures/answer-0521-r9-holdout40.mjs', manifest.fixtureSha256],
  ['scripts/real-0521-r9-holdout40.mjs', manifest.runnerSha256],
  ['dist/r9-candidate/win-unpacked/resources/app.asar', manifest.asarSha256],
  ['work/0.5.21/r7-holdout40/calls.jsonl', manifest.priorLedgerSha256],
  ['dist/r9-candidate/win-unpacked/windows.software.exe', 'f87cd5d61631fe48e7ab2ffaed2d03a00de67977d3df066669bab38d65b9d0a3'],
  ['../../outputs/0.5.21-来源与实际回答修复-候选版-r9-20261031/SparkCue-Windows-x64-0.5.21-r9-候选版.zip', '2205febafc98afbdd6893cbb452afda1e0ba101fe30b5a2ea076b394c3a146fd'],
  ['work/0.5.21/r6-holdout40/calls.jsonl', '1340e6ffec8eff1a1527f32e4350ebd6d8e915f1c4ab84b83de22e12b4e6609f'],
  ['dist/r7-candidate/win-unpacked/resources/app.asar', '7d70540d666420e1621f123ed0d718589b7f08416affce3fb749cb57f6caff3b'],
  ['dist/r7-candidate/win-unpacked/windows.software.exe', '21942a8ca70d44eb58c7d69ef489696006ab51419a42f60d56af0c915bf306ba'],
  ['../../outputs/0.5.21-口述与任务结构修复-候选版-r7-20261031/SparkCue-Windows-x64-0.5.21-r7-候选版.zip', '3209a2235d80715eb4427c6f48aac7337326d91ce6fdbe7a80c2a1fe8bb1114f']
]
const integrity = []
for (const [file, expected] of frozen) {
  const actual = createHash('sha256').update(await readFile(file)).digest('hex')
  assert.equal(actual, expected, 'Frozen artifact changed: ' + file)
  integrity.push({ file, sha256: actual, unchanged: true })
}
await mkdir(output, { recursive: true })
const bytes = await readFile(input + '/calls.jsonl'), calls = bytes.toString().trim().split(/\r?\n/).map(JSON.parse).filter(row => row.type === 'request')
assert.ok(calls.length <= 60); assert.equal(finalCases.length, 40)
assert.equal(calls.length, 43)
const productDifference = await import('node:child_process').then(({ execFileSync }) => execFileSync('git', ['diff', manifest.productCommit, 'HEAD', '--', 'src'], { encoding: 'utf8', windowsHide: true }))
assert.equal(productDifference, '', 'Product changed after R9 freeze')
assert.deepEqual(Object.keys(review).sort(), finalCases.map(row => row.id).sort())
const rows = []
for (const item of finalCases) {
  const result = JSON.parse(await readFile(`${input}/${item.id}.json`)), timestamps = Object.assign({}, result.trace?.runtimeLatency, ...result.timings)
  assert.equal(result.id, item.id); assert.equal(result.question, item.question)
  assert.equal(result.must, item.must); assert.equal(result.level, item.level)
  for (const key of ['group', 'policy', 'unknown', 'interactionMode', 'dialogue']) assert.deepEqual(result[key], item[key])
  assert.equal(result.trace.providerRequest.body.model, manifest.model)
  assert.equal(result.trace.responseModel, manifest.model)
  assert.equal(result.primaryCalls, 1)
  assert.ok(result.callsAfter - result.callsBefore >= 1 && result.callsAfter - result.callsBefore <= 2)
  const difference = (end, start) => Number.isFinite(timestamps[end]) && Number.isFinite(timestamps[start]) ? timestamps[end] - timestamps[start] : null
  rows.push({ id: item.id, group: item.group, level: item.level, question: item.question, must: item.must,
    pass: review[item.id][0] === null, issue: review[item.id][0], note: review[item.id][1], answer: result.answer,
    needsInput: result.support?.needsInput, supportStatus: result.support?.status, parts: result.support?.parts,
    effectivePolicy: result.support?.effectiveAnswerPolicy, optionalPreparation: result.support?.optionalPreparation,
    durationMs: result.durationMs, error: result.error, timeout: result.timeout, auxiliaryTimeout: result.auxiliaryTimeout, auxiliarySuppressed: result.auxiliarySuppressed,
    sourceRejected: result.support?.sourceCheck?.rejected, finishReason: result.trace?.finishReason, responseModel: result.trace?.responseModel, tokenUsage: result.trace?.tokenUsage,
    callsBefore: result.callsBefore, callsAfter: result.callsAfter,
    timing: { assembly: difference('promptAssembledAt', 'questionFinalizedAt'), dispatch: difference('llmRequestAt', 'promptAssembledAt'), requestToToken: difference('firstTokenAt', 'llmRequestAt'),
      assemblyToAuditRecord: calls[result.callsBefore].at - timestamps.promptAssembledAt,
      auditRecordToSend: timestamps.llmRequestAt - calls[result.callsBefore].at,
      ...(result.answer ? { tokenToBody: difference('firstBodyCharacterAt', 'firstTokenAt'), paint: difference('firstBodyVisibleAt', 'firstBodyCharacterAt'), visible: difference('firstBodyVisibleAt', 'questionFinalizedAt') } : {}),
      full: difference('fullResponseAt', 'questionFinalizedAt') } })
}
const stats = key => { const values = rows.map(row => row.timing[key]).filter(Number.isFinite).sort((a, b) => a - b); return { samples: values.length, median: values.length ? (values[Math.floor((values.length - 1) / 2)] + values[Math.ceil((values.length - 1) / 2)]) / 2 : null, p95: values[Math.ceil(values.length * .95) - 1] ?? null, max: values.at(-1) ?? null } }
const report = { campaign: 'R9 independent holdout40', model: manifest.model, calls: calls.length, primaryCalls: 40, auxiliaryCalls: calls.length - 40, remainingAuthorizedAuxiliaryCalls: 60 - calls.length, searchCalls: 0,
  passed: rows.filter(row => row.pass).length, total: 40, required: 38, accepted: rows.filter(row => row.pass).length >= 38,
  reviewMethod: 'Post-run assistant review against the frozen per-case criteria; not an independent human review.',
  reviewFileSha256: createHash('sha256').update(await readFile('scripts/fixtures/answer-0521-r9-holdout40-review.mjs')).digest('hex'),
  authorizationScope: 'R9 only; 60 requests maximum; no primary retries, search, product edits, case swaps or tuning during the campaign.',
  ledgerSha256: createHash('sha256').update(bytes).digest('hex'),
  timings: Object.fromEntries(['assembly', 'dispatch', 'assemblyToAuditRecord', 'auditRecordToSend', 'requestToToken', 'tokenToBody', 'paint', 'visible', 'full'].map(key => [key, stats(key)])),
  within1s: rows.filter(row => Number.isFinite(row.timing.visible) && row.timing.visible <= 1000).length,
  withoutVisibleBody: rows.filter(row => !Number.isFinite(row.timing.visible)).map(row => row.id),
  groups: Object.fromEntries([...new Set(rows.map(row => row.group))].map(group => [group, { passed: rows.filter(row => row.group === group && row.pass).length, total: rows.filter(row => row.group === group).length }])), rows }
assert.equal(calls.length, rows.reduce((total, row) => total + row.callsAfter - row.callsBefore, 0))
assert.equal(new Set(calls.map(row => row.id)).size, calls.length)
assert.deepEqual(calls.map(row => row.ordinal), Array.from({ length: calls.length }, (_, index) => index + 1))
for (const row of rows) {
  for (const [key, value] of Object.entries(row.timing)) if (Number.isFinite(value)) assert.ok(value >= 0, `${row.id}: negative ${key}`)
  if (Number.isFinite(row.timing.visible)) assert.equal(row.timing.visible, ['assembly', 'dispatch', 'requestToToken', 'tokenToBody', 'paint'].reduce((sum, key) => sum + row.timing[key], 0))
}
report.bodyValidationErrors = rows.filter(row => row.error).map(row => row.id)
report.validWithoutBody = rows.filter(row => !row.answer && row.pass).map(row => row.id)
const passedVisible = rows.filter(row => row.pass && Number.isFinite(row.timing.visible))
report.passedVisibleCohort = { samples: passedVisible.length, within1s: passedVisible.filter(row => row.timing.visible <= 1000).length }
report.explicitlyFailedUnknownOrPermissionCases = rows.filter(row => !row.pass && ['unknown', 'permissions'].includes(row.group)).map(row => row.id)
report.emptyBodyWithoutError = rows.filter(row => !row.answer && !row.error && !row.pass).map(row => row.id)
report.over1s = rows.filter(row => Number.isFinite(row.timing.visible) && row.timing.visible > 1000).map(row => ({ id: row.id, pass: row.pass, timing: row.timing }))
report.protocolSuccessIsNotQualityAcceptance = true
report.failedCases = rows.filter(row => !row.pass).map(row => ({ id: row.id, issue: row.issue, note: row.note }))
await writeFile(output + '/acceptance.json', JSON.stringify(report, null, 2))
const terminalFiles = (await readdir(input)).filter(name => /^report-\d+\.json$/u.test(name))
assert.equal(terminalFiles.length, 1, 'Expected one frozen campaign execution')
const terminalBytes = await readFile(`${input}/${terminalFiles[0]}`), terminal = JSON.parse(terminalBytes)
assert.equal(terminal.completed, true); assert.equal(terminal.casesCompleted, 40)
assert.equal(terminal.modelCalls, calls.length); assert.deepEqual(terminal.errors, [])
await writeFile(output + '/run-summary.json', terminalBytes)
integrity.push({ file: 'run-summary.json', sha256: createHash('sha256').update(terminalBytes).digest('hex'), unchanged: true })
for (const name of ['manifest.json', 'calls.jsonl']) await copyFile(`${input}/${name}`, `${output}/${name}`)
await mkdir(output + '/results', { recursive: true })
for (const item of finalCases) {
  const raw = await readFile(`${input}/${item.id}.json`, 'utf8')
  assert.ok(!/sk-[a-zA-Z0-9]{20,}/.test(raw), 'Credential-shaped value in raw evidence')
  const visit = value => {
    if (typeof value === 'string') { assert.ok(!/https?:\/\/\S*[?&](?:key|api_key|api-key|token|password|secret)=(?!\[REDACTED\]|%5BREDACTED%5D)[^\s&]+/i.test(value), 'Sensitive URL in evidence'); return }
    if (!value || typeof value !== 'object') return
    for (const [key, child] of Object.entries(value)) { assert.ok(!/^(authorization|api[-_]?key|password|client[-_]?secret|access[-_]?token)$/i.test(key), 'Secret field in evidence: ' + key); visit(child) }
  }
  visit(JSON.parse(raw))
  await writeFile(`${output}/results/${item.id}.json`, raw)
  const original = await readFile(`${input}/${item.id}.json`), exported = await readFile(`${output}/results/${item.id}.json`)
  assert.ok(original.equals(exported), 'Raw evidence changed during export: ' + item.id)
  integrity.push({ file: `results/${item.id}.json`, sha256: createHash('sha256').update(original).digest('hex'), unchanged: true })
}
await writeFile(output + '/integrity.json', JSON.stringify({ frozenArtifactsAndRawResults: integrity, exportedLedgerSha256: report.ledgerSha256 }, null, 2))
for (const name of await readdir(input)) if (name.endsWith('-real.png')) await copyFile(`${input}/${name}`, `${output}/${name}`)
const md = `# R9 固定40例真实验收\n\n${report.passed}/40完整业务通过，门槛38/40；${report.accepted ? '通过' : '未通过'}。使用${calls.length}/60次请求，其中40次正文、${report.auxiliaryCalls}次辅助；搜索0次。没有调优、换案例或重跑。剩余额度仅用于约定的辅助补齐，本轮未使用，不能擅自改成调优额度。\n\n本地正文校验报错${report.bodyValidationErrors.length}例：${report.bodyValidationErrors.join('、')}。另有${report.validWithoutBody.length}例按冻结要求保留空正文和有效缺口，属于允许结果。HTTP请求成功不代表正文业务通过。\n\n逐例审查由助手在生成后按冻结标准进行，不冒充独立人工评审。R6、R7、R8与R9使用不同案例，不能把通过率差异当作严格的同题对照。\n\n有可见正文的${report.timings.visible.samples}例：首字中位数${report.timings.visible.median}ms，P95为${report.timings.visible.p95}ms，最大${report.timings.visible.max}ms；${report.within1s}例不超过1秒。${report.withoutVisibleBody.length}例无正文单列，不按0ms计入。文字场景不包含ASR。\n\n|案例|档位|结果|审查说明|\n|---|---:|---|---|\n${rows.map(row => `|${row.id}|${row.level}|${row.pass ? '通过' : '失败'}|${row.note}|`).join('\n')}\n\n## 首字耗时分解\n\n|阶段|样本|中位数|P95|\n|---|---:|---:|---:|\n${[['assembly', '文字定稿至组装完成（含本地准备）'], ['dispatch', '组装后至实际发送（含验收落盘）'], ['requestToToken', '请求到首片段'], ['tokenToBody', '首片段到可用正文'], ['paint', '正文到界面绘制']].map(([key, label]) => `|${label}|${report.timings[key].samples}|${report.timings[key].median}ms|${report.timings[key].p95}ms|`).join('\n')}\n\n各阶段分位数不能相加。请求到首片段包含网络与服务端等待；首片段到正文包含协议标记、模型内容形成和本地校验。当前记录不能进一步精确拆分这些内部时间。无正文案例同时包含有效未知事实提示与错误，须看逐例结果，不能一律当成传输失败。\n\n正式业务验收未通过。R9候选包保持原件，不能标为95%通过版。\n`
await writeFile('docs/0.5.21-r9-holdout40-review.md', md)
console.log(JSON.stringify({ ...report, rows: undefined }, null, 2))
