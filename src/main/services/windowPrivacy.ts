import type { BrowserWindow, Rectangle } from 'electron'
import { DEFAULT_WINDOW_PRIVACY, normalizeWindowPrivacy, type WindowPrivacySettings, type WindowPrivacyStatus } from '../../shared/windowPrivacy'
import { handleFromBuffer } from './windowsDisplayAffinity'
import type { ToolWindowBackend } from './windowsToolWindow'

type Surface = Pick<BrowserWindow, 'id' | 'isDestroyed' | 'isVisible' | 'isMinimized' | 'isMaximized' | 'isFullScreen' | 'getBounds' | 'getNormalBounds' | 'getNativeWindowHandle' | 'show' | 'hide' | 'focus' | 'restore' | 'setBounds' | 'setSkipTaskbar'> & Pick<NodeJS.EventEmitter, 'on' | 'removeListener'>
type Shortcuts = { register(key: string, action: () => void): boolean; unregister(key: string): void; isRegistered(key: string): boolean }
const STYLE_EVENTS = ['show', 'restore', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'] as const

export class WindowPrivacyController {
  private settings: WindowPrivacySettings = { ...DEFAULT_WINDOW_PRIVACY }
  private activeShortcut?: string
  private surfaces = new Map<number, { surface: Surface; close: (event: { preventDefault(): void }) => void; changed: () => void; closed: () => void }>()
  private results = new Map<number, WindowPrivacyStatus['windows'][number]>()
  private quitting = false
  private hidden = false
  private transitioning = false
  private lastToggle = -Infinity
  private snapshots = new Map<number, Rectangle>()
  private queue: Promise<unknown> = Promise.resolve()
  private lastError = ''

  constructor(private shortcuts: Shortcuts, private backend: ToolWindowBackend, private target: () => Surface | null,
    private save: (settings: WindowPrivacySettings) => Promise<void>, private publish: (status: WindowPrivacyStatus) => void,
    private log: (message: string) => void, private fitBounds: (bounds: Rectangle) => Rectangle = (bounds) => bounds) {}

  initialize(raw?: unknown): WindowPrivacyStatus {
    this.settings = normalizeWindowPrivacy(raw)
    this.register(this.settings.shortcut)
    return this.refresh()
  }

  track(surface: Surface): void {
    if (this.surfaces.has(surface.id) || surface.isDestroyed()) return
    const close = (event: { preventDefault(): void }): void => {
      if (this.quitting || !this.settings.closeToBackground) return
      event.preventDefault(); this.hide()
    }
    const changed = (): void => { this.apply(surface); this.notify() }
    const closed = (): void => { this.untrack(surface.id); this.notify() }
    this.surfaces.set(surface.id, { surface, close, changed, closed })
    surface.on('close', close)
    for (const event of STYLE_EVENTS) surface.on(event, changed)
    surface.on('hide', changed); surface.on('closed', closed)
    this.apply(surface)
  }

  private apply(surface: Surface): void {
    if (surface.isDestroyed()) return
    try {
      // If registration failed, keep a discoverable, visible recovery window.
      const safe = Boolean(this.activeShortcut)
      const taskbarHidden = safe && this.settings.hideTaskbar
      if (this.results.get(surface.id)?.taskbarHidden !== taskbarHidden) surface.setSkipTaskbar(taskbarHidden)
      const result = this.backend.apply(handleFromBuffer(surface.getNativeWindowHandle()), safe && this.settings.hideAltTab)
      const previous = this.results.get(surface.id)
      this.results.set(surface.id, { id: surface.id, taskbarHidden: safe && this.settings.hideTaskbar, toolWindow: result.toolWindow, styleVerified: result.verified, error: result.error })
      if (result.error && previous?.error !== result.error) this.log(`[window-privacy] window=${surface.id} ${result.error}`)
    } catch (error) { this.lastError = `窗口隐私设置失败：${String(error)}`; this.log(this.lastError) }
  }

  private register(key: string): boolean {
    if (this.activeShortcut === key && this.shortcuts.isRegistered(key)) return true
    try {
      if (!this.shortcuts.register(key, () => this.toggle()) || !this.shortcuts.isRegistered(key)) throw new Error('快捷键已被其他程序占用，或 Windows 拒绝注册。')
      const previous = this.activeShortcut
      this.activeShortcut = key
      if (previous && previous !== key) this.shortcuts.unregister(previous)
      this.lastError = ''
      return true
    } catch (error) { this.lastError = `无法注册 ${key}：${String(error)} 已保留可见恢复入口；可更换快捷键或再次运行 EXE 唤起。`; this.log(this.lastError); return false }
  }

  configure(patch: Partial<WindowPrivacySettings>): Promise<WindowPrivacyStatus> {
    const operation = this.queue.then(async () => {
      const next = normalizeWindowPrivacy({ ...this.settings, ...patch })
      const old = this.activeShortcut
      if (!this.register(next.shortcut)) { this.refresh(); this.reveal(); throw new Error(this.lastError) }
      try { await this.save(next) }
      catch (error) {
        if (this.activeShortcut !== old) { this.shortcuts.unregister(this.activeShortcut!); this.activeShortcut = undefined; if (old) this.register(old) }
        this.refresh(); throw error
      }
      this.settings = next
      return this.refresh()
    })
    this.queue = operation.catch(() => undefined)
    return operation
  }

  retryShortcut(): WindowPrivacyStatus { this.register(this.settings.shortcut); const status = this.refresh(); if (!this.activeShortcut) this.reveal(); return status }
  reportError(message: string): void { this.lastError = message; this.log(message); this.reveal(); this.notify() }
  refresh(): WindowPrivacyStatus { for (const { surface } of this.surfaces.values()) this.apply(surface); this.notify(); return this.status() }

  hide(): boolean {
    if (this.quitting) return false
    if (!this.activeShortcut || !this.shortcuts.isRegistered(this.activeShortcut)) {
      this.activeShortcut = undefined; this.lastError = '全局快捷键不可用，未隐藏窗口。请修复快捷键后再试。'; this.refresh(); this.reveal(); return false
    }
    this.hidden = true
    for (const { surface } of this.surfaces.values()) if (!surface.isDestroyed() && (surface.isVisible() || surface.isMinimized())) {
      if (!surface.isMaximized() && !surface.isFullScreen()) this.snapshots.set(surface.id, surface.getBounds())
      surface.hide()
    }
    this.notify(); return true
  }

  reveal(): boolean {
    const surface = this.target()
    if (!surface || surface.isDestroyed()) { this.lastError = '恢复失败：没有有效的应用窗口，请再次运行 EXE。'; this.log(this.lastError); this.notify(); return false }
    try {
      this.hidden = false
      if (surface.isMinimized()) surface.restore()
      const bounds = this.snapshots.get(surface.id)
      if (bounds && !surface.isMaximized() && !surface.isFullScreen()) {
        const target = this.fitBounds(bounds), current = surface.getBounds()
        // Windows fractional DPI can round every unnecessary setBounds by a
        // pixel. Hide never resizes a window; only move it if its display moved.
        if (Object.keys(target).some((key) => target[key as keyof Rectangle] !== current[key as keyof Rectangle])) surface.setBounds(target)
      }
      this.apply(surface); surface.show(); surface.focus()
      if (!surface.isVisible()) throw new Error('调用 show 后窗口仍不可见。')
      this.notify(); return true
    } catch (error) {
      this.lastError = `窗口恢复失败：${String(error)}`; this.log(this.lastError)
      try { surface.setSkipTaskbar(false); this.backend.apply(handleFromBuffer(surface.getNativeWindowHandle()), false); surface.show() } catch { /* The caller still receives failure and diagnostic log. */ }
      this.notify(); return false
    }
  }

  toggle(): void {
    if (this.quitting || this.transitioning || Date.now() - this.lastToggle < 180) return
    this.lastToggle = Date.now(); this.transitioning = true
    try { const window = this.target(); if (this.hidden || !window?.isVisible() || window.isMinimized()) this.reveal(); else this.hide() }
    finally { this.transitioning = false }
  }

  status(): WindowPrivacyStatus {
    return { settings: { ...this.settings }, shortcutRegistered: Boolean(this.activeShortcut), activeShortcut: this.activeShortcut,
      recoveryMode: !this.activeShortcut, visible: !this.hidden && Boolean(this.target()?.isVisible()),
      message: this.lastError || `全局快捷键 ${this.activeShortcut} 已注册；关闭窗口${this.settings.closeToBackground ? '仅进入后台' : '正常退出'}，再次运行 EXE 也可唤起。`, windows: [...this.results.values()] }
  }
  beginQuit(): void { this.quitting = true }
  private notify(): void { try { this.publish(this.status()) } catch (error) { this.log(`[window-privacy] 状态通知失败 ${String(error)}`) } }
  private untrack(id: number): void {
    const row = this.surfaces.get(id); if (!row) return
    row.surface.removeListener('close', row.close); row.surface.removeListener('hide', row.changed); row.surface.removeListener('closed', row.closed)
    for (const event of STYLE_EVENTS) row.surface.removeListener(event, row.changed)
    this.surfaces.delete(id); this.results.delete(id); this.snapshots.delete(id)
  }
  dispose(): void { this.quitting = true; if (this.activeShortcut) this.shortcuts.unregister(this.activeShortcut); this.activeShortcut = undefined; for (const id of [...this.surfaces.keys()]) this.untrack(id) }
}
