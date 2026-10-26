export interface DesktopIdentityOptions { executableName: string; displayName: string; iconPath?: string }
export interface DesktopIdentityStatus { currentExecutable: string; currentName: string; options: DesktopIdentityOptions; canCreate: boolean; busy: boolean; message: string; createdExecutable?: string }
export const DEFAULT_DESKTOP_IDENTITY: DesktopIdentityOptions = { executableName: 'windows.software.exe', displayName: 'windows.software.exe' }
export function validateDesktopIdentity(raw: DesktopIdentityOptions): DesktopIdentityOptions {
  if (!raw || typeof raw.executableName !== 'string' || typeof raw.displayName !== 'string') throw new Error('请填写EXE文件名和进程显示名称。')
  const stem = raw.executableName.trim().replace(/\.exe$/iu, '')
  if (!stem || stem.length > 70 || /[<>:"/\\|?*\x00-\x1f]/u.test(stem) || /[. ]$/u.test(stem) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(stem)) throw new Error('EXE文件名不能包含路径、Windows保留名称或非法字符。')
  const displayName = raw.displayName.trim()
  if (!displayName || displayName.length > 100 || /[\x00-\x1f]/u.test(displayName)) throw new Error('进程显示名称应为1至100字，不能包含控制字符。')
  if (raw.iconPath && (typeof raw.iconPath !== 'string' || !/\.ico$/iu.test(raw.iconPath))) throw new Error('自定义图标必须是ICO文件。')
  return { executableName: `${stem}.exe`, displayName, ...(raw.iconPath ? { iconPath: raw.iconPath } : {}) }
}
