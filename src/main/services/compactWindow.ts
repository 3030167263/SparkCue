import type { BrowserWindow, Rectangle } from 'electron'

type WindowSurface = Pick<BrowserWindow, 'isDestroyed' | 'isFullScreen' | 'isMaximized' | 'getBounds' | 'getNormalBounds' | 'setFullScreen' | 'maximize' | 'unmaximize' | 'setMinimumSize' | 'setSize' | 'setBounds'>
type ExpandedWindow = { bounds: Rectangle; maximized: boolean; fullScreen: boolean }

/** A single owner for native window transitions; repeated requests are idempotent. */
export class CompactWindowController {
  private expanded: ExpandedWindow | null = null
  private compact = false
  private pending: Promise<void> = Promise.resolve()

  constructor(private readonly window: WindowSurface) {}

  setCompact(value: boolean): Promise<void> {
    const next = this.pending.then(() => this.apply(value))
    // A failed request must remain visible to its caller, but not poison the queue.
    this.pending = next.catch(() => undefined)
    return next
  }

  private async waitFor(condition: () => boolean): Promise<void> {
    const deadline = Date.now() + 2_000
    while (!condition()) {
      if (this.window.isDestroyed()) throw new Error('应用窗口已关闭，无法切换面板。')
      if (Date.now() >= deadline) throw new Error('窗口模式切换未完成，当前面板尚未切换。请稍后重试。')
      await new Promise<void>((resolve) => setTimeout(resolve, 10))
    }
  }

  private async apply(value: boolean): Promise<void> {
    const window = this.window
    if (window.isDestroyed()) throw new Error('应用窗口已关闭，无法切换面板。')
    if (value) {
      if (this.compact) return
      if (!this.expanded) this.expanded = {
        bounds: window.isMaximized() || window.isFullScreen() ? window.getNormalBounds() : window.getBounds(),
        maximized: window.isMaximized(), fullScreen: window.isFullScreen()
      }
      // Native maximization/fullscreen owns the bounds until the exit completes.
      if (window.isFullScreen()) {
        window.setFullScreen(false)
        await this.waitFor(() => !window.isFullScreen())
      }
      if (window.isMaximized()) {
        window.unmaximize()
        await this.waitFor(() => !window.isMaximized())
      }
      window.setMinimumSize(460, 360)
      window.setSize(560, 640)
      await this.waitFor(() => {
        const bounds = window.getBounds()
        // Fractional Windows DPI rounds outer window coordinates by up to 1 DIP.
        return bounds.width <= 561 && bounds.height <= 641
      })
      this.compact = true
    } else {
      if (!this.expanded) return
      const previous = this.expanded
      window.setMinimumSize(900, 620)
      window.setBounds(previous.bounds)
      if (previous.maximized) {
        window.maximize()
        await this.waitFor(() => window.isMaximized())
      }
      if (previous.fullScreen) {
        window.setFullScreen(true)
        await this.waitFor(() => window.isFullScreen())
      }
      this.expanded = null
      this.compact = false
    }
  }
}
