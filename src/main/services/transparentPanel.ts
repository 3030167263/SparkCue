import { BrowserWindow, screen } from 'electron'
import type { TransparentPanelCommand, TransparentPanelState } from '../../shared/transparentPanel'
import { isAnswerDetail } from '../../shared/answerDetail'

/** Display-only: never hydrates business state, captures audio or invokes a model. */
export class TransparentPanelController {
  private window: BrowserWindow | null = null
  private state: TransparentPanelState | null = null
  private active = false
  private disposed = false
  constructor(private main: BrowserWindow, private preload: string, private load: (window: BrowserWindow) => void) {}
  update(state: TransparentPanelState): void { this.state = state; if (this.window && !this.window.isDestroyed()) this.window.webContents.send('transparent:state', state) }
  current(): TransparentPanelState | null { return this.state }
  activeSurface(): BrowserWindow { return this.active && this.window && !this.window.isDestroyed() ? this.window : this.main }
  isPanel(senderId: number): boolean { return Boolean(this.window && !this.window.isDestroyed() && this.window.webContents.id === senderId) }
  setAlwaysOnTop(value: boolean): void { if (this.window && !this.window.isDestroyed()) this.window.setAlwaysOnTop(value, 'floating') }
  command(command: TransparentPanelCommand): void {
    if (!this.active || !command || !['restore', 'stop', 'transcription', 'generation', 'rewrite', 'model', 'detail', 'level'].includes(command.action)) return
    if (command.action === 'detail' && !isAnswerDetail(command.value)) return
    if (command.action === 'level' && (!Number.isInteger(command.value) || command.value < 1 || command.value > 10)) return
    this.main.webContents.send('transparent:command', command)
  }
  show(value: boolean): void {
    if (this.active === value && (!value || this.window && !this.window.isDestroyed())) return
    this.active = value
    if (!value) { this.window?.hide(); if (!this.main.isDestroyed() && !this.disposed) { this.main.show(); this.main.focus() } return }
    if (!this.window || this.window.isDestroyed()) {
      const area = screen.getDisplayMatching(this.main.getBounds()).workArea
      this.window = new BrowserWindow({ width: Math.min(1080, area.width), height: Math.min(640, area.height), minWidth: 600, minHeight: 360,
        x: area.x + Math.max(0, Math.round((area.width - 1080) / 2)), y: area.y + 30, transparent: true, backgroundColor: '#00000000', frame: false, show: false, title: 'SparkCue · 透明极简面试', autoHideMenuBar: true,
        webPreferences: { preload: this.preload, contextIsolation: true, sandbox: true, nodeIntegration: false } })
      this.window.setAlwaysOnTop(this.main.isAlwaysOnTop(), 'floating')
      this.window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      this.window.webContents.on('will-navigate', (event) => event.preventDefault())
      this.window.once('ready-to-show', () => { if (this.active && this.window && !this.window.isDestroyed()) { this.window.show(); this.main.hide(); if (this.state) this.window.webContents.send('transparent:state', this.state) } })
      this.window.on('close', (event) => { if (!this.disposed && !event.defaultPrevented) { event.preventDefault(); this.command({ action: 'restore' }) } })
      const panel = this.window
      panel.on('closed', () => { if (this.window === panel) this.window = null; if (this.active && !this.disposed) { this.main.show(); this.command({ action: 'restore' }) } })
      panel.webContents.on('render-process-gone', () => { if (!panel.isDestroyed()) panel.destroy() })
      this.load(this.window)
    } else { this.window.setAlwaysOnTop(this.main.isAlwaysOnTop(), 'floating'); this.window.show(); this.main.hide(); this.window.focus() }
  }
  dispose(): void { this.disposed = true; this.active = false; this.state = null; this.window?.destroy(); this.window = null }
}
