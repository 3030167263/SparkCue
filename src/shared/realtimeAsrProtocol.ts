import type { AnswerLanguage, RealtimeAsrOpenInput } from './types'

export interface NormalizedRealtimePayload {
  kind: 'partial-delta' | 'partial-full' | 'final' | 'error' | 'ignored'
  itemId: string
  text: string
  language?: AnswerLanguage
  languageConfidence?: number
}

function payloadLanguage(payload: Record<string, unknown>): Pick<NormalizedRealtimePayload, 'language' | 'languageConfidence'> {
  const rawLanguage = String(payload.language ?? payload.locale ?? '').trim().toLowerCase().replace('_', '-')
  const language = rawLanguage === 'zh' || rawLanguage.startsWith('zh-') || rawLanguage.includes('chinese')
    ? 'zh'
    : rawLanguage === 'en' || rawLanguage.startsWith('en-') || rawLanguage.includes('english')
      ? 'en'
      : undefined
  const rawConfidence = payload.language_confidence ?? payload.languageConfidence ?? payload.language_probability
  const parsedConfidence = typeof rawConfidence === 'number' ? rawConfidence : Number(rawConfidence)
  return {
    ...(language ? { language } : {}),
    ...(Number.isFinite(parsedConfidence) ? { languageConfidence: Math.min(1, Math.max(0, parsedConfidence)) } : {})
  }
}

export function validateStreamingEndpoint(endpoint: string): string {
  let parsed: URL
  try {
    parsed = new URL(endpoint)
  } catch {
    throw new Error('流式转写地址不是有效的 WebSocket URL')
  }
  if (!['ws:', 'wss:'].includes(parsed.protocol)) throw new Error('流式转写地址必须使用 ws:// 或 wss://')
  const isLoopback = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)
  if (parsed.protocol === 'ws:' && !isLoopback) throw new Error('远程流式转写必须使用加密的 wss:// 连接')
  return parsed.toString()
}

export function buildOpenAiSessionUpdate(input: RealtimeAsrOpenInput): Record<string, unknown> {
  const languages = input.languages.filter(Boolean).slice(0, 4)
  return {
    type: 'session.update',
    session: {
      type: 'transcription',
      audio: {
        input: {
          format: { type: 'audio/pcm', rate: 24000 },
          noise_reduction: { type: input.speaker === 'candidate' ? 'near_field' : 'far_field' },
          transcription: {
            model: input.model,
            ...(input.model === 'gpt-live-transcribe'
              ? { languages: languages.length ? languages : ['zh-cn', 'en'], delay: input.delay }
              : languages.length === 1 ? { language: languages[0] } : {})
          },
          turn_detection: {
            type: 'server_vad',
            threshold: 0.5,
            prefix_padding_ms: 300,
            silence_duration_ms: Math.min(2000, Math.max(300, input.vadSilenceMs))
          }
        }
      }
    }
  }
}

export function buildCustomStart(input: RealtimeAsrOpenInput): Record<string, unknown> {
  return {
    type: 'start',
    config: {
      encoding: 'pcm_s16le',
      sampleRate: 24000,
      channels: 1,
      model: input.model,
      languages: input.languages,
      vadSilenceMs: input.vadSilenceMs,
      speaker: input.speaker
    }
  }
}

export function buildDashscopeRunTask(input: RealtimeAsrOpenInput, taskId: string): Record<string, unknown> {
  const languageHints = [...new Set(input.languages.map((language) => language.toLowerCase().startsWith('zh') ? 'zh' : language.toLowerCase().startsWith('en') ? 'en' : '').filter(Boolean))]
  return {
    header: {
      action: 'run-task',
      task_id: taskId,
      streaming: 'duplex'
    },
    payload: {
      task_group: 'audio',
      task: 'asr',
      function: 'recognition',
      model: input.model,
      parameters: {
        format: 'pcm',
        sample_rate: 24000,
        disfluency_removal_enabled: false,
        punctuation_prediction_enabled: true,
        inverse_text_normalization_enabled: true,
        semantic_punctuation_enabled: false,
        max_sentence_silence: Math.min(6000, Math.max(200, input.vadSilenceMs)),
        ...(languageHints.length ? { language_hints: languageHints } : {})
      },
      input: {}
    }
  }
}

export function buildDashscopeFinishTask(taskId: string): Record<string, unknown> {
  return {
    header: {
      action: 'finish-task',
      task_id: taskId,
      streaming: 'duplex'
    },
    payload: { input: {} }
  }
}

export function isDashscopeTaskStarted(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  const header = (value as Record<string, unknown>).header
  return Boolean(header && typeof header === 'object' && (header as Record<string, unknown>).event === 'task-started')
}

export function normalizeRealtimePayload(value: unknown): NormalizedRealtimePayload {
  if (!value || typeof value !== 'object') return { kind: 'ignored', itemId: '', text: '' }
  const payload = value as Record<string, unknown>
  const language = payloadLanguage(payload)
  const type = String(payload.type ?? '')
  const itemId = String(payload.item_id ?? payload.itemId ?? payload.segment_id ?? payload.segmentId ?? 'current')
  const dashscopeHeader = payload.header && typeof payload.header === 'object'
    ? payload.header as Record<string, unknown>
    : undefined
  const dashscopeEvent = String(dashscopeHeader?.event ?? '')
  if (dashscopeEvent === 'task-failed') {
    return {
      kind: 'error',
      itemId: String(dashscopeHeader?.task_id ?? 'current'),
      text: String(dashscopeHeader?.error_message ?? dashscopeHeader?.error_code ?? '阿里云实时转写任务失败')
    }
  }
  if (dashscopeEvent === 'result-generated') {
    const dashscopePayload = payload.payload && typeof payload.payload === 'object'
      ? payload.payload as Record<string, unknown>
      : undefined
    const output = dashscopePayload?.output && typeof dashscopePayload.output === 'object'
      ? dashscopePayload.output as Record<string, unknown>
      : undefined
    const sentence = output?.sentence && typeof output.sentence === 'object'
      ? output.sentence as Record<string, unknown>
      : undefined
    if (!sentence || sentence.heartbeat === true) return { kind: 'ignored', itemId: '', text: '' }
    const text = String(sentence.text ?? '').trim()
    if (!text) return { kind: 'ignored', itemId: '', text: '' }
    return {
      kind: sentence.sentence_end === true ? 'final' : 'partial-full',
      itemId: `${String(dashscopeHeader?.task_id ?? 'task')}:${String(sentence.begin_time ?? 'current')}`,
      text
    }
  }
  if (type === 'conversation.item.input_audio_transcription.delta') {
    return { kind: 'partial-delta', itemId, text: String(payload.delta ?? ''), ...language }
  }
  if (type === 'conversation.item.input_audio_transcription.completed') {
    return { kind: 'final', itemId, text: String(payload.transcript ?? ''), ...language }
  }
  if (type === 'error' || payload.error) {
    const error = payload.error
    const text = typeof error === 'object' && error
      ? String((error as Record<string, unknown>).message ?? '流式转写服务返回错误')
      : String(error ?? payload.message ?? '流式转写服务返回错误')
    return { kind: 'error', itemId, text, ...language }
  }
  const text = String(payload.text ?? payload.transcript ?? payload.result ?? '').trim()
  if (!text) return { kind: 'ignored', itemId, text: '' }
  const isFinal = payload.final === true || payload.is_final === true || type === 'final' || type === 'transcript.final'
  return { kind: isFinal ? 'final' : 'partial-full', itemId, text, ...language }
}
