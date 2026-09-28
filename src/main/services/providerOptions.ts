import type { ProviderProfile } from '../../shared/types'

export function openAiTokenLimit(provider: ProviderProfile, value: number): Record<string, number> {
  return provider.id === 'openai'
    ? { max_completion_tokens: value }
    : { max_tokens: value }
}

export function latencyTuning(provider: ProviderProfile): Record<string, unknown> {
  if (provider.id === 'deepseek' || provider.id === 'minimax' || provider.id === 'kimi') {
    return { thinking: { type: 'disabled' } }
  }
  if (provider.id === 'qwen') return { reasoning_effort: 'none' }
  return {}
}
