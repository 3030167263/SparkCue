import { build } from 'esbuild'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
const root = path.resolve(import.meta.dirname, '..')
const compiled = await build({ stdin: { contents: "export {assemblePrompt} from './src/shared/promptAssembler'; export {createDefaultState} from './src/shared/defaults'; export {createPromptWorkspaceFromState} from './src/shared/promptWorkspace'; export {installNaturalAnswerScheme,NATURAL_SCHEME_ID} from './src/shared/prompts/naturalAnswerPrompts';", resolveDir: root, loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node' })
const { assemblePrompt, createDefaultState, createPromptWorkspaceFromState, installNaturalAnswerScheme, NATURAL_SCHEME_ID } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
const original = createPromptWorkspaceFromState(createDefaultState(), 1)
const natural = installNaturalAnswerScheme(original, { providerId: 'mock', model: 'demo-interview-model', temperature: .25, maxOutputTokens: 900 })
natural.currentSchemeId = NATURAL_SCHEME_ID
const report = { measuredAt: new Date().toISOString(), paidCalls: 0, scope: 'local assembly only, not ASR/network/model or visible first character', results: [] }
for (const [scheme, workspace] of [['system', original], ['natural-v2', natural]]) for (const count of [60, 240, 1000]) {
  const request = { requestId: 'benchmark', providerId: 'mock', stage: 'final', question: '会员迁移中，你的用户访谈依据是什么，如何取舍？', role: '产品经理', answerLength: 'standard', groundingLevel: 5, transcriptContext: '', evidence: [], customInstructions: '', language: 'zh', framework: 'direct', actualDialogue: { sessionId: 'benchmark', capturedAt: 2000, turns: Array.from({ length: count }, (_, i) => ({ id: `t${i}`, speaker: i % 2 ? 'candidate' : 'interviewer', label: i % 2 ? '我' : '面试官', timestamp: i, text: `第${i}条实际发言：${i % 5 ? '沟通需求与用户反馈。' : '会员迁移需要明确用户访谈依据和取舍。'}`.repeat(8) })) } }
  for (let i = 0; i < 5; i++) assemblePrompt(workspace, request)
  const timings = []
  for (let i = 0; i < 50; i++) { const start = performance.now(); assemblePrompt(workspace, request); timings.push(performance.now() - start) }
  timings.sort((a, b) => a - b)
  report.results.push({ scheme, turns: count, samples: timings.length, medianMs: (timings[24] + timings[25]) / 2, p95Ms: timings[47], maxMs: timings.at(-1) })
}
const output = path.join(root, 'work/0.5.15/conversation-memory')
await mkdir(output, { recursive: true }); await writeFile(path.join(output, 'performance.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
