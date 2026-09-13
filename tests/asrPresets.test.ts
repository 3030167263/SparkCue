import { describe, expect, it } from 'vitest'
import {
  CLOUD_ASR_PRESETS,
  REALTIME_ASR_PRESETS,
  cloudPresetPatch,
  realtimePresetPatch
} from '../src/shared/asrPresets'

describe('ASR provider presets', () => {
  it('ships unique HTTPS presets for OpenAI, Groq, and SiliconFlow models', () => {
    expect(new Set(CLOUD_ASR_PRESETS.map((item) => item.id)).size).toBe(CLOUD_ASR_PRESETS.length)
    expect(CLOUD_ASR_PRESETS.every((item) => item.endpoint.startsWith('https://'))).toBe(true)
    expect(CLOUD_ASR_PRESETS.map((item) => item.providerId)).toEqual(expect.arrayContaining([
      'openai', 'asr-groq', 'asr-siliconflow'
    ]))
    expect(cloudPresetPatch('groq-fast')).toMatchObject({
      cloudProviderId: 'asr-groq',
      cloudModel: 'whisper-large-v3-turbo'
    })
    expect(cloudPresetPatch('siliconflow-sensevoice')).toMatchObject({
      cloudProviderId: 'asr-siliconflow',
      cloudModel: 'FunAudioLLM/SenseVoiceSmall'
    })
  })

  it('ships native OpenAI and DashScope realtime WebSocket presets', () => {
    expect(REALTIME_ASR_PRESETS.every((item) => item.endpoint.startsWith('wss://'))).toBe(true)
    expect(realtimePresetPatch('openai-live')).toMatchObject({ realtimeProtocol: 'openai-realtime' })
    expect(realtimePresetPatch('dashscope-paraformer')).toMatchObject({
      cloudProviderId: 'qwen',
      realtimeProtocol: 'dashscope-paraformer',
      realtimeModel: 'paraformer-realtime-v2'
    })
  })
})
