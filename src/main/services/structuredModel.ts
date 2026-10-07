import type { ProviderProfile } from '../../shared/types'
import { ModelRequestTimeoutError } from './modelRequestErrors'
import { latencyTuning, openAiTokenLimit } from './providerOptions'
import { providerErrorMessage } from '../../shared/providerPrivacy'
import { redactCredentialText } from '../../shared/sourceQuality'

/** Small JSON-only model call shared by evaluators; credentials never enter the returned value. */
export async function requestStructuredModel(
  provider: ProviderProfile,
  apiKey: string,
  prompt: string,
  purpose: string,
  maxOutputTokens = 1_400
): Promise<string> {
  prompt = redactCredentialText(prompt)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  let endpoint = provider.endpoint
  let body: unknown
  if (provider.kind === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01'
    headers['x-api-key'] = apiKey
    body = { model: provider.model, max_tokens: maxOutputTokens, temperature: 0, messages: [{ role: 'user', content: prompt }] }
  } else if (provider.kind === 'gemini') {
    headers['x-goog-api-key'] = apiKey
    endpoint = `${provider.endpoint.replace(/\/$/u, '')}/models/${encodeURIComponent(provider.model)}:generateContent`
    body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0, maxOutputTokens, responseMimeType: 'application/json' } }
  } else {
    headers.Authorization = `Bearer ${apiKey}`
    body = { model: provider.model, stream: false, temperature: 0, ...openAiTokenLimit(provider, maxOutputTokens), ...latencyTuning(provider), messages: [{ role: 'user', content: prompt }] }
  }
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 90_000)
  try {
    const response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal })
    if (!response.ok) throw new Error(`${purpose}失败：${response.status} ${providerErrorMessage(await response.text(), { apiKey, endpoint }, '', 240)}`)
    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>
      content?: Array<{ text?: string }>
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
    }
    const text = provider.kind === 'anthropic' ? payload.content?.map((item) => item.text ?? '').join('') ?? ''
      : provider.kind === 'gemini' ? payload.candidates?.[0]?.content?.parts?.map((item) => item.text ?? '').join('') ?? ''
        : payload.choices?.[0]?.message?.content ?? ''
    return redactCredentialText(text)
  } catch (error) {
    const safeError = new Error(providerErrorMessage(error, { apiKey, endpoint }))
    if (controller.signal.aborted) throw new ModelRequestTimeoutError(`${purpose}超过 90 秒，请检查服务状态后重试。`, { cause: safeError })
    throw safeError
  } finally {
    clearTimeout(timeout)
  }
}
