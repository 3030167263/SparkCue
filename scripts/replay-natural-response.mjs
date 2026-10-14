import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..'), dir = path.join(root, 'work/0.5.8/real')
const formal = JSON.parse(await readFile(path.join(dir, 'formal.json'), 'utf8'))
const bundled = await build({ stdin: { contents: `export { SpeechStreamDecoder } from './src/shared/speechAnswer'`, resolveDir: root }, bundle: true, write: false, format: 'esm', platform: 'node' })
const { SpeechStreamDecoder } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`)
const trace = formal.answer.promptTrace
const requestModule = trace.modules.find((m) => m.id === 'runtime-evidence')
const state = JSON.parse(await readFile(path.join(formal.profile, 'interview-state.json'), 'utf8'))
const cv = state.documents.find((d) => d.id === 'cv-product')
const report = { passed: false, calls: 0, mode: 'replay of saved real SSE, not a new cloud test', support: undefined, spokenUnchanged: false }
// Exact evidence that the saved formal answer used, not a fabricated new anchor.
const context = { evidence: formal.answer.evidence, candidateContext: { facts: cv.content.split('\n'), sourceDocumentIds: [cv.id] } }
if (!context.evidence?.length || !requestModule?.included) throw new Error('Saved formal evidence missing')
const source = formal.responses.findLast((response) => response.raw && !response.error)
if (!source) throw new Error('No captured auxiliary response')
const decoder = new SpeechStreamDecoder(context, trace.supplementPolicy)
let spoken = ''
for (const line of source.raw.split(/\r?\n/u)) {
  if (!line.startsWith('data: ') || line.includes('[DONE]')) continue
  const event = JSON.parse(line.slice(6)), text = event.choices?.[0]?.delta?.content
  if (text) for (const character of text) spoken += decoder.push(character)
}
const result = decoder.finish(); spoken += result.text
report.support = result.support; report.spokenUnchanged = spoken.trim() === formal.answer.answer.trim()
report.passed = report.spokenUnchanged && result.support.status === 'complete' && result.support.supplements.every((s) => s.status === 'pending-confirmation')
await writeFile(path.join(dir, 'real-response-replay.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2)); if (!report.passed) process.exitCode = 1
