import { assemblePrompt } from '../../shared/promptAssembler'
import { normalizeProviderProfile } from '../../shared/providerNormalization'
import type {
  GenerateAnswerRequest,
  PersistedState,
  PromptExecutionTrace,
  PromptMessage,
  PromptProviderRequestSnapshot,
  PromptWorkspace,
  ProviderProfile
} from '../../shared/types'

export interface PreparedPromptExecution {
  provider: ProviderProfile
  endpoint: string
  body: Record<string, unknown>
  trace: PromptExecutionTrace
}

function clampTemperature(value: number): number {
  return Math.min(2, Math.max(0, Number.isFinite(value) ? value : 0.25))
}

function clampMaxTokens(value: number): number {
  return Math.min(8192, Math.max(64, Math.round(Number.isFinite(value) ? value : 900)))
}

export function outputTokens(provider: ProviderProfile, request: GenerateAnswerRequest): number {
  const configured = clampMaxTokens(provider.maxOutputTokens)
  if (request.stage === 'outline') return Math.min(250, configured)
  if (request.interactionMode === 'chat') return Math.min(request.answerLength === 'brief' ? 180 : 320, configured)
  const cap = request.answerLength === 'brief' ? 240 : request.answerLength === 'standard' ? 520 : 900
  return Math.min(cap, configured)
}

function openAiTokenLimit(provider: ProviderProfile, value: number): Record<string, number> {
  return provider.id === 'openai'
    ? { max_completion_tokens: value }
    : { max_tokens: value }
}

function latencyTuning(provider: ProviderProfile): Record<string, unknown> {
  if (provider.id === 'deepseek' || provider.id === 'minimax' || provider.id === 'kimi') {
    return { thinking: { type: 'disabled' } }
  }
  if (provider.id === 'qwen') return { reasoning_effort: 'none' }
  return {}
}

function splitMessages(messages: PromptMessage[]): { system: string; user: PromptMessage[] } {
  return {
    system: messages.filter((item) => item.role === 'system').map((item) => item.content).join('\n\n'),
    user: messages.filter((item) => item.role === 'user')
  }
}

export function buildProviderRequest(
  provider: ProviderProfile,
  request: GenerateAnswerRequest,
  messages: PromptMessage[]
): { endpoint: string; body: Record<string, unknown> } {
  const limit = outputTokens(provider, request)
  const { system, user } = splitMessages(messages)
  if (provider.kind === 'anthropic') {
    return {
      endpoint: provider.endpoint,
      body: {
        model: provider.model,
        max_tokens: limit,
        temperature: clampTemperature(provider.temperature),
        stream: true,
        ...(system ? { system } : {}),
        messages: user.map((item) => ({ role: 'user', content: item.content }))
      }
    }
  }
  if (provider.kind === 'gemini') {
    return {
      endpoint: `${provider.endpoint}/models/${provider.model}:streamGenerateContent?alt=sse`,
      body: {
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        contents: user.map((item) => ({ role: 'user', parts: [{ text: item.content }] })),
        generationConfig: {
          temperature: clampTemperature(provider.temperature),
          maxOutputTokens: limit
        }
      }
    }
  }
  const body = {
    model: provider.model,
    stream: true,
    temperature: clampTemperature(provider.temperature),
    messages,
    ...openAiTokenLimit(provider, limit),
    ...latencyTuning(provider)
  }
  return {
    endpoint: provider.kind === 'mock' ? 'mock://sparkcue' : provider.endpoint,
    body
  }
}

function isSecretKey(key: string): boolean {
  return /^(?:authorization|proxy-authorization|api[-_]?key|x-api-key|x-goog-api-key|password|passwd|secret|access[-_]?token|refresh[-_]?token|credential|cookie)$/iu.test(key.trim())
}

export function sanitizeEndpoint(endpoint: string): string {
  if (!endpoint) return endpoint
  try {
    const parsed = new URL(endpoint)
    for (const key of [...parsed.searchParams.keys()]) {
      if (isSecretKey(key)) parsed.searchParams.set(key, '[REDACTED]')
    }
    return parsed.toString()
  } catch {
    return endpoint.replace(/([?&](?:api[-_]?key|token|secret|password|authorization)=)[^&#]*/giu, '$1[REDACTED]')
  }
}

export function sanitizeRequestBody(value: unknown, key = ''): unknown {
  if (isSecretKey(key)) return '[REDACTED]'
  if (Array.isArray(value)) return value.map((item) => sanitizeRequestBody(item))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([entryKey, entryValue]) => [
      entryKey,
      sanitizeRequestBody(entryValue, entryKey)
    ]))
  }
  return value
}

function configuredProviderForVersion(
  state: PersistedState,
  providerId: string,
  snapshotModel: PromptExecutionTrace['model']
): ProviderProfile {
  const configured = state.providers.find((item) => item.id === providerId)
  if (!configured) throw new Error('没有找到所选模型配置。')
  if (!configured.enabled) throw new Error(`${configured.name} 已停用，请先在“模型连接”中启用。`)
  const versionBound = configured.id === snapshotModel.providerId
    ? {
        ...configured,
        model: snapshotModel.model,
        temperature: snapshotModel.temperature,
        maxOutputTokens: snapshotModel.maxOutputTokens
      }
    : configured
  return normalizeProviderProfile(versionBound).provider
}

export function preparePromptExecution(
  workspace: PromptWorkspace,
  state: PersistedState,
  request: GenerateAnswerRequest,
  source: 'published' | 'draft' = 'published',
  now = Date.now()
): PreparedPromptExecution {
  const assembly = assemblePrompt(workspace, request, source)
  const provider = configuredProviderForVersion(state, request.providerId, assembly.source.snapshot.model)
  const built = buildProviderRequest(provider, request, assembly.messages)
  const providerRequest: PromptProviderRequestSnapshot = {
    providerId: provider.id,
    providerKind: provider.kind,
    model: provider.model,
    endpoint: sanitizeEndpoint(built.endpoint),
    body: sanitizeRequestBody(built.body) as Record<string, unknown>
  }
  const trace: PromptExecutionTrace = {
    schemeId: assembly.source.scheme.id,
    schemeName: assembly.source.scheme.name,
    versionId: assembly.source.versionId,
    version: assembly.source.version,
    versionSource: assembly.source.versionSource,
    groundingLevel: request.groundingLevel,
    answerLength: request.answerLength,
    stage: request.stage,
    interactionMode: request.interactionMode ?? 'question',
    language: request.language,
    framework: request.framework,
    model: {
      providerId: provider.id,
      model: provider.model,
      temperature: provider.temperature,
      maxOutputTokens: provider.maxOutputTokens
    },
    modules: assembly.modules,
    messages: assembly.messages,
    providerRequest,
    assembledAt: now
  }
  return { provider, endpoint: built.endpoint, body: built.body, trace }
}
