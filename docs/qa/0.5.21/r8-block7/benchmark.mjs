// Run from repository root. Synthetic local decoder only. No network or ASR.
import { build } from 'esbuild'
import { writeFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import assert from 'node:assert/strict'
const compiled = await build({ stdin: { contents: "export {SpeechStreamDecoder} from './src/shared/speechAnswer'; export {EXPLANATION_SLOTS} from './src/shared/spokenExplanation';", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node' })
const api = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'))
const rows = []
for (let level = 1; level <= 10; level++) {
  const values = []
  for (let i = 0; i < 100; i++) {
    const input = { requestId: 'local-bench', providerId: 'mock', question: '解释一下幂等处理是什么意思。', role: '产品经理', stage: 'final', groundingLevel: level, answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [] }
    const start = performance.now(), decoder = new api.SpeechStreamDecoder(input, 'facts-first-inference', 4)
    const text = decoder.push('<<<P:' + api.EXPLANATION_SLOTS[level][0][0] + '>>>重复执行仍保持相同结果。'), end = performance.now()
    assert.equal(text, '重复执行仍保持相同结果。\n'); decoder.finish()
    if (i >= 20) values.push(end - start)
  }
  values.sort((a, b) => a - b)
  rows.push({ level, samples: values.length, medianMs: (values[39] + values[40]) / 2, p95Ms: values[75], maxMs: values.at(-1) })
}
const report = { scope: 'Local decoder construction to first complete sentence only. Excludes network, model, ASR and screen rendering. Not real latency acceptance.', paidCalls: 0, searchCalls: 0, rows }
await writeFile('docs/qa/0.5.21/r8-block7/benchmark.json', JSON.stringify(report, null, 2))
console.log(JSON.stringify(report))
