import { afterEach, describe, expect, it, vi } from 'vitest'
import { CompactWindowController } from '../src/main/services/compactWindow'

function fakeWindow() {
  let bounds = { x: 20, y: 30, width: 1280, height: 800 }
  const normal = { ...bounds }
  let maximized = false
  let fullScreen = false
  const window = {
    isDestroyed: vi.fn(() => false),
    isMaximized: () => maximized, isFullScreen: () => fullScreen,
    getBounds: () => ({ ...bounds }), getNormalBounds: () => ({ ...normal }),
    setMinimumSize: vi.fn(),
    setSize: vi.fn((width: number, height: number) => { bounds = { ...bounds, width, height } }),
    setBounds: vi.fn((value: typeof bounds) => { bounds = { ...value } }),
    maximize: vi.fn(() => { maximized = true }), unmaximize: vi.fn(() => { maximized = false }),
    setFullScreen: vi.fn((value: boolean) => { fullScreen = value })
  }
  return window
}

afterEach(() => vi.useRealTimers())
describe('native compact window state owner', () => {
  it('serializes overlapping transitions and preserves original bounds across duplicate requests', async () => {
    const window = fakeWindow()
    const original = window.getBounds()
    const controller = new CompactWindowController(window)
    await Promise.all([controller.setCompact(true), controller.setCompact(true), controller.setCompact(false), controller.setCompact(false)])
    expect(window.setSize).toHaveBeenCalledTimes(1)
    expect(window.setBounds).toHaveBeenCalledTimes(1)
    expect(window.getBounds()).toEqual(original)
  })

  it('leaves maximization before resizing and restores the original maximized state', async () => {
    const window = fakeWindow()
    window.maximize()
    const controller = new CompactWindowController(window)
    await controller.setCompact(true)
    expect(window.isMaximized()).toBe(false)
    expect(window.unmaximize.mock.invocationCallOrder[0]).toBeLessThan(window.setSize.mock.invocationCallOrder[0])
    await controller.setCompact(false)
    expect(window.isMaximized()).toBe(true)
  })

  it('waits for asynchronous fullscreen exit before resizing and restores fullscreen', async () => {
    vi.useFakeTimers()
    const window = fakeWindow()
    window.setFullScreen(true)
    const originalSet = window.setFullScreen.getMockImplementation()!
    window.setFullScreen.mockImplementation((value) => {
      if (value) originalSet(value)
      else setTimeout(() => originalSet(false), 100)
    })
    const controller = new CompactWindowController(window)
    const pending = controller.setCompact(true)
    await vi.advanceTimersByTimeAsync(99)
    expect(window.setSize).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await pending
    await controller.setCompact(false)
    expect(window.isFullScreen()).toBe(true)
  })

  it('reports a bounded native failure without corrupting the snapshot or poisoning later requests', async () => {
    vi.useFakeTimers()
    const window = fakeWindow()
    const original = window.getBounds()
    const resize = window.setSize.getMockImplementation()!
    window.setSize.mockImplementation(() => undefined)
    const controller = new CompactWindowController(window)
    const failure = expect(controller.setCompact(true)).rejects.toThrow('切换未完成')
    await vi.advanceTimersByTimeAsync(2_000)
    await failure
    window.setSize.mockImplementation(resize)
    await controller.setCompact(true)
    await controller.setCompact(false)
    expect(window.getBounds()).toEqual(original)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects destroyed windows rather than reporting a successful transition', async () => {
    const window = fakeWindow()
    window.isDestroyed.mockReturnValue(true)
    await expect(new CompactWindowController(window).setCompact(true)).rejects.toThrow('窗口已关闭')
    expect(window.setSize).not.toHaveBeenCalled()
  })
})
