import type { ProviderTokenUsage } from './types'

/** Whitelist numeric counters; never persist arbitrary response fields or credentials. */
export function providerUsage(raw: unknown, kind: 'openai' | 'anthropic' | 'gemini' = 'openai'): ProviderTokenUsage {
  if (!raw || typeof raw !== 'object') return {}
  const value = raw as Record<string, unknown>
  const nested = (key: string, field: string): unknown => {
    const item = value[key]
    return item && typeof item === 'object' ? (item as Record<string, unknown>)[field] : undefined
  }
  const fields: Record<keyof ProviderTokenUsage, unknown> = kind === 'gemini' ? {
    inputTokens: value.promptTokenCount, outputTokens: value.candidatesTokenCount,
    totalTokens: value.totalTokenCount, cachedInputTokens: value.cachedContentTokenCount,
    reasoningTokens: value.thoughtsTokenCount, uncachedInputTokens: undefined
  } : kind === 'anthropic' ? {
    inputTokens: value.input_tokens, outputTokens: value.output_tokens,
    cachedInputTokens: value.cache_read_input_tokens, uncachedInputTokens: undefined,
    totalTokens: undefined, reasoningTokens: undefined
  } : {
    inputTokens: value.prompt_tokens, outputTokens: value.completion_tokens, totalTokens: value.total_tokens,
    cachedInputTokens: value.prompt_cache_hit_tokens ?? nested('prompt_tokens_details', 'cached_tokens'),
    uncachedInputTokens: value.prompt_cache_miss_tokens,
    reasoningTokens: nested('completion_tokens_details', 'reasoning_tokens')
  }
  return Object.fromEntries(Object.entries(fields).filter(([, count]) => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0))
}

export function recordProviderResponse(trace: { tokenUsage?: ProviderTokenUsage; responseModel?: string; finishReason?: string }, raw: unknown, kind: 'openai' | 'anthropic' | 'gemini' = 'openai'): void {
  if (!raw || typeof raw !== 'object') return
  const value = raw as Record<string, unknown>
  const usage = providerUsage(kind === 'gemini' ? value.usageMetadata : value.usage, kind)
  if (Object.keys(usage).length) trace.tokenUsage = { ...trace.tokenUsage, ...usage }
  // IDs/reasons must be small protocol identifiers, not arbitrary model text.
  const model = kind === 'gemini' ? value.modelVersion : value.model
  if (typeof model === 'string' && /^[a-zA-Z0-9._:/-]{1,160}$/u.test(model)) trace.responseModel = model
  const choices = (kind === 'gemini' ? value.candidates : value.choices) as Array<Record<string, unknown>> | undefined
  const reason = kind === 'anthropic' ? value.stop_reason : kind === 'gemini' ? choices?.[0]?.finishReason : choices?.[0]?.finish_reason
  if (typeof reason === 'string' && /^[a-zA-Z_-]{1,64}$/u.test(reason)) trace.finishReason = reason
}
