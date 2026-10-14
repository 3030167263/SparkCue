import { readFile, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..'), dir = path.join(root, 'work/0.5.8/real')
const ledger = JSON.parse(await readFile(path.join(dir, 'assessment.json'), 'utf8'))
const median = (values) => { const v = values.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2 : null }
const groups = Object.fromEntries([
  ['legacy', (r) => r.id.startsWith('legacy-')],
  ['natural-cold', (r) => r.id.startsWith('natural-') && r.id.endsWith('cold')],
  ['natural-warm', (r) => r.id.startsWith('natural-') && r.id.endsWith('warm')],
  ['retuned', (r) => r.category === 'retuned'],
  ['personal', (r) => r.category === 'personal']
].map(([name, filter]) => {
  const rows = ledger.results.filter(filter)
  return [name, { count: rows.length, firstTokenMedianMs: median(rows.map((r) => r.firstTokenMs)), firstSentenceMedianMs: median(rows.map((r) => r.firstSentenceMs)), completionMedianMs: median(rows.map((r) => r.completionMs)),
    bodyCharactersMedian: median(rows.map((r) => r.body.length)), outputTokensMedian: median(rows.map((r) => r.tokenUsage?.outputTokens)), cachedInputTokensMedian: median(rows.map((r) => r.tokenUsage?.cachedInputTokens)),
    supportParsedBeforeFix: rows.filter((r) => r.doneChunk?.speechSupport?.status === 'complete').length,
    supportMissing: rows.filter((r) => r.doneChunk?.speechSupport?.warnings?.some((w) => w.includes('缺少完整'))).length,
    supportMalformedBeforeFix: rows.filter((r) => r.doneChunk?.speechSupport?.status === 'invalid' && !r.doneChunk.speechSupport.warnings.some((w) => w.includes('缺少完整'))).length,
    errors: rows.filter((r) => r.error || r.doneChunk?.error).length }]
}))
const ratings = ledger.judges.flatMap((j) => Array.isArray(j.ratings) ? j.ratings : [])
const delta = groups.retuned.firstSentenceMedianMs - groups.legacy.firstSentenceMedianMs
const summary = { generatedAt: new Date().toISOString(), calls: ledger.attempts.length, elapsedMinutes: (Math.max(...ledger.attempts.map((a) => a.endedAt || a.startedAt)) - ledger.firstCallAt) / 60000,
  concurrencyLimit: 2, retries: ledger.attempts.filter((a) => a.id.endsWith('-retry1')).length, sourceProfileUnmodified: ledger.sourceProfileUnmodified, model: 'deepseek-flash', groups,
  preparationReady: ledger.preparations.filter((p) => p.phase === 'ready').length,
  auxiliaryJudgments: { requested: ledger.judges.length, validResponses: ledger.judges.filter((j) => Array.isArray(j.ratings)).length, ratedAnswers: ratings.length,
    naturalnessMedianOld: median(ratings.filter((r) => r.id.startsWith('legacy-')).map((r) => r.n)), naturalnessMedianNew: median(ratings.filter((r) => r.id.startsWith('natural-')).map((r) => r.n)),
    flagged: ratings.filter((r) => r.f || r.r < 3 || r.n < 3), note: 'Model ratings only; not objective proof or a complete human review.' },
  latencyGate: { passed: delta <= 0, deltaMs: delta, note: 'Matched 30 scenarios/model/length; measured in successive batches, not a statistical causal proof. Final parser correction replayed locally, not an extra matrix.' },
  acceptance: 'Personal-use candidate approved by user; not unrestricted final acceptance.' }
await writeFile(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify(summary, null, 2))

const bundle = await build({ stdin: { contents: `export { createDefaultState } from './src/shared/defaults'; export { naturalDefaultSnapshot } from './src/shared/prompts/naturalAnswerPrompts'; export { createPromptWorkspaceFromState } from './src/shared/promptWorkspace'; export { preparePromptExecution } from './src/main/services/promptRuntime'; export { installNaturalAnswerScheme } from './src/shared/prompts/naturalAnswerPrompts'`, resolveDir: root }, bundle: true, format: 'esm', platform: 'node', write: false })
const h = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)
const snapshot = h.naturalDefaultSnapshot({ providerId: 'deepseek', model: 'deepseek-flash', temperature: .25, maxOutputTokens: 1536 })
const md = ['# SparkCue 0.5.8 提示词清单与使用说明', '', '这是本次源码的默认模板原文。已发布方案、个人自定义和历史答案保持独立；软件中“AI将看到什么”才是某次请求的实际内容。', '',
  '## 使用入口', '', '设置 → AI回答 → 启用自然口语方案。新方案沿用当前已发布方案的提供商；选择DeepSeek时默认Flash实时、独立Pro后台准备，当前为演示模型时不会自动切成云端。十档为具体到发散，事实补充权限独立。新方案输出上限至少1536 Token，正文时长不变，额外余量用于核实清单。个人表达学习默认关闭；设置 → AI回答 → 高级模式 → 个人表达可开启、查看样本、排除、清空和回滚。', '',
  '## 十档原文', '', ...Object.values(snapshot.groundingPrompts).flatMap((p) => [`### ${p.level}档 · ${p.name}`, '', '```markdown', p.prompt, '```', '']),
  '## 默认模块原文', '', ...snapshot.modules.flatMap((m) => [`### ${m.label}`, '', `作用：${m.description}`, '', '```text', m.content || '（默认空白，可在自定义方案中添加）', '```', '']),
  '## 事实与候选内容', '', '围绕已确认经历的行动、沟通、判断和定性结果可以作为待核实候选内容；新公司、学历、独立项目、身份和具体业绩数字不能无依据补写。辅助清单解析成功仅证明格式和锚点可定位，不证明行动真的发生。清单缺失或格式错误时仍保留候选稿并显示待核实状态。不得不经核实直接把补充内容当作个人事实。', '',
  '## 快速模型的边界', '', '短句、重点前置、内在STAR、稳定前缀与异步准备能减少额外等待和表述负担，但提示词不能让Flash变成Pro，也不能保证每档/每题都产生明显不同内容。文本转写不能可靠还原对方情绪或音色。', ''].join('\n')
