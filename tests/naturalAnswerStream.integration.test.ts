import { createServer, type Server } from 'node:http'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenerateAnswerRequest, PersistedState, PromptWorkspace, StreamChunk } from '../src/shared/types'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { installNaturalAnswerScheme, NATURAL_SCHEME_ID, SPEECH_SUPPORT_DELIMITER } from '../src/shared/prompts/naturalAnswerPrompts'

const runtime = vi.hoisted(() => ({ state: undefined as PersistedState | undefined, workspace: undefined as PromptWorkspace | undefined }))
vi.mock('../src/main/services/storage', () => ({ loadState: async () => runtime.state, getSecret: async () => 'local-test-credential' }))
vi.mock('../src/main/services/promptStorage', () => ({ loadPromptWorkspace: async () => runtime.workspace }))
vi.mock('../src/main/services/speechSupportRepair', () => ({ cancelSpeechSupportRepair: vi.fn(), cancelSpeechSupportRepairs: vi.fn(), scheduleSpeechSupportRepair: vi.fn(async () => {}) }))
import { acknowledgeAnswerPresentation, cancelAnswer, generateAnswer, previewPrompt } from '../src/main/services/llm'

let server: Server | undefined
let captured: Record<string, unknown> | undefined
let fixtureFailure = ''
let connectionFailure = ''
let responseMode: 'valid' | 'invalid' | 'error' | 'slow' | 'empty' | 'crlf' = 'valid'
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const prose = '我负责产品需求拆解与验证。\n如果继续处理，我会先把反馈按问题类型整理，再选关键问题验证。'
beforeEach(async () => {
  responseMode = 'valid'; captured = undefined; fixtureFailure = ''; connectionFailure = ''
  const nativeFetch = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (...args) => {
    try { return await nativeFetch(...args) } catch (error) {
      connectionFailure = `${String(args[0])}: ${JSON.stringify((error as Error & { cause?: unknown }).cause)}`
      throw error
    }
  })
  server = createServer((request, response) => {
    let input = ''
    request.on('data', (chunk) => { input += chunk })
    request.on('end', () => { void (async () => {
      captured = JSON.parse(input)
      if (responseMode === 'error') { response.writeHead(429); response.end('rate limited'); return }
      // Each fixture owns a short-lived Windows server. Do not reuse a pooled
      // socket while the previous test tears its server down.
      response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'close' })
      if (responseMode === 'empty') { response.end('data: [DONE]\n\n'); return }
      const metadata = responseMode === 'invalid' ? '{invalid' : JSON.stringify({ citations: [1], supplements: [{ text: '我会先把反馈按问题类型整理，再选关键问题验证。', anchor: '', basis: 'general', kind: 'method', reason: '明确采用未来语气的方法' }], needsInput: [], intent: { act: 'question', focus: '本人行动', questionQuote: '你具体做了什么' } })
      const full = prose + SPEECH_SUPPORT_DELIMITER + metadata
      for (let index = 0; index < full.length && !response.destroyed; index += 5) {
        response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: full.slice(index, index + 5) } }] })}${responseMode === 'crlf' ? '\r\n\r\n' : '\n\n'}`)
        await pause(responseMode === 'slow' ? 30 : 1)
      }
      if (!response.destroyed) response.end(`data: ${JSON.stringify({ model: 'local-natural', usage: { prompt_tokens: 600, completion_tokens: 120, prompt_cache_hit_tokens: 300 }, choices: [{ delta: {}, finish_reason: 'stop' }] })}`)
    })().catch((error) => { fixtureFailure = String(error); response.destroy() }) })
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  runtime.state = createDefaultState()
  const provider = { ...runtime.state.providers[0], id: 'local-natural', name: 'Local protocol test', kind: 'openai-compatible' as const, endpoint: `http://127.0.0.1:${port}/chat/completions`, model: 'local-natural' }
  runtime.state.providers.push(provider)
  runtime.workspace = installNaturalAnswerScheme(createPromptWorkspaceFromState(runtime.state, 1), { providerId: provider.id, model: provider.model, temperature: .25, maxOutputTokens: 900 }, undefined, 2)
  runtime.workspace.currentSchemeId = NATURAL_SCHEME_ID
})
afterEach(async () => { server?.closeAllConnections(); await new Promise<void>((resolve) => server ? server.close(() => resolve()) : resolve()); server = undefined; vi.restoreAllMocks() })

