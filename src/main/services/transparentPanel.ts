import { BrowserWindow, screen } from 'electron'
import type { TransparentPanelCommand, TransparentPanelState } from '../../shared/transparentPanel'
import { isAnswerDetail } from '../../shared/answerDetail'
import { emptyReadingSession, mergeReadingVersions, type ReadingSession, type ReadingVersion, type ReadingAnchor, type ReadingAction } from '../../shared/reading'

/** Display-only: never hydrates business state, captures audio or invokes a model. */
export class TransparentPanelController {
  private window: BrowserWindow | null = null
  private state: TransparentPanelState | null = null
  private active = false
  private disposed = false
  private reading: ReadingSession = emptyReadingSession()
  constructor(private main: BrowserWindow, private preload: string, private load: (window: BrowserWindow) => void, private activity: (active: boolean) => void = () => {}) {}
  private publish(): void { if (this.state) this.state = { ...this.state, readingSession: this.reading }; if (this.window && !this.window.isDestroyed()) this.window.webContents.send('transparent:state', this.state) }
  update(state: TransparentPanelState): void {
    if (this.state?.generation?.revisionId !== state.generation?.revisionId) this.reading = { ...this.reading, versions: this.reading.versions.map((version) => version.id === this.state?.generation?.revisionId && version.phase === 'generating' ? { ...version, phase: 'cancelled' } : version) }
    const versions: ReadingVersion[] = state.records.map((record) => ({ id: record.readingRevisionId ?? record.id, turnId: record.readingTurnId ?? record.id, question: record.question, text: record.answer, needsInput: record.speechSupport?.needsInput, kind: 'answer', phase: 'complete' }))
    if (state.generation) versions.push({ id: state.generation.revisionId, turnId: state.generation.turnId, question: state.generation.question, text: state.generation.stage === 'final' ? state.answer : state.outline, needsInput: state.generation.stage === 'final' ? state.speechSupport?.needsInput : undefined,
      kind: state.generation.stage === 'final' ? 'answer' : 'outline', phase: state.generation.phase, error: state.error })
    this.reading = mergeReadingVersions(this.reading, state.sessionId ?? '', versions)
    this.state = state; this.publish()
  }
  selectReading(id: string): void {
    const version = this.reading.versions.find((item) => item.id === id)
    if (version) { this.reading = { ...this.reading, selectedId: id, selectedVersions: { ...this.reading.selectedVersions, [version.turnId]: id } }; this.publish() }
  }
  saveReadingAnchor(id: string, anchor: ReadingAnchor): void {
    if (!this.reading.versions.some((version) => version.id === id) || !anchor || ![anchor.offset, anchor.character, anchor.inset].every(Number.isFinite) || anchor.offset < 0 || anchor.character < 0 || typeof anchor.follow !== 'boolean') return
    this.reading.anchors[id] = { offset: anchor.offset, character: Math.floor(anchor.character), inset: anchor.inset, follow: anchor.follow }
  }
  readingAction(action: ReadingAction): void { if (this.active && this.window?.isVisible() && !this.window.isMinimized()) this.window.webContents.send('reading:action', action) }
  current(): TransparentPanelState | null { return this.state }
  activeSurface(): BrowserWindow { return this.active && this.window && !this.window.isDestroyed() ? this.window : this.main }
  isPanel(senderId: number): boolean { return Boolean(this.window && !this.window.isDestroyed() && this.window.webContents.id === senderId) }
  setAlwaysOnTop(value: boolean): void { if (this.window && !this.window.isDestroyed()) this.window.setAlwaysOnTop(value, 'floating') }
  command(command: TransparentPanelCommand): void {
    if (!this.active || !command || !['restore', 'stop', 'transcription', 'generation', 'rewrite', 'model', 'detail', 'level', 'inference', 'answer-now'].includes(command.action)) return
    if (command.action === 'inference' && !['facts-only', 'facts-first-inference'].includes(command.value)) return
    if (command.action === 'detail' && !isAnswerDetail(command.value)) return
    if (command.action === 'level' && (!Number.isInteger(command.value) || command.value < 1 || command.value > 10)) return
    this.main.webContents.send('transparent:command', command)
  }
  show(value: boolean): void {
    if (this.active === value && (!value || this.window && !this.window.isDestroyed())) return
    this.active = value
    if (!value) this.activity(false)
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
      const activity = (): void => this.activity(this.active && panel.isVisible() && !panel.isMinimized())
      panel.on('show', activity); panel.on('hide', activity); panel.on('minimize', activity); panel.on('restore', activity)
      panel.on('closed', () => { this.activity(false); if (this.window === panel) this.window = null; if (this.active && !this.disposed) { this.main.show(); this.command({ action: 'restore' }) } })
      panel.webContents.on('render-process-gone', () => { if (!panel.isDestroyed()) panel.destroy() })
      this.load(this.window)
    } else { this.window.setAlwaysOnTop(this.main.isAlwaysOnTop(), 'floating'); this.window.show(); this.main.hide(); this.window.focus() }
  }
  dispose(): void { this.disposed = true; this.active = false; this.activity(false); this.state = null; this.reading = emptyReadingSession(); this.window?.destroy(); this.window = null }
}