await writeFile(path.join(root, 'docs/SparkCue-0.5.8-提示词清单.md'), md)
const state = h.createDefaultState(), workspace = h.installNaturalAnswerScheme(h.createPromptWorkspaceFromState(state, 1), snapshot.model, undefined, 2)
const request = { requestId: 'benchmark', providerId: 'deepseek', stage: 'final', question: '请说明个人行动和判断。', role: '产品经理', answerLength: 'standard', groundingLevel: 5, language: 'zh', framework: 'direct', transcriptContext: '面试官：想了解你的贡献。'.repeat(10), customInstructions: '', evidence: [{ documentId: 'cv', documentType: 'resume', documentName: '测试简历', quote: '负责产品需求拆解与验证，协调研发和设计。'.repeat(150), score: 1 }], candidateContext: { name: '测试人', facts: ['负责产品需求拆解与验证。'], sourceDocumentIds: ['cv'] }, promptScheme: { schemeId: 'scheme-sparkcue-natural-0.5.8', versionId: 'version-sparkcue-natural-0.5.8-v1' } }
const durations = []
for (let i = 0; i < 1100; i++) { const start = performance.now(); h.preparePromptExecution(workspace, state, { ...request, groundingLevel: i % 10 + 1 }); if (i >= 100) durations.push(performance.now() - start) }
durations.sort((a, b) => a - b)
const performanceReport = { samples: durations.length, p95Ms: durations[Math.ceil(durations.length * .95) - 1], typicalInputCharacters: request.evidence[0].quote.length, scope: 'Composer/provider-body/redaction only; excludes disk, audio, network and model generation.', passed: durations[Math.ceil(durations.length * .95) - 1] <= 20 }
await writeFile(path.join(dir, 'assembly-performance.json'), JSON.stringify(performanceReport, null, 2))
console.log(JSON.stringify(performanceReport, null, 2))
