import { createServer, type Server } from 'node:http'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenerateAnswerRequest, PersistedState, PromptWorkspace, StreamChunk } from '../src/shared/types'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { installNaturalAnswerScheme, NATURAL_SCHEME_ID, SPEECH_SUPPORT_DELIMITER } from '../src/shared/prompts/naturalAnswerPrompts'
import { spokenFactUnits } from '../src/shared/spokenFacts'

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
let responseOverride: string | undefined
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const prose = '我负责产品需求拆解与验证。\n如果继续处理，我会先把反馈按问题类型整理，再选关键问题验证。'
beforeEach(async () => {
  responseMode = 'valid'; responseOverride = undefined; captured = undefined; fixtureFailure = ''; connectionFailure = ''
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
      const full = responseOverride ?? prose + SPEECH_SUPPORT_DELIMITER + metadata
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
  // Legacy transport cases intentionally exercise protocol2. Protocol3 has its own case below.
  runtime.workspace.versions.find((item) => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find((item) => item.id === 'verified-personal-statements')!.enabled = false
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
  it('sends the factual task contract and verifies an unspoken role prefix using the same source event', async () => {
    runtime.workspace!.versions.find(item => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find(item => item.id === 'verified-personal-statements')!.enabled = true
    const input: GenerateAnswerRequest = { ...request('candidate-content-r10-http'), question: 'YQ中你本人做了哪些工作？', evidence: [],
      candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目经历 沄桥设备返修项目（简称 YQ） · 流程助理 2025.02 – 2025.06 • 我核验31份派工单。 • 我记录8项交付差异。 • 团队完成试运行。'] } }
    const units = spokenFactUnits(input).units, role = units.find(unit => unit.text.includes('担任流程助理'))!
    const preview = await previewPrompt({ source: 'published', request: input })
    expect(preview.spokenTaskContract?.parts[0].factIds).not.toContain(role.id)
    expect(preview.spokenTaskContract?.parts[0].factIds).toHaveLength(2)
    expect(preview.modules.find(module => module.id === 'runtime-spoken-task-contract')).toMatchObject({ included: true })
    responseOverride = '我在沄桥设备返修项目担任流程助理，主要做的是核验31份派工单，并记录8项交付差异。' + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'question', focus: '本人行动', questionQuote: '你本人做了哪些工作' } })
    const chunks: StreamChunk[] = []
    await generateAnswer(windowFor(chunks), input)
    const done = chunks.find(chunk => chunk.done)!
    expect(done.error).toBeUndefined()
    expect(chunks.map(chunk => chunk.text).join('')).toBe('在沄桥设备返修项目中，我核验31份派工单，记录8项交付差异。\n')
    expect(done.speechSupport?.sourceCheck?.used).toHaveLength(2)
    expect(done.speechSupport?.sourceCheck?.rejected).toEqual([])
    expect(done.promptTrace?.spokenTaskContract).toEqual(preview.spokenTaskContract)
    expect(captured).toEqual(preview.providerRequest.body)
  })

  it('carries the candidate actual answer through the frozen registry and HTTP request without inventing an event', async () => {
    runtime.workspace!.versions.find(item => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find(item => item.id === 'verified-personal-statements')!.enabled = true
    const input: GenerateAnswerRequest = { ...request('actual-answer-carry-http'), question: '先把你自己干的部分单独说清楚。', evidence: [],
      candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：槐溪\n我核对16个阈值。'] },
      actualDialogue: { sessionId: 's', capturedAt: 3, turns: [
        { id: 'q', speaker: 'interviewer', label: '面试官', text: '栖湾试点中团队和你各自做了什么？', timestamp: 1 },
        { id: 'a', speaker: 'candidate', label: '我', text: '团队完成轮换。我核验24条交接规则，记录5项盘点差异。', timestamp: 2 }
      ] } }
    const units = spokenFactUnits(input).units
    expect(units.map(unit => unit.text)).toEqual(['我核验24条交接规则', '我记录5项盘点差异'])
    const preview = await previewPrompt({ source: 'published', request: input })
    responseOverride = units.map(unit => `<<<F:${unit.id}>>>`).join('') + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'question', focus: '本人行动', questionQuote: '自己干的部分' } })
    const chunks: StreamChunk[] = []
    await generateAnswer(windowFor(chunks), input)
    const done = chunks.find(chunk => chunk.done)!
    expect(done.error).toBeUndefined()
    expect(chunks.map(chunk => chunk.text).join('')).toBe('我核验24条交接规则。\n我记录5项盘点差异。\n')
    expect(done.promptTrace?.providerRequest?.body).toEqual(captured)
    expect(preview.providerRequest?.body).toEqual(captured)
    expect(done.speechSupport?.sourceCheck?.used.map(unit => unit.sourceId)).toEqual(['turn:a', 'turn:a'])
  })

  it('sends the same introduction organization in preview and transport and preserves missing connections', async () => {
    runtime.workspace!.versions.find(item => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find(item => item.id === 'verified-personal-statements')!.enabled = true
    const input: GenerateAnswerRequest = { ...request('introduction-organization-http'), question: '请做个自我介绍。', evidence: [], candidateContext: { name: '周禾', sourceDocumentIds: ['cv'], facts: ['项目：槐溪\n我核对16个阈值。'] } }
    const units = spokenFactUnits(input).units
    const body = [units.find(unit => unit.sourceId === 'candidate-name')!, units.find(unit => unit.baseText === '我核对16个阈值')!].map(unit => `<<<F:${unit.id}>>>`).join('')
    const connection = '我理解这个岗位需要先核清业务口径，再讨论流程改进。'
    const metadata = SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'question', focus: '介绍与岗位的联系', questionQuote: '自我介绍' } })
    responseOverride = body + '<<<G>>>' + connection + metadata
    const preview = await previewPrompt({ source: 'published', request: input }), chunks: StreamChunk[] = []
    expect(preview.spokenTaskContract?.introduction?.wantsConnection).toBe(true)
    expect(preview.modules.find(item => item.id === 'runtime-spoken-task-contract')).toMatchObject({ included: true })
    await generateAnswer(windowFor(chunks), input)
    const done = chunks.find(chunk => chunk.done)!
    expect(done.error).toBeUndefined()
    expect(captured).toEqual(preview.providerRequest.body)
    expect(done.promptTrace?.spokenTaskContract).toEqual(preview.spokenTaskContract)
    expect(chunks.map(chunk => chunk.text).join('')).toContain(connection)
    expect(done.speechSupport?.sourceCheck?.introduction?.missing).toEqual([])
    responseOverride = body + metadata
    const incomplete: StreamChunk[] = []
    await generateAnswer(windowFor(incomplete), { ...input, requestId: 'introduction-facts-only-http' })
    expect(incomplete.find(chunk => chunk.done)?.speechSupport?.status).toBe('partial')
    expect(incomplete.find(chunk => chunk.done)?.speechSupport?.sourceCheck?.introduction?.missing).toEqual(['connection'])
    responseOverride = body + '<<<G>>>我认为槐溪项目已经提升了90%的成功率。' + metadata
    const unsupported: StreamChunk[] = []
    await generateAnswer(windowFor(unsupported), { ...input, requestId: 'introduction-outcome-http' })
    expect(unsupported.find(chunk => chunk.done)?.error).toBeUndefined()
    expect(unsupported.map(chunk => chunk.text).join('')).not.toContain('90%')
    expect(unsupported.find(chunk => chunk.done)?.speechSupport?.sourceCheck?.rejected).toHaveLength(1)
  })
  it('keeps an actual first-step question through a plain rephrase followup in HTTP', async () => {
    runtime.workspace!.versions.find(item => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find(item => item.id === 'verified-personal-statements')!.enabled = true
    const prior = '如果申请在两个团队之间来回退，你的第一步是什么？只给第一步。'
    const input: GenerateAnswerRequest = { ...request('rephrase-http'), question: '说得更直白一点。', actualDialogue: { sessionId: 's', capturedAt: 2, turns: [{ id: 'q', speaker: 'interviewer', label: '面试官', text: prior, timestamp: 1 }] } }
    responseOverride = '<<<P:action>>>我会先把这笔申请的退回记录放在一起核对。\n<<<P:action>>>接下来再改流程。\n' + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'follow-up', focus: '直白的第一步', questionQuote: '说得更直白一点' } })
    const preview = await previewPrompt({ source: 'published', request: input }), chunks: StreamChunk[] = []
    expect(preview.spokenTaskContract?.firstStepOnly).toBe(true)
    await generateAnswer(windowFor(chunks), input)
    const done = chunks.find(chunk => chunk.done)!
    expect(done.error).toBeUndefined()
    expect(captured).toEqual(preview.providerRequest.body)
    expect(done.promptTrace?.effectiveAnswerPolicy).toMatchObject({ inheritedQuestion: true, question: prior, currentQuestion: input.question })
    expect(chunks.map(chunk => chunk.text).join('')).toBe('我会先把这笔申请的退回记录放在一起核对。\n')
  })
  it('retains same-event role/action composition and raw provenance through HTTP', async () => {
    runtime.workspace!.versions.find(item => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find(item => item.id === 'verified-personal-statements')!.enabled = true
    const source = '项目经历  槐溪项目 · 测试成员 2025.01 – 2025.03 • 我核对16个阈值。'
    const input: GenerateAnswerRequest = { ...request('role-action-http'), question: '槐溪项目你担任什么角色，做了什么？', evidence: [], candidateContext: { sourceDocumentIds: ['cv'], facts: [source] } }
    responseOverride = '我在槐溪项目是测试成员，核对16个阈值。' + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'question', focus: '角色与实际行动', questionQuote: '担任什么角色' } })
    const preview = await previewPrompt({ source: 'published', request: input }), chunks: StreamChunk[] = []
    await generateAnswer(windowFor(chunks), input)
    const done = chunks.find(chunk => chunk.done)!
    expect(done.error).toBeUndefined()
    expect(chunks.map(chunk => chunk.text).join('')).toBe('我在槐溪项目担任测试成员，核对16个阈值。\n')
    expect(done.speechSupport?.sourceCheck?.factCompositions?.[0].factIds).toHaveLength(2)
    expect(done.speechSupport?.sourceCheck?.rejected).toEqual([])
    for (const unit of done.speechSupport!.sourceCheck!.used) expect(source.slice(unit.start, unit.end)).toBe(unit.quote)
    expect(captured).toEqual(preview.providerRequest.body)
  })
  it('projects a requested quantity during normal streaming without labeling it as refusal recovery', async () => {
    runtime.workspace!.versions.find(item => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find(item => item.id === 'verified-personal-statements')!.enabled = true
    const input: GenerateAnswerRequest = { ...request('quantity-projection-http'), question: '只报数量，槐溪项目核对了几个阈值？', evidence: [], candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：槐溪\n我核对16个阈值。'] } }
    responseOverride = '在槐溪项目中，我核对16个阈值。' + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'question', focus: '核对数量', questionQuote: '几个阈值' } })
    const chunks: StreamChunk[] = []
    await generateAnswer(windowFor(chunks), input)
    const done = chunks.find(chunk => chunk.done)!
    expect(done.error).toBeUndefined()
    expect(chunks.map(chunk => chunk.text).join('')).toBe('16个。\n')
    expect(done.speechSupport?.verifiedBody).toBeUndefined()
    expect(done.speechSupport?.sourceCheck?.used[0].quote).toBe('我核对16个阈值')
    expect(done.speechSupport?.sourceCheck?.factProjections).toMatchObject([{ kind: 'literal-quantity', text: '16个', sourceId: 'fact:1' }])
  })
  it('keeps current perspective through the production assembler, transport and decoder', async () => {
    runtime.workspace!.versions.find(item => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find(item => item.id === 'verified-personal-statements')!.enabled = true
    const input: GenerateAnswerRequest = { ...request('current-perspective'), question: '我们很看重把边界讲清楚，你怎么看？', interactionMode: 'chat' }
    const text = '我同意这个说法。\n我首先会怀疑交接信息没有对齐。'
    responseOverride = text + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'chat', focus: '当前观点', questionQuote: '边界讲清楚' } })
    const preview = await previewPrompt({ source: 'published', request: input }), chunks: StreamChunk[] = []
    await generateAnswer(windowFor(chunks), input)
    const done = chunks.find(chunk => chunk.done)!
    expect(done.error).toBeUndefined()
    expect(chunks.map(chunk => chunk.text).join('')).toBe(text + '\n')
    expect(done.speechSupport?.sourceCheck?.rejected).toEqual([])
    expect(captured).toEqual(preview.providerRequest.body)
  })
  it('scopes a neutral own-action followup using actual dialogue rather than another resume project', async () => {
    runtime.workspace!.versions.find(item => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find(item => item.id === 'verified-personal-statements')!.enabled = true
    const input: GenerateAnswerRequest = { ...request('neutral-own-action'), question: '我想再听清楚你个人干的那部分。', candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：北辰\n我核对14份记录。\n团队完成试点。\n项目：南桥\n我维护9条用例。'] }, actualDialogue: { sessionId: 's', capturedAt: 2, turns: [{ id: 'q', speaker: 'interviewer', label: '面试官', text: '北辰项目你和团队分别做了什么？', timestamp: 1 }] } }
    const units = spokenFactUnits(input).units
    expect(units.map(unit => unit.baseText)).toEqual(['我核对14份记录'])
    responseOverride = `<<<F:${units[0].id}>>>` + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'follow-up', focus: '本人行动', questionQuote: '你个人干的那部分' } })
    const preview = await previewPrompt({ source: 'published', request: input }), chunks: StreamChunk[] = []
    await generateAnswer(windowFor(chunks), input)
    const done = chunks.find(chunk => chunk.done)!
    expect(done.error).toBeUndefined()
    expect(captured).toEqual(preview.providerRequest.body)
    expect(done.promptTrace?.effectiveAnswerPolicy?.kind).toBe('experience')
    expect(done.promptTrace?.effectiveAnswerPolicy?.actionRequests?.[0].requiresAntecedent).toBe(true)
    expect(chunks.map(chunk => chunk.text).join('')).toBe('在北辰项目中，我核对14份记录。\n')
  })
  it('recovers a known quantity after model refusal while preserving provider errors', async () => {
    runtime.workspace!.versions.find(item => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find(item => item.id === 'verified-personal-statements')!.enabled = true
    const input: GenerateAnswerRequest = { ...request('quantity-http'), question: '只说数量，星岚项目维护了几条用例？', evidence: [], candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：星岚\n我维护11条检索用例。'] } }
    responseOverride = '<<<SPARKCUE_NEEDS_INPUT_V1>>>请确认用例数量。' + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'question', focus: '维护用例数量', questionQuote: '维护了几条用例' } })
    const chunks: StreamChunk[] = []
    await generateAnswer(windowFor(chunks), input)
    const done = chunks.find(chunk => chunk.done)!
    expect(done.error).toBeUndefined()
    expect(chunks.map(chunk => chunk.text).join('')).toBe('11条。\n')
    expect(done.speechSupport?.verifiedBody).toMatchObject({ kind: 'known-quantity', sourceId: 'fact:1' })
    expect(done.speechSupport?.needsInput).toEqual([])
    expect(done.promptTrace?.runtimeLatency?.firstBodyCharacterAt).toBeDefined()
    responseMode = 'error'
    const failed: StreamChunk[] = []
    await generateAnswer(windowFor(failed), { ...input, requestId: 'quantity-http-error' })
    expect(failed.find(chunk => chunk.done)?.error).toContain('429')
    expect(failed.map(chunk => chunk.text).join('')).toBe('')
    expect(failed.find(chunk => chunk.done)?.speechSupport?.verifiedBody).toBeUndefined()
  })
  it.each(['更正一下', '我要更正一下', '我想纠正一下'])('sends and decodes the same corrected fact after %s with original turn provenance', async introduction => {
    runtime.workspace!.versions.find(item => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find(item => item.id === 'verified-personal-statements')!.enabled = true
    const input: GenerateAnswerRequest = { ...request('corrected-number-http'), question: '锦帆项目按更正后的口径，实际整理了多少条记录？', evidence: [], candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：锦帆\n我整理17条记录。'] }, actualDialogue: { sessionId: 's', capturedAt: 3, turns: [{ id: 'fix', speaker: 'candidate', label: '我', text: `${introduction}，实际整理了19条记录，不是17条。`, timestamp: 2 }] } }
    const unit = spokenFactUnits(input).units.find(unit => unit.correction)!
    const preview = await previewPrompt({ source: 'published', request: input })
    expect(preview.modules.find(item => item.id === 'runtime-verified-source-units')?.content).toContain('本场最新明确数字更正')
    responseOverride = `<<<F:${unit.id}>>>\n` + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'question', focus: '更正数字', questionQuote: '实际整理了多少条记录' } })
    const chunks: StreamChunk[] = []
    await generateAnswer(windowFor(chunks), input)
    expect(captured).toEqual(preview.providerRequest.body)
    expect(chunks.map(chunk => chunk.text).join('')).toBe('在锦帆项目中，我实际整理了19条记录。\n')
    expect(chunks.find(chunk => chunk.done)?.speechSupport?.sourceCheck?.used[0]).toMatchObject({ sourceId: 'turn:fix', quote: '实际整理了19条记录', correction: { supersededSourceId: 'fact:1' }, eventScope: { sourceId: 'fact:1', title: '锦帆' } })
  })
  it('keeps a declared project scope identical in preview, transport and source-backed speech', async () => {
    runtime.workspace!.versions.find(item => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find(item => item.id === 'verified-personal-statements')!.enabled = true
    const source = '项目：星舟（简称 SC）\n我维护8条用例。\n我核对6份反馈。\n项目：星海\n我协调3次联调。'
    const input = { ...request('event-scope-http'), question: 'SC项目当时你本人做了什么？', groundingLevel: 5 as const, evidence: [], candidateContext: { sourceDocumentIds: ['cv'], facts: [source] } }
    const units = spokenFactUnits(input).units, preview = await previewPrompt({ source: 'published', request: input }), chunks: StreamChunk[] = []
    responseOverride = units.map(unit => `<<<F:${unit.id}>>>\n`).join('') + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'question', focus: '本项目的实际工作', questionQuote: 'SC项目' } })
    await generateAnswer(windowFor(chunks), input)
    const done = chunks.find(chunk => chunk.done)!
    expect(done.error).toBeUndefined()
    expect(captured).toEqual(preview.providerRequest.body)
    expect(chunks.map(chunk => chunk.text).join('')).toBe('在星舟项目中，我维护8条用例，核对6份反馈。\n')
    expect(done.speechSupport!.sourceCheck!.factCompositions?.[0].text).toBe('在星舟项目中，我维护8条用例，核对6份反馈。')
    expect(JSON.stringify(preview.providerRequest.body)).toContain('原文简称：SC')
    for (const unit of done.speechSupport!.sourceCheck!.used) {
      expect(unit.eventScope?.title).toBe('星舟')
      expect(source.slice(unit.start, unit.end)).toBe(unit.quote)
      expect(source.slice(unit.eventScope!.anchorStart, unit.eventScope!.anchorEnd)).toBe(unit.eventScope!.anchorQuote)
    }
  })
  it('uses one visible first-step contract for preview, transport and received speech', async () => {
    runtime.workspace!.versions.find(item => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find(item => item.id === 'verified-personal-statements')!.enabled = true
    responseOverride = '<<<P:action>>>我会先按同一口径整理返工记录。\n<<<P:completion>>>之后再执行改进方案。\n' + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'question', focus: '返工的第一步', questionQuote: '第一步' } })
    for (let level = 1; level <= 10; level++) {
      const input = { ...request(`first-step-${level}`), question: '如果验收返工，你会怎样处理？只给第一步。', groundingLevel: level as GenerateAnswerRequest['groundingLevel'] }
      const preview = await previewPrompt({ source: 'published', request: input }), chunks: StreamChunk[] = []
      expect(preview.spokenTaskContract?.firstStepOnly).toBe(true)
      expect(preview.modules.find(item => item.id === 'runtime-spoken-task-contract')).toMatchObject({ included: true, category: 'context' })
      await generateAnswer(windowFor(chunks), input)
      const done = chunks.find(chunk => chunk.done)!
      expect(done.error).toBeUndefined()
      expect(chunks.map(chunk => chunk.text).join('')).toBe('我会先按同一口径整理返工记录。\n')
      expect(captured).toEqual(preview.providerRequest.body)
      expect(done.promptTrace?.spokenTaskContract).toEqual(preview.spokenTaskContract)
      expect(done.speechSupport?.sourceCheck?.taskCoverage?.contract).toEqual(preview.spokenTaskContract)
      expect(done.speechSupport?.warnings.join('')).toContain('回答范围')
      expect(done.speechSupport?.warnings.join('')).not.toContain('来源核验')
    }
  })
  it('keeps mixed personal and future parts scoped to their own source and permissions', async () => {
    runtime.workspace!.versions.find(item => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find(item => item.id === 'verified-personal-statements')!.enabled = true
    const input = { ...request('mixed-scope-http'), question: '当时报表上线，你做了什么？如果再次验收返工，你会怎样处理，只给第一步。', candidateContext: { sourceDocumentIds: ['cv'], facts: ['团队完成报表上线；我维护8条用例。', '另一个推荐项目中，我核对6份反馈。'] }, evidence: [] }
    const preview = await previewPrompt({ source: 'published', request: input }), first = preview.spokenTaskContract!.parts[0].factIds.at(-1)!
    responseOverride = `<<<T:q1>>><<<F:${first}>>>\n<<<T:q2>>><<<P:action>>>我会先核对这轮返工记录。\n` + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'question', focus: '个人工作和未来方法', questionQuote: '你做了什么' } })
    const chunks: StreamChunk[] = []
    await generateAnswer(windowFor(chunks), input)
    const done = chunks.find(chunk => chunk.done)!
    expect(done.error).toBeUndefined()
    expect(chunks.map(chunk => chunk.text).join('')).toBe('我维护8条用例。\n我会先核对这轮返工记录。\n')
    expect(captured).toEqual(preview.providerRequest.body)
    expect(done.promptTrace?.spokenTaskContract).toEqual(preview.spokenTaskContract)
    expect(done.speechSupport?.sourceCheck?.taskCoverage?.parts.map(part => part.status)).toEqual(['received', 'received'])
  })
  it('keeps oral knowledge, frozen policy and provider messages identical at all ten levels', async () => {
    const snapshot = runtime.workspace!.versions.find(item => item.schemeId === NATURAL_SCHEME_ID)!.snapshot
    snapshot.modules.find(item => item.id === 'verified-personal-statements')!.enabled = true
    const question = '你如何理解skill过多且难以保持准确调用的情况？'
    responseOverride = '我的理解是选择范围越大，边界就越容易模糊。\n我会先缩小候选范围，再用误调用样本验证。\n' + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'question', focus: '专业理解', questionQuote: '如何理解' } })
    for (let level = 1; level <= 10; level++) {
      const input = { ...request(`knowledge-${level}`), question, groundingLevel: level as GenerateAnswerRequest['groundingLevel'] }
      const preview = await previewPrompt({ source: 'published', request: input }), chunks: StreamChunk[] = []
      await generateAnswer(windowFor(chunks), input)
      const done = chunks.find(chunk => chunk.done)!
      expect(done.error).toBeUndefined()
      expect(chunks.map(chunk => chunk.text).join('')).toContain('我会先缩小候选范围')
      expect(done.speechSupport?.sourceCheck?.rejected).toEqual([])
      expect(done.promptTrace?.effectiveAnswerPolicy).toEqual(preview.effectiveAnswerPolicy)
      expect(done.speechSupport?.effectiveAnswerPolicy).toEqual(preview.effectiveAnswerPolicy)
      expect(preview.effectiveAnswerPolicy).toMatchObject({ kind: 'concept', allowKnowledge: true, level })
      expect(captured!.messages).toEqual(preview.providerRequest.body.messages)
    }
  })
  it('verifies source fragments before display and keeps the actual registry in preview and trace', async () => {
    runtime.workspace!.versions.find((item) => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find((item) => item.id === 'verified-personal-statements')!.enabled = true
    responseOverride = '我没参与排序。\n<<<F:S999>>>\n<<<F:S1>>>\n' + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ citations: [1], supplements: [], needsInput: [], intent: { act: 'question', focus: '本人实际工作', questionQuote: '具体做了什么' } })
    const chunks: StreamChunk[] = [], input = request('source-verified')
    const preview = await previewPrompt({ source: 'published', request: input })
    expect(preview.speechProtocol).toBe(4)
    expect(preview.modules.find((item) => item.id === 'runtime-verified-source-units')?.content).toContain('S1 [fact:1]')
    await generateAnswer(windowFor(chunks), input)
    expect(captured).toEqual(preview.providerRequest.body)
    const body = chunks.map((item) => item.text).join('')
    expect(body).toContain('负责产品需求拆解与验证')
    expect(body).not.toMatch(/没参与|S999|<<<F:/u)
    const support = chunks.find((item) => item.done)!.speechSupport!
    expect(support.sourceCheck?.rejected).toHaveLength(2)
    expect(support.sourceCheck?.used[0].sourceId).toBe('fact:1')
    expect(support.status).toBe('partial')
  })
  it('derives auxiliary fields from displayed fragments even when the model returns only intent', async () => {
    runtime.workspace!.versions.find((item) => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.modules.find((item) => item.id === 'verified-personal-statements')!.enabled = true
    responseOverride = '<<<F:S1>>>\n<<<P:action>>>\n我会先核对一条反馈。\n<<<P:completion>>>当反馈能按同一口径复现，就完成这一步。\n' + SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'question', focus: '未来验证步骤', questionQuote: '你会怎么验证' } })
    const chunks: StreamChunk[] = [], input = { ...request('source-derived'), question: '如果遇到同样情况，你会怎么验证？' }
    await generateAnswer(windowFor(chunks), input)
    const support = chunks.find((item) => item.done)!.speechSupport!
    expect(support.version).toBe(3)
    expect(support.status).toBe('complete')
    expect(support.citations).toEqual([1])
    expect(support.supplements).toHaveLength(2)
    expect(support.sourceCheck?.missingSlots).toEqual([])
    expect(support.derivedFields).toEqual(['citations', 'supplements', 'needsInput'])
    expect(support.warnings).toEqual([])
  })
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
