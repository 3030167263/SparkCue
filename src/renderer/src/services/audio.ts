import type { AnswerLanguage, LanguageMode, RealtimeAsrOpenInput, Speaker } from '../../../shared/types'
import { serializeAsrHotwords } from '../../../shared/asrHotwords'
import { openRecoveringLocalAsrSocket, type LocalAsrConnectionEvent } from './localAsrSocket'
import type { GroupIdentityEvent, SpeakerIdentityStatus } from '../../../shared/groupInterview'
import { PcmCaptureTimeline } from './pcmCaptureTimeline'

export interface AsrMessage {
  participantId?: string
  speakerIdentity?: SpeakerIdentityStatus
  speakerAssignment?: 'user' | 'automatic'
  /** Captured in LiveView before delayed candidate echo filtering. */
  speechDeliveryMode?: 'read-aloud' | 'natural'
  audioDurationMs?: number
  voicedDurationMs?: number
  asrCorrectionFailed?: boolean
  speaker: Speaker
  /** The physical capture route. In phone mode this remains `mixed` even
   * after voiceprint verification changes the displayed role. */
  sourceSpeaker?: Speaker
  text: string
  final: boolean
  /** Same local decoder utterance across partials and final correction; never a speaker identity. */
  utteranceId?: string
  languageHint?: AnswerLanguage
  languageConfidence?: number
  /** Elapsed time inside local FunASR from VAD speech onset to this result. */
  processingLatencyMs?: number
  /** Best available wall-clock estimate of the utterance audio onset. */
  audioStartedAt?: number
  /** Last server-VAD-positive PCM frame mapped to the browser capture callback. */
  audioEndedAt?: number
  audioEndSource?: 'capture-estimate'
  /** Local voiceprint similarity score when phone routing is explicitly enabled. */
  speakerConfidence?: number
}

export interface AsrRuntime {
  flushOnline?(): void
  pause(): Promise<void>
  resume(): Promise<void>
  stop(): Promise<void>
  /** Only available for engines that can distinguish final correction from a partial. */
  finalization?(): { complete: boolean; unconfirmedText: string; message: string }
}

export interface AudioVisualFrame {
  level: number
  spectrum: number[]
}

/**
 * A small, source-level diagnostic emitted before the PCM leaves the renderer.
 * It distinguishes an alive WebSocket from an audio stream that is actually
 * delivering non-silent samples.
 */
export interface AsrAudioInput {
  level: number
  inputSampleRate: number
  sentSampleRate: number
}

/** Server-side VAD state. Browser RMS alone only proves that samples reached
 * Chromium; these values prove whether the local recognizer accepted them as
 * speech and which bundled runtime is actually in use. */
export interface LocalAsrDiagnostic {
  runtimeRevision?: string
  /** The device the server has actually accepted after CUDA verification. */
  runtimeDevice?: 'gpu' | 'cpu'
  vadState: 'speech' | 'silence'
  rms: number
  threshold: number
  frames: number
  voicedFrames: number
  speechMs: number
  streaming: boolean
}

export interface LocalVoiceprintEvent {
  status: 'recording' | 'analyzing' | 'enrolled' | 'ready' | 'classified' | 'cleared' | 'missing' | 'error'
  profileId?: string
  speaker?: Speaker
  confidence?: number
  collectedMs?: number
  requiredMs?: number
  message?: string
  model?: string
}

export interface LocalVoiceprintEnrollment {
  profileId: string
  confidence: number
  model: string
}

const VISUAL_BANDS = 28

/**
 * ScriptProcessor is kept for broad Electron compatibility, but 1024 samples
 * means the renderer dispatches PCM about every 21 ms on a 48 kHz device (or
 * 64 ms when Chromium actually honours 16 kHz). The previous 4096-sample
 * buffer added 85–256 ms before the recognizer saw any audio.
 */
export const LOCAL_FUNASR_PCM_FRAME_SIZE = 1024
export const LOCAL_FUNASR_STREAMING_CHUNK_SIZE = [8, 8, 4] as const

