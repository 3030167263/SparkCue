// Offline export only. No model requests or searches.
import { readFile, writeFile, mkdir, copyFile, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { finalCases } from './fixtures/answer-0521-r6-holdout40.mjs'
import { review } from './fixtures/answer-0521-r6-holdout40-review.mjs'
const input = 'work/0.5.21/r6-holdout40', output = 'docs/qa/0.5.21/r6-holdout40'
await mkdir(output, { recursive: true })
const bytes = await readFile(input + '/calls.jsonl'), calls = bytes.toString().trim().split(/\r?\n/).map(JSON.parse).filter(row => row.type === 'request')
assert.ok(calls.length <= 60); assert.equal(finalCases.length, 40)
assert.deepEqual(Object.keys(review).sort(), finalCases.map(row => row.id).sort())
const rows = []
for (const item of finalCases) {
  const result = JSON.parse(await readFile(`${input}/${item.id}.json`)), timestamps = Object.assign({}, result.trace?.runtimeLatency, ...result.timings)
  assert.ok(result.callsAfter - result.callsBefore >= 1 && result.callsAfter - result.callsBefore <= 2)
  const difference = (end, start) => Number.isFinite(timestamps[end]) && Number.isFinite(timestamps[start]) ? timestamps[end] - timestamps[start] : null
  rows.push({ id: item.id, group: item.group, level: item.level, question: item.question, must: item.must,
    pass: review[item.id][0] === null, issue: review[item.id][0], note: review[item.id][1], answer: result.answer,
    needsInput: result.support?.needsInput, supportStatus: result.support?.status, parts: result.support?.parts,
    effectivePolicy: result.support?.effectiveAnswerPolicy, optionalPreparation: result.support?.optionalPreparation,
    error: result.error, timeout: result.timeout, auxiliaryTimeout: result.auxiliaryTimeout, auxiliarySuppressed: result.auxiliarySuppressed,
    sourceRejected: result.support?.sourceCheck?.rejected, finishReason: result.trace?.finishReason, responseModel: result.trace?.responseModel,
    callsBefore: result.callsBefore, callsAfter: result.callsAfter,
    timing: { assembly: difference('promptAssembledAt', 'questionFinalizedAt'), dispatch: difference('llmRequestAt', 'promptAssembledAt'), requestToToken: difference('firstTokenAt', 'llmRequestAt'),
      ...(result.answer ? { tokenToBody: difference('firstBodyCharacterAt', 'firstTokenAt'), paint: difference('firstBodyVisibleAt', 'firstBodyCharacterAt'), visible: difference('firstBodyVisibleAt', 'questionFinalizedAt') } : {}),
      full: difference('fullResponseAt', 'questionFinalizedAt') } })
}
const stats = key => { const values = rows.map(row => row.timing[key]).filter(Number.isFinite).sort((a, b) => a - b); return { samples: values.length, median: values.length ? (values[Math.floor((values.length - 1) / 2)] + values[Math.ceil((values.length - 1) / 2)]) / 2 : null, p95: values[Math.ceil(values.length * .95) - 1] ?? null, max: values.at(-1) ?? null } }
const report = { campaign: 'R6 independent holdout40', calls: calls.length, primaryCalls: 40, auxiliaryCalls: calls.length - 40, remainingAuthorizedAuxiliaryCalls: 60 - calls.length, searchCalls: 0,
  passed: rows.filter(row => row.pass).length, total: 40, required: 38, accepted: rows.filter(row => row.pass).length >= 38,
  reviewMethod: 'Post-run assistant review against the frozen per-case criteria; not an independent human review.',
  ledgerSha256: createHash('sha256').update(bytes).digest('hex'),
  timings: Object.fromEntries(['assembly', 'dispatch', 'requestToToken', 'tokenToBody', 'paint', 'visible', 'full'].map(key => [key, stats(key)])),
  within1s: rows.filter(row => Number.isFinite(row.timing.visible) && row.timing.visible <= 1000).length,
  withoutVisibleBody: rows.filter(row => !Number.isFinite(row.timing.visible)).map(row => row.id),
  groups: Object.fromEntries([...new Set(rows.map(row => row.group))].map(group => [group, { passed: rows.filter(row => row.group === group && row.pass).length, total: rows.filter(row => row.group === group).length }])), rows }
assert.equal(calls.length, rows.reduce((total, row) => total + row.callsAfter - row.callsBefore, 0))
await writeFile(output + '/acceptance.json', JSON.stringify(report, null, 2))
for (const name of ['manifest.json', 'calls.jsonl']) await copyFile(`${input}/${name}`, `${output}/${name}`)
for (const name of await readdir(input)) if (name.endsWith('-real.png')) await copyFile(`${input}/${name}`, `${output}/${name}`)
const md = `# R6 固定40例真实验收\n\n${report.passed}/40完整业务通过，门槛38/40；${report.accepted ? '通过' : '未通过'}。使用${calls.length}/60次请求，其中40次正文、${report.auxiliaryCalls}次辅助；搜索0次。没有调优、换案例或重跑。剩余额度仅用于约定的辅助补齐，本轮未使用，不能擅自改成调优额度。\n\n逐例审查由助手在生成后按冻结标准进行，不冒充独立人工评审。R5与R6使用不同案例，不能把通过率差异当作严格的同题对照。\n\n有可见正文的${report.timings.visible.samples}例：首字中位数${report.timings.visible.median}ms，P95为${report.timings.visible.p95}ms，最大${report.timings.visible.max}ms；${report.within1s}例不超过1秒。${report.withoutVisibleBody.length}例无正文单列，不按0ms计入。文字场景不包含ASR。\n\n|案例|档位|结果|审查说明|\n|---|---:|---|---|\n${rows.map(row => `|${row.id}|${row.level}|${row.pass ? '通过' : '失败'}|${row.note}|`).join('\n')}\n\n## 首字耗时分解\n\n|阶段|样本|中位数|P95|\n|---|---:|---:|---:|\n${[['assembly', '本地组装'], ['dispatch', '请求派发'], ['requestToToken', '请求到首片段'], ['tokenToBody', '首片段到可用正文'], ['paint', '正文到界面绘制']].map(([key, label]) => `|${label}|${report.timings[key].samples}|${report.timings[key].median}ms|${report.timings[key].p95}ms|`).join('\n')}\n\n各阶段分位数不能相加。请求到首片段包含网络与服务端等待；首片段到正文包含协议标记、模型内容形成和本地校验。当前记录不能进一步精确拆分这些内部时间。无正文案例同时包含有效未知事实提示与错误，须看逐例结果，不能一律当成传输失败。\n\n正式业务验收未通过。R6候选包保持原件，不能标为95%通过版。\n`
await writeFile('docs/0.5.21-r6-holdout40-review.md', md)
console.log(JSON.stringify({ ...report, rows: undefined }, null, 2))
