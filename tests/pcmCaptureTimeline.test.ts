import { describe, expect, it } from 'vitest'
import { PcmCaptureTimeline } from '../src/renderer/src/services/pcmCaptureTimeline'

describe('capture callback to transport PCM timeline', () => {
  it('maps exact offsets independently of decoder latency and keeps silence/pause gaps', () => {
    const timeline = new PcmCaptureTimeline()
    timeline.record(1024, 1000)
    timeline.record(1024, 1064)
    timeline.record(1024, 5000)
    expect(timeline.endpoint(1024)).toBe(1000)
    expect(timeline.endpoint(1536)).toBe(1032)
    expect(timeline.endpoint(2048)).toBe(1064)
    expect(timeline.endpoint(3072)).toBe(5000)
    for (const missing of [undefined, null, 0, -1, 1.2, '1024', 3073, NaN]) expect(timeline.endpoint(missing)).toBeUndefined()
  })
  it('bounds memory, rejects expired evidence and resets offsets only on reconnection', () => {
    const timeline = new PcmCaptureTimeline()
    for (let index = 0; index < 5000; index++) timeline.record(1024, 1000 + index * 64)
    expect(timeline.endpoint(1024)).toBeUndefined()
    expect(timeline.endpoint(5000 * 1024)).toBe(1000 + 4999 * 64)
    timeline.reset()
    expect(timeline.endpoint(5000 * 1024)).toBeUndefined()
    timeline.record(1024, 400000)
    expect(timeline.endpoint(1024)).toBe(400000)
  })
})