export function createLocalVoiceprintProfileId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return `vp-${crypto.randomUUID()}`
  return `vp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function createDemoAudioFrame(elapsedMs: number): AudioVisualFrame {
  const elapsed = elapsedMs / 1000
  const pulse = .36 + Math.abs(Math.sin(elapsed * 2.2)) * .32 + Math.abs(Math.sin(elapsed * .73 + .8)) * .2
  return {
    level: pulse,
    spectrum: Array.from({ length: VISUAL_BANDS }, (_value, index) => {
      const drift = Math.sin(elapsed * (1.7 + (index % 5) * .19) + index * .92)
      const syllable = Math.max(0, Math.sin(elapsed * 4.7 - index * .37))
      return Math.max(.06, Math.min(1, pulse * (.42 + (index % 7) * .045) + drift * .14 + syllable * .2))
    })
  }
}

export function observeAudioSignal(stream: MediaStream, onFrame: (frame: AudioVisualFrame) => void): () => void {
  const context = new AudioContext()
  const source = context.createMediaStreamSource(stream)
  const analyser = context.createAnalyser()
  const silence = context.createGain()
  analyser.fftSize = 256
  analyser.smoothingTimeConstant = .72
  silence.gain.value = 0
  source.connect(analyser)
  analyser.connect(silence)
  silence.connect(context.destination)
  const timeDomain = new Uint8Array(analyser.fftSize)
  const frequency = new Uint8Array(analyser.frequencyBinCount)
  let frameId = 0
  let lastEmitAt = 0
  let stopped = false
  let smoothedLevel = 0

  const render = (timestamp: number): void => {
    if (stopped) return
    analyser.getByteTimeDomainData(timeDomain)
    analyser.getByteFrequencyData(frequency)
    let sumSquares = 0
    for (const sample of timeDomain) {
      const normalized = (sample - 128) / 128
      sumSquares += normalized * normalized
    }
    const rms = Math.sqrt(sumSquares / timeDomain.length)
    const targetLevel = Math.min(1, rms * 5.6)
    smoothedLevel += (targetLevel - smoothedLevel) * .28
    if (timestamp - lastEmitAt >= 72) {
      lastEmitAt = timestamp
      const spectrum = Array.from({ length: VISUAL_BANDS }, (_value, band) => {
        const start = Math.floor((band / VISUAL_BANDS) * frequency.length)
        const end = Math.max(start + 1, Math.floor(((band + 1) / VISUAL_BANDS) * frequency.length))
        let total = 0
        for (let index = start; index < end; index += 1) total += frequency[index] ?? 0
        return Math.min(1, (total / (end - start) / 255) * 1.85)
      })
      onFrame({ level: Number(smoothedLevel.toFixed(3)), spectrum })
    }
    frameId = window.requestAnimationFrame(render)
  }

  void context.resume().catch(() => undefined)
  frameId = window.requestAnimationFrame(render)
  return () => {
    stopped = true
    window.cancelAnimationFrame(frameId)
    source.disconnect()
    analyser.disconnect()
    silence.disconnect()
    void context.close().catch(() => undefined)
  }
}

function floatToPcm16(input: Float32Array): ArrayBuffer {
  const output = new Int16Array(input.length)
  for (let index = 0; index < input.length; index += 1) {
    const value = Math.max(-1, Math.min(1, input[index]))
    output[index] = value < 0 ? value * 0x8000 : value * 0x7fff
  }
  return output.buffer
}

export function resampleAudio(input: Float32Array, inputRate: number, outputRate = 24000): Float32Array {
  if (inputRate === outputRate) return input
  if (inputRate <= 0 || outputRate <= 0 || !input.length) return new Float32Array()
  const outputLength = Math.max(1, Math.round(input.length * outputRate / inputRate))
  const output = new Float32Array(outputLength)
  const ratio = inputRate / outputRate
  for (let index = 0; index < outputLength; index += 1) {
    const position = index * ratio
    const left = Math.min(input.length - 1, Math.floor(position))
    const right = Math.min(input.length - 1, left + 1)
    const weight = position - left
    output[index] = input[left] * (1 - weight) + input[right] * weight
  }
  return output
}

export function audioRmsLevel(input: Float32Array): number {
  if (!input.length) return 0
  let sumSquares = 0
  for (const sample of input) sumSquares += sample * sample
  return Math.sqrt(sumSquares / input.length)
}

export async function captureSystemAudio(): Promise<MediaStream> {
  await window.interviewApi.media.selectSystemSource()
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
  stream.getVideoTracks().forEach((track) => track.stop())
  if (!stream.getAudioTracks().length) throw new Error('没有捕获到系统音频，请检查共享音频权限。')
  return new MediaStream(stream.getAudioTracks())
}

export async function captureMicrophone(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: false
  })
}

export async function startFunAsr(
  stream: MediaStream,
  endpoint: string,
  speaker: Speaker,
  onMessage: (message: AsrMessage) => void,
  onError?: (error: Error) => void,
  languageMode: LanguageMode = 'auto',
  onAudioInput?: (input: AsrAudioInput) => void,
  onDiagnostic?: (diagnostic: LocalAsrDiagnostic) => void,
  voiceprint?: { profileId: string; onEvent?: (event: LocalVoiceprintEvent) => void },
  /** Bound resume/JD terminology, prepared locally before this session starts. */
  hotwords: string[] = [],
  onConnection?: (event: LocalAsrConnectionEvent) => void,
  group?: { sessionId: string; onIdentity(event: GroupIdentityEvent): void },
  onEndpoint?: (event: { speaker: Speaker; utteranceId: string; audioEndedAt: number; phase: 'pause' | 'end' | 'resumed' }) => void
): Promise<AsrRuntime> {
  let paused = false
  let partialText = ''
  const partials = new Map<string, string>()
  let utteranceId = `asr-${crypto.randomUUID()}`
  const captureTimeline = new PcmCaptureTimeline()
  let pendingSpeech = false
  let finishFlush: (() => void) | undefined
  let stopPromise: Promise<void> | undefined
  let finalization = { complete: true, unconfirmedText: '', message: '' }
  const configuration = {
    mode: '2pass',
    chunk_size: LOCAL_FUNASR_STREAMING_CHUNK_SIZE,
    chunk_interval: 8,
    audio_fs: 16000,
    wav_name: `interview-${speaker}`,
    // Candidate records remain available after a natural pause. Keeping only
    // the interviewer stream online prevents microphone work from queuing the
    // answer-triggering system-audio path behind it.
    streaming: speaker === 'interviewer' || Boolean(voiceprint?.profileId) || Boolean(group),
    // Paraformer receives these for both online partials and final correction.
    // An empty string is intentionally neutral; no generic vocabulary is added.
    hotwords: serializeAsrHotwords(hotwords),
    itn: true,
    language: languageMode,
    diagnostics: true,
    ...(voiceprint?.profileId ? { voiceprint: { operation: 'verify', profile_id: voiceprint.profileId } } : {}),
    ...(group && speaker !== 'candidate' ? { group_interview: { session_id: group.sessionId } } : {})
  }

  const handleMessage = (event: MessageEvent): void => {
    try {
      const payload = JSON.parse(String(event.data)) as {
        text?: string
        mode?: string
        is_final?: boolean
        error?: string
        language?: string
        language_confidence?: number
        type?: string
        runtime_revision?: string
        runtime_device?: string
        vad_state?: string
        rms?: number
        threshold?: number
        frames?: number
        voiced_frames?: number
        speech_ms?: number
        audio_duration_ms?: number
        voiced_duration_ms?: number
        correction_failed?: boolean
        speech_end_sample?: number
        speech_start_sample?: number
        streaming?: boolean
        latency_ms?: number
        speaker?: Speaker
        speaker_confidence?: number
        confidence?: number
        status?: LocalVoiceprintEvent['status']
        profile_id?: string
        collected_ms?: number
        required_ms?: number
        message?: string
        model?: string
        session_id?: string
        utterance_id?: string
        participant_id?: string
        identity_status?: SpeakerIdentityStatus
        similarity?: number
        is_self?: boolean
        phase?: string
      }
      if (payload.type === 'endpoint') {
        const audioEndedAt = captureTimeline.endpoint(payload.speech_end_sample)
        if (payload.utterance_id && audioEndedAt !== undefined && ['pause', 'end', 'resumed'].includes(payload.phase ?? '')) {
          onEndpoint?.({ speaker: payload.speaker ?? speaker, utteranceId: payload.utterance_id, audioEndedAt, phase: payload.phase as 'pause' | 'end' | 'resumed' })
        }
        return
      }
      if (payload.type === 'speaker-identity') {
        if (group && payload.session_id === group.sessionId && typeof payload.utterance_id === 'string' && payload.utterance_id.length <= 240) {
          const identityStatus = ['provisional', 'confirmed', 'unknown', 'overlap'].includes(payload.identity_status ?? '') ? payload.identity_status! : 'unknown'
          const identifiable = identityStatus === 'provisional' || identityStatus === 'confirmed'
          group.onIdentity({ sessionId: group.sessionId, utteranceId: payload.utterance_id,
            ...(identifiable && typeof payload.participant_id === 'string' && payload.participant_id && payload.participant_id.length <= 160 ? { participantId: `${group.sessionId}:${payload.participant_id}` } : {}),
            identityStatus,
            ...(typeof payload.similarity === 'number' && Number.isFinite(payload.similarity) && payload.similarity >= -1 && payload.similarity <= 1 ? { similarity: payload.similarity } : {}),
            isSelf: identityStatus === 'confirmed' && payload.is_self === true,
            ...(typeof payload.message === 'string' ? { message: payload.message.slice(0, 500) } : {}) })
        }
        return
      }
      if (payload.type === 'voiceprint') {
        const resolvedSpeaker = payload.speaker === 'interviewer' || payload.speaker === 'candidate' || payload.speaker === 'mixed'
          ? payload.speaker : undefined
        voiceprint?.onEvent?.({
          status: payload.status ?? 'error', profileId: payload.profile_id, speaker: resolvedSpeaker,
          confidence: Number.isFinite(Number(payload.speaker_confidence ?? payload.confidence)) ? Number(payload.speaker_confidence ?? payload.confidence) : undefined,
          collectedMs: Number.isFinite(Number(payload.collected_ms)) ? Number(payload.collected_ms) : undefined,
          requiredMs: Number.isFinite(Number(payload.required_ms)) ? Number(payload.required_ms) : undefined,
          message: payload.message, model: payload.model
        })
        return
      }
      if (payload.type === 'diagnostic') {
        if (payload.vad_state === 'speech') pendingSpeech = true
        onDiagnostic?.({
          runtimeRevision: payload.runtime_revision,
          runtimeDevice: payload.runtime_device === 'gpu' || payload.runtime_device === 'cpu' ? payload.runtime_device : undefined,
          vadState: payload.vad_state === 'speech' ? 'speech' : 'silence',
          rms: Number(payload.rms ?? 0),
          threshold: Number(payload.threshold ?? 0),
          frames: Number(payload.frames ?? 0),
          voicedFrames: Number(payload.voiced_frames ?? 0),
          speechMs: Number(payload.speech_ms ?? 0),
          streaming: Boolean(payload.streaming)
        })
        return
      }
      if (payload.error) onError?.(new Error(`本地 FunASR：${payload.error}`))
      if (payload.text?.trim()) {
        const resolvedSpeaker = payload.speaker === 'interviewer' || payload.speaker === 'candidate' || payload.speaker === 'mixed'
          ? payload.speaker : speaker
        const final = Boolean(payload.is_final || payload.mode === '2pass-offline')
        const id = payload.utterance_id ?? utteranceId
        const text = !final && payload.mode?.includes('online')
          ? `${partials.get(id) ?? ''}${payload.text.trim()}`
          : payload.text.trim()
        if (!final) { partials.set(id, text); partialText = text; pendingSpeech = true }
        const processingLatencyMs = Number.isFinite(Number(payload.latency_ms)) ? Number(payload.latency_ms) : undefined
        const audioEndedAt = final ? captureTimeline.endpoint(payload.speech_end_sample) : undefined
        const audioStartedAt = captureTimeline.endpoint(payload.speech_start_sample)
        onMessage({
          speaker: group && speaker !== 'candidate' ? 'mixed' : resolvedSpeaker,
          sourceSpeaker: speaker,
          text,
          final,
          utteranceId: payload.utterance_id ?? utteranceId,
          ...(group && speaker === 'candidate' ? { participantId: `${group.sessionId}:self`, speakerIdentity: 'confirmed' as const } : group ? { speakerIdentity: 'unknown' as const } : {}),
          languageHint: payload.language?.toLowerCase().startsWith('en') ? 'en' : payload.language?.toLowerCase().startsWith('zh') ? 'zh' : undefined,
          languageConfidence: payload.language_confidence,
          processingLatencyMs,
          ...(audioStartedAt !== undefined ? { audioStartedAt } : processingLatencyMs !== undefined ? { audioStartedAt: Date.now() - processingLatencyMs } : {}),
          ...(audioEndedAt !== undefined ? { audioEndedAt, audioEndSource: 'capture-estimate' as const } : {}),
          speakerConfidence: Number.isFinite(Number(payload.speaker_confidence)) ? Number(payload.speaker_confidence) : undefined,
          audioDurationMs: Number.isFinite(payload.audio_duration_ms) ? payload.audio_duration_ms : undefined,
          voicedDurationMs: Number.isFinite(payload.voiced_duration_ms) ? payload.voiced_duration_ms : undefined,
          asrCorrectionFailed: payload.correction_failed
        })
        if (final) {
          partials.delete(id)
          partialText = [...partials.values()].at(-1) ?? ''
          utteranceId = `asr-${crypto.randomUUID()}`
          pendingSpeech = partials.size > 0
          if (!pendingSpeech) finishFlush?.()
        }
      }
    } catch {
      // Ignore malformed status messages from the local runtime.
    }
  }
  const socket = await openRecoveringLocalAsrSocket(endpoint, (connection) => {
    // A restarted decoder has no earlier cache. Do not join a pre-outage
    // partial with the next utterance, or resend lost PCM as fresh audio.
    partialText = ''
    partials.clear()
    captureTimeline.reset()
    utteranceId = `asr-${crypto.randomUUID()}`
    pendingSpeech = false
    connection.send(JSON.stringify({ ...configuration, ...(group ? { wav_name: `${group.sessionId}:${speaker}:${crypto.randomUUID()}` } : {}), is_speaking: !paused }))
  }, handleMessage, onError, onConnection).catch((error: unknown) => {
    stream.getTracks().forEach((track) => track.stop())
    throw error
  })

  const createCapture = (): { context: AudioContext; source: MediaStreamAudioSourceNode; processor: ScriptProcessorNode; silentGain: GainNode } => {
    const context = new AudioContext({ sampleRate: 16000 })
    try {
      return { context, source: context.createMediaStreamSource(stream), processor: context.createScriptProcessor(LOCAL_FUNASR_PCM_FRAME_SIZE, 1, 1), silentGain: context.createGain() }
    } catch (error) {
      void context.close()
      throw error
    }
  }
  let capture: ReturnType<typeof createCapture>
  try { capture = createCapture() } catch (error) {
    socket.close()
    stream.getTracks().forEach((track) => track.stop())
    throw error
  }
  const { context, source, processor, silentGain } = capture
  let lastInputReportAt = 0
  silentGain.gain.value = 0
  source.connect(processor)
  processor.connect(silentGain)
  silentGain.connect(context.destination)
  processor.onaudioprocess = (event) => {
    if (paused || !socket.isOpen()) return
    const input = event.inputBuffer.getChannelData(0)
    const now = performance.now()
    if (now - lastInputReportAt >= 80) {
      lastInputReportAt = now
      onAudioInput?.({ level: audioRmsLevel(input), inputSampleRate: context.sampleRate, sentSampleRate: 16000 })
    }
    // Chromium may keep an AudioContext at the hardware rate (commonly
    // 48 kHz) even when 16 kHz is requested. FunASR receives raw PCM and
    // therefore must never be told that a 48 kHz frame is 16 kHz audio.
    const normalized = resampleAudio(input, context.sampleRate, 16000)
    if (normalized.length && socket.send(floatToPcm16(normalized))) captureTimeline.record(normalized.length, Date.now())
  }

  return {
    flushOnline() { socket.send(JSON.stringify({ flush_online: true })) },
    async pause() {
      paused = true
      socket.send(JSON.stringify({ is_speaking: false }))
    },
    async resume() {
      paused = false
      socket.send(JSON.stringify({ is_speaking: true }))
    },
    stop() {
      if (stopPromise) return stopPromise
      stopPromise = (async () => {
        paused = true
        // Give an in-flight final correction a bounded chance to complete.
        // Otherwise stopping recording would drop the last spoken sentence.
        const incomplete = (): void => {
          finalization = { complete: false, unconfirmedText: partialText,
            message: '最后一段语音尚未返回最终转写。已确认的文字仍在，临时文字仅供核对；请补齐或修正后确认文字，再提交回答。' }
          onError?.(new Error(finalization.message))
        }
        if (pendingSpeech && !socket.isOpen()) incomplete()
        const flush = pendingSpeech && socket.isOpen() ? new Promise<void>((resolve) => {
          const timer = setTimeout(() => { finishFlush = undefined; incomplete(); resolve() }, 2_000)
          finishFlush = () => { clearTimeout(timer); finishFlush = undefined; resolve() }
        }) : Promise.resolve()
        socket.send(JSON.stringify({ is_speaking: false }))
        try { await flush } finally {
          socket.close()
          processor.disconnect()
          source.disconnect()
          silentGain.disconnect()
          try { await context.close() } finally { stream.getTracks().forEach((track) => track.stop()) }
        }
      })()
      return stopPromise
    },
    finalization: () => ({ ...finalization })
  }
}

/**
 * Registers the candidate's voice locally for one running FunASR process.
 * Raw audio and the embedding never leave the loopback service; the server
 * retains only an in-memory profile until it exits.
 */
export async function enrollLocalVoiceprint(
  endpoint: string,
  onEvent?: (event: LocalVoiceprintEvent) => void,
  durationMs = 11_000,
  signal?: AbortSignal
): Promise<LocalVoiceprintEnrollment> {
  if (signal?.aborted) throw new DOMException('声纹注册已取消', 'AbortError')
  const profileId = createLocalVoiceprintProfileId()
  const stream = await captureMicrophone()
  if (signal?.aborted) { stream.getTracks().forEach(track => track.stop()); throw new DOMException('声纹注册已取消', 'AbortError') }
  const socket = new WebSocket(endpoint, 'binary')
  socket.binaryType = 'arraybuffer'
  let context: AudioContext | undefined
  let source: MediaStreamAudioSourceNode | undefined
  let processor: ScriptProcessorNode | undefined
  let silentGain: GainNode | undefined
  let recordingTimer: number | undefined
  let settled = false
  let onAbort: (() => void) | undefined

  const cleanup = async (): Promise<void> => {
    if (onAbort) signal?.removeEventListener('abort', onAbort)
    if (recordingTimer) window.clearTimeout(recordingTimer)
    processor?.disconnect()
    source?.disconnect()
    silentGain?.disconnect()
    stream.getTracks().forEach((track) => track.stop())
    if (context) await context.close().catch(() => undefined)
    if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close()
  }

  return new Promise<LocalVoiceprintEnrollment>((resolve, reject) => {
    const finish = (error?: Error, result?: LocalVoiceprintEnrollment): void => {
      if (settled) return
      settled = true
      void cleanup()
      if (error) { void clearLocalVoiceprint(endpoint, profileId).catch(() => undefined); reject(error) }
      else if (result) resolve(result)
    }
    const timeout = window.setTimeout(() => finish(new Error('声纹注册超时，请检查本地 FunASR 是否运行。')), 35_000)
    const clearTimeoutOnFinish = (callback: (error?: Error, result?: LocalVoiceprintEnrollment) => void) => (error?: Error, result?: LocalVoiceprintEnrollment): void => {
      window.clearTimeout(timeout)
      callback(error, result)
    }
    const complete = clearTimeoutOnFinish(finish)
    onAbort = () => complete(new DOMException('声纹注册已取消', 'AbortError'))
    signal?.addEventListener('abort', onAbort, { once: true })
    if (signal?.aborted) { onAbort(); return }
    socket.addEventListener('close', () => complete(new Error('本地声纹连接已断开，请重试注册。')), { once: true })
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ voiceprint: { operation: 'enroll', profile_id: profileId } }))
      context = new AudioContext({ sampleRate: 16000 })
      source = context.createMediaStreamSource(stream)
      processor = context.createScriptProcessor(LOCAL_FUNASR_PCM_FRAME_SIZE, 1, 1)
      silentGain = context.createGain()
      silentGain.gain.value = 0
      source.connect(processor)
      processor.connect(silentGain)
      silentGain.connect(context.destination)
      processor.onaudioprocess = (event) => {
        if (socket.readyState !== WebSocket.OPEN) return
        const normalized = resampleAudio(event.inputBuffer.getChannelData(0), context?.sampleRate ?? 16000, 16000)
        if (normalized.length) socket.send(floatToPcm16(normalized))
      }
      void context.resume().catch(() => undefined)
      recordingTimer = window.setTimeout(() => {
        processor?.disconnect()
        source?.disconnect()
        silentGain?.disconnect()
        stream.getTracks().forEach((track) => track.stop())
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ voiceprint: { operation: 'complete', profile_id: profileId } }))
      }, durationMs)
    }, { once: true })
    socket.addEventListener('error', () => complete(new Error(`无法连接本地 FunASR：${endpoint}`)), { once: true })
    socket.addEventListener('message', (event) => {
      try {
        const payload = JSON.parse(String(event.data)) as {
          type?: string; status?: LocalVoiceprintEvent['status']; profile_id?: string; speaker?: Speaker
          confidence?: number; collected_ms?: number; required_ms?: number; message?: string; model?: string
        }
        if (payload.type !== 'voiceprint') return
        const resolvedSpeaker = payload.speaker === 'interviewer' || payload.speaker === 'candidate' || payload.speaker === 'mixed'
          ? payload.speaker : undefined
        const confidence = Number.isFinite(Number(payload.confidence)) ? Number(payload.confidence) : undefined
        const collectedMs = Number.isFinite(Number(payload.collected_ms)) ? Number(payload.collected_ms) : undefined
        const requiredMs = Number.isFinite(Number(payload.required_ms)) ? Number(payload.required_ms) : undefined
        const voiceprintEvent: LocalVoiceprintEvent = {
          status: payload.status ?? 'error', profileId: payload.profile_id,
          speaker: resolvedSpeaker, confidence, collectedMs,
          requiredMs, message: payload.message, model: payload.model
        }
        onEvent?.(voiceprintEvent)
        if (payload.status === 'enrolled') {
          complete(undefined, { profileId, confidence: Number(payload.confidence ?? 0), model: payload.model ?? 'ERes2NetV2' })
        } else if (payload.status === 'error' || payload.status === 'missing') {
          complete(new Error(payload.message || '声纹注册失败'))
        }
      } catch {
        // Ignore unrelated status/diagnostic messages from the local service.
      }
    })
  })
}

/** Removes the in-memory profile at the end of an interview. The server owns
 * the profile, so clearing it does not touch the user's files or documents. */
export async function clearLocalVoiceprint(endpoint: string, profileId: string): Promise<void> {
  if (!profileId) return
  const socket = new WebSocket(endpoint, 'binary')
  socket.binaryType = 'arraybuffer'
  await new Promise<void>((resolve) => {
    const timeout = window.setTimeout(() => {
      socket.close()
      resolve()
    }, 1_800)
    const finish = (): void => {
      window.clearTimeout(timeout)
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close()
      resolve()
    }
    socket.addEventListener('open', () => socket.send(JSON.stringify({ voiceprint: { operation: 'clear', profile_id: profileId } })), { once: true })
    socket.addEventListener('message', (event) => {
      try {
        const payload = JSON.parse(String(event.data)) as { type?: string; status?: string }
        if (payload.type === 'voiceprint' && payload.status === 'cleared') finish()
      } catch {
        // Let the bounded timeout clean up a malformed control response.
      }
    })
    socket.addEventListener('error', finish, { once: true })
  })
}

/** Preloads the local voiceprint model after the user explicitly enables the
 * phone route. It runs separately from ASR, so registration does not absorb a
 * first-model-load delay and transcription is never held behind it. */
export async function warmLocalVoiceprint(
  endpoint: string,
  onEvent?: (event: LocalVoiceprintEvent) => void
): Promise<void> {
  const socket = new WebSocket(endpoint, 'binary')
  socket.binaryType = 'arraybuffer'
  await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      socket.close()
      reject(new Error('声纹模型预热超时，请稍后在本地 FunASR 设置中检查运行状态。'))
    }, 90_000)
    const finish = (error?: Error): void => {
      window.clearTimeout(timeout)
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close()
      if (error) reject(error)
      else resolve()
    }
    socket.addEventListener('open', () => socket.send(JSON.stringify({ voiceprint: { operation: 'prepare' } })), { once: true })
    socket.addEventListener('error', () => finish(new Error(`无法连接本地 FunASR：${endpoint}`)), { once: true })
    socket.addEventListener('message', (event) => {
      try {
        const payload = JSON.parse(String(event.data)) as {
          type?: string; status?: LocalVoiceprintEvent['status']; profile_id?: string; message?: string; model?: string
        }
        if (payload.type !== 'voiceprint') return
        const voiceprintEvent: LocalVoiceprintEvent = { status: payload.status ?? 'error', profileId: payload.profile_id, message: payload.message, model: payload.model }
        onEvent?.(voiceprintEvent)
        if (payload.status === 'ready') finish()
        else if (payload.status === 'error') finish(new Error(payload.message || '声纹模型预热失败'))
      } catch {
        // Ignore unrelated local runtime diagnostics during preparation.
      }
    })
  })
}

export async function startCloudAsr(
  stream: MediaStream,
  speaker: Speaker,
  options: { providerId: string; endpoint: string; model: string; languageMode: LanguageMode },
  onMessage: (message: AsrMessage) => void,
  onError?: (error: Error) => void
): Promise<AsrRuntime> {
  const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : 'audio/webm'
  let stopped = false
  let paused = false
  let recorder: MediaRecorder | null = null

  const recordChunk = (): void => {
    if (stopped || paused) return
    const currentRecorder = new MediaRecorder(stream, { mimeType })
    const chunkStartedAt = Date.now()
    recorder = currentRecorder
    const chunks: Blob[] = []
    currentRecorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data)
    }
    currentRecorder.onstop = () => {
      if (!stopped && !paused) recordChunk()
      if (chunks.length && !paused) {
        void (async () => {
          try {
          const blob = new Blob(chunks, { type: mimeType })
          const result = await window.interviewApi.asr.transcribeCloud({
            ...options,
            mimeType,
            data: await blob.arrayBuffer()
          })
          if (result.text) {
            onMessage({
              speaker,
              text: result.text,
              final: true,
              languageHint: result.language,
              languageConfidence: result.languageConfidence,
              audioStartedAt: chunkStartedAt,
              processingLatencyMs: Date.now() - chunkStartedAt
            })
          }
          } catch (error) {
            const normalized = error instanceof Error ? error : new Error('云端转写失败')
            console.error(normalized)
            onError?.(normalized)
          }
        })()
      }
    }
    currentRecorder.start()
    setTimeout(() => {
      if (currentRecorder.state === 'recording') currentRecorder.stop()
    }, 1600)
  }
  recordChunk()

  return {
    async pause() {
      paused = true
      if (recorder?.state === 'recording') recorder.stop()
    },
    async resume() {
      if (stopped || !paused) return
      paused = false
      recordChunk()
    },
    async stop() {
      stopped = true
      if (recorder?.state === 'recording') recorder.stop()
      stream.getTracks().forEach((track) => track.stop())
    }
  }
}

export async function startRealtimeCloudAsr(
  stream: MediaStream,
  speaker: Speaker,
  options: Omit<RealtimeAsrOpenInput, 'speaker'>,
  onMessage: (message: AsrMessage) => void,
  onError?: (error: Error) => void
): Promise<AsrRuntime> {
  let stopped = false
  let paused = false
  let sessionId = ''
  let utteranceAudioStartedAt = 0
  const removeListener = window.interviewApi.asr.onRealtimeEvent((event) => {
    if (!sessionId || event.sessionId !== sessionId) return
    if (event.type === 'error') onError?.(new Error(event.message || '云端实时转写失败'))
    if ((event.type === 'partial' || event.type === 'final') && event.text?.trim()) {
      onMessage({
        speaker,
        text: event.text.trim(),
        final: event.type === 'final',
        languageHint: event.language,
        languageConfidence: event.languageConfidence,
        ...(utteranceAudioStartedAt ? {
          audioStartedAt: utteranceAudioStartedAt,
          processingLatencyMs: Date.now() - utteranceAudioStartedAt
        } : {})
      })
      if (event.type === 'final') utteranceAudioStartedAt = 0
    }
  })

  try {
    const opened = await window.interviewApi.asr.openRealtime({ ...options, speaker })
    sessionId = opened.sessionId
  } catch (error) {
    removeListener()
    stream.getTracks().forEach((track) => track.stop())
    throw error
  }

  const context = new AudioContext({ sampleRate: 24000 })
  const source = context.createMediaStreamSource(stream)
  const processor = context.createScriptProcessor(2048, 1, 1)
  const silentGain = context.createGain()
  silentGain.gain.value = 0
  source.connect(processor)
  processor.connect(silentGain)
  silentGain.connect(context.destination)
  processor.onaudioprocess = (event) => {
    if (stopped || paused) return
    const input = event.inputBuffer.getChannelData(0)
    if (!utteranceAudioStartedAt && audioRmsLevel(input) >= .015) utteranceAudioStartedAt = Date.now()
    const resampled = resampleAudio(input, context.sampleRate)
    if (resampled.length) window.interviewApi.asr.sendRealtime(sessionId, floatToPcm16(resampled))
  }

  return {
    async pause() {
      if (paused || stopped) return
      paused = true
      await window.interviewApi.asr.setRealtimePaused(sessionId, true)
      await context.suspend()
    },
    async resume() {
      if (!paused || stopped) return
      await window.interviewApi.asr.setRealtimePaused(sessionId, false)
      await context.resume()
      paused = false
    },
    async stop() {
      if (stopped) return
      stopped = true
      removeListener()
      processor.disconnect()
      source.disconnect()
      silentGain.disconnect()
      await context.close()
      stream.getTracks().forEach((track) => track.stop())
      await window.interviewApi.asr.closeRealtime(sessionId)
    }
  }
}

const DEMO_LINES = [
  '请先简单介绍一下你自己，以及你为什么想应聘这个岗位？',
  '你在过去的项目中遇到过最有挑战的问题是什么，你是怎么解决的？',
  '如果项目时间非常紧，但需求还在变化，你会如何推进？'
]

export function startDemoAsr(onMessage: (message: AsrMessage) => void): AsrRuntime {
  let lineIndex = 0
  let cursor = 5
  let timer: ReturnType<typeof setInterval> | undefined
  let nextLineTimer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let paused = false
  const emitLine = (): void => {
    if (stopped) return
    if (paused) {
      nextLineTimer = setTimeout(emitLine, 300)
      return
    }
    const line = DEMO_LINES[lineIndex % DEMO_LINES.length]
    timer = setInterval(() => {
      const final = cursor >= line.length
      onMessage({ speaker: 'interviewer', text: line.slice(0, cursor), final })
      if (final) {
        if (timer) clearInterval(timer)
        timer = undefined
        lineIndex += 1
        cursor = 5
        nextLineTimer = setTimeout(emitLine, 12_000)
      } else {
        cursor = Math.min(cursor + 5, line.length)
      }
    }, 280)
  }
  nextLineTimer = setTimeout(emitLine, 700)
  return {
    async pause() {
      if (paused || stopped) return
      paused = true
      if (timer) clearInterval(timer)
      if (nextLineTimer) clearTimeout(nextLineTimer)
      timer = undefined
      nextLineTimer = undefined
    },
    async resume() {
      if (!paused || stopped) return
      paused = false
      nextLineTimer = setTimeout(emitLine, 300)
    },
    async stop() {
      stopped = true
      if (timer) clearInterval(timer)
      if (nextLineTimer) clearTimeout(nextLineTimer)
    }
  }
}
