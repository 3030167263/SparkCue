// Offline CPU check. It is not a model, renderer or ASR latency test.
import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import path from 'node:path'
import assert from 'node:assert/strict'

const r5 = process.argv.includes('--r5')
const root = path.resolve(import.meta.dirname, '..'), output = path.join(root, r5 ? 'work/0.5.21/r5' : 'work/0.5.21/r4')
const compiled = await build({ stdin: { contents: "export {spokenFactUnits} from './src/shared/spokenFacts'; export {buildSpokenTaskContract} from './src/shared/spokenTask'; export {SpeechStreamDecoder} from './src/shared/speechAnswer';", resolveDir: root, loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent' })
const api = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
const input = { requestId: 'offline-task-cpu', providerId: 'mock', question: '当时报表上线，你本人做了什么？如果现在发生返工，你会怎么处理，只给第一步。', role: '产品经理', stage: 'final', answerLength: 'standard', groundingLevel: 10, language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [],
  candidateContext: { sourceDocumentIds: ['cv'], facts: ['团队完成报表上线；我维护8条用例。', ...Array.from({ length: 15 }, (_, i) => `独立模块${i}；我整理${i + 1}份工作记录。`)] } }
if (r5) {
  input.question = '星舟项目当时你本人做了什么？如果现在发生返工，你会怎么处理，只给第一步。'
  input.candidateContext.facts = ['项目：星舟（简称 SC）\n我维护8条用例。\n我核对6份反馈。', ...Array.from({ length: 15 }, (_, i) => `项目：独立模块${i}\n我整理${i + 1}份工作记录。`)]
}
const samples = []
for (let i = 0; i < 110; i++) {
  const start = performance.now(), units = api.spokenFactUnits(input).units
  const contract = api.buildSpokenTaskContract(input, 'facts-first-inference', units), contractAt = performance.now()
  const fact = units.find(unit => (unit.baseText ?? unit.text) === '我维护8条用例')
  assert.ok(contract.parts[0].factIds.includes(fact.id))
  assert.ok(units.filter(unit => contract.parts[0].factIds.includes(unit.id)).every(unit => unit.sourceId === 'fact:1'))
  assert.equal(contract.parts[1].firstStepOnly, true)
  const raw = `<<<T:q1>>><<<F:${fact.id}>>>\n<<<T:q2>>><<<P:action>>>我会先整理返工记录。\n<<<P:completion>>>之后再执行改进方案。\n`
  const stream = new api.SpeechStreamDecoder(input, 'facts-first-inference', 4)
  let answer = ''
  for (let j = 0; j < raw.length; j += 3) answer += stream.push(raw.slice(j, j + 3))
  const result = stream.finish(); answer += result.text
  assert.equal(answer, `${r5 ? '在星舟项目中，' : ''}我维护8条用例。\n我会先整理返工记录。\n`)
  assert.deepEqual(result.support.sourceCheck.taskCoverage.parts.map(part => part.status), ['received', 'received'])
  if (i >= 10) samples.push({ registryAndContractMs: contractAt - start, registryContractAndDecoderMs: performance.now() - start })
}
const stats = key => { const values = samples.map(row => row[key]).sort((a, b) => a - b); return { count: values.length, p50Ms: values[49], p95Ms: values[94], maxMs: values.at(-1) } }
const files = ['src/shared/answerPolicy.ts', 'src/shared/spokenTask.ts', 'src/shared/spokenFactScope.ts', 'src/shared/spokenFacts.ts', 'src/shared/spokenAnswerStream.ts', 'src/shared/speechAnswer.ts', ...(r5 ? ['src/shared/spokenEvents.ts', 'src/shared/interviewBinding.ts'] : [])]
const sourceSha256 = Object.fromEntries(await Promise.all(files.map(async file => [file, createHash('sha256').update(await readFile(path.join(root, file))).digest('hex')])))
const report = { passed: true, paidCalls: 0, searchCalls: 0, mode: r5 ? 'offline-event-and-task-cpu' : 'offline-task-contract-cpu', sourceSha256,
  registryAndContract: stats('registryAndContractMs'), registryContractAndDecoder: stats('registryContractAndDecoderMs'),
  limits: '10次预热，100次合成双问题与16段事实测量。只测CPU，不包含完整Prompt、网络、模型生成、绘制或ASR。不是95%真实业务验收。' }
await mkdir(output, { recursive: true })
await writeFile(path.join(output, 'cpu.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
