import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openRecoveringLocalAsrSocket, type LocalAsrConnectionEvent } from '../src/renderer/src/services/localAsrSocket'
import { startFunAsr, type AsrMessage } from '../src/renderer/src/services/audio'

class FakeSocket extends EventTarget {
  static OPEN = 1
  static CLOSED = 3
  static instances: FakeSocket[] = []
  readyState = 0
  binaryType = ''
  sent: (string | ArrayBuffer)[] = []
  constructor(readonly endpoint: string) { super(); FakeSocket.instances.push(this) }
  send(data: string | ArrayBuffer): void { this.sent.push(data) }
  open(): void { this.readyState = 1; this.dispatchEvent(new Event('open')) }
  close(): void { this.readyState = 3; this.dispatchEvent(new Event('close')) }
  message(text: string): void { this.dispatchEvent(new MessageEvent('message', { data: text })) }
}

describe('local ASR connection recovery', () => {
  beforeEach(() => { vi.useFakeTimers(); FakeSocket.instances = []; vi.stubGlobal('WebSocket', FakeSocket) })
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })

  it('reconnects once for error + close, restores configuration and drops outage PCM', async () => {
    const events: LocalAsrConnectionEvent[] = []
    const messages = vi.fn()
    const configure = vi.fn((socket: WebSocket) => socket.send('configuration'))
    const pending = openRecoveringLocalAsrSocket('ws://localhost:10095', configure, messages, undefined, (event) => events.push(event))
    const first = FakeSocket.instances[0]
    first.open()
    const runtime = await pending
    first.dispatchEvent(new Event('error'))
    first.close()
    runtime.send(new ArrayBuffer(10))
    expect(runtime.isOpen()).toBe(false)
    expect(events.filter((event) => event.state === 'reconnecting')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(500)
    expect(FakeSocket.instances).toHaveLength(2)
    const second = FakeSocket.instances[1]
    second.open()
    expect(runtime.isOpen()).toBe(true)
    expect(configure).toHaveBeenCalledTimes(2)
    expect(second.sent).toEqual(['configuration'])
    first.message('stale')
    second.message('new')
    expect(messages).toHaveBeenCalledTimes(1)
    expect(events.at(-1)?.message).toContain('断线期间的声音未被转写')
    runtime.close()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(FakeSocket.instances).toHaveLength(2)
  })

  it('stops pending retries when recording ends', async () => {
    const pending = openRecoveringLocalAsrSocket('ws://localhost:10095', () => undefined, () => undefined)
    FakeSocket.instances[0].open()
    const runtime = await pending
    FakeSocket.instances[0].close()
    runtime.close()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(FakeSocket.instances).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('closes a connection that is still opening when recording ends', async () => {
    const pending = openRecoveringLocalAsrSocket('ws://localhost:10095', () => undefined, () => undefined)
    FakeSocket.instances[0].open()
    const runtime = await pending
    FakeSocket.instances[0].close()
    await vi.advanceTimersByTimeAsync(500)
    runtime.close()
    FakeSocket.instances[1].open()
    expect(FakeSocket.instances[1].readyState).toBe(FakeSocket.CLOSED)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(FakeSocket.instances).toHaveLength(2)
  })

  it('fails visibly after eight unsuccessful retries without endless work', async () => {
    const events: LocalAsrConnectionEvent[] = []
    const onError = vi.fn()
    const pending = openRecoveringLocalAsrSocket('ws://localhost:10095', () => undefined, () => undefined, onError, (event) => events.push(event))
    FakeSocket.instances[0].open()
    const runtime = await pending
    FakeSocket.instances[0].close()
    await vi.advanceTimersByTimeAsync(100_000)
    expect(FakeSocket.instances).toHaveLength(9)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(events.at(-1)?.state).toBe('failed')
    expect(events.at(-1)?.message).toContain('请检查本地服务')
    expect(runtime.isOpen()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects an unavailable initial connection without retrying a session that never began', async () => {
    const pending = openRecoveringLocalAsrSocket('ws://localhost:10095', () => undefined, () => undefined)
    const rejected = expect(pending).rejects.toThrow('请在设置中检查服务后重试')
    await vi.advanceTimersByTimeAsync(5_000)
    await rejected
    expect(FakeSocket.instances).toHaveLength(1)
    expect(FakeSocket.instances[0].readyState).toBe(FakeSocket.CLOSED)
  })

  it('bounds retries when a restarted service opens and immediately drops the transport', async () => {
    const onError = vi.fn()
    const pending = openRecoveringLocalAsrSocket('ws://localhost:10095', () => undefined, () => undefined, onError)
    FakeSocket.instances[0].open()
    const runtime = await pending
    FakeSocket.instances[0].close()
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await vi.advanceTimersByTimeAsync(Math.min(500 * 2 ** attempt, 4_000))
      const socket = FakeSocket.instances.at(-1)!
      socket.open()
      socket.close()
    }
    expect(onError).toHaveBeenCalledTimes(1)
    expect(FakeSocket.instances).toHaveLength(9)
    expect(runtime.isOpen()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps pause state, voiceprint/hotwords and clears only partial decoder cache after reconnection', async () => {
    const node = { connect: vi.fn(), disconnect: vi.fn() }
    vi.stubGlobal('AudioContext', class {
      sampleRate = 16000
      destination = {}
      createMediaStreamSource() { return node }
      createScriptProcessor() { return { ...node, onaudioprocess: undefined } }
      createGain() { return { ...node, gain: { value: 0 } } }
      close() { return Promise.resolve() }
    })
    const stopTrack = vi.fn()
    const stream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream
    const messages: AsrMessage[] = []
    const pending = startFunAsr(stream, 'ws://localhost:10095', 'mixed', (message) => messages.push(message),
      undefined, 'zh', undefined, undefined, { profileId: 'vp-test' }, ['SparkCue'])
    const first = FakeSocket.instances[0]
    first.open()
    const runtime = await pending
    first.message(JSON.stringify({ text: '之前', mode: '2pass-online' }))
    await runtime.pause()
    first.close()
    await vi.advanceTimersByTimeAsync(500)
    const second = FakeSocket.instances[1]
    second.open()
    const config = JSON.parse(String(second.sent[0]))
    expect(config.is_speaking).toBe(false)
    expect(config.hotwords).toContain('SparkCue')
    expect(config.voiceprint.profile_id).toBe('vp-test')
    await runtime.resume()
    second.message(JSON.stringify({ text: '新的', mode: '2pass-online' }))
    expect(messages.map((item) => item.text)).toEqual(['之前', '新的'])
    expect(messages[0].utteranceId).toBeTruthy()
    expect(messages[1].utteranceId).not.toBe(messages[0].utteranceId)
    const stopping = runtime.stop()
    second.message(JSON.stringify({ text: '新的完整句子', mode: '2pass-offline', is_final: true }))
    await stopping
    expect(messages.at(-1)?.text).toBe('新的完整句子')
    expect(messages.at(-1)?.utteranceId).toBe(messages[1].utteranceId)
    expect(stopTrack).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(FakeSocket.instances).toHaveLength(2)
  })

  it('streams group text before identity, keeps server utterance IDs, and namespaces reconnects', async () => {
    const node = { connect: vi.fn(), disconnect: vi.fn() }
    vi.stubGlobal('AudioContext', class {
      sampleRate = 16000; destination = {}
      createMediaStreamSource() { return node }
      createScriptProcessor() { return { ...node, onaudioprocess: undefined } }
      createGain() { return { ...node, gain: { value: 0 } } }
      close() { return Promise.resolve() }
    })
    const stream = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream
    const messages: AsrMessage[] = [], identities: unknown[] = []
    const pending = startFunAsr(stream, 'ws://localhost:10095', 'interviewer', (message) => messages.push(message), undefined, 'zh', undefined, undefined, undefined, [], undefined, { sessionId: 'group', onIdentity: (event) => identities.push(event) })
    const first = FakeSocket.instances[0]; first.open()
    const runtime = await pending
    const originalConfig = JSON.parse(String(first.sent[0]))
    expect(originalConfig.group_interview.session_id).toBe('group')
    first.message(JSON.stringify({ text: '先谈谈', mode: '2pass-online', utterance_id: 'decoder:1' }))
    expect(messages[0]).toMatchObject({ text: '先谈谈', speaker: 'mixed', utteranceId: 'decoder:1' })
    expect(identities).toHaveLength(0)
    first.message(JSON.stringify({ type: 'speaker-identity', session_id: 'group', utterance_id: 'decoder:1', participant_id: 'voice-first-speaker-1', identity_status: 'provisional', similarity: .8 }))
    expect(identities[0]).toMatchObject({ participantId: 'group:voice-first-speaker-1', utteranceId: 'decoder:1' })
    first.message(JSON.stringify({ type: 'speaker-identity', session_id: 'other', utterance_id: 'decoder:1', identity_status: 'confirmed', is_self: true }))
    expect(identities).toHaveLength(1)
    first.message(JSON.stringify({ type: 'speaker-identity', session_id: 'group', utterance_id: 'decoder:1', participant_id: 'self', identity_status: 'overlap', is_self: true, similarity: 999 }))
    expect(identities.at(-1)).toMatchObject({ identityStatus: 'overlap', isSelf: false })
    expect(identities.at(-1)).not.toHaveProperty('participantId')
    expect(identities.at(-1)).not.toHaveProperty('similarity')
    first.message(JSON.stringify({ type: 'speaker-identity', session_id: 'group', utterance_id: 17, identity_status: 'confirmed', is_self: true }))
    expect(identities).toHaveLength(2)
    first.message(JSON.stringify({ text: '先谈谈你的判断。', mode: '2pass-offline', is_final: true, utterance_id: 'decoder:1' }))
    expect(messages.at(-1)?.utteranceId).toBe('decoder:1')
    first.close(); await vi.advanceTimersByTimeAsync(500)
    const second = FakeSocket.instances[1]; second.open()
    const nextConfig = JSON.parse(String(second.sent[0]))
    expect(nextConfig.wav_name).not.toBe(originalConfig.wav_name)
    await runtime.stop()
  })

  it('releases microphone tracks if the initial service connection fails', async () => {
    const stopTrack = vi.fn()
    const stream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream
    const pending = startFunAsr(stream, 'ws://localhost:10095', 'candidate', () => undefined)
    const rejection = expect(pending).rejects.toThrow('无法连接本地 FunASR')
    await vi.advanceTimersByTimeAsync(5_000)
    await rejection
    expect(stopTrack).toHaveBeenCalledTimes(1)
  })

  it('reports unfinished final correction and retains the partial for manual review after a bounded stop', async () => {
    const node = { connect: vi.fn(), disconnect: vi.fn() }
    const closeContext = vi.fn(() => Promise.resolve())
    vi.stubGlobal('AudioContext', class {
      sampleRate = 16000
      destination = {}
      createMediaStreamSource() { return node }
      createScriptProcessor() { return { ...node, onaudioprocess: undefined } }
      createGain() { return { ...node, gain: { value: 0 } } }
      close() { return closeContext() }
    })
    const stopTrack = vi.fn()
    const messages = vi.fn()
    const onError = vi.fn()
    const stream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream
    const pending = startFunAsr(stream, 'ws://localhost:10095', 'candidate', messages, onError)
    const socket = FakeSocket.instances[0]
    socket.open()
    const runtime = await pending
    socket.message(JSON.stringify({ text: '已经确认的第一句', is_final: true }))
    socket.message(JSON.stringify({ text: '还没确认的最后一句', mode: '2pass-online' }))
    const stopping = runtime.stop()
    expect(runtime.stop()).toBe(stopping)
    await vi.advanceTimersByTimeAsync(1_999)
    expect(stopTrack).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await stopping
    expect(runtime.finalization?.()).toEqual({ complete: false, unconfirmedText: '还没确认的最后一句', message: expect.stringContaining('请补齐或修正') })
    expect(onError).toHaveBeenCalledTimes(1)
    expect(messages.mock.calls.map(([message]) => message.final)).toEqual([true, false])
    socket.message(JSON.stringify({ text: '太迟的最终转写', is_final: true }))
    expect(messages).toHaveBeenCalledTimes(2)
    expect(stopTrack).toHaveBeenCalledTimes(1)
    expect(closeContext).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('closes the transport and capture tracks if Chromium cannot create the audio graph', async () => {
    vi.stubGlobal('AudioContext', class { constructor() { throw new Error('audio unavailable') } })
    const stopTrack = vi.fn()
    const stream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream
    const pending = startFunAsr(stream, 'ws://localhost:10095', 'candidate', () => undefined)
    FakeSocket.instances[0].open()
    await expect(pending).rejects.toThrow('audio unavailable')
    expect(stopTrack).toHaveBeenCalledTimes(1)
    expect(FakeSocket.instances[0].readyState).toBe(FakeSocket.CLOSED)
    expect(vi.getTimerCount()).toBe(0)
  })
})
