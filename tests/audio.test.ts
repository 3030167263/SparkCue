import { describe, expect, it, vi } from 'vitest'
import { audioRmsLevel, createDemoAudioFrame, createLocalVoiceprintProfileId, LOCAL_FUNASR_PCM_FRAME_SIZE, LOCAL_FUNASR_STREAMING_CHUNK_SIZE, resampleAudio, startDemoAsr } from '../src/renderer/src/services/audio'

describe('audio frame preparation', () => {
  it('resamples browser audio to the 24 kHz realtime format', () => {
    const input = new Float32Array(480).map((_, index) => Math.sin(index / 10))
    const output = resampleAudio(input, 48000, 24000)
    expect(output.length).toBe(240)
    expect(Number.isFinite(output[100])).toBe(true)
  })

  it('keeps 24 kHz input without adding a fixed chunk delay', () => {
    const input = new Float32Array(2048)
    expect(resampleAudio(input, 24000, 24000)).toBe(input)
  })

  it('normalizes 48 kHz browser capture to FunASR 16 kHz PCM timing', () => {
    const input = new Float32Array(4800).map((_value, index) => Math.sin(index / 19) * .32)
    const output = resampleAudio(input, 48000, 16000)
    expect(output).toHaveLength(1600)
    expect(audioRmsLevel(output)).toBeGreaterThan(.1)
  })

  it('uses small capture frames and a sub-500 ms local streaming chunk', () => {
    expect(LOCAL_FUNASR_PCM_FRAME_SIZE).toBe(1024)
    expect(LOCAL_FUNASR_STREAMING_CHUNK_SIZE).toEqual([8, 8, 4])
    expect(LOCAL_FUNASR_STREAMING_CHUNK_SIZE[1] * 60).toBeLessThanOrEqual(500)
  })

  it('creates an opaque, per-registration local voiceprint id', () => {
    const first = createLocalVoiceprintProfileId()
    const second = createLocalVoiceprintProfileId()
    expect(first).toMatch(/^vp-/)
    expect(second).toMatch(/^vp-/)
    expect(first).not.toBe(second)
  })

  it('creates a bounded, multi-band visual frame for the demo-only audio preview', () => {
    const early = createDemoAudioFrame(300)
    const later = createDemoAudioFrame(900)
    expect(early.spectrum).toHaveLength(28)
    expect(early.level).toBeGreaterThan(0)
    expect(early.level).toBeLessThanOrEqual(1)
    expect(early.spectrum.every((value) => value >= 0 && value <= 1)).toBe(true)
    expect(later.spectrum).not.toEqual(early.spectrum)
  })

  it('immediately stops an in-flight demo line when manual questions take over', async () => {
    vi.useFakeTimers()
    try {
      const messages: string[] = []
      const runtime = startDemoAsr((message) => messages.push(message.text))
      await vi.advanceTimersByTimeAsync(1_100)
      expect(messages.length).toBeGreaterThan(0)
      const beforePause = messages.length
      const partialBeforePause = messages.at(-1) ?? ''
      await runtime.pause()
      await vi.advanceTimersByTimeAsync(20_000)
      expect(messages).toHaveLength(beforePause)
      await runtime.resume()
      await vi.advanceTimersByTimeAsync(600)
      expect(messages.length).toBeGreaterThan(beforePause)
      expect(messages.at(-1)?.startsWith(partialBeforePause)).toBe(true)
      expect((messages.at(-1) ?? '').length).toBeGreaterThan(partialBeforePause.length)
      await runtime.stop()
      const beforeResumeAttempt = messages.length
      await runtime.resume()
      await vi.advanceTimersByTimeAsync(20_000)
      expect(messages).toHaveLength(beforeResumeAttempt)
    } finally {
      vi.useRealTimers()
    }
  })
})
