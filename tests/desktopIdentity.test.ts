import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: { getPath: () => 'C:/test', isPackaged: false }, dialog: {}, shell: {} }))
import { validateDesktopIdentity } from '../src/shared/desktopIdentity'
import { assertX64Executable, isChildPath } from '../src/main/services/desktopIdentity'
describe('desktop identity and genuine x64 copies', () => {
  it('accepts user names without silently adding architecture suffixes', () => {
    expect(validateDesktopIdentity({ executableName: '我的助手', displayName: '我的准备工具' })).toEqual({ executableName: '我的助手.exe', displayName: '我的准备工具' })
    expect(validateDesktopIdentity({ executableName: 'windows.software.exe', displayName: 'windows.software.exe' }).displayName).toBe('windows.software.exe')
  })
  it.each(['../outside.exe', 'C:\\Windows\\test.exe', 'CON.exe', 'nul.exe', 'LPT1.exe', 'bad?.exe', 'bad.'])('rejects invalid filenames %s', (executableName) => {
    expect(() => validateDesktopIdentity({ executableName, displayName: 'test' })).toThrow()
  })
  it('rejects fake x64 naming and validates the PE machine header', () => {
    const bytes = Buffer.alloc(128); bytes.write('MZ'); bytes.writeUInt32LE(64, 0x3c); bytes.write('PE\0\0', 64); bytes.writeUInt16LE(0x14c, 68)
    expect(() => assertX64Executable(bytes)).toThrow('64位')
    bytes.writeUInt16LE(0x8664, 68); expect(() => assertX64Executable(bytes)).not.toThrow()
    expect(() => assertX64Executable(Buffer.from('not an exe'))).toThrow()
  })
  it('detects recursive-copy targets without rejecting sibling folders', () => {
    expect(isChildPath('C:/apps/current', 'C:/apps/current/new-copy')).toBe(true)
    expect(isChildPath('C:/apps/current', 'C:/apps/current')).toBe(true)
    expect(isChildPath('C:/apps/current', 'C:/apps/current-other')).toBe(false)
  })
})
