import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CaptureProtectionController } from '../src/main/services/captureProtection'
import { handleFromBuffer, type DisplayAffinityBackend } from '../src/main/services/windowsDisplayAffinity'
import { normalizeCaptureProtection, WDA_EXCLUDEFROMCAPTURE, WDA_NONE } from '../src/shared/captureProtection'
import { createDefaultState } from '../src/shared/defaults'

class Surface extends EventEmitter {
  destroyed = false
  handle = 22n
  constructor(public id = 1) { super() }
  isDestroyed() { return this.destroyed }
  getNativeWindowHandle() { const buffer = Buffer.alloc(8); buffer.writeBigUInt64LE(this.handle); return buffer }
  close() { this.destroyed = true; this.emit('closed') }
}
function setup() {
  const affinity = new Map<bigint, number>()
  let natives: bigint[] = []
  const backend: DisplayAffinityBackend = {
    supported: true, isWindow: () => true, ownVisibleWindows: () => natives,
    query: vi.fn((handle) => ({ ok: true, affinity: affinity.get(handle) ?? 0 })),
    apply: vi.fn<DisplayAffinityBackend['apply']>((handle, value) => { affinity.set(handle, value); return { state: 'verified', actualAffinity: value, message: 'checked' } })
  }
  const log = vi.fn(), publish = vi.fn()
  const controller = new CaptureProtectionController(backend, publish, log)
  return { backend, controller, affinity, log, publish, natives: (handles: bigint[]) => { natives = handles } }
}
afterEach(() => vi.useRealTimers())

describe('process-owned display affinity lifecycle', () => {
  it('defaults on, migrates missing/invalid values and preserves an explicit off', () => {
    expect(createDefaultState().settings.captureProtection).toBe(true)
    for (const input of [undefined, null, 'false', 0, {}]) expect(normalizeCaptureProtection(input)).toBe(true)
    expect(normalizeCaptureProtection(false)).toBe(false)
  })
  it('uses pointer bytes rather than the buffer address and rejects invalid sizes', () => {
    const long = Buffer.alloc(8); long.writeBigUInt64LE(0x100000001n)
    expect(handleFromBuffer(long)).toBe(0x100000001n)
    expect(handleFromBuffer(Buffer.from([1, 0, 0, 0]))).toBe(1n)
    expect(() => handleFromBuffer(Buffer.alloc(2))).toThrow()
  })
  it('sets before showing, avoids duplicate initialization and verifies transitions', () => {
    const { controller, backend } = setup(), surface = new Surface()
    controller.track(surface); controller.track(surface)
    for (const event of ['show', 'maximize', 'unmaximize', 'focus', 'restore', 'enter-full-screen', 'leave-full-screen']) surface.emit(event)
    expect(backend.apply).toHaveBeenCalledTimes(1)
    expect(backend.apply).toHaveBeenCalledWith(22n, WDA_EXCLUDEFROMCAPTURE)
    expect(controller.status().verified).toBe(true)
    controller.dispose()
  })
  it('handles all independent windows, including owned native dialogs, and both switch values', () => {
    const { controller, backend, natives } = setup()
    controller.track(new Surface(1)); const other = new Surface(2); other.handle = 23n; controller.track(other)
    natives([24n]); controller.refresh()
    expect(controller.status().windows).toHaveLength(3)
    controller.setEnabled(false)
    expect(backend.apply).toHaveBeenLastCalledWith(24n, WDA_NONE)
    expect(controller.status().windows.every((window) => window.actualAffinity === 0)).toBe(true)
    controller.setEnabled(true)
    expect(controller.status().windows.every((window) => window.actualAffinity === 17)).toBe(true)
    controller.dispose()
  })
  it('reapplies after handle recreation, affinity reset and later independent creation', () => {
    vi.useFakeTimers()
    const { controller, backend, affinity, natives } = setup(), surface = new Surface()
    controller.track(surface); controller.start(); controller.start()
    surface.handle = 25n; vi.advanceTimersByTime(500)
    expect(controller.status().windows[0].handle).toBe('0x19')
    affinity.set(25n, 0); vi.advanceTimersByTime(500)
    natives([26n]); vi.advanceTimersByTime(500)
    expect(backend.apply).toHaveBeenCalledTimes(4)
    controller.dispose(); vi.advanceTimersByTime(1000)
    expect(backend.apply).toHaveBeenCalledTimes(4)
  })
  it('records a setting failure once and retries only explicitly, without crashing', () => {
    const { controller, backend, log } = setup()
    vi.mocked(backend.apply).mockReturnValue({ state: 'failed', setError: 5, actualAffinity: 0, message: 'failure' })
    controller.track(new Surface()); controller.refresh(); controller.refresh()
    expect(backend.apply).toHaveBeenCalledTimes(1); expect(log).toHaveBeenCalledTimes(1)
    expect(controller.status().verified).toBe(false)
    controller.refresh(true); expect(backend.apply).toHaveBeenCalledTimes(2)
    controller.dispose()
  })
  it('never equates a successful set with a failed/mismatched readback', () => {
    const { controller, backend } = setup()
    vi.mocked(backend.apply).mockReturnValue({ state: 'unverified', queryError: 87, message: 'not verified' })
    controller.track(new Surface())
    expect(controller.status().verified).toBe(false)
    controller.dispose()
  })
  it('survives unsupported APIs, FFI throws, closed and zero handles; cleans listeners', () => {
    const { controller, backend } = setup(), surface = new Surface()
    surface.handle = 0n; controller.track(surface); expect(backend.apply).not.toHaveBeenCalled()
    surface.handle = 23n; vi.mocked(backend.apply).mockImplementation(() => { throw new Error('FFI') })
    expect(() => controller.refresh()).not.toThrow(); expect(controller.status().verified).toBe(false)
    surface.close(); expect(controller.status().windows).toHaveLength(0); expect(surface.listenerCount('show')).toBe(0)
    controller.dispose()
    const unsupported = new CaptureProtectionController({ ...backend, supported: false, reason: 'not available' }, undefined, vi.fn())
    expect(unsupported.status().supported).toBe(false); unsupported.dispose()
  })
})
