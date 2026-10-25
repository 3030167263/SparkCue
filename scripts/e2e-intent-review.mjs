import { _electron as electron } from 'playwright-core'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
import { waitForCondition } from './lib/wait-for-condition.mjs'

const root = path.resolve(import.meta.dirname, '..'), profile = await mkdtemp(path.join(tmpdir(), 'sparkcue-intent-review-'))
const artifacts = process.env.SPARKCUE_E2E_ARTIFACT_DIR || path.join(root, 'work/0.5.15/intent-review'); await mkdir(artifacts, { recursive: true })
const compiled = await build({ stdin: { contents: "export {createDefaultState} from './src/shared/defaults';", resolveDir: root, loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node' })
const api = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
const requests = [], question = '我听下来更像团队的结果，你个人那部分呢？'
let failNext = true
const server = http.createServer(async (req, res) => {
  let raw = ''; for await (const chunk of req) raw += chunk
  requests.push(JSON.parse(raw))
  res.writeHead(200, { 'Content-Type': 'application/json' })
  const items = failNext ? [{ segmentId: 'not-in-transcript', quote: '虚构原文' }] : [{ segmentId: 'q', quote: '你个人那部分', reason: '对方可能在核实个人职责而非要求重讲项目', suggestedFocus: '先区分个人验证职责和团队结果' }]
  failNext = false
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items }) } }] }))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const state = api.createDefaultState()
state.settings.asr.localAutoStart = false
state.providers.push({ id: 'review-fixture', name: '复盘协议夹具', kind: 'openai-compatible', endpoint: `http://127.0.0.1:${server.address().port}/v1/chat/completions`, model: 'fixture-review', enabled: true, temperature: 0, maxOutputTokens: 1800 })
state.settings.modelBindings = { preparation: { providerId: 'review-fixture', modelId: 'fixture-review' } }
const jd = { id: 'jd', rootId: 'jd', shortId: 'JD-REVIEW', version: 1, type: 'job-description', name: '甲公司JD', content: '甲公司产品岗位，负责需求验证。', contentHash: 'j' }
const cv = { ...jd, id: 'cv', rootId: 'cv', shortId: 'CV-REVIEW', type: 'resume', name: '合成简历', content: '负责产品需求验证。', contentHash: 'c' }
state.documents = [jd, cv].map((doc) => ({ ...doc, createdAt: 1 }))
state.sessions = [{ id: 's', title: '合成意图复盘', targetRole: '产品经理', startedAt: 1, endedAt: 10, documentIds: ['jd', 'cv'],
  bindingSnapshot: { capturedAt: 1, primaryResume: cv, supplementaryResumes: [], jobDescription: jd },
  transcripts: [{ id: 'q', speaker: 'interviewer', kind: 'final', text: question, timestamp: 2 }, { id: 'a', speaker: 'candidate', kind: 'final', text: '我负责需求验证，开发由同事完成。', timestamp: 3 }],
  answers: [{ id: 'answer', question, answer: 'AI建议不是本人实际说过的话', outline: '', evidence: [], answerLength: 'brief', evidenceScore: 0, confidenceScore: 0, basis: 'general', createdAt: 2 }] }]
