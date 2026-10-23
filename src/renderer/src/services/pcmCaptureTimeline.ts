/** Bounded mapping from successfully sent PCM offsets to browser capture callbacks.
 * This measures the last VAD-positive frame, not physical microphone latency.
 * Old decoders without offsets deliberately produce no endpoint estimate. */
export class PcmCaptureTimeline {
  private sentSamples = 0
  private frames: Array<{ start: number; end: number; at: number }> = []

  record(samples: number, capturedAt: number): void {
    if (!Number.isSafeInteger(samples) || samples <= 0 || !Number.isFinite(capturedAt)) return
    const start = this.sentSamples
    this.sentSamples += samples
    this.frames.push({ start, end: this.sentSamples, at: capturedAt })
    if (this.frames.length > 4096) this.frames.splice(0, this.frames.length - 4096)
  }

  endpoint(sampleOffset: unknown): number | undefined {
    if (typeof sampleOffset !== 'number' || !Number.isSafeInteger(sampleOffset) || sampleOffset <= 0) return undefined
    const frame = this.frames.find((item) => item.start < sampleOffset && sampleOffset <= item.end)
    return frame ? frame.at - (frame.end - sampleOffset) / 16 : undefined
  }

  reset(): void { this.sentSamples = 0; this.frames = [] }
}
