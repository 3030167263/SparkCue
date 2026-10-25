import { describe, expect, it, vi } from 'vitest'
import { WindowUiScale } from '../src/main/services/windowUiScale'

function fixture() {
  let width = 1280, height = 800, zoom = 1
  const window = {
    getContentSize: (): [number, number] => [width, height], isDestroyed: () => false,
    webContents: { isDestroyed: () => false, getZoomFactor: () => zoom,
      setZoomFactor: vi.fn((value: number) => { zoom = value }), setZoomMode: vi.fn() }
  }
  return { window, scale: new WindowUiScale(window), resize: (value: number, nextHeight = 800) => { width = value; height = nextHeight }, zoom: () => zoom }
}

describe('one main-window UI scale', () => {
  it('keeps the complete base layout available through wide, short, tall and restore transitions', () => {
    const f = fixture()
    expect(f.window.webContents.setZoomMode).toHaveBeenCalledWith('isolated')
    for (const [width, height] of [[900, 620], [1024, 768], [1920, 1080], [1920, 620], [900, 1080], [1280, 800]]) {
      f.resize(width, height); f.scale.sync()
      expect(f.zoom()).toBeCloseTo(Math.min(width / 1280, height / 800), 5)
      expect(width / f.zoom()).toBeGreaterThanOrEqual(1280 - .001)
      expect(height / f.zoom()).toBeGreaterThanOrEqual(800 - .001)
    }
    const calls = f.window.webContents.setZoomFactor.mock.calls.length
    f.scale.sync()
    expect(f.window.webContents.setZoomFactor).toHaveBeenCalledTimes(calls)
  })

  it('keeps the compact layout at native scale and restores the normal scale', () => {
    const f = fixture()
    f.scale.setCompact(true); f.resize(560); f.scale.sync()
    expect(f.zoom()).toBe(1)
    f.resize(1920, 1080); f.scale.setCompact(false)
    expect(f.zoom()).toBe(1.35)
  })
})
