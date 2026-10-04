import { randomUUID } from 'node:crypto'
import WebSocket, { type RawData } from 'ws'
import {
  buildCustomStart,
  buildDashscopeFinishTask,
  buildDashscopeRunTask,
  buildOpenAiSessionUpdate,
  isDashscopeTaskStarted,
  normalizeRealtimePayload,
  validateStreamingEndpoint
} from '../../shared/realtimeAsrProtocol'
import type { RealtimeAsrEvent, RealtimeAsrOpenInput } from '../../shared/types'
import { providerErrorMessage } from '../../shared/providerPrivacy'

const MAX_RECONNECT_ATTEMPTS = 5
const MAX_BUFFER_BYTES = 24_000 * 2 * 2

interface ManagedRealtimeSession {
  id: string
  input: RealtimeAsrOpenInput
  socket?: WebSocket
  intentionalClose: boolean
  paused: boolean
  reconnectAttempt: number
  reconnectTimer?: ReturnType<typeof setTimeout>
  audioBuffer: Buffer[]
  bufferedBytes: number
  sentAudioBytes: number
  readyForAudio: boolean
  protocolTaskId: string
  partials: Map<string, string>
  finalized: Set<string>
}

export class RealtimeAsrManager {
  private readonly sessions = new Map<string, ManagedRealtimeSession>()

  constructor(
    private readonly emit: (event: RealtimeAsrEvent) => void,
    private readonly loadSecret: (providerId: string) => Promise<string> = async (providerId) => {
      const storage = await import('./storage')
      return storage.getSecret(providerId)
    }
  ) {}

  async open(input: RealtimeAsrOpenInput): Promise<{ sessionId: string }> {
    const normalizedInput = { ...input, endpoint: validateStreamingEndpoint(input.endpoint) }
    if (!normalizedInput.model.trim()) throw new Error('请填写流式语音识别模型名称')
    if (normalizedInput.protocol !== 'custom-json' && !(await this.loadSecret(normalizedInput.providerId))) {
      throw new Error('请先为云端实时转写配置 API Key')
    }
    const session: ManagedRealtimeSession = {
      id: randomUUID(),
      input: normalizedInput,
      intentionalClose: false,
      paused: false,
      reconnectAttempt: 0,
      audioBuffer: [],
      bufferedBytes: 0,
      sentAudioBytes: 0,
      readyForAudio: false,
      protocolTaskId: randomUUID(),
      partials: new Map(),
      finalized: new Set()
    }
    this.sessions.set(session.id, session)
    try {
      await this.connect(session, true)
      return { sessionId: session.id }
    } catch (error) {
      this.sessions.delete(session.id)
      throw error
    }
  }

  sendAudio(sessionId: string, data: ArrayBuffer): void {
    const session = this.sessions.get(sessionId)
    if (!session || session.paused || session.intentionalClose || !data.byteLength) return
    const frame = Buffer.from(data)
    if (session.socket?.readyState === WebSocket.OPEN && session.readyForAudio) {
      this.sendFrame(session, frame)
      return
    }
    session.audioBuffer.push(frame)
    session.bufferedBytes += frame.byteLength
    while (session.bufferedBytes > MAX_BUFFER_BYTES && session.audioBuffer.length) {
      const removed = session.audioBuffer.shift()
      session.bufferedBytes -= removed?.byteLength ?? 0
    }
  }

