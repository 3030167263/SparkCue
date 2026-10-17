import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WindowPrivacyController } from '../src/main/services/windowPrivacy'
import { DEFAULT_WINDOW_PRIVACY, normalizeWindowPrivacy } from '../src/shared/windowPrivacy'

function fixture() {
  let visible = true, destroyed = false, minimized = false
  let bounds = { x: 42, y: 48, width: 1100, height: 720 }
  const surface = Object.assign(new EventEmitter(), {
    id: 1, isDestroyed: () => destroyed, isVisible: () => visible, isMinimized: () => minimized,
    isMaximized: () => false, isFullScreen: () => false,
    getBounds: () => ({ ...bounds }), getNormalBounds: () => ({ ...bounds }), getNativeWindowHandle: () => Buffer.from([1,0,0,0,0,0,0,0]),
    show: vi.fn(() => { visible = true; surface.emit('show') }), hide: vi.fn(() => { visible = false; surface.emit('hide') }),
    focus: vi.fn(), restore: vi.fn(() => { minimized = false; surface.emit('restore') }),
    setBounds: vi.fn((value: typeof bounds) => { bounds = value }), setSkipTaskbar: vi.fn()
  })
  const registrations = new Map<string, () => void>()
  const shortcuts = { register: vi.fn((key: string, callback: () => void) => { registrations.set(key, callback); return true }), unregister: vi.fn((key: string) => registrations.delete(key)), isRegistered: (key: string) => registrations.has(key) }
  const backend = { apply: vi.fn((_handle: bigint, enabled: boolean) => ({ verified: true, toolWindow: enabled })) }
  const save = vi.fn(async () => undefined), publish = vi.fn(), log = vi.fn()
  const controller = new WindowPrivacyController(shortcuts, backend, () => destroyed ? null : surface, save, publish, log)
  controller.initialize(); controller.track(surface)
  return { surface, shortcuts, registrations, backend, save, publish, log, controller, destroy: () => { destroyed = true }, minimize: () => { minimized = true } }
}
afterEach(() => vi.useRealTimers())
describe('window privacy, recovery and background lifecycle', () => {
  it('uses the required default key, applies owned window styles and registers once', () => {
    const f = fixture(); f.controller.retryShortcut(); f.controller.track(f.surface)
    expect(f.shortcuts.register).toHaveBeenCalledTimes(1)
    expect(f.shortcuts.register).toHaveBeenCalledWith('Control+Alt+Shift+Q', expect.any(Function))
    expect(f.surface.setSkipTaskbar).toHaveBeenLastCalledWith(true)
    expect(f.backend.apply).toHaveBeenLastCalledWith(1n, true)
    expect(f.controller.status().windows[0].styleVerified).toBe(true)
    f.controller.dispose()
  })
  it('hides instead of destroying on X, restores exact geometry, and debounces key bursts', () => {
    vi.useFakeTimers(); const f = fixture(), preventDefault = vi.fn(), bounds = f.surface.getBounds()
    f.surface.emit('close', { preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce(); expect(f.surface.isVisible()).toBe(false)
    const callback = f.registrations.get(DEFAULT_WINDOW_PRIVACY.shortcut)!
    callback(); callback(); callback()
    expect(f.surface.isVisible()).toBe(true); expect(f.surface.getBounds()).toEqual(bounds)
    expect(f.surface.show).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(200); callback(); expect(f.surface.isVisible()).toBe(false)
    f.controller.reveal(); expect(f.surface.isVisible()).toBe(true)
    f.controller.dispose()
  })
  it('keeps a visible recovery route and refuses to hide when first registration fails', () => {
    const f = fixture(); f.controller.dispose(); f.shortcuts.register.mockReturnValue(false)
    const controller = new WindowPrivacyController(f.shortcuts, f.backend, () => f.surface, f.save, f.publish, f.log)
    controller.initialize(); controller.track(f.surface)
    expect(controller.status().recoveryMode).toBe(true)
    expect(controller.hide()).toBe(false)
    expect(f.surface.isVisible()).toBe(true)
    expect(f.surface.setSkipTaskbar).toHaveBeenLastCalledWith(false)
    expect(f.backend.apply).toHaveBeenLastCalledWith(1n, false)
    controller.dispose()
  })
  it('preserves the working shortcut if a new key is occupied; failed config is not saved', async () => {
    const f = fixture(); f.shortcuts.register.mockReturnValue(false)
    await expect(f.controller.configure({ shortcut: 'Control+Alt+Shift+W' })).rejects.toThrow('无法注册')
    expect(f.controller.status().activeShortcut).toBe(DEFAULT_WINDOW_PRIVACY.shortcut)
    expect(f.save).not.toHaveBeenCalled()
    expect(f.registrations.has(DEFAULT_WINDOW_PRIVACY.shortcut)).toBe(true)
    f.controller.dispose()
  })
  it('saves before acknowledging changes and rolls back registration on write failure', async () => {
    const f = fixture(); f.save.mockRejectedValueOnce(new Error('disk full'))
    await expect(f.controller.configure({ shortcut: 'Control+Alt+Shift+W' })).rejects.toThrow('disk full')
    expect(f.controller.status().settings.shortcut).toBe(DEFAULT_WINDOW_PRIVACY.shortcut)
    expect(f.controller.status().activeShortcut).toBe(DEFAULT_WINDOW_PRIVACY.shortcut)
    expect(f.registrations.has('Control+Alt+Shift+W')).toBe(false)
    const status = await f.controller.configure({ hideTaskbar: false })
    expect(status.settings.hideTaskbar).toBe(false)
    f.controller.dispose()
  })
  it('does not veto actual quit and disposes listeners and its own shortcut', () => {
    const f = fixture(), preventDefault = vi.fn()
    f.controller.beginQuit(); f.surface.emit('close', { preventDefault })
    expect(preventDefault).not.toHaveBeenCalled()
    f.controller.dispose()
    expect(f.registrations.size).toBe(0); expect(f.surface.listenerCount('show')).toBe(0)
    expect(f.shortcuts.unregister).toHaveBeenCalledWith(DEFAULT_WINDOW_PRIVACY.shortcut)
  })
  it('restores minimized windows and records errors instead of claiming destroyed windows recovered', () => {
    const f = fixture(); f.minimize(); expect(f.controller.reveal()).toBe(true); expect(f.surface.restore).toHaveBeenCalled()
    f.destroy(); expect(f.controller.reveal()).toBe(false); expect(f.log).toHaveBeenCalled()
    f.controller.dispose()
  })
  it('validates configuration and never accepts repeated modifiers or empty shortcut', () => {
    expect(normalizeWindowPrivacy(undefined)).toEqual(DEFAULT_WINDOW_PRIVACY)
    expect(() => normalizeWindowPrivacy({ shortcut: '' })).toThrow()
    expect(() => normalizeWindowPrivacy({ shortcut: 'Control+Ctrl+Q' })).toThrow()
    expect(() => normalizeWindowPrivacy({ hideAltTab: 'true' })).toThrow()
  })
})
