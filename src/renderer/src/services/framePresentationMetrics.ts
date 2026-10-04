/** Counts distinct rendered rAF opportunities, not simulation substeps. */
export class FramePresentationMetrics {
  private startedAt: number
  private previousAt: number | undefined
  private frames = 0
  private intervals: number[] = []

  constructor(now: number) { this.startedAt = now }

  reset(now: number): void {
    this.startedAt = now
    this.previousAt = undefined
    this.frames = 0
    this.intervals = []
  }

  record(now: number): void {
    if (this.previousAt !== undefined && now <= this.previousAt) return
    if (this.previousAt !== undefined) this.intervals.push(now - this.previousAt)
    this.previousAt = now
    this.frames += 1
  }

  snapshot(now: number): { fps: number; p95: number } | undefined {
    const duration = now - this.startedAt
    if (duration < 1_000) return undefined
    const sorted = [...this.intervals].sort((a, b) => a - b)
    const result = { fps: this.frames * 1_000 / duration,
      p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * .95))] ?? 0 }
    this.startedAt = now
    this.frames = 0
    this.intervals = []
    return result
  }
}