  async setPaused(sessionId: string, paused: boolean): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (!session) return
    session.paused = paused
    if (paused) {
      this.commit(session)
      session.audioBuffer = []
      session.bufferedBytes = 0
    }
  }

  async close(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (!session) return
    session.intentionalClose = true
    if (session.reconnectTimer) clearTimeout(session.reconnectTimer)
    this.commit(session, true)
    if (session.input.protocol === 'dashscope-paraformer' && session.socket?.readyState === WebSocket.OPEN) {
      await new Promise((resolve) => setTimeout(resolve, 120))
    }
    session.socket?.close(1000, 'client stop')
    this.sessions.delete(sessionId)
    this.emit({ sessionId, type: 'status', status: 'closed', speaker: session.input.speaker })
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.sessions.keys()].map((sessionId) => this.close(sessionId)))
  }

  private async connect(session: ManagedRealtimeSession, initial: boolean): Promise<void> {
    session.readyForAudio = false
    session.sentAudioBytes = 0
    if (session.input.protocol === 'dashscope-paraformer') session.protocolTaskId = randomUUID()
    this.emit({
      sessionId: session.id,
      type: 'status',
      status: initial ? 'connecting' : 'reconnecting',
      speaker: session.input.speaker,
      reconnectAttempt: session.reconnectAttempt
    })
    const apiKey = await this.loadSecret(session.input.providerId)
    const headers: Record<string, string> = {}
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`
    const redact = (error: unknown): string => providerErrorMessage(error, { apiKey, endpoint: session.input.endpoint }, '流式转写连接失败')
    let socket: WebSocket
    try {
      socket = new WebSocket(session.input.endpoint, { headers, handshakeTimeout: 8_000 })
    } catch (error) {
      throw new Error(redact(error))
    }
    session.socket = socket
    socket.on('message', (data) => this.handleMessage(session, data, redact))

    await new Promise<void>((resolve, reject) => {
      let opened = false
      const timer = setTimeout(() => {
        if (!opened) {
          socket.terminate()
          reject(new Error('云端流式转写连接超时'))
        }
      }, 10_000)
      socket.once('open', () => {
        opened = true
        clearTimeout(timer)
        const setup = session.input.protocol === 'openai-realtime'
          ? buildOpenAiSessionUpdate(session.input)
          : session.input.protocol === 'dashscope-paraformer'
            ? buildDashscopeRunTask(session.input, session.protocolTaskId)
            : buildCustomStart(session.input)
        socket.send(JSON.stringify(setup))
        session.reconnectAttempt = 0
        if (session.input.protocol !== 'dashscope-paraformer') {
          session.readyForAudio = true
          this.emit({ sessionId: session.id, type: 'status', status: 'connected', speaker: session.input.speaker })
          this.flushBuffer(session)
        }
        resolve()
      })
      socket.once('error', (error) => {
        if (!opened) {
          clearTimeout(timer)
          reject(new Error(`云端流式转写连接失败：${redact(error)}`))
        }
      })
    })

    socket.on('error', (error) => {
      if (socket.readyState === WebSocket.OPEN) {
        this.emit({ sessionId: session.id, type: 'error', speaker: session.input.speaker, message: `流式转写连接异常：${redact(error)}` })
      }
    })
    socket.on('close', () => {
      if (session.socket !== socket || session.intentionalClose || !this.sessions.has(session.id)) return
      this.scheduleReconnect(session)
    })
  }

  private handleMessage(session: ManagedRealtimeSession, data: RawData, redact: (error: unknown) => string): void {
    let payload: unknown
    try {
      payload = JSON.parse(data.toString())
    } catch {
      return
    }
    if (session.input.protocol === 'dashscope-paraformer' && isDashscopeTaskStarted(payload)) {
      session.readyForAudio = true
      this.emit({ sessionId: session.id, type: 'status', status: 'connected', speaker: session.input.speaker })
      this.flushBuffer(session)
      return
    }
    const normalized = normalizeRealtimePayload(payload)
    if (normalized.kind === 'ignored') return
    if (normalized.kind === 'error') {
      this.emit({ sessionId: session.id, type: 'error', speaker: session.input.speaker, message: redact(normalized.text) })
      return
    }
    if (normalized.kind === 'partial-delta') {
      const text = `${session.partials.get(normalized.itemId) ?? ''}${normalized.text}`
      session.partials.set(normalized.itemId, text)
      this.emit({
        sessionId: session.id, type: 'partial', speaker: session.input.speaker, itemId: normalized.itemId, text,
        language: normalized.language, languageConfidence: normalized.languageConfidence
      })
      return
    }
    if (normalized.kind === 'partial-full') {
      session.partials.set(normalized.itemId, normalized.text)
      this.emit({
        sessionId: session.id, type: 'partial', speaker: session.input.speaker, itemId: normalized.itemId, text: normalized.text,
        language: normalized.language, languageConfidence: normalized.languageConfidence
      })
      return
    }
    if (session.finalized.has(normalized.itemId)) return
    session.finalized.add(normalized.itemId)
    session.partials.delete(normalized.itemId)
    this.emit({
      sessionId: session.id, type: 'final', speaker: session.input.speaker, itemId: normalized.itemId, text: normalized.text,
      language: normalized.language, languageConfidence: normalized.languageConfidence
    })
  }

  private sendFrame(session: ManagedRealtimeSession, frame: Buffer): void {
    const socket = session.socket
    if (!socket || socket.readyState !== WebSocket.OPEN || !session.readyForAudio) return
    if (session.input.protocol === 'openai-realtime') {
      socket.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: frame.toString('base64') }))
    } else {
      socket.send(frame)
    }
    session.sentAudioBytes += frame.byteLength
  }

  private flushBuffer(session: ManagedRealtimeSession): void {
    const frames = session.audioBuffer
    session.audioBuffer = []
    session.bufferedBytes = 0
    for (const frame of frames) this.sendFrame(session, frame)
  }

  private commit(session: ManagedRealtimeSession, ending = false): void {
    const socket = session.socket
    if (!socket || socket.readyState !== WebSocket.OPEN) return
    if (session.input.protocol === 'dashscope-paraformer') {
      if (ending && session.readyForAudio) socket.send(JSON.stringify(buildDashscopeFinishTask(session.protocolTaskId)))
      return
    }
    if (!session.sentAudioBytes) return
    if (session.input.protocol === 'openai-realtime') socket.send(JSON.stringify({ type: 'input_audio_buffer.commit' }))
    else socket.send(JSON.stringify({ type: 'commit' }))
    session.sentAudioBytes = 0
  }

  private scheduleReconnect(session: ManagedRealtimeSession): void {
    session.readyForAudio = false
    session.sentAudioBytes = 0
    if (session.reconnectAttempt >= MAX_RECONNECT_ATTEMPTS) {
      this.emit({ sessionId: session.id, type: 'error', speaker: session.input.speaker, message: '流式转写已连续断线 5 次，请检查网络或接口配置' })
      this.sessions.delete(session.id)
      return
    }
    session.reconnectAttempt += 1
    this.emit({
      sessionId: session.id,
      type: 'status',
      status: 'reconnecting',
      speaker: session.input.speaker,
      reconnectAttempt: session.reconnectAttempt
    })
    const delay = Math.min(5_000, 400 * 2 ** (session.reconnectAttempt - 1))
    session.reconnectTimer = setTimeout(() => {
      void this.connect(session, false).catch(() => this.scheduleReconnect(session))
    }, delay)
  }
}
