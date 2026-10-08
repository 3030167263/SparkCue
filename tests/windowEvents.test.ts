import { describe, expect, it, vi } from 'vitest'
import { sendWindowEvent, type WindowEventTarget } from '../src/main/services/windowEvents'

describe('late background window events', () => {
  it('delivers a live service update without changing the payload', () => {
    const send = vi.fn(), payload = { state: 'stopped' }
    expect(sendWindowEvent({ isDestroyed: () => false, webContents: { isDestroyed: () => false, send } }, 'localAsr:statusEvent', payload)).toBe(true)
    expect(send).toHaveBeenCalledWith('localAsr:statusEvent', payload)
  })
  it('does not even read webContents after the native window is destroyed', () => {
    const window: WindowEventTarget = { isDestroyed: () => true, get webContents(): WindowEventTarget['webContents'] { throw new Error('Object has been destroyed') } }
    expect(sendWindowEvent(window, 'localAsr:statusEvent', {})).toBe(false)
    expect(sendWindowEvent(null, 'documents:ocrStatusEvent', {})).toBe(false)
  })
  it('skips a destroyed renderer even while its native window still exists', () => {
    const send = vi.fn()
    expect(sendWindowEvent({ isDestroyed: () => false, webContents: { isDestroyed: () => true, send } }, 'asr:realtimeEvent', {})).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })
  it('does not hide unrelated delivery errors', () => {
    expect(() => sendWindowEvent({ isDestroyed: () => false, webContents: { isDestroyed: () => false, send: () => { throw new Error('unexpected delivery error') } } }, 'documents:progressEvent', {})).toThrow('unexpected delivery error')
  })
})
