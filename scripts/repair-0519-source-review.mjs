// Resume validation of saved real first responses with the final validator.
// Only operations that have NOT used their one repair may make a new request.
// Original files are immutable; resumption is explicitly reported separately.
import { _electron as electron } from 'playwright-core'
import { build } from 'esbuild'
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { checkPreparationBalance } from './lib/0519-balance.mjs'
const root = path.resolve(import.meta.dirname, '..'), directory = path.join(root, 'work/0.5.19/real'), source = path.join(directory, 'profile'), ledger = path.join(directory, 'calls.jsonl')
const profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-0519-source-review-'))
for (const name of ['provider-secrets.json', 'Local State']) await copyFile(path.join(source, name), path.join(profile, name))
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({ settings: { captureProtection: false, asr: { mode: 'demo', localAutoStart: false } }, documents: [], sessions: [] }))
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F20' }))
async function bundledImport(contents) { const bundle = await build({ stdin: { contents, resolveDir: root }, bundle: true, write: false, platform: 'node', format: 'esm' }); return import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`) }
const { reservePreparationEvaluationRequest, preparationEvaluationUsage } = await bundledImport("export * from './src/main/services/preparationEvaluation'")
const { validatePreparationModule, PreparationModuleDecoder } = await bundledImport("export * from './src/shared/preparationWorkbench'")
process.env.SPARKCUE_0519_QA_LEDGER = ledger
const review = JSON.parse(await readFile(path.join(directory, 'structural-review-v2.json'), 'utf8'))
const targets = review.rows.filter((row) => row.model === 'deepseek-v4-pro' && ['followup-04', 'followup-08', 'followup-15'].includes(row.id))
assert.equal(targets.length, 3)
const app = await electron.launch({ executablePath: path.join(root, 'dist/win-unpacked/windows.software.exe'), args: [], env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 60000 })
try {
  await app.firstWindow(); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide())
  const balance = await checkPreparationBalance(app); console.log(JSON.stringify({ balanceCheck: balance }))
  if (!balance.available) throw new Error('账户仍不可用，停止补验；未发送模型请求。')
  const encrypted = JSON.parse(await readFile(path.join(source, 'provider-secrets.json'), 'utf8')).deepseek
  for (const row of targets) {
    const baseFile = path.join(directory, 'results-v2', row.file.replace(/(?:\.retry1)?\.json$/u, '.validator-repair.json'))
    const previous = await readFile(baseFile, 'utf8').then(JSON.parse, () => undefined)
    const file = process.argv.includes('--balance-retry') && previous?.acceptanceReplay?.status === 402 ? baseFile.replace(/\.json$/u, '.balance-retry1.json') : baseFile
    if (await readFile(file).then(() => true, () => false)) continue
    const evidence = JSON.parse(await readFile(path.join(directory, 'results-v2', row.file), 'utf8')), run = structuredClone(evidence.run)
    assert.equal(run.calls, 1, 'Cannot grant a second repair to an operation that already repaired')
    assert.ok(!run.repairUsed)
    const failures = []
    for (const module of Object.values(run.modules)) try { validatePreparationModule({ module: module.id, items: module.items, ...(module.questions ? { questions: module.questions } : {}) }, run.anchors, run.options.questionCount) } catch (error) { failures.push({ id: module.id, reason: error.message }) }
    assert.ok(failures.length)
    const originalBody = run.requests[0].body
    const originalPrompt = originalBody.messages.map((message) => message.content).join('\n\n')
    const repairPrompt = `${originalPrompt}\n\n仅修复以下失败或缺失模块，不重复其他模块：${failures.map((item) => item.id).join('、')}。错误：${JSON.stringify(failures.map((item) => item.reason))}。严格使用已有片段编号。`
    const body = { ...originalBody, messages: [{ role: 'user', content: repairPrompt }] }
    assert.equal(body.model, row.model); assert.equal(body.stream, true)
    assert.ok((await preparationEvaluationUsage(ledger)).model < 156)
    await reservePreparationEvaluationRequest('https://api.deepseek.com/chat/completions')
    const startedAt = Date.now()
    const response = await app.evaluate(async ({ safeStorage }, input) => {
      const key = safeStorage.decryptString(Buffer.from(input.encrypted, 'base64'))
      const response = await fetch('https://api.deepseek.com/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(input.body), signal: AbortSignal.timeout(600000), redirect: 'error' })
      return { status: response.status, text: await response.text() }
    }, { encrypted, body })
    const decoder = new PreparationModuleDecoder(), errors = [], repaired = []
    if (response.status === 200) for (const event of response.text.split(/\r?\n/u)) {
      if (!event.startsWith('data:') || event.includes('[DONE]')) continue
      const chunk = JSON.parse(event.slice(5)), choice = chunk.choices?.[0], content = choice?.delta?.content
      if (choice?.finish_reason && choice.finish_reason !== 'stop') errors.push(`finish_reason=${choice.finish_reason}`)
      if (!content) continue
      for (const module of decoder.feed(content)) try { const valid = validatePreparationModule(module, run.anchors, run.options.questionCount); run.modules[valid.id] = valid; repaired.push(valid.id) } catch (error) { errors.push(error.message) }
    } else errors.push(`HTTP ${response.status}`)
    for (const failure of failures) if (!repaired.includes(failure.id)) errors.push(`${failure.id}未修复`)
    run.calls++; run.repairUsed = true
    run.requests.push({ ...run.requests[0], body })
    run.phase = errors.length ? 'partial' : 'complete'
    run.errors.push(...errors)
    const record = { ...evidence, run, complete: run.phase === 'complete', manualReview: 'pending', acceptanceReplay: { sourceFile: row.file, ...(file !== baseFile ? { previousTransportFailureFile: path.basename(baseFile), previousTransportStatus: previous.acceptanceReplay.status } : {}), finalAsarSha256: createHash('sha256').update(await readFile(path.join(root, 'dist/win-unpacked/resources/app.asar'))).digest('hex'), mechanism: 'saved-real-first-response-revalidated-then-original-model-unused-single-repair', initialFailures: failures, startedAt, elapsedMs: Date.now() - startedAt, status: response.status, rawSse: response.text, repaired, errors } }
    await writeFile(file, JSON.stringify(record, null, 2))
    console.log(JSON.stringify({ id: row.id, model: row.model, phase: run.phase, calls: run.calls, elapsedMs: record.acceptanceReplay.elapsedMs, repaired, errors }))
    if (response.status === 402) { console.log('STOP: account balance error; no further repair requests.'); break }
  }
} finally { await app.close().catch(() => {}) }