await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify(state))
await writeFile(path.join(profile, 'window-privacy.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F12' }))
const report = { passed: false, paidCalls: 0, realModelQualityValidated: false, checks: [], errors: [] }
let app, page
try {
  app = await electron.launch({ executablePath: process.env.E2E_EXECUTABLE || createRequire(import.meta.url)('electron'), args: process.env.E2E_EXECUTABLE ? [] : [root], cwd: root, env: { ...process.env, INTERVIEW_COPILOT_USER_DATA: profile, APPDATA: profile, LOCALAPPDATA: profile }, timeout: 45000 })
  page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', (error) => report.errors.push(error.message))
  await page.getByTestId('window-chrome').waitFor()
  await page.evaluate(() => window.interviewApi.secrets.set('review-fixture', 'local-fixture-only'))
  await page.getByLabel('1 场可选意图核对', { exact: true }).waitFor()
  await page.locator('.sidebar .history-nav').click()
  await page.getByRole('tab', { name: /意图核对/ }).click()
  await page.getByRole('button', { name: 'AI 挑选意图疑点', exact: true }).click()
  await page.getByText(/核对未完成：.*原文/).waitFor()
  assert.equal(requests.length, 1)
  assert.equal((await page.evaluate(() => window.interviewApi.state.load())).sessions[0].intentReview, undefined)
  report.checks.push('invalid-source-result-fails-without-automatic-retry-or-history-overwrite')
  await page.getByRole('button', { name: 'AI 挑选意图疑点', exact: true }).click()
  await page.getByLabel('意图纠正 1', { exact: true }).waitFor()
  await page.getByLabel('意图纠正 1', { exact: true }).fill('不要重讲项目；先说本人需求验证的职责与边界。')
  await page.getByRole('button', { name: '确认这个重点', exact: true }).click()
  await page.getByText('已确认；仅相同岗位资料的下一次回答会参考。', { exact: true }).waitFor()
  assert.equal(requests.length, 2)
  assert.ok(!JSON.stringify(requests).includes('AI建议不是本人实际说过的话'))
  assert.ok(JSON.stringify(requests).includes('我负责需求验证，开发由同事完成'))
  assert.equal(await page.getByLabel('1 场可选意图核对', { exact: true }).count(), 0)
  const request = { requestId: 'preview', providerId: 'mock', question: '然后呢', role: '产品', stage: 'final', answerLength: 'brief', groundingLevel: 5, transcriptContext: '', evidence: [], language: 'zh', framework: 'direct', customInstructions: '', materialContext: { documentIds: [], jobDescriptionId: 'jd' } }
  const preview = await page.evaluate((request) => window.interviewApi.llm.preview({ request, source: 'published' }), request)
  assert.ok(preview.modules.find((item) => item.id === 'runtime-intent-corrections' && item.included)?.content.includes('不要重讲项目'))
  assert.equal(requests.length, 2)
  report.checks.push('selected-model-actual-speech-only-confirmation-badge-and-request-preview')
  for (const [width, height, zoom] of [[1366, 768, 1], [1920, 1080, 1], [1366, 768, 1.25]]) {
    await app.evaluate(({ BrowserWindow }, size) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(size[0], size[1]); win.webContents.setZoomFactor(size[2]) }, [width, height, zoom])
    await page.waitForTimeout(200)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    await page.getByLabel('意图纠正 1', { exact: true }).scrollIntoViewIfNeeded()
    const image = await app.evaluate(async ({ BrowserWindow }) => (await (()=>{const w=BrowserWindow.getAllWindows()[0];w.show();w.focus();w.webContents.invalidate();return w.webContents.capturePage(undefined,{stayAwake:true})})()).toDataURL())
    await writeFile(path.join(artifacts, `review-${width}-${zoom}.png`), Buffer.from(image.split(',')[1], 'base64'))
  }
  await page.getByRole('button', { name: '撤回采用', exact: true }).click()
  await page.getByText('已忽略或撤回；不会再用于新回答。', { exact: true }).waitFor()
  const withdrawn = await page.evaluate((request) => window.interviewApi.llm.preview({ request, source: 'published' }), request)
  assert.equal(withdrawn.modules.find((item) => item.id === 'runtime-intent-corrections')?.included, false)
  const saved = await page.evaluate(() => window.interviewApi.state.load())
  assert.deepEqual(saved.sessions[0].transcripts, state.sessions[0].transcripts)
  assert.equal(saved.sessions[0].answers[0].answer, state.sessions[0].answers[0].answer)
  assert.equal(requests.length, 2)
  report.checks.push('withdrawal-stops-next-request-reference-without-rewriting-originals')
  assert.deepEqual(report.errors, []); report.passed = true
} catch (error) { report.error = error.stack; if (page) await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {}); process.exitCode = 1 }
finally { if (app) await app.close().catch(() => {}); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await writeFile(path.join(artifacts, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2)) }
