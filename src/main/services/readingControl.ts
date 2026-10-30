import { DEFAULT_READING, READING_ACTIONS, normalizeReadingSettings, normalizeReadingShortcut, type ReadingAction, type ReadingSettings, type ReadingStatus } from '../../shared/reading'

type Shortcuts = { register(key: string, callback: () => void): boolean; unregister(key: string): void; isRegistered(key: string): boolean }
/** Owns only reading shortcuts; never unregisters the privacy shortcut. */
export class ReadingControl {
  private settings = normalizeReadingSettings(DEFAULT_READING)
  private registered = new Map<ReadingAction, string>()
  private active = false
  private suspended = false
  private error = ''
  private lastToggle = 0
  private queue: Promise<unknown> = Promise.resolve()
  constructor(private keys: Shortcuts, private save: (settings: ReadingSettings) => Promise<void>, private emit: (status: ReadingStatus) => void,
    private dispatch: (action: ReadingAction) => void, private reserved: () => string[]) {}
  initialize(raw: unknown): void { this.settings = normalizeReadingSettings(raw); this.publish() }
  status(): ReadingStatus { return { settings: this.settings, active: this.active && !this.suspended, registered: [...this.registered.keys()], error: this.error } }
  private release(): void { for (const key of this.registered.values()) this.keys.unregister(key); this.registered.clear() }
  private acquire(settings: ReadingSettings, probe = false): void {
    const reserved = this.reserved().map(normalizeReadingShortcut)
    for (const action of READING_ACTIONS) {
      const key = settings.shortcuts[action]
      if (key && reserved.includes(key)) throw new Error(`${key} 已用于窗口唤起，请更换按键。`)
      if (!key || settings.scope !== 'global') continue
      if (this.keys.isRegistered(key) || !this.keys.register(key, () => {
        if (probe || !this.active || this.suspended) return
        if (!['next', 'previous', 'latest'].includes(action)) { const now = Date.now(); if (now - this.lastToggle < 600) return; this.lastToggle = now }
        this.dispatch(action)
      })) throw new Error(`${key} 无法注册，可能已被其他程序占用。`)
      this.registered.set(action, key)
    }
  }
  private publish(): void { this.emit(this.status()) }
  setActive(active: boolean): void {
    if (active === this.active) return
    this.active = active; this.refresh()
  }
  suspend(value: boolean): void { this.suspended = value; this.refresh() }
  private refresh(): void {
    this.release(); this.error = ''
    if (this.active && !this.suspended) try { this.acquire(this.settings) } catch (error) { this.release(); this.error = String(error instanceof Error ? error.message : error) }
    this.publish()
  }
  configure(raw: unknown): Promise<ReadingStatus> {
    const operation = this.queue.then(async () => {
      const next = normalizeReadingSettings(raw)
      this.release()
      try {
        this.acquire(next, true); this.release()
        await this.save(next)
        this.settings = next
      } catch (error) {
        this.release(); this.refresh(); this.error = error instanceof Error ? error.message : String(error); this.publish(); throw error
      }
      this.refresh(); return this.status()
    })
    this.queue = operation.catch(() => undefined)
    return operation
  }
  dispose(): void { this.active = false; this.release() }
  flush(): Promise<unknown> { return this.queue }
}
