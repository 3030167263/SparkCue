import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProviderProfile } from '../src/shared/types'

vi.mock('../src/main/services/storage', () => ({
  getSecret: async () => 'test-key',
  loadState: async () => ({ providers: [] })
}))

import { testProvider } from '../src/main/services/llm'

const provider: ProviderProfile = {
  id: 'deepseek', name: 'DeepSeek', kind: 'openai-compatible',
  endpoint: 'https://api.deepseek.com', model: 'deepseek-v4',
  enabled: true, temperature: .25, maxOutputTokens: 900
}

describe('LLM provider request normalization', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('uses the official DeepSeek Chat Completions endpoint when stored shorthand is encountered', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ choices: [] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await testProvider(provider)
    expect(result.ok).toBe(true)
    expect(result.message).toContain('已自动')
    expect(fetchMock).toHaveBeenCalledWith('https://api.deepseek.com/chat/completions', expect.objectContaining({
      method: 'POST',
      body: expect.stringContaining('"model":"deepseek-v4-flash"')
    }))
  })
})
