import { describe, expect, it } from 'vitest'
import {
  buildDashscopeFinishTask,
  buildDashscopeRunTask,
  buildOpenAiSessionUpdate,
  isDashscopeTaskStarted,
  normalizeRealtimePayload,
  validateStreamingEndpoint
} from '../src/shared/realtimeAsrProtocol'
import type { RealtimeAsrOpenInput } from '../src/shared/types'

const input: RealtimeAsrOpenInput = {
  providerId: 'openai',
  endpoint: 'wss://api.openai.com/v1/realtime?model=gpt-live-transcribe',
  model: 'gpt-live-transcribe',
  protocol: 'openai-realtime',
  delay: 'low',
  vadSilenceMs: 800,
  languages: ['zh-cn', 'en'],
  speaker: 'interviewer'
}

describe('realtime ASR protocol adapter', () => {
  it('builds the current transcription session shape', () => {
    const event = buildOpenAiSessionUpdate(input) as any
    expect(event.type).toBe('session.update')
    expect(event.session.type).toBe('transcription')
    expect(event.session.audio.input.format).toEqual({ type: 'audio/pcm', rate: 24000 })
    expect(event.session.audio.input.transcription).toMatchObject({
      model: 'gpt-live-transcribe', languages: ['zh-cn', 'en'], delay: 'low'
    })
    expect(event.session.audio.input.turn_detection.silence_duration_ms).toBe(800)
  })

  it('normalizes OpenAI delta/final and common custom JSON events', () => {
    expect(normalizeRealtimePayload({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'a', delta: '你好' }))
      .toEqual({ kind: 'partial-delta', itemId: 'a', text: '你好' })
    expect(normalizeRealtimePayload({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'a', transcript: '你好，请介绍一下自己。' }))
      .toEqual({ kind: 'final', itemId: 'a', text: '你好，请介绍一下自己。' })
    expect(normalizeRealtimePayload({ segmentId: 'b', text: 'partial', final: false }).kind).toBe('partial-full')
    expect(normalizeRealtimePayload({ segmentId: 'b', text: 'done', final: true }).kind).toBe('final')
    expect(normalizeRealtimePayload({ segmentId: 'c', text: 'done', final: true, language: 'en-US', language_confidence: 0.91 }))
      .toMatchObject({ kind: 'final', language: 'en', languageConfidence: 0.91 })
  })

  it('builds and normalizes DashScope Paraformer duplex events', () => {
    const dashscopeInput: RealtimeAsrOpenInput = {
      ...input,
      providerId: 'qwen',
      endpoint: 'wss://dashscope.aliyuncs.com/api-ws/v1/inference',
      model: 'paraformer-realtime-v2',
      protocol: 'dashscope-paraformer'
    }
    const start = buildDashscopeRunTask(dashscopeInput, 'task-1') as any
    expect(start.header).toMatchObject({ action: 'run-task', task_id: 'task-1', streaming: 'duplex' })
    expect(start.payload).toMatchObject({ task_group: 'audio', task: 'asr', function: 'recognition', model: 'paraformer-realtime-v2' })
    expect(start.payload.parameters).toMatchObject({
      format: 'pcm', sample_rate: 24000, max_sentence_silence: 800, language_hints: ['zh', 'en']
    })
    expect(buildDashscopeFinishTask('task-1')).toMatchObject({ header: { action: 'finish-task', task_id: 'task-1' } })
    expect(isDashscopeTaskStarted({ header: { event: 'task-started' } })).toBe(true)

    const partial = normalizeRealtimePayload({
      header: { event: 'result-generated', task_id: 'task-1' },
      payload: { output: { sentence: { begin_time: 120, text: '请介绍', sentence_end: false } } }
    })
    const final = normalizeRealtimePayload({
      header: { event: 'result-generated', task_id: 'task-1' },
      payload: { output: { sentence: { begin_time: 120, text: '请介绍一下自己。', sentence_end: true } } }
    })
    expect(partial).toEqual({ kind: 'partial-full', itemId: 'task-1:120', text: '请介绍' })
    expect(final).toEqual({ kind: 'final', itemId: 'task-1:120', text: '请介绍一下自己。' })
    expect(normalizeRealtimePayload({ header: { event: 'task-failed', task_id: 'task-1', error_message: '密钥无效' } }))
      .toEqual({ kind: 'error', itemId: 'task-1', text: '密钥无效' })
  })

  it('rejects unencrypted remote websocket endpoints but permits loopback development', () => {
    expect(() => validateStreamingEndpoint('ws://example.com/asr')).toThrow(/wss/)
    expect(validateStreamingEndpoint('ws://127.0.0.1:9000/asr')).toContain('127.0.0.1:9000')
    expect(validateStreamingEndpoint(input.endpoint)).toContain('wss://api.openai.com')
  })
})
