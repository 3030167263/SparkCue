// Frozen R9 acceptance:40 primary cases; auxiliary allowance follows new explicit authorization.
// No search, tuning, case replacement, primary retries or repair retries.
import { _electron as electron } from 'playwright-core'
import { build } from 'esbuild'
import { copyFile, mkdir, readFile, writeFile, access } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import assert from 'node:assert/strict'
import { finalFacts, finalCases, candidateName, role, jd } from './fixtures/answer-0521-r9-holdout40.mjs'
const approved60 = process.argv.includes('--user-approved-r9-60'), approved40 = process.argv.includes('--user-approved-r9-40')
assert.equal(Number(approved60) + Number(approved40), 1, 'New explicit R9 authorization required')
const callLimit = approved60 ? 60 : 40, auxiliaryLimit = callLimit - 40
const root = path.resolve(import.meta.dirname, '..'), folder = path.join(root, 'work/0.5.21/r9-holdout40'), profile = path.join(folder, 'profile')
const ledger = path.join(folder, 'calls.jsonl'), oldLedger = path.join(root, 'work/0.5.21/r7-holdout40/calls.jsonl'), archive = path.join(root, 'dist/r9-candidate/win-unpacked/resources/app.asar')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const exists = async file => { try { await access(file); return true } catch (e) { if (e.code === 'ENOENT') return false; throw e } }
const used = async () => await exists(ledger) ? (await readFile(ledger, 'utf8')).trimEnd().split('\n').map(JSON.parse).filter(row => row.type === 'request').length : 0
const oldBytes = await readFile(oldLedger)
assert.equal(oldBytes.toString().trimEnd().split('\n').map(JSON.parse).filter(row => row.type === 'request').length, 41)
assert.equal(sha(oldBytes), '1a4324a1493e2e9e3e6205f05546dc84a6148e8ea807ed22b60729d7df37932a')
const r6Ledger = path.join(root, 'work/0.5.21/r6-holdout40/calls.jsonl')
const r6Hash = '1340e6ffec8eff1a1527f32e4350ebd6d8e915f1c4ab84b83de22e12b4e6609f'
assert.equal(sha(await readFile(r6Ledger)), r6Hash)
const r8Ledger = path.join(root, 'work/0.5.21/r8-holdout40/calls.jsonl')
const r8Hash = '011e130cbba169e15b3c9904f7e2acb929bc537b133cfbd2137945cafb6a4f4f'
assert.equal(sha(await readFile(r8Ledger)), r8Hash)
assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim(), '', 'Freeze source before calls')
assert.equal(execFileSync('git', ['diff', '025b0fa3c1a91119edac44a06d290ba0328e814d', 'HEAD', '--', 'src'], { cwd: root, encoding: 'utf8' }), '', 'Profile initialization must use frozen R9 product source')
assert.equal(sha(await readFile(archive)), '2533a44e4a1d227da037789dacd438176db03c4e4dd43f6da62b08359b440def', 'Use delivered R9 binary')
assert.equal(sha(await readFile(path.join(root, 'dist/r9-candidate/win-unpacked/windows.software.exe'))), 'f87cd5d61631fe48e7ab2ffaed2d03a00de67977d3df066669bab38d65b9d0a3')
const checkpoint = { campaign: 'sparkcue-0.5.21-r9-holdout40', limit: callLimit, primaryLimit: 40, auxiliaryLimit, searchLimit: 0,
  model: 'deepseek-flash', productCommit: '025b0fa3c1a91119edac44a06d290ba0328e814d', sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  asarSha256: sha(await readFile(archive)), fixtureSha256: sha(await readFile(path.join(root, 'scripts/fixtures/answer-0521-r9-holdout40.mjs'))), runnerSha256: sha(await readFile(import.meta.filename)), priorLedgerSha256: sha(oldBytes),
  facts: finalFacts, cases: finalCases, role, jd,
  authorization: 'User approved the R9 limit passed on the command line, including failures/cancellations/auxiliary.40 independent cases; auxiliary allowance is limit minus40. No search or tuning/retesting.',
  scope: 'Production assembler/transport/decoder/native panel, text only. Normal automatic support repair until the explicitly authorized auxiliary allowance; practice identifiers then suppress further auxiliary calls only. Missing support is retained, not treated as success.' }
