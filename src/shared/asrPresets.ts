import type { AsrSettings, CloudAsrPresetId, RealtimeAsrPresetId } from './types'

export interface CloudAsrPreset {
  id: Exclude<CloudAsrPresetId, 'custom'>
  name: string
  description: string
  providerId: string
  endpoint: string
  model: string
}

export interface RealtimeAsrPreset {
  id: Exclude<RealtimeAsrPresetId, 'custom'>
  name: string
  description: string
  providerId: string
  endpoint: string
  model: string
  protocol: AsrSettings['realtimeProtocol']
}

export const CLOUD_ASR_PRESETS: CloudAsrPreset[] = [
  {
    id: 'openai-fast',
    name: 'OpenAI · 低延迟',
    description: 'gpt-4o-mini-transcribe，适合短分片快速转写',
    providerId: 'openai',
    endpoint: 'https://api.openai.com/v1/audio/transcriptions',
    model: 'gpt-4o-mini-transcribe'
  },
  {
    id: 'openai-accurate',
    name: 'OpenAI · 高准确',
    description: 'gpt-4o-transcribe，更优先识别准确度',
    providerId: 'openai',
    endpoint: 'https://api.openai.com/v1/audio/transcriptions',
    model: 'gpt-4o-transcribe'
  },
  {
    id: 'groq-fast',
    name: 'Groq · Whisper 快速',
    description: 'Whisper Large V3 Turbo，多语种与低延迟取向',
    providerId: 'asr-groq',
    endpoint: 'https://api.groq.com/openai/v1/audio/transcriptions',
    model: 'whisper-large-v3-turbo'
  },
  {
    id: 'groq-accurate',
    name: 'Groq · Whisper 高准确',
    description: 'Whisper Large V3，多语种准确度取向',
    providerId: 'asr-groq',
    endpoint: 'https://api.groq.com/openai/v1/audio/transcriptions',
    model: 'whisper-large-v3'
  },
  {
    id: 'siliconflow-sensevoice',
    name: '硅基流动 · SenseVoice',
    description: 'FunAudioLLM/SenseVoiceSmall，国内服务与中文友好',
    providerId: 'asr-siliconflow',
    endpoint: 'https://api.siliconflow.cn/v1/audio/transcriptions',
    model: 'FunAudioLLM/SenseVoiceSmall'
  },
  {
    id: 'siliconflow-telespeech',
    name: '硅基流动 · TeleSpeech',
    description: 'TeleAI/TeleSpeechASR，可作为中文识别备选',
    providerId: 'asr-siliconflow',
    endpoint: 'https://api.siliconflow.cn/v1/audio/transcriptions',
    model: 'TeleAI/TeleSpeechASR'
  }
]

export const REALTIME_ASR_PRESETS: RealtimeAsrPreset[] = [
  {
    id: 'openai-live',
    name: 'OpenAI · GPT Live Transcribe',
    description: '原生转写会话，支持持续 PCM 音频与服务端 VAD',
    providerId: 'openai',
    endpoint: 'wss://api.openai.com/v1/realtime?model=gpt-live-transcribe',
    model: 'gpt-live-transcribe',
    protocol: 'openai-realtime'
  },
  {
    id: 'dashscope-paraformer',
    name: '阿里云百炼 · Paraformer 实时',
    description: '国内 WebSocket 实时转写，支持中英文和 VAD 断句',
    providerId: 'qwen',
    endpoint: 'wss://dashscope.aliyuncs.com/api-ws/v1/inference',
    model: 'paraformer-realtime-v2',
    protocol: 'dashscope-paraformer'
  }
]

export function cloudPresetPatch(id: Exclude<CloudAsrPresetId, 'custom'>): Partial<AsrSettings> {
  const preset = CLOUD_ASR_PRESETS.find((item) => item.id === id)
  if (!preset) throw new Error('未找到云端转写预设')
  return {
    cloudPresetId: preset.id,
    cloudProviderId: preset.providerId,
    cloudEndpoint: preset.endpoint,
    cloudModel: preset.model
  }
}

export function realtimePresetPatch(id: Exclude<RealtimeAsrPresetId, 'custom'>): Partial<AsrSettings> {
  const preset = REALTIME_ASR_PRESETS.find((item) => item.id === id)
  if (!preset) throw new Error('未找到实时转写预设')
  return {
    realtimePresetId: preset.id,
    cloudProviderId: preset.providerId,
    realtimeEndpoint: preset.endpoint,
    realtimeModel: preset.model,
    realtimeProtocol: preset.protocol
  }
}