function request(id: string): GenerateAnswerRequest {
  return { requestId: id, providerId: 'local-natural', stage: 'final', question: '请说明你具体做了什么', role: '产品经理', groundingLevel: 1, answerLength: 'standard',
    transcriptContext: '面试官：你参与过产品验证。', customInstructions: '', language: 'zh', framework: 'star',
    candidateContext: { facts: ['负责产品需求拆解与验证，并整理用户反馈。'], sourceDocumentIds: ['cv'] },
    evidence: [{ documentId: 'cv', documentName: '简历', documentType: 'resume', quote: '负责产品需求拆解与验证，并整理用户反馈。', score: 1 }] }
}
function windowFor(chunks: StreamChunk[], tap?: (chunk: StreamChunk) => void): BrowserWindow {
  return { isDestroyed: () => false, webContents: { send: (_channel: string, chunk: StreamChunk) => { chunks.push(chunk); tap?.(chunk) } } } as unknown as BrowserWindow
}
describe('natural prose over real local HTTP/SSE transport', () => {
  it('emits prose before support, keeps preview identical and returns grounded but unconfirmed supplements', async () => {
    const chunks: StreamChunk[] = [], input = request('stream-valid')
    const preview = await previewPrompt({ source: 'published', request: input })
    await generateAnswer(windowFor(chunks), input)
    const done = chunks.find((chunk) => chunk.done)!
    expect(captured).toEqual(preview.providerRequest.body)
    expect(chunks.filter((chunk) => !chunk.done).map((chunk) => chunk.text).join('').trim()).toBe(prose)
    expect(done.error).toBeUndefined()
    expect(done.speechSupport?.status).toBe('complete')
    expect(done.speechSupport?.supplements[0].status).toBe('pending-confirmation')
    expect(done.promptTrace?.runtimeLatency?.firstMeaningfulSentenceAt).toBeGreaterThan(0)
    expect(done.promptTrace?.runtimeLatency?.firstBodyCharacterAt).toBeGreaterThanOrEqual(done.promptTrace!.runtimeLatency!.firstTokenAt!)
    expect(done.promptTrace?.runtimeLatency?.firstBodyVisibleAt).toBeUndefined()
    expect(acknowledgeAnswerPresentation(input.requestId, 1, 'main')).toBeUndefined()
    const presented = acknowledgeAnswerPresentation(input.requestId, Date.now(), 'panel')
    expect(presented?.presentationSurface).toBe('panel')
    expect(presented?.firstBodyVisibleAt).toBeGreaterThanOrEqual(presented!.firstBodyCharacterAt!)
    expect(acknowledgeAnswerPresentation(input.requestId, Date.now(), 'main')).toBeUndefined()
    expect(done.promptTrace?.tokenUsage).toEqual({ inputTokens: 600, outputTokens: 120, cachedInputTokens: 300 })
    expect(done.promptTrace?.finishReason).toBe('stop')
    expect(JSON.stringify(done.promptTrace)).not.toContain('local-test-credential')
  })
  it('keeps speech but never declares malformed auxiliary JSON verified', async () => {
    responseMode = 'invalid'
    const chunks: StreamChunk[] = []
    await generateAnswer(windowFor(chunks), request('bad-json'))
    expect(chunks.at(-1)?.error, `${fixtureFailure} ${connectionFailure}`).toBeUndefined()
    expect(chunks.map((chunk) => chunk.text).join('').trim()).toBe(prose)
    expect(chunks.at(-1)?.speechSupport?.status).toBe('invalid')
  })
  it('accepts CRLF and an unterminated final usage event', async () => {
    responseMode = 'crlf'
    const chunks: StreamChunk[] = []
    await generateAnswer(windowFor(chunks), request('crlf'))
    expect(chunks.at(-1)?.error).toBeUndefined()
    expect(chunks.map((chunk) => chunk.text).join('').trim()).toBe(prose)
    expect(chunks.at(-1)?.promptTrace?.tokenUsage?.outputTokens).toBe(120)
  })
  it('reports an empty model response as failure rather than false completion', async () => {
    responseMode = 'empty'
    const chunks: StreamChunk[] = []
    await generateAnswer(windowFor(chunks), request('empty'))
    expect(chunks.at(-1)?.error).toContain('未返回回答或需要补充的信息')
    expect(chunks.at(-1)?.speechSupport?.status).toBe('invalid')
  })
  it('cancels without a false completed answer, then cleans the next request', async () => {
    responseMode = 'slow'
    const chunks: StreamChunk[] = []
    await generateAnswer(windowFor(chunks, (chunk) => { if (chunk.text) cancelAnswer('cancel-natural') }), request('cancel-natural'))
    expect(chunks.find((chunk) => chunk.error)?.error, `${fixtureFailure} ${connectionFailure}`).toBeUndefined()
    expect(chunks.some((chunk) => chunk.text)).toBe(true)
    expect(chunks.some((chunk) => chunk.done)).toBe(false)
    responseMode = 'valid'
    const next: StreamChunk[] = []
    await generateAnswer(windowFor(next), request('after-cancel'))
    expect(next.map((chunk) => chunk.text).join('').trim()).toBe(prose)
    expect(next.at(-1)?.speechSupport?.status).toBe('complete')
  })
  it('returns a trace and unverified support for provider errors without modifying sessions', async () => {
    responseMode = 'error'
    const chunks: StreamChunk[] = [], sessions = runtime.state!.sessions
    await generateAnswer(windowFor(chunks), request('rate-limit'))
    expect(captured).toBeDefined()
    expect(chunks.at(-1)?.error).toContain('429')
    expect(chunks.at(-1)?.promptTrace?.levelMeaning).toBe('specificity')
    expect(chunks.at(-1)?.speechSupport?.status).toBe('invalid')
    expect(runtime.state!.sessions).toBe(sessions)
  })
})
