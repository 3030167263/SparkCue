import type { BrowserWindow, WebContents } from 'electron'

type ScaleWindow = Pick<BrowserWindow, 'getContentSize' | 'isDestroyed'> & {
  webContents: Pick<WebContents, 'getZoomFactor' | 'setZoomFactor' | 'setZoomMode' | 'isDestroyed'>
}

/** One Chromium scale for text, layout, native drag regions, and body portals.
 * Fit the existing 1280 × 800 DIP layout into both available dimensions.
 * Extra space stays available to the existing flexible columns and scroll areas. */
export class WindowUiScale {
  compact = false

  constructor(private readonly window: ScaleWindow) {
    // The transparent reading window must not inherit the main window's zoom.
    window.webContents.setZoomMode('isolated')
    this.sync()
  }

  sync(): void {
    const window = this.window
    if (window.isDestroyed() || window.webContents.isDestroyed()) return
    const [width, height] = window.getContentSize()
    if (width <= 0 || height <= 0) return
    const scale = this.compact ? 1 : Math.min(width / 1280, height / 800)
    if (Math.abs(window.webContents.getZoomFactor() - scale) > 0.0001) window.webContents.setZoomFactor(scale)
  }

  setCompact(compact: boolean): void {
    this.compact = compact
    this.sync()
  }
}
