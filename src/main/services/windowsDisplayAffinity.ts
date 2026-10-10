import { createRequire } from 'node:module'
import path from 'node:path'
import type { CaptureWindowStatus } from '../../shared/captureProtection'

export interface DisplayAffinityBackend {
  supported: boolean
  reason?: string
  isWindow(handle: bigint): boolean
  ownVisibleWindows(): bigint[]
  query(handle: bigint): { ok: boolean; affinity?: number; error?: number }
  apply(handle: bigint, affinity: number): Omit<CaptureWindowStatus, 'handle' | 'kind' | 'windowId' | 'requestedAffinity'>
}

export function handleFromBuffer(value: Buffer): bigint {
  if (value.length === 8) return value.readBigUInt64LE()
  if (value.length === 4) return BigInt(value.readUInt32LE())
  throw new Error('窗口句柄长度无效。')
}

/** All calls run in Electron's owning main process; never set another process's HWND. */
export function createDisplayAffinityBackend(): DisplayAffinityBackend {
  try {
    if (process.platform !== 'win32') throw new Error('此功能仅支持 Windows。')
    const koffi: typeof import('koffi') = createRequire(import.meta.url)('koffi')
    const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')
    const user32 = koffi.load(path.join(system, 'user32.dll'))
    const kernel32 = koffi.load(path.join(system, 'kernel32.dll'))
    const set = user32.func('int __stdcall SetWindowDisplayAffinity(void *hwnd, uint32_t affinity)')
    const get = user32.func('int __stdcall GetWindowDisplayAffinity(void *hwnd, _Out_ uint32_t *affinity)')
    const isWindow = user32.func('int __stdcall IsWindow(void *hwnd)')
    const visible = user32.func('int __stdcall IsWindowVisible(void *hwnd)')
    const root = user32.func('void * __stdcall GetAncestor(void *hwnd, uint32_t flags)')
    const pid = user32.func('uint32_t __stdcall GetWindowThreadProcessId(void *hwnd, _Out_ uint32_t *pid)')
    const lastError = kernel32.func('uint32_t __stdcall GetLastError()')
    const clearError = kernel32.func('void __stdcall SetLastError(uint32_t error)')
    koffi.proto('int __stdcall SparkCueEnumWindows(void *hwnd, intptr_t context)')
    const enumerate = user32.func('int __stdcall EnumWindows(SparkCueEnumWindows *callback, intptr_t context)')
    const owned = (handle: bigint): boolean => {
      if (!handle || !isWindow(handle)) return false
      const owner = [0]
      pid(handle, owner)
      return owner[0] === process.pid && root(handle, 2) === handle
    }
    const query: DisplayAffinityBackend['query'] = (handle) => {
      if (!handle || !isWindow(handle)) return { ok: false, error: 1400 }
      const output = [0]
      clearError(0)
      const ok = Boolean(get(handle, output))
      const error = ok ? undefined : Number(lastError())
      return { ok, ...(ok ? { affinity: output[0] } : { error }) }
    }
    return {
      supported: true,
      isWindow: (handle) => Boolean(handle && isWindow(handle)),
      ownVisibleWindows: () => {
        const windows: bigint[] = []
        clearError(0)
        const ok = enumerate((handle: bigint) => {
          if (visible(handle) && owned(handle)) windows.push(handle)
          return 1
        }, 0)
        if (!ok) throw new Error(`Windows 顶层窗口枚举失败（错误 ${Number(lastError())}）。`)
        return windows
      },
      query,
      apply: (handle, affinity) => {
        if (!owned(handle)) return { state: 'failed', setError: handle && isWindow(handle) ? 5 : 1400, message: '未设置：窗口无效、不是本进程顶层窗口或已关闭。' }
        clearError(0)
        const succeeded = Boolean(set(handle, affinity))
        // Read the thread's last error immediately, before any further native call.
        const setError = succeeded ? undefined : Number(lastError())
        const checked = query(handle)
        const verified = succeeded && checked.ok && checked.affinity === affinity
        return {
          state: verified ? 'verified' : succeeded ? 'unverified' : 'failed',
          ...(checked.ok ? { actualAffinity: checked.affinity } : { queryError: checked.error }),
          ...(setError !== undefined ? { setError } : {}),
          message: verified ? 'Windows 设置与读取校验一致。' : !succeeded ? `Windows 设置失败（错误 ${setError}），软件仍可正常使用。` : `已调用设置，但读取校验未通过${checked.error !== undefined ? `（错误 ${checked.error}）` : ''}；不宣称防捕捉已生效。`
        }
      }
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : '原生接口不可用。'
    return {
      supported: false, reason,
      isWindow: () => false, ownVisibleWindows: () => [],
      query: () => ({ ok: false }),
      apply: () => ({ state: 'unsupported', message: `防捕捉接口不可用，软件仍可正常使用：${reason}` })
    }
  }
}
