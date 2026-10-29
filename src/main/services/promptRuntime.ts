import { effectiveAnswerPolicy } from '../../shared/answerPolicy'
import { assemblePrompt } from '../../shared/promptAssembler'
import { ANSWER_DETAIL } from '../../shared/answerDetail'
import { normalizeOutputTokens } from '../../shared/outputTokens'
import { providerForModel } from '../../shared/modelCatalog'
import { setAiTaskModel } from './aiTasks'
import { normalizeProviderProfile } from '../../shared/providerNormalization'
import { latencyTuning, openAiTokenLimit } from './providerOptions'
import { isCredentialField, redactProviderEndpoint } from '../../shared/providerPrivacy'
import { redactCredentialText } from '../../shared/sourceQuality'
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

export function outputTokens(provider: ProviderProfile, request: GenerateAnswerRequest, naturalFinal = false): number {
  const configured = normalizeOutputTokens(provider.maxOutputTokens, { providerId: provider.id, model: provider.model })
  if (request.stage === 'outline') return Math.min(250, configured)
  const cap = ANSWER_DETAIL[request.answerLength]?.tokens ?? 520
  // A separate tail budget prevents the verification JSON from displacing prose.
  // Never override the user's maximum, or change legacy/outline budgets.
  return Math.min(cap + (naturalFinal ? 384 : 0), configured)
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
  messages: PromptMessage[],
  naturalFinal = false
): { endpoint: string; body: Record<string, unknown> } {
  const limit = outputTokens(provider, request, naturalFinal)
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
  return isCredentialField(key)
}

export function sanitizeEndpoint(endpoint: string): string {
  return endpoint ? redactProviderEndpoint(endpoint) : endpoint
}

export function sanitizeRequestBody(value: unknown, key = ''): unknown {
  if (isSecretKey(key)) return '[REDACTED]'
  if (typeof value === 'string') return redactCredentialText(value)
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
  const purpose = request.latencyContext?.origin === 'prompt-test' ? 'prompt-test' : 'answer'
  const override = request.latencyContext?.origin === 'comparison' || purpose === 'prompt-test' ? request.modelSelection : undefined
  const frozenModel = request.promptScheme?.configurationRevision && purpose === 'answer' && !override ? { providerId: assembly.source.snapshot.model.providerId, modelId: assembly.source.snapshot.model.model } : override
  const provider = state.settings.modelBindings || override
    ? normalizeProviderProfile({ ...providerForModel(state, purpose, frozenModel), temperature: assembly.source.snapshot.model.temperature, maxOutputTokens: assembly.source.snapshot.model.maxOutputTokens }).provider : configuredProviderForVersion(state, request.providerId, assembly.source.snapshot.model)
  setAiTaskModel(provider.id, provider.model)
  const built = buildProviderRequest(provider, request, assembly.messages, Boolean(assembly.source.snapshot.naturalAnswer) && request.stage === 'final')
  const providerRequest: PromptProviderRequestSnapshot = {
    providerId: provider.id,
    providerKind: provider.kind,
    model: provider.model,
    endpoint: sanitizeEndpoint(built.endpoint),
    body: sanitizeRequestBody(built.body) as Record<string, unknown>
  }
  const trace: PromptExecutionTrace = {
    contextBudget: assembly.contextBudget,
    ...(assembly.spokenTaskContract ? { spokenTaskContract: assembly.spokenTaskContract } : {}),
    ...(assembly.conversationMemory ? { conversationMemory: sanitizeRequestBody(assembly.conversationMemory) as PromptExecutionTrace['conversationMemory'] } : {}),
    ...(request.resolvedPreparation ? { preparationVersionId: request.resolvedPreparation.id } : {}),
    ...(request.resolvedSpeakingStyle?.available ? { styleVersionId: request.resolvedSpeakingStyle.versionId } : {}),
    ...(assembly.source.snapshot.naturalAnswer ? { levelMeaning: 'specificity' as const, supplementPolicy: assembly.source.snapshot.naturalAnswer.supplementPolicy,
      effectiveAnswerPolicy: effectiveAnswerPolicy(request, assembly.source.snapshot.naturalAnswer.supplementPolicy),
      speechProtocol: (assembly.source.snapshot.naturalAnswer.intentPolicyVersion ?? 0) >= 5 && assembly.modules.some((item) => item.id === 'verified-personal-statements' && item.included) ? ((assembly.source.snapshot.naturalAnswer.intentPolicyVersion ?? 0) >= 6 ? 4 as const : 3 as const) : (assembly.source.snapshot.naturalAnswer.intentPolicyVersion ?? 0) >= 3 ? 2 as const : 1 as const } : {}),
    ...(assembly.modules.some((item) => item.id === 'runtime-practice-source-protocol' && item.included) ? { speechProtocol: 3 as const } : {}),
    schemeId: assembly.source.scheme.id,
    schemeName: redactCredentialText(assembly.source.scheme.name),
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
