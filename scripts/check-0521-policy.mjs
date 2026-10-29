import { build } from 'esbuild'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '..'), directory = path.join(root, 'work/0.5.21/policy')
await mkdir(directory, { recursive: true })
const bundle = await build({ stdin: { contents: `export { effectiveAnswerPolicy, answerPolicyText } from './src/shared/answerPolicy'; export { spokenFactUnits, spokenFactRegistry } from './src/shared/spokenFacts'; export { SpeechStreamDecoder } from './src/shared/speechAnswer';`, resolveDir: root }, write: false, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent' })
const api = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)
const request = { question: '你如何理解skill过多且难以保持准确调用的情况？', groundingLevel: 5, interactionMode: 'question', evidence: [], candidateContext: { name: '林舟', sourceDocumentIds: ['cv'], facts: ['[第 1 页] 林舟 个人信息 姓名：林舟 邮箱：example@example.org 手机号码：13800000000。', '甲公司 · 产品实习生 2025.06 – 2025.09 • 调研30位用户；协助产品设计。', ...Array.from({ length: 20 }, (_, i) => `我提供${i + 1}条第${i + 1}组测试用例。`)] } }
const rows = []
for (const question of ['好，那先简单的做个自我介绍。', request.question, request.question.replace('你', ''), '如果skill太多，你会怎么处理？']) {
  for (let level = 1; level <= 10; level++) {
    const input = { ...request, question, groundingLevel: level }, policy = api.effectiveAnswerPolicy(input)
    const units = api.spokenFactUnits(input).units
    const raw = policy.kind === 'introduction' ? units.slice(0, 3).map(unit => `<<<F:${unit.id}>>>`).join('\n') : '我的理解是候选范围变大后，工具边界就更容易混淆。\n我会先按场景分组，再用误调用样本检查。'
    const decoder = new api.SpeechStreamDecoder(input, 'facts-first-inference', 4)
    const visible = decoder.push(raw) + decoder.finish().text
    assert.ok(visible); assert.ok(!/第\s*1\s*页|@|13800000000|<<<|建议你/u.test(visible))
    if (policy.kind !== 'introduction') assert.equal(policy.allowKnowledge, true)
    rows.push({ question, level, task: policy.kind, delivery: api.answerPolicyText(policy), visible, realModel: false })
  }
}
const compile = [], decode = []
for (let i = 0; i < 1000; i++) {
  let start = performance.now()
  api.spokenFactRegistry(request); api.answerPolicyText(api.effectiveAnswerPolicy(request))
  if (i >= 100) compile.push(performance.now() - start)
  start = performance.now()
  const stream = new api.SpeechStreamDecoder(request, 'facts-first-inference', 4)
  for (const part of ['我的理解是候选范围变大后，', '工具边界就更容易混淆。', '我会先按场景分组。']) stream.push(part)
  stream.finish()
  if (i >= 100) decode.push(performance.now() - start)
}
const percentile = (array, p) => [...array].sort((a, b) => a - b)[Math.ceil(array.length * p) - 1]
const report = { paidCalls: 0, realModelQualityValidated: false, passed: true, rows, performance: { runs: compile.length, compileP95Ms: percentile(compile, .95), decodeP95Ms: percentile(decode, .95), note: '只测本地处理。不是模型等待、ASR或用户看到首字的端到端速度。' } }
await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify({ ...report, rows: rows.length }))
