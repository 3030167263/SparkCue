import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import type { GenerateAnswerRequest, ProviderKind, ProviderProfile } from '../src/shared/types'
import { buildProviderRequest, outputTokens, preparePromptExecution, sanitizeEndpoint, sanitizeRequestBody } from '../src/main/services/promptRuntime'

const request: GenerateAnswerRequest = {
  requestId: 'runtime',
  providerId: 'mock',
  stage: 'final',
  interactionMode: 'question',
  question: '请介绍你最相关的项目。',
  role: '产品经理',
  answerLength: 'standard',
  groundingLevel: 6,
  transcriptContext: '此前讨论了岗位职责。',
  evidence: [],
  customInstructions: '',
  language: 'zh',
  framework: 'direct'
}

function provider(kind: ProviderKind): ProviderProfile {
  return {
    id: kind === 'openai-compatible' ? 'custom' : kind,
    name: kind,
    kind,
    endpoint: 'https://example.com/v1',
    model: 'model-test',
    enabled: true,
    temperature: 0.3,
    maxOutputTokens: 700
  }
}

describe('provider request builder', () => {
  it('reserves auxiliary tail tokens only for natural final while respecting user limits', () => {
    const p = { ...provider('openai-compatible'), maxOutputTokens: 1600 }
    expect(outputTokens(p, request)).toBe(520)
    expect(outputTokens(p, request, true)).toBe(904)
    expect(outputTokens(p, { ...request, stage: 'outline' }, true)).toBe(250)
    expect(outputTokens({ ...p, maxOutputTokens: 700 }, request, true)).toBe(700)
  })
  const messages = [
    { role: 'system' as const, content: 'SYSTEM-CONTENT' },
    { role: 'user' as const, content: 'USER-CONTENT' }
  ]

  it('maps standard messages to OpenAI-compatible requests', () => {
    const built = buildProviderRequest(provider('openai-compatible'), request, messages)
    expect(built.body.messages).toEqual(messages)
    expect(built.body).toMatchObject({ stream: true, model: 'model-test', max_tokens: 520 })
  })

  it('maps system and user content to Anthropic request fields', () => {
    const built = buildProviderRequest(provider('anthropic'), request, messages)
    expect(built.body.system).toBe('SYSTEM-CONTENT')
    expect(built.body.messages).toEqual([{ role: 'user', content: 'USER-CONTENT' }])
  })

  it('maps system and user content to Gemini request fields', () => {
    const built = buildProviderRequest(provider('gemini'), request, messages)
    expect(built.body.systemInstruction).toEqual({ parts: [{ text: 'SYSTEM-CONTENT' }] })
    expect(built.body.contents).toEqual([{ role: 'user', parts: [{ text: 'USER-CONTENT' }] }])
    expect(built.endpoint).toContain(':streamGenerateContent?alt=sse')
  })

  it('uses the same standard messages for the Mock trace', () => {
    const built = buildProviderRequest(provider('mock'), request, messages)
    expect(built.endpoint).toBe('mock://sparkcue')
    expect(built.body.messages).toEqual(messages)
  })
})

describe('Prompt execution trace', () => {
  it('uses saved purpose bindings and preserves same-vendor comparison model identity', () => {
    const state = createDefaultState()
    const workspace = createPromptWorkspaceFromState(state, 100)
    state.settings.modelBindings = { answer: { providerId: 'deepseek', modelId: 'chosen-flash' }, overrides: { 'prompt-test': { providerId: 'claude', modelId: 'chosen-test' } } }
    const formal = preparePromptExecution(workspace, state, request)
    expect(formal.body.model).toBe('chosen-flash')
    expect(formal.trace.providerRequest.model).toBe('chosen-flash')
    const comparison = preparePromptExecution(workspace, state, { ...request, modelSelection: { providerId: 'deepseek', modelId: 'chosen-pro' }, latencyContext: { origin: 'comparison' } })
    expect(comparison.body.model).toBe('chosen-pro')
    expect(comparison.trace.providerRequest.body).toEqual(comparison.body)
    const test = preparePromptExecution(workspace, state, { ...request, latencyContext: { origin: 'prompt-test' } })
    expect(test.body.model).toBe('chosen-test')
    expect(test.trace.model.providerId).toBe('claude')
  })
  it('contains the exact provider body and uses a published immutable version', () => {
    const state = createDefaultState()
    const workspace = createPromptWorkspaceFromState(state, 100)
    const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)!
    const prepared = preparePromptExecution(workspace, state, {
      ...request,
      promptScheme: { schemeId: scheme.id, versionId: scheme.activeVersionId }
    }, 'published', 500)
    expect(prepared.trace.versionSource).toBe('published')
    expect(prepared.trace.providerRequest.body).toEqual(prepared.body)
    expect(prepared.trace.messages[0].role).toBe('system')
    expect(prepared.trace.messages[1].role).toBe('user')
    expect(prepared.trace.assembledAt).toBe(500)
  })

  it('redacts sensitive fields and endpoint query values without hiding token limits', () => {
    const sanitized = sanitizeRequestBody({
      apiKey: 'secret-a',
      Authorization: 'Bearer secret-b',
      password: 'secret-c',
      maxOutputTokens: 900,
      nested: { access_token: 'secret-d', content: 'safe' }
    })
    expect(sanitized).toEqual({
      apiKey: '[REDACTED]',
      Authorization: '[REDACTED]',
      password: '[REDACTED]',
      maxOutputTokens: 900,
      nested: { access_token: '[REDACTED]', content: 'safe' }
    })
    expect(sanitizeEndpoint('https://example.com/chat?api_key=secret&alt=sse')).toContain('api_key=%5BREDACTED%5D')
    expect(JSON.stringify(sanitized)).not.toContain('secret-')
  })

  it('assembles a typical context under the 20 ms P95 target', () => {
    const state = createDefaultState()
    const workspace = createPromptWorkspaceFromState(state, 100)
    const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)!
    const fullRequest = {
      ...request,
      transcriptContext: '最近对话 '.repeat(80),
      candidateContext: { facts: Array.from({ length: 16 }, (_, index) => `事实 ${index + 1}`), sourceDocumentIds: ['cv'] },
      evidence: Array.from({ length: 4 }, (_, index) => ({ documentId: `d${index}`, documentName: `资料${index}.pdf`, quote: '资料片段 '.repeat(60), score: 0.9 })),
      promptScheme: { schemeId: scheme.id, versionId: scheme.activeVersionId }
    } satisfies GenerateAnswerRequest
    const timings = Array.from({ length: 120 }, () => {
      const started = performance.now()
      preparePromptExecution(workspace, state, fullRequest)
      return performance.now() - started
    }).sort((a, b) => a - b)
    expect(timings[Math.floor(timings.length * 0.95)]).toBeLessThan(20)
  })
})
