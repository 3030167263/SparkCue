import type { BrowserWindow } from 'electron'
import { WDA_EXCLUDEFROMCAPTURE, WDA_NONE, type CaptureProtectionStatus, type CaptureWindowStatus } from '../../shared/captureProtection'
import { handleFromBuffer, type DisplayAffinityBackend } from './windowsDisplayAffinity'

type Surface = Pick<BrowserWindow, 'id' | 'isDestroyed' | 'getNativeWindowHandle'> & Pick<NodeJS.EventEmitter, 'on' | 'removeListener'>
const EVENTS = ['show', 'focus', 'restore', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'] as const

/** Process-owned lifetime, not page-owned. No capture calls are made by the renderer. */
export class CaptureProtectionController {
  private enabled = true
  private surfaces = new Map<number, { surface: Surface; sync: () => void; closed: () => void }>()
  private windows = new Map<string, CaptureWindowStatus>()
  private timer?: ReturnType<typeof setInterval>
  private disposed = false

  constructor(private backend: DisplayAffinityBackend, private publish: (status: CaptureProtectionStatus) => void = () => undefined,
    private log: (message: string) => void = (message) => console.error(message)) {
    if (!backend.supported) log(`[capture-protection] ${backend.reason ?? '接口不可用'}`)
  }

  start(): void {
    if (this.timer || this.disposed) return
    // Covers recreated handles and process-owned native file/save dialogs.
    this.timer = setInterval(() => this.refresh(), 500)
    this.timer.unref?.()
  }

  track(surface: Surface): void {
    if (this.disposed || this.surfaces.has(surface.id) || surface.isDestroyed()) return
    const sync = () => this.refresh()
    const closed = () => {
      for (const event of EVENTS) surface.removeListener(event, sync)
      surface.removeListener('closed', closed)
      this.surfaces.delete(surface.id)
      for (const [key, status] of this.windows) if (status.windowId === surface.id) this.windows.delete(key)
      this.notify()
    }
    this.surfaces.set(surface.id, { surface, sync, closed })
    for (const event of EVENTS) surface.on(event, sync)
    surface.on('closed', closed)
    this.refresh()
  }

  setEnabled(enabled: boolean): CaptureProtectionStatus {
    const changed = this.enabled !== enabled
    this.enabled = enabled
    return this.refresh(changed)
  }

  refresh(force = false): CaptureProtectionStatus {
    if (this.disposed) return this.status()
    const before = JSON.stringify(this.status())
    const handles = new Map<bigint, number | undefined>()
    for (const { surface } of this.surfaces.values()) {
      if (surface.isDestroyed()) continue
      try {
        const handle = handleFromBuffer(surface.getNativeWindowHandle())
        if (handle) handles.set(handle, surface.id)
      } catch (error) { this.log(`[capture-protection] 无法读取窗口句柄：${String(error)}`) }
    }
    try { for (const handle of this.backend.ownVisibleWindows()) if (!handles.has(handle)) handles.set(handle, undefined) }
    catch (error) { this.log(`[capture-protection] 独立窗口检查失败：${String(error)}`) }
    const affinity = this.enabled ? WDA_EXCLUDEFROMCAPTURE : WDA_NONE
    const live = new Set<string>()
    for (const [handle, windowId] of handles) {
      const key = `0x${handle.toString(16)}`
      live.add(key)
      const previous = this.windows.get(key)
      if (!force && previous?.requestedAffinity === affinity) {
        // Retry failed settings only on an explicit user check/state change.
        // For successful windows, detect a reset even if the numeric HWND is reused.
        if (previous.state !== 'verified') continue
        try {
          const queried = this.backend.query(handle)
          if (queried.ok && queried.affinity === affinity) continue
        } catch { /* The guarded apply below records the failure without exiting. */ }
      }
      let result: ReturnType<DisplayAffinityBackend['apply']>
      try { result = this.backend.apply(handle, affinity) }
      catch (error) { result = { state: 'failed', message: `原生调用异常，软件仍可使用：${String(error)}` } }
      const status: CaptureWindowStatus = { handle: key, ...(windowId !== undefined ? { windowId } : {}), kind: windowId === undefined ? 'native-dialog' : 'application', requestedAffinity: affinity, ...result }
      this.windows.set(key, status)
      if (status.state !== 'verified' && JSON.stringify(previous) !== JSON.stringify(status)) this.log(`[capture-protection] ${JSON.stringify(status)}`)
    }
    for (const key of this.windows.keys()) if (!live.has(key)) this.windows.delete(key)
    if (before !== JSON.stringify(this.status())) this.notify()
    return this.status()
  }

  status(): CaptureProtectionStatus {
    const windows = [...this.windows.values()]
    const verified = this.backend.supported && windows.length > 0 && windows.every((window) => window.state === 'verified')
    return { enabled: this.enabled, supported: this.backend.supported, windows, verified,
      message: !this.backend.supported ? 'Windows 防捕捉接口不可用；软件仍可正常使用。' : !windows.length ? '等待顶层窗口创建。' : verified ? this.enabled ? '已开启，Windows API 读取校验通过。' : '已关闭，Windows API 读取校验通过。' : '部分窗口未通过 Windows 校验，请查看详情或重新检查。' }
  }

  private notify(): void { try { this.publish(this.status()) } catch (error) { this.log(`[capture-protection] 状态通知失败：${String(error)}`) } }

  dispose(): void {
    this.disposed = true
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    for (const { surface, sync, closed } of this.surfaces.values()) {
      for (const event of EVENTS) surface.removeListener(event, sync)
      surface.removeListener('closed', closed)
    }
    this.surfaces.clear()
    this.windows.clear()
  }
}
