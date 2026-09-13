import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'

describe('default product decisions', () => {
  it('starts in balanced, local-safe demo mode', () => {
    const state = createDefaultState()
    expect(state.settings.triggerMode).toBe('balanced')
    expect(state.settings.turnMergeGapMs).toBe(600)
    expect(state.settings.asr.localEndpoint).toContain('10095')
    expect(state.settings.asr.localDevice).toBe('gpu')
    expect(state.settings.asr.audioRouting).toBe('speakers')
    expect(state.settings.asr.phoneVoiceprintEnabled).toBe(false)
    expect(state.settings.asr.realtimeModel).toBe('gpt-live-transcribe')
    expect(state.settings.asr.realtimeVadSilenceMs).toBe(800)
    expect(state.settings.activeProviderId).toBe('mock')
  })

  it('ships the required model provider profiles', () => {
    const providers = createDefaultState().providers
    const ids = providers.map((provider) => provider.id)
    expect(ids).toEqual(expect.arrayContaining(['deepseek', 'openai', 'zhipu', 'qwen', 'minimax', 'kimi', 'claude', 'gemini', 'custom-openai']))
    expect(providers.find((provider) => provider.id === 'deepseek')?.model).toBe('deepseek-v4-flash')
    expect(providers.find((provider) => provider.id === 'minimax')?.endpoint).toContain('api.minimaxi.com/v1/chat/completions')
    expect(providers.every((provider) => provider.temperature >= 0 && provider.temperature <= 2)).toBe(true)
    expect(providers.every((provider) => provider.maxOutputTokens >= 64)).toBe(true)
  })
})
