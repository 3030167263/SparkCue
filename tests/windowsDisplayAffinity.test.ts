import { beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
  calls: [] as string[], affinity: 0, lastError: 0,
  setFails: false, queryFails: false, mismatch: false, unavailable: false
}))
vi.mock('node:module', () => ({ createRequire: () => () => {
  if (native.unavailable) throw new Error('native binding unavailable')
  return { proto: vi.fn(), load: () => ({ func: (signature: string) => {
    const name = signature.match(/(?:__stdcall )?(\w+)\(/)?.[1]
    const methods: Record<string, (...args: any[]) => any> = {
      IsWindow: (handle: bigint) => [1n, 2n, 3n].includes(handle) ? 1 : 0,
      IsWindowVisible: () => 1,
      GetAncestor: (handle: bigint) => handle === 3n ? 1n : handle,
      GetWindowThreadProcessId: (handle: bigint, output: number[]) => { output[0] = handle === 2n ? process.pid + 1 : process.pid; return 1 },
      SetLastError: (value: number) => { native.calls.push('clear'); native.lastError = value },
      GetLastError: () => { native.calls.push('error'); return native.lastError },
      SetWindowDisplayAffinity: (_handle: bigint, value: number) => {
        native.calls.push('set')
        if (native.setFails) { native.lastError = 5; return 0 }
        native.affinity = native.mismatch ? 0 : value; return 1
      },
      GetWindowDisplayAffinity: (_handle: bigint, output: number[]) => {
        native.calls.push('get')
        if (native.queryFails) { native.lastError = 87; return 0 }
        output[0] = native.affinity; return 1
      },
      EnumWindows: (callback: (handle: bigint) => number) => { for (const handle of [1n, 2n, 3n]) callback(handle); return 1 }
    }
    if (!name || !methods[name]) throw new Error(`Unknown native function ${signature}`)
    return methods[name]
  } }) }
} }))

import { createDisplayAffinityBackend } from '../src/main/services/windowsDisplayAffinity'

beforeEach(() => Object.assign(native, { calls: [], affinity: 0, lastError: 0, setFails: false, queryFails: false, mismatch: false, unavailable: false }))

describe('Windows native boundary and error semantics', () => {
  it('never sets null, invalid, foreign-process or non-top-level handles', () => {
    const backend = createDisplayAffinityBackend()
    for (const handle of [0n, 99n, 2n, 3n]) expect(backend.apply(handle, 17).state).toBe('failed')
    expect(native.calls).not.toContain('set')
    expect(backend.ownVisibleWindows()).toEqual([1n])
  })
  it('verifies actual readback for both on and off', () => {
    const backend = createDisplayAffinityBackend()
    expect(backend.apply(1n, 17)).toMatchObject({ state: 'verified', actualAffinity: 17 })
    expect(backend.apply(1n, 0)).toMatchObject({ state: 'verified', actualAffinity: 0 })
  })
  it('reads setting last-error before making another native call', () => {
    native.setFails = true
    const result = createDisplayAffinityBackend().apply(1n, 17)
    expect(result).toMatchObject({ state: 'failed', setError: 5, actualAffinity: 0 })
    expect(native.calls).toEqual(['clear', 'set', 'error', 'clear', 'get'])
  })
  it('does not claim success when BOOL setting succeeds but querying fails', () => {
    native.queryFails = true
    expect(createDisplayAffinityBackend().apply(1n, 17)).toMatchObject({ state: 'unverified', queryError: 87 })
    expect(native.calls).toEqual(['clear', 'set', 'clear', 'get', 'error'])
  })
  it('does not claim success when the actual affinity differs', () => {
    native.mismatch = true
    expect(createDisplayAffinityBackend().apply(1n, 17)).toMatchObject({ state: 'unverified', actualAffinity: 0 })
  })
  it('degrades safely when the native binding cannot be loaded', () => {
    native.unavailable = true
    const backend = createDisplayAffinityBackend()
    expect(backend.supported).toBe(false)
    expect(backend.apply(1n, 17).state).toBe('unsupported')
    expect(backend.ownVisibleWindows()).toEqual([])
  })
})
