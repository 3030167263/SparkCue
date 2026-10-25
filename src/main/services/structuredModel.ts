import type { ProviderProfile, StructuredModelRequestTrace } from '../../shared/types'
import { normalizeOutputTokens } from '../../shared/outputTokens'
import { ModelRequestTimeoutError } from './modelRequestErrors'
import { latencyTuning, openAiTokenLimit } from './providerOptions'
import { providerErrorMessage } from '../../shared/providerPrivacy'
import { redactCredentialText } from '../../shared/sourceQuality'
import { normalizeProviderProfile } from '../../shared/providerNormalization'
import { sanitizeEndpoint, sanitizeRequestBody } from './promptRuntime'

export function prepareStructuredModelRequest(provider: ProviderProfile, prompt: string, purpose: string, maxOutputTokens = 1_400, now = Date.now(), options: { jsonMode?: boolean } = {}): {
  provider: ProviderProfile; endpoint: string; body: Record<string, unknown>; trace: StructuredModelRequestTrace
} {
  provider = normalizeProviderProfile(provider).provider
  prompt = redactCredentialText(prompt)
  if (prompt.length > 80_000) throw new Error(`${purpose}上下文过长，未静默截断；请缩小本题资料范围。`)
  maxOutputTokens = normalizeOutputTokens(maxOutputTokens, { providerId: provider.id, model: provider.model }, 1_400)
  const messages = [{ role: 'user' as const, content: prompt }]
  let endpoint = provider.endpoint
  let body: Record<string, unknown>
  if (provider.kind === 'anthropic') body = { model: provider.model, max_tokens: maxOutputTokens, temperature: 0, messages }
  else if (provider.kind === 'gemini') {
    endpoint = `${provider.endpoint.replace(/\/$/u, '')}/models/${encodeURIComponent(provider.model)}:generateContent`
    body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0, maxOutputTokens, responseMimeType: 'application/json' } }
  } else {
    if (provider.kind === 'mock') endpoint = 'mock://sparkcue/answer-evaluation'
    body = { model: provider.model, stream: false, temperature: 0, ...openAiTokenLimit(provider, maxOutputTokens), ...latencyTuning(provider), ...(options.jsonMode ? { response_format: { type: 'json_object' } } : {}), messages }
  }
  return { provider, endpoint, body, trace: { purpose, messages, providerRequest: {
    providerId: provider.id, providerKind: provider.kind, model: provider.model, endpoint: sanitizeEndpoint(endpoint), body: sanitizeRequestBody(body) as Record<string, unknown>
  }, preparedAt: now } }
}

/** Small JSON-only model call shared by evaluators; credentials never enter the returned value. */
export async function requestStructuredModel(
  provider: ProviderProfile,
  apiKey: string,
  prompt: string,
  purpose: string,
  maxOutputTokens = 1_400,
  options: { signal?: AbortSignal; jsonMode?: boolean; onPrepared?: (trace: StructuredModelRequestTrace) => void } = {}
): Promise<string> {
  const prepared = prepareStructuredModelRequest(provider, providerErrorMessage(prompt, { apiKey, endpoint: provider.endpoint }, '', Number.POSITIVE_INFINITY), purpose, maxOutputTokens, Date.now(), options)
  provider = prepared.provider
  const { endpoint, body } = prepared
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (provider.kind === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01'
    headers['x-api-key'] = apiKey
  } else if (provider.kind === 'gemini') {
    headers['x-goog-api-key'] = apiKey
  } else {
    headers.Authorization = `Bearer ${apiKey}`
  }
  const controller = new AbortController()
  const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal
  const timeout = setTimeout(() => controller.abort(), 90_000)
  try {
    signal.throwIfAborted()
    options.onPrepared?.(prepared.trace)
    const response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body), signal })
    signal.throwIfAborted()
    if (!response.ok) throw new Error(`${purpose}失败：${response.status} ${providerErrorMessage(await response.text(), { apiKey, endpoint }, '', 240)}`)
    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>
      content?: Array<{ text?: string }>
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
    }
    signal.throwIfAborted()
    const text = provider.kind === 'anthropic' ? payload.content?.map((item) => item.text ?? '').join('') ?? ''
      : provider.kind === 'gemini' ? payload.candidates?.[0]?.content?.parts?.map((item) => item.text ?? '').join('') ?? ''
        : payload.choices?.[0]?.message?.content ?? ''
    if (text.length > 80_000) throw new Error(`${purpose}返回内容过长，已停止，未截断保存。`)
    return redactCredentialText(providerErrorMessage(text, { apiKey, endpoint }, '', Number.POSITIVE_INFINITY))
  } catch (error) {
    const safeError = new Error(providerErrorMessage(error, { apiKey, endpoint }))
    if (controller.signal.aborted || options.signal?.reason?.name === 'TimeoutError') throw new ModelRequestTimeoutError(`${purpose}超过 90 秒，请检查服务状态后重试。`, { cause: safeError })
    throw safeError
  } finally {
    clearTimeout(timeout)
  }
}
import { aiFetch as fetch } from './aiTasks'
