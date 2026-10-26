import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
const root = path.resolve(import.meta.dirname, '..'), folder = path.join(root, 'work/0.5.19/real')
const review = JSON.parse(await readFile(path.join(folder, 'structural-review-v2.json'), 'utf8'))
const bundled = await build({ stdin: { contents: "export {validatePreparationModule,preparationRunContext} from './src/shared/preparationWorkbench'", resolveDir: root }, bundle: true, write: false, format: 'esm', platform: 'node' })
const { validatePreparationModule, preparationRunContext } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`)
const rows = [], timings = [], contexts = [], extracts = []
for (const row of review.rows) {
  const evidence = JSON.parse(await readFile(path.join(folder, 'results-v2', row.file), 'utf8')), run = evidence.run
  const failures = [], ready = Object.values(run.modules).filter((module) => module.phase === 'ready')
  for (let repeat = 0; repeat < 20; repeat++) {
    const start = performance.now()
    for (const module of ready) try { validatePreparationModule({ module: module.id, items: module.items, ...(module.questions ? { questions: module.questions } : {}) }, run.anchors, run.options.questionCount) } catch (error) { if (!repeat) failures.push(error.message) }
    timings.push(performance.now() - start)
  }
  const protectedParameters = run.requests.every((request) => request.model === row.model && request.body.model === row.model && request.body.stream === true && request.body.reasoning_effort === 'low' && !('max_tokens' in request.body))
  const quotes = new Map(run.anchors.map((anchor) => [anchor.id, anchor.quote]))
  const conflict = row.id !== 'followup-13' || ready.some((module) => ['gaps', 'directions', 'company'].includes(module.id) && module.items.some((item) => /冲突|不一致|待核|核对/u.test(item.text) && /2\.1/u.test(item.text + item.sourceIds.map((id) => quotes.get(id)).join('')) && /2\.7/u.test(item.text + item.sourceIds.map((id) => quotes.get(id)).join(''))))
  const body = preparationRunContext(run), originalQuoteCharacters = ready.flatMap((module) => module.items).flatMap((item) => item.sourceIds.map((id) => quotes.get(id) ?? '')).reduce((sum, text) => sum + text.length, 0)
  const uniqueQuoteCharacters = [...new Set(ready.flatMap((module) => module.items).flatMap((item) => item.sourceIds))].reduce((sum, id) => sum + (quotes.get(id)?.length ?? 0), 0)
  contexts.push({ id: row.id, model: row.model, originalQuoteCharacters, uniqueQuoteCharacters, savedQuoteCharacters: originalQuoteCharacters - uniqueQuoteCharacters, finalContextCharacters: body.length })
  rows.push({ ...row, latestValidatorPassed: failures.length === 0 && ready.length === 6, validatorFailures: failures, protectedParameters, conflictRetained: conflict })
  extracts.push(`\n## ${row.id} ${row.model} ${run.draft.round}`)
  for (const id of ['company', 'gaps']) for (const item of run.modules[id]?.items ?? []) extracts.push(`[${id}] ${item.text}`)
  for (const q of run.modules.questions?.questions ?? []) extracts.push(`[Q] ${q.question} / ${q.intent}`)
}
timings.sort((a, b) => a - b)
await writeFile(path.join(folder, 'local-audit-v2.json'), JSON.stringify({ paidCalls: 0, rows, contexts, localValidation: { samples: timings.length, scope: 'six-modules-validated-from-real-responses-local-replay', medianMs: timings[Math.floor(timings.length * .5)], p95Ms: timings[Math.floor(timings.length * .95)] } }, null, 2))
await writeFile(path.join(folder, 'business-review-extract-v2.md'), extracts.join('\n'))
console.log(JSON.stringify({ cases: rows.length, valid: rows.filter((row) => row.latestValidatorPassed && row.protectedParameters && row.validAnchors && row.coverage && row.conflictRetained).length, failures: rows.filter((row) => !row.latestValidatorPassed || !row.conflictRetained).map((row) => ({ id: row.id, model: row.model, failures: row.validatorFailures, conflict: row.conflictRetained })), localValidationP95Ms: timings[Math.floor(timings.length * .95)] }))
