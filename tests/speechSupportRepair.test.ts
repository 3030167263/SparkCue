import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AnswerRecord, GenerateAnswerRequest, PromptExecutionTrace, ProviderProfile, SpeechAnswerSupport, StreamChunk } from '../src/shared/types'
import { fingerprintContent } from '../src/shared/documentIdentity'
import { applySpeechSupportUpdate } from '../src/shared/speechSupportUpdate'
import { buildSpokenTaskContract } from '../src/shared/spokenTask'

const env = vi.hoisted(() => ({ root: '', request: vi.fn(), provider: {} as ProviderProfile }))
vi.mock('electron', () => ({ app: { getPath: () => env.root } }))
vi.mock('../src/main/services/storage', () => ({ getSecret: async () => 'synthetic-test-key', loadState: async () => ({ providers: [env.provider] }) }))
vi.mock('../src/main/services/aiTasks', () => ({ runAiOperation: async (_purpose: string, operation: () => Promise<unknown>) => operation(), setAiTaskModel: vi.fn() }))
vi.mock('../src/main/services/structuredModel', () => ({ requestStructuredModel: (...args: unknown[]) => env.request(...args) }))
import { cancelSpeechSupportRepairs, clearSpeechSupportRepairs, listSpeechSupportRepairs, retrySpeechSupportRepair, scheduleSpeechSupportRepair } from '../src/main/services/speechSupportRepair'

const answer = '我提供了12条测试用例。'
const question = '你个人提供了什么？'
const request: GenerateAnswerRequest = { requestId: 'original-request', providerId: 'deepseek', question, role: '产品经理', stage: 'final', answerLength: 'standard', groundingLevel: 5, transcriptContext: '', evidence: [{ documentId: 'cv', documentName: '简历', documentType: 'resume', quote: '提供测试用例12条。', score: 1 }], customInstructions: '', language: 'zh', framework: 'direct' }
const trace = { versionId: 'configuration:test:3', speechProtocol: 2, supplementPolicy: 'facts-first-inference', modules: [{ id: 'citation-rules', included: true }] } as PromptExecutionTrace
const incomplete: SpeechAnswerSupport = { version: 2, status: 'partial', citations: [1], supplements: [], needsInput: [], warnings: ['意图说明未返回。'], parts: { citations: 'valid', supplements: 'valid', needsInput: 'valid', intent: 'missing' } }
const valid = JSON.stringify({ citations: [], supplements: [], needsInput: [], intent: { act: 'question', focus: '本人交付', questionQuote: '你个人提供了什么' } })
const complete = async () => vi.waitFor(async () => expect((await listSpeechSupportRepairs())[0]?.speechSupport?.repair?.state).toBe('complete'))

