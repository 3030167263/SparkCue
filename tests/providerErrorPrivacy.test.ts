import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { GenerateAnswerRequest, PersistedState, PromptWorkspace, ProviderProfile, StreamChunk } from '../src/shared/types'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { createInterviewProject } from '../src/shared/interviewProjects'
import type { KnowledgeDocument } from '../src/shared/types'

// Deliberately synthetic, including punctuation to test escaped and URL-encoded echoes.
const fakeKey = 'fixture-only-secret+slash/quote"value'
const runtime = vi.hoisted(() => ({ state: undefined as PersistedState | undefined, workspace: undefined as PromptWorkspace | undefined, key: '' }))
vi.mock('../src/main/services/storage', () => ({ loadState: async () => runtime.state, getSecret: async () => runtime.key }))
vi.mock('../src/main/services/promptStorage', () => ({ loadPromptWorkspace: async () => runtime.workspace }))

import { generateAnswer, testProvider } from '../src/main/services/llm'
import { requestStructuredModel } from '../src/main/services/structuredModel'
import { transcribeCloud } from '../src/main/services/asr'
import { extractCapabilityCandidates } from '../src/main/services/capabilityExtraction'
import { ModelRequestTimeoutError } from '../src/main/services/modelRequestErrors'

const provider: ProviderProfile = { id: 'privacy-fixture', name: 'Privacy fixture', kind: 'openai-compatible', endpoint: 'https://example.invalid/chat/completions', model: 'fixture', enabled: true, temperature: .2, maxOutputTokens: 500 }
const responseBody = JSON.stringify({ error: { message: `Invalid credential ${fakeKey}; encoded ${encodeURIComponent(fakeKey)}` } })

function expectPrivate(message: string): void {
  expect(message).not.toContain(fakeKey)
  expect(message).not.toContain(JSON.stringify(fakeKey).slice(1, -1))
  expect(message).not.toContain(encodeURIComponent(fakeKey))
  expect(message).toContain('[REDACTED]')
  expect(message).toContain('401')
}

describe('external error privacy boundary', () => {
  beforeEach(() => {
    runtime.key = fakeKey
    runtime.state = createDefaultState()
    runtime.state.providers.push(provider)
    runtime.workspace = createPromptWorkspaceFromState(runtime.state, 100)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(responseBody, { status: 401 })))
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

  it.each(['openai-compatible', 'anthropic', 'gemini'] as const)('redacts %s connection-test errors without hiding status', async (kind) => {
    const result = await testProvider({ ...provider, kind })
    expect(result.ok).toBe(false)
    expectPrivate(result.message)
  })

  it('redacts both the final stream error and the stored latency trace', async () => {
    const chunks: StreamChunk[] = []
    const window = { isDestroyed: () => false, webContents: { send: (_channel: string, chunk: StreamChunk) => chunks.push(chunk) } } as unknown as BrowserWindow
    const request: GenerateAnswerRequest = { requestId: 'privacy-stream', providerId: provider.id, stage: 'final', interactionMode: 'question', question: '请介绍项目。', role: '产品经理', answerLength: 'brief', groundingLevel: 5, transcriptContext: '', evidence: [], customInstructions: '', language: 'zh', framework: 'direct' }
    await generateAnswer(window, request)
    const completed = chunks.find((chunk) => chunk.done)
    expectPrivate(completed?.error ?? '')
    expectPrivate(completed?.promptTrace?.runtimeLatency?.error ?? '')
    expect(completed?.promptTrace?.runtimeLatency?.status).toBe('failed')
  })

  it('redacts structured evaluator errors before callers can persist them', async () => {
    const error = await requestStructuredModel(provider, fakeKey, 'fixture prompt', '练习评价').catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(Error)
    expectPrivate((error as Error).message)
  })

  it('redacts cloud transcription errors without accepting an empty successful result', async () => {
    const error = await transcribeCloud({ providerId: provider.id, endpoint: provider.endpoint, model: 'fixture-asr', mimeType: 'audio/wav', data: new ArrayBuffer(2), languageMode: 'auto' }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(Error)
    expectPrivate((error as Error).message)
  })

  it('keeps transport exceptions private and successful model/ASR content unchanged', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error(`401 Failed fetch: ${fakeKey}`)))
    expectPrivate((await testProvider(provider)).message)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '模型正常内容' } }] }))))
    expect(await requestStructuredModel(provider, fakeKey, 'fixture prompt', '评价')).toBe('模型正常内容')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ text: '语音正常内容', language: 'zh', language_probability: .9 }))))
    expect(await transcribeCloud({ providerId: provider.id, endpoint: provider.endpoint, model: 'fixture-asr', mimeType: 'audio/wav', data: new ArrayBuffer(2), languageMode: 'auto' })).toEqual({ text: '语音正常内容', language: 'zh', languageConfidence: .9 })
  })

  it('retains typed timeouts with a redacted cause and no automatic extra request', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn((_url: string, options: RequestInit) => new Promise((_resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(new Error(`401 timeout ${fakeKey}`)))
    }))
    vi.stubGlobal('fetch', fetchMock)
    const result = requestStructuredModel(provider, fakeKey, 'fixture', '练习评价').catch((caught: unknown) => caught)
    await vi.advanceTimersByTimeAsync(90_000)
    const error = await result
    expect(error).toBeInstanceOf(ModelRequestTimeoutError)
    expect((error as Error).message).toContain('90 秒')
    expectPrivate(((error as Error).cause as Error).message)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps capability extraction warnings private and preserves source-backed local candidates', async () => {
    const resume: KnowledgeDocument = { id: 'fixture-cv', name: '测试简历', type: 'resume', content: '# 项目经历\n### 测试项目\n担任产品负责人，访谈 26 名一线客服，将高频问题拆成 42 个意图。', createdAt: 100 }
    const jd: KnowledgeDocument = { id: 'fixture-jd', name: '测试JD', type: 'job-description', content: '公司：测试公司\n岗位：产品经理\n岗位职责：负责用户研究和产品需求拆解，参与客户服务智能体建设。', createdAt: 100 }
    runtime.state!.projects.push(createInterviewProject([resume, jd], { companyName: '测试公司', targetRole: '产品经理', round: '一面', primaryResumeId: resume.id, supplementaryResumeIds: [], jobDescriptionId: jd.id, workMaterialIds: [] }, 100))
    runtime.state!.settings.activeProviderId = provider.id
    const result = await extractCapabilityCandidates({ projectId: runtime.state!.projects[0].id, useModel: true })
    expect(result.cards.length).toBeGreaterThan(0)
    expect(result.warnings.length).toBeGreaterThan(0)
    result.warnings.forEach(expectPrivate)
    expect(result.cards.every((card) => card.extractionSource === 'local-rules')).toBe(true)
  })
})
