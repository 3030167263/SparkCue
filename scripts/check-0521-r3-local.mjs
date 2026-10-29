// CPU-only structural check. No network, credentials, model or ASR calls.
import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import assert from 'node:assert/strict'

const root = path.resolve(import.meta.dirname, '..'), output = path.join(root, 'work/0.5.21/r3')
const compiled = await build({ stdin: { contents: "export {spokenFactRegistry, spokenFactUnits} from './src/shared/spokenFacts'; export {SpeechStreamDecoder} from './src/shared/speechAnswer';", resolveDir: root, loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent' })
const api = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
const request = { requestId: 'local-structure-only', providerId: 'mock', question: '当时报表上线，你本人负责了哪些工作？', role: '产品经理', stage: 'final', answerLength: 'standard', groundingLevel: 5, language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [],
  candidateContext: { name: '许棠', sourceDocumentIds: ['cv'], facts: ['辰公司 · 产品实习生 2023.03 – 2023.07 • 访谈24位用户；协助需求梳理。', '团队完成报表上线；我维护8条验收用例。', ...Array.from({ length: 14 }, (_, i) => `独立模块${i}；我整理${i + 1}份工作记录。`) ] } }
const samples = []
for (let i = 0; i < 110; i++) {
  const start = performance.now()
  const registry = api.spokenFactRegistry(request)
  const registryAt = performance.now()
  assert.ok(registry.includes('我维护8条验收用例'))
  assert.ok(!registry.includes('访谈24'))
  const stream = new api.SpeechStreamDecoder(request, 'facts-first-inference', 4)
  const raw = '我维护了8条验收用例。团队完成报表上线时。也是先排需求，再负责整体交付。'
  let answer = ''
  for (let j = 0; j < raw.length; j += 3) answer += stream.push(raw.slice(j, j + 3))
  const result = stream.finish(); answer += result.text
  assert.equal(answer, '我维护8条验收用例。\n')
  assert.ok(result.support.sourceCheck.rejected.length >= 2)
  if (i >= 10) samples.push({ registryMs: registryAt - start, registryAndDecoderMs: performance.now() - start })
}
const stats = key => {
  const sorted = samples.map(row => row[key]).sort((a, b) => a - b)
  return { count: sorted.length, p50Ms: sorted[Math.ceil(sorted.length * .5) - 1], p95Ms: sorted[Math.ceil(sorted.length * .95) - 1], maxMs: sorted.at(-1) }
}
const files = ['src/shared/spokenGrammar.ts', 'src/shared/spokenFactScope.ts', 'src/shared/spokenFacts.ts', 'src/shared/spokenAnswerStream.ts', 'src/shared/speechGaps.ts', 'src/shared/speechAnswer.ts']
const sourceSha256 = Object.fromEntries(await Promise.all(files.map(async file => [file, createHash('sha256').update(await readFile(path.join(root, file))).digest('hex')])))
await mkdir(output, { recursive: true })
const report = { paidCalls: 0, searchCalls: 0, mode: 'offline-structural-check', sourceSha256, passed: true, registry: stats('registryMs'), registryAndDecoder: stats('registryAndDecoderMs'),
  limits: '10次预热后测100次。仅测16段合成事实的范围选择、注册和正文解码CPU耗时。不是模型首字、完整Prompt组装、绘制或ASR测量，也不是95%真实业务验收。' }
await writeFile(path.join(output, 'cpu.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
