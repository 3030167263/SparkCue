import { createRequire } from 'node:module'
import path from 'node:path'

export interface ToolWindowResult { verified: boolean; toolWindow?: boolean; error?: string }
export interface ToolWindowBackend { apply(handle: bigint, enabled: boolean): ToolWindowResult }

/** Only touches extended window styles of our own top-level HWNDs. */
export function createToolWindowBackend(): ToolWindowBackend {
  try {
    if (process.platform !== 'win32') throw new Error('工具窗口样式仅支持 Windows。')
    const koffi: typeof import('koffi') = createRequire(import.meta.url)('koffi')
    const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')
    const user = koffi.load(path.join(system, 'user32.dll')), kernel = koffi.load(path.join(system, 'kernel32.dll'))
    const get = user.func('intptr_t __stdcall GetWindowLongPtrW(void *hwnd, int index)')
    const set = user.func('intptr_t __stdcall SetWindowLongPtrW(void *hwnd, int index, intptr_t value)')
    const valid = user.func('int __stdcall IsWindow(void *hwnd)')
    const owner = user.func('uint32_t __stdcall GetWindowThreadProcessId(void *hwnd, _Out_ uint32_t *pid)')
    const ancestor = user.func('void * __stdcall GetAncestor(void *hwnd, uint32_t flags)')
    const frame = user.func('int __stdcall SetWindowPos(void *hwnd, void *after, int x, int y, int cx, int cy, uint32_t flags)')
    const lastError = kernel.func('uint32_t __stdcall GetLastError()'), clearError = kernel.func('void __stdcall SetLastError(uint32_t error)')
    const originals = new Map<bigint, number>()
    const mask = 0x00040080 // WS_EX_APPWINDOW | WS_EX_TOOLWINDOW; preserve all other styles.
    return { apply(handle, enabled) {
      try {
        const pid = [0]
        if (!handle || !valid(handle)) throw new Error('窗口句柄已失效。')
        owner(handle, pid)
        if (pid[0] !== process.pid || ancestor(handle, 2) !== handle) throw new Error('拒绝修改非本进程顶层窗口。')
        clearError(0)
        const before = Number(get(handle, -20)) >>> 0
        if (!before && lastError()) throw new Error(`读取窗口样式失败（${lastError()}）。`)
        if (enabled && !originals.has(handle)) originals.set(handle, before & mask)
        const target = enabled ? (before & ~mask) | 0x80 : (before & ~mask) | (originals.get(handle) ?? (before & mask))
        if ((target >>> 0) !== before) {
          clearError(0)
          const previous = set(handle, -20, BigInt(target >>> 0))
          const error = Number(lastError())
          if (!previous && error) throw new Error(`设置窗口样式失败（${error}）。`)
          if (!frame(handle, null, 0, 0, 0, 0, 0x37)) throw new Error(`刷新窗口边框失败（${lastError()}）。`)
        }
        const actual = Number(get(handle, -20)) >>> 0
        return { verified: (actual & mask) === (target & mask), toolWindow: Boolean(actual & 0x80), ...((actual & mask) !== (target & mask) ? { error: '窗口样式读取校验不一致。' } : {}) }
      } catch (error) { return { verified: false, error: error instanceof Error ? error.message : '窗口样式设置失败。' } }
    } }
  } catch (error) { return { apply: () => ({ verified: false, error: error instanceof Error ? error.message : '原生窗口样式不可用。' }) } }
}
