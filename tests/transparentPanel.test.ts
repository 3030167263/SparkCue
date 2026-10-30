import { beforeEach, describe, expect, it, vi } from 'vitest'
const runtime = vi.hoisted(() => ({ created: [] as any[] }))
vi.mock('electron', () => ({ screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1366, height: 768 } }) }, BrowserWindow: class {
  options: unknown; events: Record<string, (...args: any[]) => void> = {}; destroyed = false
  webContents = { id: 9, send: vi.fn(), setWindowOpenHandler: vi.fn(), on: vi.fn() }
  constructor(options: unknown) { this.options = options; runtime.created.push(this) }
  on(name: string, callback: (...args: any[]) => void) { this.events[name] = callback }
  once(name: string, callback: (...args: any[]) => void) { this.events[name] = callback }
  setAlwaysOnTop = vi.fn(); show = vi.fn(); hide = vi.fn(); focus = vi.fn()
  isDestroyed() { return this.destroyed }
  destroy() { this.destroyed = true }
} }))
import { TransparentPanelController } from '../src/main/services/transparentPanel'
describe('display-only opaque window', () => {
  beforeEach(() => { runtime.created = [] })
  const fixture = () => {
    const main = { getBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }), isAlwaysOnTop: () => false, hide: vi.fn(), show: vi.fn(), focus: vi.fn(), isDestroyed: () => false, webContents: { send: vi.fn() } }
    const load = vi.fn(), controller = new TransparentPanelController(main as any, 'preload', load)
    return { main, load, controller }
  }
  it('does not alter the primary native surface and hides it only after the opaque window is ready', () => {
    const { main, load, controller } = fixture()
    controller.show(false); expect(runtime.created).toHaveLength(0)
    controller.show(true); expect(runtime.created).toHaveLength(1); expect(main.hide).not.toHaveBeenCalled()
    const panel = runtime.created[0]
    expect(panel.options).toMatchObject({ transparent: false, backgroundColor: '#f5f5f7', frame: false, width: 1080, show: false })
    expect(panel.setAlwaysOnTop).toHaveBeenCalledWith(false, 'floating')
    controller.setAlwaysOnTop(true); expect(panel.setAlwaysOnTop).toHaveBeenLastCalledWith(true, 'floating')
    expect(load).toHaveBeenCalledOnce(); panel.events['ready-to-show'](); expect(main.hide).toHaveBeenCalledOnce()
    controller.show(true); expect(runtime.created).toHaveLength(1)
    controller.show(false); expect(main.show).toHaveBeenCalledOnce(); expect(panel.hide).toHaveBeenCalledOnce()
  })
  it('validates command bounds, never runs business operations, and retires the window on disposal', () => {
    const { main, controller } = fixture(); controller.show(true)
    controller.command({ action: 'detail', value: 'deep' }); expect(main.webContents.send).toHaveBeenCalledWith('transparent:command', { action: 'detail', value: 'deep' })
    controller.command({ action: 'level', value: 99 } as any); expect(main.webContents.send).toHaveBeenCalledTimes(1)
    controller.command({ action: 'inference', value: 'invent-facts' } as any); expect(main.webContents.send).toHaveBeenCalledTimes(1)
    controller.command({ action: 'inference', value: 'facts-first-inference' }); expect(main.webContents.send).toHaveBeenLastCalledWith('transparent:command', { action: 'inference', value: 'facts-first-inference' })
    expect(controller.isPanel(9)).toBe(true); expect(controller.isPanel(11)).toBe(false)
    const preventDefault = vi.fn(); runtime.created[0].events.close({ preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce(); expect(main.webContents.send).toHaveBeenLastCalledWith('transparent:command', { action: 'restore' })
    controller.dispose(); expect(runtime.created[0].destroyed).toBe(true); expect(controller.current()).toBeNull()
  })
})
