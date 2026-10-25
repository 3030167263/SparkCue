import type { PromptMessage, ProviderProfile } from '../../shared/types'
import { normalizeOutputTokens } from '../../shared/outputTokens'
import type { QuestionModelRequestTrace } from '../../shared/questionGeneration'
import { normalizeProviderProfile } from '../../shared/providerNormalization'
import { providerErrorMessage } from '../../shared/providerPrivacy'
import { redactCredentialText } from '../../shared/sourceQuality'
import { sanitizeEndpoint, sanitizeRequestBody } from './promptRuntime'
import { latencyTuning, openAiTokenLimit } from './providerOptions'

export interface PreparedQuestionRequest {
  endpoint: string
  body: Record<string, unknown>
  trace: QuestionModelRequestTrace
}

/** Preview and transport consume this same body. No invisible appended rules. */
export function prepareQuestionRequest(provider: ProviderProfile, messages: PromptMessage[], purpose: QuestionModelRequestTrace['purpose'] = 'generate', now = Date.now()): PreparedQuestionRequest {
  provider = normalizeProviderProfile(provider).provider
  messages = messages.map((message) => ({ ...message, content: redactCredentialText(message.content) }))
  const system = messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n\n')
  const users = messages.filter((message) => message.role === 'user')
  const maxTokens = normalizeOutputTokens(provider.maxOutputTokens, { providerId: provider.id, model: provider.model })
  let endpoint = provider.endpoint
  let body: Record<string, unknown>
  if (provider.kind === 'anthropic') {
    body = { model: provider.model, max_tokens: maxTokens, temperature: provider.temperature, stream: false, ...(system ? { system } : {}), messages: users }
  } else if (provider.kind === 'gemini') {
    endpoint = `${provider.endpoint.replace(/\/$/u, '')}/models/${encodeURIComponent(provider.model)}:generateContent`
    body = { ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents: users.map((message) => ({ role: 'user', parts: [{ text: message.content }] })), generationConfig: { temperature: provider.temperature, maxOutputTokens: maxTokens, responseMimeType: 'application/json' } }
  } else {
    if (provider.kind === 'mock') endpoint = 'mock://sparkcue/questions'
    body = { model: provider.model, temperature: provider.temperature, stream: false, messages, ...openAiTokenLimit(provider, maxTokens), ...latencyTuning(provider) }
  }
  return { endpoint, body, trace: { purpose, messages, providerRequest: { providerId: provider.id, providerKind: provider.kind, model: provider.model, endpoint: sanitizeEndpoint(endpoint), body: sanitizeRequestBody(body) as Record<string, unknown> }, preparedAt: now } }
}

/** A shared outer deadline covers both attempts. Network/HTTP failures never
 * trigger format repair, and caller cancellation cannot leave a late save. */
export async function sendQuestionRequest(prepared: PreparedQuestionRequest, provider: ProviderProfile, apiKey: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted()
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (provider.kind === 'anthropic') { headers['anthropic-version'] = '2023-06-01'; headers['x-api-key'] = apiKey }
  else if (provider.kind === 'gemini') headers['x-goog-api-key'] = apiKey
  else headers.Authorization = `Bearer ${apiKey}`
  try {
    const response = await fetch(prepared.endpoint, { method: 'POST', headers, body: JSON.stringify(prepared.body), signal })
    signal.throwIfAborted()
    if (!response.ok) throw new Error(`AI 出题失败：${response.status} ${providerErrorMessage(await response.text(), { apiKey, endpoint: prepared.endpoint }, '', 240)}`)
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }>; content?: Array<{ text?: string }>; candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }
    signal.throwIfAborted()
    const text = provider.kind === 'anthropic' ? payload.content?.map((item) => item.text ?? '').join('') ?? '' : provider.kind === 'gemini' ? payload.candidates?.[0]?.content?.parts?.map((item) => item.text ?? '').join('') ?? '' : payload.choices?.[0]?.message?.content ?? ''
    // Exact secrets can be arbitrary strings, not just recognisable sk-* keys.
    return redactCredentialText(providerErrorMessage(text, { apiKey, endpoint: prepared.endpoint }, '', 80_000))
  } catch (error) {
    if (signal.aborted) throw error
    throw new Error(providerErrorMessage(error, { apiKey, endpoint: prepared.endpoint }))
  }
}
import { aiFetch as fetch } from './aiTasks'
