import { describe, expect, it } from 'vitest'
import { normalizeProviderProfile } from '../src/shared/providerNormalization'
import type { ProviderProfile } from '../src/shared/types'

const deepSeek: ProviderProfile = {
  id: 'deepseek', name: 'DeepSeek', kind: 'openai-compatible',
  endpoint: 'https://api.deepseek.com', model: 'deepseek-v4',
  enabled: true, temperature: 0.25, maxOutputTokens: 900
}

describe('provider normalization', () => {
  it('completes the official DeepSeek Chat Completions endpoint and valid model alias', () => {
    const normalized = normalizeProviderProfile(deepSeek)
    expect(normalized.provider.endpoint).toBe('https://api.deepseek.com/chat/completions')
    expect(normalized.provider.model).toBe('deepseek-v4-flash')
    expect(normalized.changes).toHaveLength(2)
  })

  it('does not rewrite a custom compatible gateway', () => {
    const normalized = normalizeProviderProfile({ ...deepSeek, endpoint: 'https://gateway.example.test/v1/chat/completions', model: 'custom-model' })
    expect(normalized.provider.endpoint).toBe('https://gateway.example.test/v1/chat/completions')
    expect(normalized.provider.model).toBe('custom-model')
    expect(normalized.changes).toEqual([])
  })
})
