import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocketServer } from 'ws'
import { RealtimeAsrManager } from '../src/main/services/realtimeAsr'
import type { RealtimeAsrEvent, RealtimeAsrOpenInput } from '../src/shared/types'

async function waitUntil(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('等待实时转写测试事件超时')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

describe('realtime ASR websocket lifecycle', () => {
  let server: WebSocketServer | undefined
  let manager: RealtimeAsrManager | undefined

  afterEach(async () => {
    await manager?.closeAll()
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()))
  })

  it('redacts provider error echoes before sending them to the renderer', async () => {
    const fakeKey = 'synthetic-websocket-credential-only'
    server = new WebSocketServer({ port: 0 })
    await new Promise<void>((resolve) => server?.once('listening', () => resolve()))
    const port = (server.address() as AddressInfo).port
    server.on('connection', (socket) => {
      socket.on('message', () => socket.send(JSON.stringify({ type: 'error', error: { message: `401 invalid ${fakeKey}` } })))
    })
    const events: RealtimeAsrEvent[] = []
    manager = new RealtimeAsrManager((event) => events.push(event), async () => fakeKey)
    await manager.open({ providerId: 'fixture', endpoint: `ws://127.0.0.1:${port}`, model: 'fixture', protocol: 'openai-realtime', delay: 'low', vadSilenceMs: 800, languages: ['zh-cn'], speaker: 'interviewer' })
    await waitUntil(() => events.some((event) => event.type === 'error'))
    const error = events.find((event) => event.type === 'error')
    expect(error?.message).toBe('401 invalid [REDACTED]')
    expect(JSON.stringify(events)).not.toContain(fakeKey)
  })

  it('streams frames, deduplicates finals, buffers during reconnect, and recovers', async () => {
    server = new WebSocketServer({ port: 0 })
    await new Promise<void>((resolve) => server?.once('listening', () => resolve()))
    const port = (server.address() as AddressInfo).port
    const received: Array<{ connection: number; type: string }> = []
    let connectionCount = 0
    let firstConnectionClosed = false

    server.on('connection', (socket) => {
      connectionCount += 1
      const connection = connectionCount
      socket.on('message', (data, binary) => {
        if (binary) {
          received.push({ connection, type: 'binary' })
          return
        }
        const payload = JSON.parse(data.toString()) as { type?: string }
        received.push({ connection, type: payload.type ?? 'unknown' })
        if (payload.type === 'input_audio_buffer.append' && connection === 1) {
          socket.send(JSON.stringify({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'turn-1', delta: '请介绍' }))
          socket.send(JSON.stringify({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'turn-1', transcript: '请介绍一下自己。' }))
          socket.send(JSON.stringify({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'turn-1', transcript: '重复结果不应出现。' }))
          if (!firstConnectionClosed) {
            firstConnectionClosed = true
            setTimeout(() => socket.close(1011, 'mock disconnect'), 20)
          }
        }
      })
    })

    const events: RealtimeAsrEvent[] = []
    manager = new RealtimeAsrManager((event) => events.push(event), async () => 'test-key')
    const input: RealtimeAsrOpenInput = {
      providerId: 'openai', endpoint: `ws://127.0.0.1:${port}`, model: 'gpt-live-transcribe',
      protocol: 'openai-realtime', delay: 'low', vadSilenceMs: 800,
      languages: ['zh-cn', 'en'], speaker: 'interviewer'
    }
    const { sessionId } = await manager.open(input)
    manager.sendAudio(sessionId, new ArrayBuffer(4096))

    await waitUntil(() => events.some((event) => event.type === 'final'))
    expect(events.find((event) => event.type === 'partial')?.text).toBe('请介绍')
    expect(events.filter((event) => event.type === 'final')).toHaveLength(1)
    expect(events.find((event) => event.type === 'final')?.text).toBe('请介绍一下自己。')

    await waitUntil(() => events.some((event) => event.status === 'reconnecting'))
    manager.sendAudio(sessionId, new ArrayBuffer(2048))
    await waitUntil(() => connectionCount >= 2 && received.some((item) => item.connection === 2 && item.type === 'input_audio_buffer.append'))
    expect(received.some((item) => item.connection === 1 && item.type === 'session.update')).toBe(true)
    expect(received.some((item) => item.connection === 2 && item.type === 'session.update')).toBe(true)
    expect(events.some((event) => event.status === 'connected' && event.sessionId === sessionId)).toBe(true)
  })

  it('waits for DashScope task-started before audio and handles partial/final results', async () => {
    server = new WebSocketServer({ port: 0 })
    await new Promise<void>((resolve) => server?.once('listening', () => resolve()))
    const port = (server.address() as AddressInfo).port
    const received: Array<{ kind: 'text' | 'binary'; payload?: any }> = []

    server.on('connection', (socket) => {
      socket.on('message', (data, binary) => {
        if (binary) {
          received.push({ kind: 'binary' })
          const taskId = received.find((item) => item.payload?.header?.action === 'run-task')?.payload.header.task_id
          socket.send(JSON.stringify({
            header: { event: 'result-generated', task_id: taskId },
            payload: { output: { sentence: { begin_time: 100, text: '请介绍', sentence_end: false } } }
          }))
          socket.send(JSON.stringify({
            header: { event: 'result-generated', task_id: taskId },
            payload: { output: { sentence: { begin_time: 100, text: '请介绍一下自己。', sentence_end: true } } }
          }))
          return
        }
        const payload = JSON.parse(data.toString())
        received.push({ kind: 'text', payload })
        if (payload.header?.action === 'run-task') {
          setTimeout(() => socket.send(JSON.stringify({ header: { event: 'task-started', task_id: payload.header.task_id }, payload: {} })), 80)
        }
      })
    })

    const events: RealtimeAsrEvent[] = []
    manager = new RealtimeAsrManager((event) => events.push(event), async () => 'dashscope-key')
    const { sessionId } = await manager.open({
      providerId: 'qwen', endpoint: `ws://127.0.0.1:${port}`, model: 'paraformer-realtime-v2',
      protocol: 'dashscope-paraformer', delay: 'low', vadSilenceMs: 800,
      languages: ['zh-cn', 'en'], speaker: 'interviewer'
    })
    manager.sendAudio(sessionId, new ArrayBuffer(2048))
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(received.some((item) => item.kind === 'binary')).toBe(false)

    await waitUntil(() => received.some((item) => item.kind === 'binary'))
    await waitUntil(() => events.some((event) => event.type === 'final'))
    const runTask = received.find((item) => item.payload?.header?.action === 'run-task')?.payload
    expect(runTask.payload.parameters).toMatchObject({ format: 'pcm', sample_rate: 24000, max_sentence_silence: 800 })
    expect(events.find((event) => event.type === 'partial')?.text).toBe('请介绍')
    expect(events.find((event) => event.type === 'final')?.text).toBe('请介绍一下自己。')
    expect(events.some((event) => event.status === 'connected')).toBe(true)

    await manager.close(sessionId)
    await waitUntil(() => received.some((item) => item.payload?.header?.action === 'finish-task'))
  })
})
