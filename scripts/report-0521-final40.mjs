// Offline evidence export only. This script makes no model or search request.
import { readFile, writeFile, copyFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import path from 'node:path'
import { finalCases } from './fixtures/answer-0521-final40.mjs'
import { final40Review, final40IssueLabels } from './fixtures/answer-0521-final40-review.mjs'

const root = path.resolve(import.meta.dirname, '..'), source = path.join(root, 'work/0.5.21/final40'), output = path.join(root, 'docs/qa/0.5.21/r2')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const read = async file => JSON.parse(await readFile(path.join(root, file), 'utf8'))
const manifest = await read('work/0.5.21/final40/manifest.json')
// The frozen manifest uses “authorization” for the human-approved call budget.
// Rename that descriptive field in the export. Never allow an HTTP auth field.
const { authorization: budgetApproval, ...frozenManifest } = manifest
assert.equal(sha(await readFile(path.join(root, 'dist/win-unpacked/resources/app.asar'))), manifest.asarSha256)
assert.equal(sha(await readFile(path.join(root, 'scripts/fixtures/answer-0521-final40.mjs'))), manifest.fixtureSha256)
assert.equal(sha(await readFile(path.join(root, 'scripts/real-0521-final40.mjs'))), manifest.runnerSha256)
assert.equal(sha(await readFile(path.join(root, 'work/0.5.21/real/calls.jsonl'))), manifest.prior50LedgerSha256)
assert.deepEqual(Object.keys(final40Review).sort(), finalCases.map(row => row.id).sort())
const ledger = await readFile(path.join(source, 'calls.jsonl'), 'utf8')
assert.equal(ledger.trim().split(/\r?\n/u).map(JSON.parse).filter(row => row.type === 'request').length, 40)
const rows = []
for (const scenario of finalCases) {
  const bytes = await readFile(path.join(source, `${scenario.id}.json`)), raw = JSON.parse(bytes), review = final40Review[scenario.id], t = raw.timings.at(-1)
  assert.equal(raw.callsAfter - raw.callsBefore, 1)
  assert.equal(raw.timeout, false)
  assert.equal(t.status, 'completed')
  assert.equal(raw.trace.responseModel, 'deepseek-flash')
  assert.equal(raw.trace.finishReason, 'stop')
  assert.ok(t.fullResponseAt >= t.firstTokenAt)
  if (raw.answer) assert.ok(t.firstBodyVisibleAt >= t.firstBodyCharacterAt)
  const timing = {
    assemblyMs: t.promptAssembledAt - t.questionFinalizedAt,
    dispatchMs: t.llmRequestAt - t.promptAssembledAt,
    requestToFirstTokenMs: t.firstTokenAt - t.llmRequestAt,
    ...(raw.answer ? {
      firstTokenToCheckedBodyMs: t.firstBodyCharacterAt - t.firstTokenAt,
      parsedBodyMs: t.firstBodyCharacterAt - t.questionFinalizedAt,
      paintMs: t.firstBodyVisibleAt - t.firstBodyCharacterAt,
      visibleBodyMs: t.firstBodyVisibleAt - t.questionFinalizedAt
    } : {}),
    fullResponseMs: t.fullResponseAt - t.questionFinalizedAt,
    ...(Number.isFinite(t.maxBodyChunkGapMs) ? { maxBodyChunkGapMs: t.maxBodyChunkGapMs } : {})
  }
  rows.push({ ...scenario, passed: !review.issues.length, review, answer: raw.answer, support: raw.support, trace: raw.trace, timing, timings: raw.timings, evidenceSha256: sha(bytes), callsBefore: raw.callsBefore, callsAfter: raw.callsAfter })
}
const percentile = (values, p) => values.length ? [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1] : null
const stats = values => ({ count: values.length, p50Ms: percentile(values, .5), p95Ms: percentile(values, .95), minMs: values.length ? Math.min(...values) : null, maxMs: values.length ? Math.max(...values) : null })
const visible = rows.filter(row => Number.isFinite(row.timing.visibleBodyMs)), passed = rows.filter(row => row.passed)
const desktop = await read('work/0.5.21/r2/regression-final/report.json')
assert.equal(desktop.passed, true); assert.equal(desktop.results.length, 19); assert.equal(desktop.packageSha256, manifest.asarSha256)
const unit = await readFile(path.join(root, 'work/0.5.21/unit-tests-r2.log'), 'utf8')
assert.match(unit, /1084 passed/)
const issueCounts = Object.fromEntries(Object.keys(final40IssueLabels).map(key => [key, rows.filter(row => row.review.issues.includes(key)).length]))
const report = {
  version: '0.5.21', status: 'candidate-failed-fixed40-business-acceptance', accepted: false,
  actualAsarSha256: manifest.asarSha256, frozenSourceCommit: manifest.sourceCommit, manifest: { ...frozenManifest, budgetApproval },
  modelCalls: 40, searchCalls: 0, priorDebugModelCalls: 50, total0521ModelCalls: 90, retries: 0,
  reviewMethod: '代码助手在冻结案例生成后，按预先五项规则逐例核对。不是独立人工评审或另一个模型评分。原输出和核验记录完整保留，供用户复核。',
  quality: { cases: 40, transportCompleted: 40, passed: passed.length, failed: 40 - passed.length, rate: passed.length / 40, required: 38, requiredRate: .95, accepted: passed.length >= 38, issueCounts, issueLabels: final40IssueLabels,
    unequivocalReadabilityFailures: ['intro-7', 'intro-10', 'scenario-6'],
    note: '同例可有多项问题，分项计数不能相加当失败总数。即使将其他争议项全部判通过，3个明确残句仍使95%门槛无法通过。程序partial状态不自动判失败，需核对实际正文和当前任务。' },
  timing: { scope: '冻结文字场景，从问题交给回答链路到原生极简面板首次呈现正文；不包含ASR。', percentileMethod: 'nearest-rank', visible: stats(visible.map(row => row.timing.visibleBodyMs)),
    businessPassedVisible: stats(passed.filter(row => row.answer).map(row => row.timing.visibleBodyMs)),
    noBodyCases: rows.filter(row => !row.answer).map(row => row.id),
    over1000: visible.filter(row => row.timing.visibleBodyMs > 1000).map(row => ({ id: row.id, ms: row.timing.visibleBodyMs })),
    components: Object.fromEntries(['assemblyMs', 'dispatchMs', 'requestToFirstTokenMs', 'firstTokenToCheckedBodyMs', 'paintMs'].map(key => [key, stats(visible.map(row => row.timing[key]))])),
    completeResponse: stats(rows.map(row => row.timing.fullResponseMs)),
    maxBodyChunkGap: stats(visible.map(row => row.timing.maxBodyChunkGapMs).filter(Number.isFinite)),
    oneSecondGatePassed: percentile(visible.map(row => row.timing.visibleBodyMs), .95) <= 1000,
    limits: ['请求到首Token包含网络、服务端排队及首段计算，当前记录无法再拆开。', '首Token到校验后正文包括继续生成文本、协议识别和等待完整可校验边界，不能全部称为本地校验CPU耗时。', '各部分的分位数不能相加得到总分位数。', '多数请求命中服务端输入缓存；本轮不是全冷缓存测量。', '速度与内容质量分别验收。快速出现无关简历，仍算业务失败。', '本轮没有与旧二进制随机对照，不能用不同案例的旧耗时宣称本次优化有因果收益。'] },
  unitTests: { passed: 1084, skipped: 2, filesPassed: 141, filesSkipped: 1, command: 'npx vitest run --reporter=dot --maxWorkers=1', priorParallelFailurePreserved: true },
  desktop, specialtyDesktop: await read('work/0.5.21/r2/intent-strategy/report.json'),
  remaining: ['修复安全事实的语法误拦和删句后的残句。', '限制事实在具体事件内使用，防止把通用岗位职责挪到特定项目。', '按问题与权限判定必要缺口，不把可能追问标为必补。', '重构事实片段与自由表达的拼接，使档位作用保留到最终正文。', '用后续另行授权的独立案例复验。当前40次结果不得调优后覆盖或重跑。'], rows
}
assert.equal(report.quality.passed, 20)
assert.equal(report.quality.accepted, false)
// No credential storage is exported. The request trace is the application's
// redacted body snapshot, without headers. Materials in this campaign are synthetic.
function checkSecrets(value) {
  if (!value || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value)) {
    assert.ok(!/^(?:api[_-]?key|authorization|password|access[_-]?token|secret)$/iu.test(key), `Unexpected secret field: ${key}`)
    checkSecrets(child)
  }
}
checkSecrets(report)
assert.doesNotMatch(JSON.stringify(report), /sk-[a-z\d]{24,}/iu)
await mkdir(output, { recursive: true })
await writeFile(path.join(output, 'acceptance.json'), JSON.stringify(report, null, 2))
await writeFile(path.join(output, 'calls.jsonl'), ledger)
for (const [file, name] of [['unit-tests-r2.log', 'unit-tests.txt'], ['build-r2.log', 'build.txt']]) {
  const bytes = await readFile(path.join(root, 'work/0.5.21', file))
  const display = bytes.toString('utf8').replace(/[ \t]+(?=\r?$)/gmu, '').trimEnd()
  await writeFile(path.join(output, name), `日志展示副本：只清理行尾空白。原始日志保留在本机。\n原始SHA-256：${sha(bytes)}\n\n${display}\n`)
}
for (const name of ['intro-5-real.png', 'concept-1-real.png', 'concept-7-real.png', 'chat-5-real.png', 'fact-3-real.png']) await copyFile(path.join(source, name), path.join(output, name))
const table = rows.map(row => `| ${row.id} | ${row.level} | ${row.passed ? '通过' : '失败'} | ${row.timing.visibleBodyMs ?? '无正文'} | ${row.review.note} |`).join('\n')
const transcript = rows.map(row => `### ${row.id}：${row.passed ? '通过' : '失败'}\n\n问题：${row.question}\n\n正文：\n\n${row.answer ? row.answer.split('\n').map(line => `> ${line}`).join('\n>\n') : '> 无正文。'}\n\n必要缺口：${row.support.needsInput?.join('；') || '无'}\n\n可选准备：${row.support.optionalPreparation?.join('；') || '无'}\n\n判定：${row.review.note}\n`).join('\n')
await writeFile(path.join(root, 'docs/0.5.21-final40-cases.md'), `# R2固定40例逐例记录\n\n本文件由离线脚本整理。逐例判断由代码助手按预先规则核对，供用户复核。没有调用额外评分模型。原始脱敏Trace与核验信息见qa/0.5.21/r2/acceptance.json。\n\n完整通过${passed.length}/40。部分完成不计通过。没有重试或替换案例。\n\n| 案例 | 档位 | 结果 | 可见首字ms | 依据 |\n|---|---:|---|---:|---|\n${table}\n\n## 原始正文与辅助信息\n\n${transcript}`)
console.log(JSON.stringify({ quality: report.quality, timing: report.timing, desktopPassed: desktop.passed, paidCallsMadeByReport: 0 }, null, 2))
