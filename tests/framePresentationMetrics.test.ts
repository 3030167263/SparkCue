import { describe, expect, it } from 'vitest'
import { FramePresentationMetrics } from '../src/renderer/src/services/framePresentationMetrics'

describe('rendered animation frame telemetry', () => {
  it('does not inflate FPS for repeated renders within the same rAF', () => {
    const metrics = new FramePresentationMetrics(0)
    for (let now = 50; now <= 1_000; now += 50) {
      metrics.record(now); metrics.record(now); metrics.record(now)
    }
    expect(metrics.snapshot(1_000)).toEqual({ fps: 20, p95: 50 })
  })
  it('retains long stalls instead of clamping them to 50ms', () => {
    const metrics = new FramePresentationMetrics(0)
    for (const now of [100, 200, 300, 400, 1_000]) metrics.record(now)
    expect(metrics.snapshot(1_000)).toEqual({ fps: 5, p95: 600 })
  })
  it('resets visibility windows without treating paused time as a foreground stall', () => {
    const metrics = new FramePresentationMetrics(0)
    metrics.record(100)
    metrics.reset(10_000)
    expect(metrics.snapshot(10_900)).toBeUndefined()
    for (let now = 10_010; now <= 11_000; now += 10) metrics.record(now)
    expect(metrics.snapshot(11_000)).toEqual({ fps: 100, p95: 10 })
  })
  it('keeps the gap across adjacent sample windows and ignores out-of-order timestamps', () => {
    const metrics = new FramePresentationMetrics(0)
    metrics.record(1_000)
    expect(metrics.snapshot(1_000)).toEqual({ fps: 1, p95: 0 })
    metrics.record(900)
    metrics.record(2_000)
    expect(metrics.snapshot(2_000)).toEqual({ fps: 1, p95: 1_000 })
  })
})
