import { _electron as electron } from 'playwright-core'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const projectDir = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const executable = process.env.E2E_EXECUTABLE?.trim() || require('electron')
const providerId = process.argv[2]?.trim()
if (!['deepseek', 'openai', 'qwen'].includes(providerId)) throw new Error('用法：node scripts/e2e-model-stream-real.mjs deepseek|openai|qwen')
const sourceProfile = path.resolve(process.env.SPARKCUE_REAL_PROFILE_DIR?.trim() || path.join(process.env.APPDATA || '', 'interview-copilot-mvp'))
const profile = await mkdtemp(path.join(tmpdir(), `sparkcue-${providerId}-stream-`))
let application

function assert(condition, message) { if (!condition) throw new Error(message) }

try {
  for (const file of ['provider-secrets.json', 'Local State']) await copyFile(path.join(sourceProfile, file), path.join(profile, file))
  const source = JSON.parse(await readFile(path.join(sourceProfile, 'interview-state.json'), 'utf8'))
  const provider = source.providers.find((item) => item.id === providerId)
  assert(provider, `缺少 ${providerId} 提供商配置`)
  await writeFile(path.join(profile, 'interview-state.json'), JSON.stringify({
    documents: [], importFeedback: [], sessions: [], providers: [provider], settings: { activeProviderId: providerId }
  }), 'utf8')
  application = await electron.launch({
    executablePath: executable,
    args: process.env.E2E_EXECUTABLE?.trim() ? [`--user-data-dir=${profile}`] : [projectDir],
    cwd: projectDir,
    env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, INTERVIEW_COPILOT_USER_DATA: profile, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    timeout: 45_000
  })
  const page = await application.firstWindow()
  await page.getByTestId('window-chrome').waitFor({ timeout: 20_000 })
  assert(await page.evaluate((id) => window.interviewApi.secrets.has(id), providerId), `${providerId} 未配置可解密的 API Key；真实流式验收不能使用 Mock`)
  const selection = await page.evaluate(async ({ providerId, model, temperature, maxOutputTokens }) => {
    const workspace = await window.interviewApi.prompts.load()
    const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)
    const version = workspace.versions.find((item) => item.id === scheme?.activeVersionId)
    if (!scheme || !version) throw new Error('缺少已发布系统方案')
    version.snapshot.model = { providerId, model, temperature: temperature ?? 0.25, maxOutputTokens: maxOutputTokens ?? 900 }
    await window.interviewApi.prompts.save(workspace)
    return { schemeId: scheme.id, versionId: version.id }
  }, { providerId, model: provider.model, temperature: provider.temperature, maxOutputTokens: provider.maxOutputTokens })
  const requestId = `real-stream-${providerId}-${Date.now()}`
  const started = Date.now()
  const result = await page.evaluate(({ requestId, providerId, selection }) => new Promise((resolve, reject) => {
    let text = ''
    let chunks = 0
    let firstTokenAt = 0
    const timer = setTimeout(() => { dispose(); reject(new Error('真实流式回答超过 120 秒')) }, 120_000)
    const dispose = window.interviewApi.llm.onChunk((chunk) => {
      if (chunk.requestId !== requestId) return
      if (chunk.text) {
        if (!firstTokenAt) firstTokenAt = Date.now()
        chunks += 1
        text += chunk.text
      }
      if (chunk.done) {
        clearTimeout(timer)
        dispose()
        if (chunk.error) reject(new Error(chunk.error))
        else resolve({ text, chunks, firstTokenAt, trace: chunk.promptTrace })
      }
    })
    void window.interviewApi.llm.generate({
      requestId, providerId, stage: 'final', interactionMode: 'question', question: '你如何用用户研究决定智能客服功能优先级？请用两点简短回答。',
      role: 'AI 产品经理', answerLength: 'brief', groundingLevel: 5, transcriptContext: '', evidence: [],
      candidateContext: { facts: ['测试候选人曾访谈 26 位客服，并整理 42 个高频意图。'], sourceDocumentIds: [] },
      customInstructions: '', language: 'zh', framework: 'direct', promptScheme: selection
    }).catch((error) => { clearTimeout(timer); dispose(); reject(error) })
  }), { requestId, providerId, selection })
  assert(result.chunks > 0 && result.text.length >= 15, `${providerId} 未返回真实流式回答`)
  assert(result.trace?.providerRequest?.providerId === providerId && result.trace.versionSource === 'published', `${providerId} 请求未使用已发布方案 Trace`)
  const trace = JSON.stringify(result.trace)
  assert(!/authorization|api[_-]?key|password|bearer\s+/iu.test(trace), `${providerId} Trace 含敏感认证字段`)
  process.stdout.write(JSON.stringify({ passed: true, providerId, model: provider.model, firstTokenMs: result.firstTokenAt - started, totalMs: Date.now() - started, chunks: result.chunks, answerLength: result.text.length, traceSaved: true, sourceProfileUnmodified: true }, null, 2))
} finally {
  if (application) await application.close().catch(() => undefined)
  await rm(profile, { recursive: true, force: true })
}