describe('non-blocking auxiliary repair bound to an immutable answer', () => {
  let chunks: StreamChunk[]
  const window = { isDestroyed: () => false, webContents: { send: (_channel: string, chunk: StreamChunk) => chunks.push(chunk) } } as never
  beforeEach(async () => {
    env.root = await mkdtemp(path.join(tmpdir(), 'sparkcue-support-'))
    env.provider = { id: 'deepseek', name: 'DeepSeek', kind: 'openai-compatible', model: 'frozen-fast', endpoint: 'http://127.0.0.1:9999/v1/chat/completions', temperature: .25, maxOutputTokens: 900, enabled: true, hasApiKey: true }
    chunks = []; env.request.mockReset(); env.request.mockResolvedValue(valid)
  })
  afterEach(async () => { await clearSpeechSupportRepairs(); await rm(env.root, { recursive: true, force: true }) })

  it('repairs once, preserves valid fields and uses the frozen model and answer', async () => {
    await scheduleSpeechSupportRepair(window, request, env.provider, trace, answer, incomplete)
    await complete()
    await scheduleSpeechSupportRepair(window, request, env.provider, trace, answer, incomplete)
    expect(env.request).toHaveBeenCalledTimes(1)
    expect(env.request.mock.calls[0][0].model).toBe('frozen-fast')
    expect(env.request.mock.calls[0][2]).toContain(JSON.stringify(answer))
    expect(chunks.at(-1)?.speechSupport?.citations).toEqual([1])
    expect(chunks.every((chunk) => chunk.text === '' && !chunk.done)).toBe(true)
    expect(chunks.at(-1)?.supportUpdate).toEqual({ answerHash: fingerprintContent(answer), configurationRevision: trace.versionId })
  })
  it('does not repair a completed response, an outline or disabled auxiliary module', async () => {
    for (const [req, tr, support] of [[request, trace, { ...incomplete, status: 'complete' }], [{ ...request, stage: 'outline' }, trace, incomplete], [request, { ...trace, modules: [] }, incomplete]] as Array<[GenerateAnswerRequest, PromptExecutionTrace, SpeechAnswerSupport]>) await scheduleSpeechSupportRepair(window, req, env.provider, tr, answer, support)
    expect(env.request).not.toHaveBeenCalled(); expect(await listSpeechSupportRepairs()).toEqual([])
  })
  it('preserves the local quantity recovery origin when repairing auxiliary fields', async () => {
    const verifiedBody: NonNullable<SpeechAnswerSupport['verifiedBody']> = { kind: 'known-quantity', factId: 'S1', sourceId: 'fact:1', modelNeedsInput: ['请确认数量。'] }
    await scheduleSpeechSupportRepair(window, request, env.provider, trace, answer, { ...incomplete, verifiedBody })
    await complete()
    expect(chunks.at(-1)?.speechSupport?.verifiedBody).toEqual(verifiedBody)
  })
  it('preserves permission guidance when repairing only the missing intent', async () => {
    const question = '你如何理解工具选择？', needsInput = ['当前设置只使用已确认资料，可开启通用知识与方法。']
    env.request.mockResolvedValue(JSON.stringify({ citations: [], supplements: [], needsInput, intent: { act: 'question', focus: '工具选择', questionQuote: '如何理解工具选择' } }))
    const support: SpeechAnswerSupport = { ...incomplete, version: 3, gapType: 'permission', needsInput, citations: [], derivedFields: ['citations', 'supplements', 'needsInput'], sourceCheck: { used: [], rejected: [], missingSlots: [] } }
    await scheduleSpeechSupportRepair(window, { ...request, question }, env.provider, { ...trace, speechProtocol: 4 }, '', support)
    await complete()
    expect(chunks.at(-1)?.speechSupport?.gapType).toBe('permission')
    expect(chunks.at(-1)?.speechSupport?.needsInput).toEqual(needsInput)
  })
  it('retains valid data on failure and supports explicit retry from persisted context', async () => {
    env.request.mockRejectedValueOnce(new Error('synthetic transport failure'))
    await scheduleSpeechSupportRepair(window, request, env.provider, trace, answer, incomplete)
    await vi.waitFor(async () => expect((await listSpeechSupportRepairs())[0]?.speechSupport?.repair?.state).toBe('failed'))
    expect(chunks.at(-1)?.speechSupport?.citations).toEqual([1])
    await retrySpeechSupportRepair(window, request.requestId); await complete()
    expect(env.request).toHaveBeenCalledTimes(2)
  })
  it('does not turn a missing answer part into complete coverage after auxiliary repair', async () => {
    const coverage = { contract: buildSpokenTaskContract({ ...request, question: '你个人提供了什么？你如何理解验收？' }, 'facts-first-inference'),
      parts: [{ id: 'q1', status: 'received' as const, facts: 1, statements: 0 }, { id: 'q2', status: 'unassigned' as const, facts: 0, statements: 0 }], unassignedStatements: 0 }
    const warning = '本轮问题尚未逐项关联到回答，请核对是否漏答；可按当前设置重写。'
    const support = { ...incomplete, sourceCheck: { used: [], rejected: [], missingSlots: [], taskCoverage: coverage }, warnings: [warning] }
    await scheduleSpeechSupportRepair(window, request, env.provider, trace, answer, support)
    await complete()
    expect(chunks.at(-1)?.speechSupport?.status).toBe('partial')
    expect(chunks.at(-1)?.speechSupport?.sourceCheck?.taskCoverage).toEqual(coverage)
    expect(chunks.at(-1)?.speechSupport?.warnings).toContain(warning)
  })
  it('does not turn an introduction fact list into complete speech after metadata repair', async () => {
    const warning = '自我介绍的段落组成尚未完整，请核对是否缺少本人行动或岗位关联表达；有效正文已保留。'
    const introduction = { kind: 'structure-only' as const, sourceFacts: { available: 2, used: 2 }, connectingStatements: 0, missing: ['connection' as const] }
    const support = { ...incomplete, sourceCheck: { used: [], rejected: [], missingSlots: [], introduction }, warnings: [warning] }
    await scheduleSpeechSupportRepair(window, request, env.provider, trace, answer, support)
    await complete()
    expect(chunks.at(-1)?.speechSupport?.status).toBe('partial')
    expect(chunks.at(-1)?.speechSupport?.sourceCheck?.introduction).toEqual(introduction)
    expect(chunks.at(-1)?.speechSupport?.warnings).toContain(warning)
  })
  it('does not turn bare agreement into a complete answer after metadata repair', async () => {
    const issue = { code: 'chat-acknowledgement-only' as const, message: '当前回答只有认同表达，尚未说明具体判断或配合方式。有效原话已保留，可按当前设置重写。' }
    const support = { ...incomplete, sourceCheck: { used: [], rejected: [], missingSlots: [], deliveryIssues: [issue] }, warnings: [issue.message] }
    await scheduleSpeechSupportRepair(window, request, env.provider, trace, answer, support)
    await complete()
    expect(chunks.at(-1)?.speechSupport?.status).toBe('partial')
    expect(chunks.at(-1)?.speechSupport?.sourceCheck?.deliveryIssues).toEqual([issue])
    expect(chunks.at(-1)?.speechSupport?.warnings).toContain(issue.message)
  })
  it('preserves a missing plan section when only intent metadata is repaired', async () => {
    const planCoverage = [{ partId: 'q1', slots: [{ id: 'completion', description: '完成标准', status: 'missing' as const }] }]
    const warning = '本轮部分方案段落没有保留有效正文，请展开档位段落核对；可按当前设置重写。'
    const support = { ...incomplete, sourceCheck: { used: [], rejected: [], missingSlots: [], planCoverage }, warnings: [warning] }
    await scheduleSpeechSupportRepair(window, request, env.provider, trace, answer, support)
    await complete()
    expect(chunks.at(-1)?.speechSupport?.status).toBe('partial')
    expect(chunks.at(-1)?.speechSupport?.sourceCheck?.planCoverage).toEqual(planCoverage)
    expect(chunks.at(-1)?.speechSupport?.warnings.filter(message => message === warning)).toHaveLength(1)
    expect(chunks.at(-1)?.speechSupport?.warnings.some(message => message.includes('方案段落'))).toBe(true)
  })
  it('does not schedule a new model call solely for a delivery issue', async () => {
    const support: SpeechAnswerSupport = { ...incomplete, status: 'partial', parts: { citations: 'valid', supplements: 'valid', needsInput: 'valid', intent: 'valid' },
      sourceCheck: { used: [], rejected: [], missingSlots: [], deliveryIssues: [{ code: 'chat-acknowledgement-only', message: '当前回答只有认同表达。' }] } }
    await scheduleSpeechSupportRepair(window, request, env.provider, trace, answer, support)
    expect(env.request).not.toHaveBeenCalled()
    expect(await listSpeechSupportRepairs()).toEqual([])
  })
  it('cancels a repair when another question starts without adopting a late response', async () => {
    env.request.mockImplementation((_p, _key, _prompt, _purpose, _tokens, options) => new Promise((resolve) => setTimeout(() => resolve(valid), 60)))
    await scheduleSpeechSupportRepair(window, request, env.provider, trace, answer, incomplete)
    await vi.waitFor(() => expect(env.request).toHaveBeenCalledTimes(1))
    cancelSpeechSupportRepairs()
    await vi.waitFor(async () => expect((await listSpeechSupportRepairs())[0]?.speechSupport?.repair?.state).toBe('cancelled'))
    expect(chunks.at(-1)?.speechSupport?.status).toBe('partial')
  })
  it('rejects invented missing details and removes all repair data on erase', async () => {
    env.request.mockResolvedValue(JSON.stringify({ ...JSON.parse(valid), needsInput: ['请补充从未发生的冲突经历。'] }))
    await scheduleSpeechSupportRepair(window, request, env.provider, trace, answer, incomplete)
    await vi.waitFor(async () => expect((await listSpeechSupportRepairs())[0]?.speechSupport?.repair?.state).toBe('failed'))
    expect(chunks.at(-1)?.speechSupport?.needsInput).toEqual([])
    await clearSpeechSupportRepairs()
    expect(await listSpeechSupportRepairs()).toEqual([])
  })
  it('updates auxiliary information only when request, answer and configuration all match', () => {
    const record = { id: 'a', answer, readingRevisionId: request.requestId, evidence: request.evidence, promptTrace: trace } as AnswerRecord
    const chunk: StreamChunk = { requestId: request.requestId, text: '', done: false, speechSupport: incomplete, supportUpdate: { answerHash: fingerprintContent(answer), configurationRevision: trace.versionId } }
    expect(applySpeechSupportUpdate(record, chunk).speechSupport).toEqual(incomplete)
    for (const changed of [{ requestId: 'other' }, { supportUpdate: { ...chunk.supportUpdate!, answerHash: 'wrong' } }, { supportUpdate: { ...chunk.supportUpdate!, configurationRevision: 'old' } }]) expect(applySpeechSupportUpdate(record, { ...chunk, ...changed })).toBe(record)
    expect(record.answer).toBe(answer)
  })
})
