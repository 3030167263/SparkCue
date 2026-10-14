import { expect, it } from 'vitest'
import { providerUsage, recordProviderResponse } from '../src/shared/providerUsage'
import type { PromptExecutionTrace } from '../src/shared/types'

it('records reported counters, not secrets, negatives, estimates or cumulative sums', () => {
  expect(providerUsage({ prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 80, prompt_cache_miss_tokens: 20, password: 'secret' })).toEqual({ inputTokens: 100, outputTokens: 20, cachedInputTokens: 80, uncachedInputTokens: 20 })
  expect(providerUsage({ prompt_tokens: -1, completion_tokens: NaN, total_tokens: 1.5 })).toEqual({})
  const trace = {} as PromptExecutionTrace
  recordProviderResponse(trace, { usage: { completion_tokens: 20 }, model: 'deepseek-flash', choices: [{ finish_reason: 'length' }] })
  recordProviderResponse(trace, { usage: { completion_tokens: 20 } })
  expect(trace).toEqual({ tokenUsage: { outputTokens: 20 }, responseModel: 'deepseek-flash', finishReason: 'length' })
})

it('merges Anthropic start and end counters and reads Gemini reported usage', () => {
  const trace = {} as PromptExecutionTrace
  recordProviderResponse(trace, { usage: { input_tokens: 10 }, model: 'claude-test' }, 'anthropic')
  recordProviderResponse(trace, { usage: { output_tokens: 8 }, stop_reason: 'end_turn' }, 'anthropic')
  expect(trace.tokenUsage).toEqual({ inputTokens: 10, outputTokens: 8 })
  expect(providerUsage({ promptTokenCount: 12, candidatesTokenCount: 8, thoughtsTokenCount: 3 }, 'gemini')).toEqual({ inputTokens: 12, outputTokens: 8, reasoningTokens: 3 })
})
