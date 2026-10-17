/** Tracks renderer-owned writes without overwriting newer main-process state on exit. */
export class StateCheckpoint<T> {
  private baseline?: T
  private pending = new Set<Promise<void>>()
  private sequence = 0
  private acknowledged = 0

  constructor(private readonly write: (snapshot: T) => Promise<void>) {}

  initialize(snapshot: T): void { this.baseline = snapshot }

  save(snapshot: T): Promise<void> {
    const sequence = ++this.sequence
    const task = this.write(snapshot).then(() => {
      if (sequence >= this.acknowledged) {
        this.acknowledged = sequence
        this.baseline = snapshot
      }
    })
    this.pending.add(task)
    void task.then(() => this.pending.delete(task), () => this.pending.delete(task))
    return task
  }

  async flush(read: () => T): Promise<void> {
    // Writes may be added while an earlier batch is completing.
    while (this.pending.size) await Promise.allSettled([...this.pending])
    const snapshot = read()
    if (JSON.stringify(snapshot) !== JSON.stringify(this.baseline)) await this.save(snapshot)
  }
}
