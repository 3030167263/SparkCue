import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
const root = path.resolve(import.meta.dirname, '..'), folder = path.join(root, 'work/0.5.19/real')
const followup = process.argv.includes('--v2'), resultFolder = path.join(folder, followup ? 'results-v2' : 'results'), suffix = followup ? '-v2' : ''
const cases = JSON.parse(await readFile(path.join(folder, followup ? 'frozen-cases-v2.json' : 'frozen-cases.json'), 'utf8'))
const rows = []
for (const name of (await readdir(resultFolder)).filter((name) => /^(?:holdout|followup)-\d+-deepseek-(?:flash|v4-pro)\.json$/u.test(name)).sort()) {
  const first = JSON.parse(await readFile(path.join(resultFolder, name), 'utf8'))
  const retry = name.replace(/\.json$/u, '.retry1.json')
  const retryEvidence = await readFile(path.join(resultFolder, retry), 'utf8').then(JSON.parse, () => undefined)
  const evidence = retryEvidence ?? first, run = evidence.run
  const testcase = cases.find((item) => item.id === evidence.id)
  const documents = new Map([...testcase.documents, ...run.search.results.filter((item) => item.contentAvailable).map((item) => ({ id: item.id, content: item.content }))].map((item) => [item.id, item]))
  const validAnchors = run.anchors.every((anchor) => documents.get(anchor.documentId)?.content.slice(anchor.start, anchor.end) === anchor.quote)
  const coverage = run.coverage.every((item) => item.totalCharacters === item.sentCharacters)
  rows.push({ id: evidence.id, model: evidence.modelId, file: retryEvidence ? retry : name, firstFile: name, firstPhase: first.run.phase, firstCalls: first.run.calls, firstBalanceFailure: /402|Insufficient Balance/iu.test(JSON.stringify(first.run.errors)), manualRetry: Boolean(retryEvidence), phase: run.phase, calls: run.calls, totalCaseCalls: first.run.calls + (retryEvidence?.run.calls ?? 0), validAnchors, coverage, search: run.search.phase, timing: run.timing, manualReview: 'pending' })
}
const receipt = (await readFile(path.join(folder, 'calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
const usage = { model: receipt.filter((row) => row.kind === 'model').length, search: receipt.filter((row) => row.kind === 'search').length }
await writeFile(path.join(folder, `structural-review${suffix}.json`), JSON.stringify({ usage, rows }, null, 2))
const content = []
for (const row of rows) {
  const { run } = JSON.parse(await readFile(path.join(resultFolder, row.file), 'utf8'))
  content.push(`## ${row.id} ${row.model} ${run.draft.company} ${run.draft.round} / ${row.phase} / ${row.calls}次`)
  for (const [id, module] of Object.entries(run.modules)) {
    content.push(`### ${id} ${module.phase}${module.error ? ` ${module.error}` : ''}`)
    for (const item of module.items) content.push(`- ${item.text} [${item.sourceIds.join(',')}]${item.question ? `\n  题目：${item.question}\n  意图：${item.intent}；维度：${item.dimension}\n  追问：${item.followUps.join('；')}` : ''}`)
  }
}
await writeFile(path.join(folder, `content-review${suffix}.md`), content.join('\n') + '\n')
console.log(JSON.stringify({ usage, models: [...new Set(rows.map((row) => row.model))].map((model) => ({ model, cases: rows.filter((row) => row.model === model).length, structuralComplete: rows.filter((row) => row.model === model && row.phase === 'complete' && row.validAnchors && row.coverage).length })) }))
