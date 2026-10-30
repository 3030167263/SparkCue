import { build } from 'esbuild'
import { performance } from 'node:perf_hooks'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'

// Local decoder cost only. No transport, model or ASR latency is measured.
const root = path.resolve(import.meta.dirname, '..')
const compiled = await build({ stdin: { contents: "export {spokenFactUnits} from './src/shared/spokenFacts'; export {SpeechStreamDecoder} from './src/shared/speechAnswer';", resolveDir: root, loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node' })
const api = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
const facts = Array.from({ length: 4 }, (_, index) => `项目经历  测试${index + 1}项目 · 测试成员 2025.01 – 2025.03 • 我核对${index + 2}份反馈。 • 我记录${index + 3}项差异。`).join('\n')
const input = { requestId: 'local-benchmark', providerId: 'mock', question: '请介绍自己的项目经历。', role: '产品经理', stage: 'final', groundingLevel: 5, answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [], candidateContext: { sourceDocumentIds: ['synthetic'], facts: [facts] } }
const units = api.spokenFactUnits(input).units
assert.equal(units.length, 12)
const raw = units.map(unit => `<<<F:${unit.id}>>>`).join('')
const samples = { localDecoderToFirstFact: [], localDecoderComplete: [] }
for (let index = 0; index < 250; index++) {
  const start = performance.now()
  const stream = new api.SpeechStreamDecoder(input, 'facts-first-inference', 4)
  assert.equal(stream.push(`<<<F:${units[0].id}>>>`), units[0].text)
  const first = performance.now()
  stream.push(raw); stream.finish()
  const end = performance.now()
  if (index >= 50) { samples.localDecoderToFirstFact.push(first - start); samples.localDecoderComplete.push(end - start) }
}
const stats = values => {
  const sorted = values.toSorted((a, b) => a - b)
  return { samples: sorted.length, median: sorted[Math.floor(sorted.length / 2)], p95: sorted[Math.ceil(sorted.length * .95) - 1], max: sorted.at(-1) }
}
const report = { scope: 'Synthetic local decoder only; excludes HTTP/model/ASR/renderer', measuredAt: new Date().toISOString(), paidCalls: 0, searchCalls: 0, sourceUnits: units.length, firstFactEmittedSynchronously: true, timingsMs: Object.fromEntries(Object.entries(samples).map(([key, values]) => [key, stats(values)])) }
if (process.argv[2]) await writeFile(path.resolve(root, process.argv[2]), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report, null, 2))