await mkdir(folder, { recursive: true })
if (await exists(path.join(folder, 'manifest.json'))) assert.deepEqual(JSON.parse(await readFile(path.join(folder, 'manifest.json'), 'utf8')), checkpoint)
else {
  const compiled = await build({ stdin: { contents: `export {createDefaultState} from './src/shared/defaults';export {createPromptWorkspaceFromState} from './src/shared/promptWorkspace';export {installNaturalAnswerScheme,NATURAL_SCHEME_ID} from './src/shared/prompts/naturalAnswerPrompts';`, resolveDir: root }, write: false, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent' })
  const api = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
  await mkdir(profile, { recursive: true })
  for (const file of ['provider-secrets.json', 'Local State']) await copyFile(path.join(root, 'work/0.5.20/real/profile', file), path.join(profile, file))
  const previous = JSON.parse(await readFile(path.join(root, 'work/0.5.20/real/profile/interview-state.json'), 'utf8')), state = api.createDefaultState()
  state.providers = previous.providers; assert.ok(state.providers.some(item => item.id === 'deepseek'))
  state.providers.find(item => item.id === 'deepseek').model = checkpoint.model
  state.settings.asr = { ...state.settings.asr, mode: 'demo', localAutoStart: false }; state.settings.uiTheme = 'clear'; state.settings.captureProtection = false
  state.settings.activeProviderId = 'deepseek'; state.settings.modelBindings = { answer: { providerId: 'deepseek', modelId: checkpoint.model }, preparation: { providerId: 'mock', modelId: 'demo-interview-model' } }
  const workspace = api.installNaturalAnswerScheme(api.createPromptWorkspaceFromState(state, 1), { providerId: 'deepseek', model: checkpoint.model, temperature: .25, maxOutputTokens: 1600 }, { providerId: 'mock', model: 'demo-interview-model', temperature: .25, maxOutputTokens: 900 }, 2)
  workspace.currentSchemeId = api.NATURAL_SCHEME_ID
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify(state)); await writeFile(path.join(profile, 'prompt-workspace.json'), JSON.stringify(workspace))
  await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F23' }))
  // Reuse the shipped ledger protocol. Extend only the newly authorized allowance.
  const header = { type: 'campaign', id: 'sparkcue-0.5.20', modelLimit: 40, searchLimit: 0 }
  const authorization = { type: 'authorization', id: 'user-r9-fixed40-optional-support', additionalModelCalls: auxiliaryLimit, note: checkpoint.authorization }
  await writeFile(ledger, JSON.stringify(header) + '\n' + (auxiliaryLimit ? JSON.stringify(authorization) + '\n' : ''), { flag: 'wx' })
  await writeFile(path.join(folder, 'manifest.json'), JSON.stringify(checkpoint, null, 2), { flag: 'wx' })
}
const results = [], errors = [], startedAt = Date.now()
const env = { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile, SPARKCUE_0520_QA_LEDGER: ledger, SPARKCUE_0519_QA_LEDGER: '', SPARKCUE_EVALUATION_LEDGER: '' }
const app = await electron.launch({ executablePath: path.join(root, 'dist/r9-candidate/win-unpacked/windows.software.exe'), args: [], cwd: root, env, timeout: 60000 })
try {
  const main = await app.firstWindow(); await main.getByTestId('window-chrome').waitFor(); assert.equal(await main.evaluate(() => window.interviewApi.secrets.has('deepseek')), true)
  await main.evaluate(async () => {
    window.finalChunks = {}; window.finalReading = null; window.primaryFinished = {}
    window.interviewApi.llm.onChunk(chunk => {
      const list = window.finalChunks[chunk.requestId]; if (!list) return; list.push(chunk)
      if (window.finalReading?.generation.revisionId === chunk.requestId) {
        if (chunk.text) window.finalReading.answer += chunk.text
        if (chunk.speechSupport) window.finalReading.speechSupport = chunk.speechSupport
        if (chunk.done) { window.finalReading.generation.phase = chunk.error ? 'error' : 'complete'; window.finalReading.error = chunk.error ?? '' }
        void window.interviewApi.transparent.publish(window.finalReading)
      }
    })
    await window.interviewApi.media.setCompactInterview(true)
  })
  const until = Date.now() + 10000
  while (!app.windows().some(page => page.url().includes('surface=overlay')) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 50))
  const panel = app.windows().find(page => page.url().includes('surface=overlay')); assert.ok(panel)
  for (const row of finalCases) {
    const file = path.join(folder, `${row.id}.json`), sent = path.join(folder, `${row.id}.sent.json`)
    if (await exists(file)) { results.push(JSON.parse(await readFile(file, 'utf8'))); continue }
    if (await exists(sent)) { errors.push(`Unresolved prior submission:${row.id}; never resend`); break }
    const before = await used(), auxiliaryUsed = before - results.length
    if (before >= callLimit) { errors.push('R9 authorized call cap reached'); break }
    assert.ok(auxiliaryUsed >= 0 && auxiliaryUsed <= auxiliaryLimit)
    assert.equal(sha(await readFile(archive)), checkpoint.asarSha256)
    const selection = await main.evaluate(async policy => {
      let w = await window.interviewApi.prompts.load()
      w = (await window.interviewApi.prompts.configure({ schemeId: w.currentSchemeId, inferencePolicy: policy, notes: '固定验收指定的事实权限；不修改提示词。' })).workspace
      const scheme = w.schemes.find(item => item.id === w.currentSchemeId)
      return { schemeId: scheme.id, versionId: scheme.activeVersionId, configurationRevision: w.configuration.current[scheme.id] }
    }, row.policy ?? 'facts-first-inference')
    const auxiliarySuppressed = auxiliaryUsed >= auxiliaryLimit
    const requestId = `${auxiliarySuppressed ? 'preparation-practice-' : ''}r9fixed-${row.id}`
    await main.evaluate(async ({ id, question, level }) => {
      window.finalChunks[id] = []
      window.finalReading = { sessionId: id, transcripts: [], records: [], question, answer: '', outline: '', status: 'R9固定案例真实验收', error: '', answerLength: 'standard', groundingLevel: level, transcriptionPaused: false, generationPaused: false, generation: { turnId: id, revisionId: id, question, stage: 'final', phase: 'generating' } }
      await window.interviewApi.transparent.publish(window.finalReading)
    }, { id: requestId, question: row.question, level: row.level })
    await panel.locator(`[data-reading-version="${requestId}"]`).waitFor({ timeout: 10000 })
    const started = Date.now(), input = { requestId, providerId: 'deepseek', modelSelection: { providerId: 'deepseek', modelId: checkpoint.model }, question: row.question, interactionMode: row.interactionMode ?? 'question', groundingLevel: row.level, stage: 'final', answerLength: 'standard', role, transcriptContext: '', evidence: [{ documentId: 'jd-r9', documentName: '合成JD', documentType: 'job-description', quote: jd, score: 1 }], candidateContext: { name: candidateName, facts: finalFacts, sourceDocumentIds: ['cv-r9'] }, customInstructions: '', language: 'zh', framework: 'direct', promptScheme: selection,
      ...(row.dialogue ? { actualDialogue: { sessionId: requestId, capturedAt: started, turns: row.dialogue.map(([speaker, text], index) => ({ id: `${requestId}-${index}`, speaker, label: speaker === 'candidate' ? '我' : '面试官', text, timestamp: started - 1000 + index })) } } : {}), latencyContext: { origin: 'live-answer', questionFinalizedAt: started, contextReadyAt: started } }
    await writeFile(sent, JSON.stringify({ requestId, started, before, auxiliarySuppressed, sourceCommit: checkpoint.sourceCommit }), { flag: 'wx' })
    await main.evaluate(input => { void window.interviewApi.llm.generate(input).finally(() => { window.primaryFinished[input.requestId] = true }) }, input)
    let timeout = false, auxiliaryTimeout = false
    try { await main.waitForFunction(id => window.primaryFinished[id] && window.finalChunks[id].some(chunk => chunk.done), requestId, { timeout: 60000 }) }
    catch { timeout = true; await main.evaluate(id => window.interviewApi.llm.cancel(id), requestId) }
    if (!timeout && !auxiliarySuppressed) {
      try { await main.waitForFunction(id => {
        const chunks = window.finalChunks[id], done = chunks.find(chunk => chunk.done), support = [...chunks].reverse().find(chunk => chunk.speechSupport)?.speechSupport
        return done?.error || !support || support.status === 'complete' || support.parts && Object.values(support.parts).every(part => part === 'valid') || ['complete', 'failed', 'cancelled'].includes(support.repair?.state)
      }, requestId, { timeout: 25000 }) }
      catch { auxiliaryTimeout = true; await main.evaluate(id => window.interviewApi.llm.cancel(id), requestId) }
    }
    const first = await main.evaluate(id => window.finalChunks[id], requestId), answer = first.map(chunk => chunk.text ?? '').join('').trim()
    if (answer) await main.waitForFunction(id => window.finalChunks[id].some(chunk => chunk.runtimeLatency?.firstBodyVisibleAt), requestId, { timeout: 3000 }).catch(() => {})
    const chunks = await main.evaluate(id => window.finalChunks[id], requestId), done = chunks.find(chunk => chunk.done), support = [...chunks].reverse().find(chunk => chunk.speechSupport)?.speechSupport, after = await used()
    const result = { ...row, requestId, timeout, auxiliaryTimeout, auxiliarySuppressed, answer, error: done?.error, support, trace: done?.promptTrace, timings: chunks.filter(chunk => chunk.runtimeLatency).map(chunk => chunk.runtimeLatency), durationMs: Date.now() - started, callsBefore: before, callsAfter: after, primaryCalls: 1, auxiliaryCalls: after - before - 1, qualityJudgment: 'pending-post-run-business-review' }
    await writeFile(file, JSON.stringify(result, null, 2), { flag: 'wx' }); results.push(result)
    if (['r9-intro-3', 'r9-depth-1', 'r9-depth-10', 'r9-chat-3', 'r9-fact-3', 'r9-compound-1'].includes(row.id)) await panel.screenshot({ path: path.join(folder, `${row.id}-real.png`) })
    console.log(JSON.stringify({ id: row.id, characters: answer.length, error: result.error, timeout, auxiliaryCalls: result.auxiliaryCalls, repair: support?.repair?.state, callsUsed: after, firstVisibleMs: result.timings.find(t => t.firstBodyVisibleAt)?.firstBodyVisibleAt - started }))
    if (after - before < 1 || after - before > 2 || after - results.length > auxiliaryLimit) { errors.push(`Unexpected call count:${row.id}:${after - before}`); break }
    if (/余额不足|Insufficient Balance|401|403|402/iu.test(result.error ?? '')) { errors.push(result.error); break }
  }
} catch (error) { errors.push(error.stack); process.exitCode = 1 }
finally {
  const count = await used(); assert.ok(count <= callLimit); assert.equal(sha(await readFile(oldLedger)), checkpoint.priorLedgerSha256)
  assert.equal(sha(await readFile(r6Ledger)), r6Hash)
  assert.equal(sha(await readFile(r8Ledger)), r8Hash)
  const report = { campaign: checkpoint.campaign, startedAt, completedAt: Date.now(), casesCompleted: results.length, modelCalls: count, primaryCalls: results.length, auxiliaryCalls: count - results.length, searchCalls: 0, sourceCommit: checkpoint.sourceCommit, asarSha256: checkpoint.asarSha256, completed: results.length === 40 && !errors.length, qualityAccepted: false, results: results.map(({ trace, support, timings, ...rest }) => rest), errors }
  await writeFile(path.join(folder, `report-${Date.now()}.json`), JSON.stringify(report, null, 2)); await app.close().catch(() => {})
  console.log(JSON.stringify({ completed: results.length, callsUsed: count, errors }))
}
