export interface WindowPrivacySettings {
  hideTaskbar: boolean
  hideAltTab: boolean
  closeToBackground: boolean
  shortcut: string
}

export const DEFAULT_WINDOW_PRIVACY: Readonly<WindowPrivacySettings> = {
  hideTaskbar: true, hideAltTab: true, closeToBackground: true, shortcut: 'Control+Alt+Shift+Q'
}

export interface WindowPrivacyStatus {
  settings: WindowPrivacySettings
  shortcutRegistered: boolean
  activeShortcut?: string
  recoveryMode: boolean
  visible: boolean
  message: string
  windows: Array<{ id: number; taskbarHidden: boolean; toolWindow?: boolean; styleVerified: boolean; error?: string }>
}

export function normalizeWindowPrivacy(raw: unknown): WindowPrivacySettings {
  if (raw === undefined) return { ...DEFAULT_WINDOW_PRIVACY }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('窗口隐私配置格式无效。')
  const value = raw as Partial<WindowPrivacySettings>
  for (const key of ['hideTaskbar', 'hideAltTab', 'closeToBackground'] as const) if (value[key] !== undefined && typeof value[key] !== 'boolean') throw new Error('窗口隐私开关必须为布尔值。')
  const shortcut = value.shortcut ?? DEFAULT_WINDOW_PRIVACY.shortcut
  if (typeof shortcut !== 'string' || shortcut.length > 100 || !/^(?:(?:Control|Ctrl|CommandOrControl|Alt|Shift|Super)\+){1,4}(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4]))$/iu.test(shortcut)) throw new Error('快捷键格式无效，例如 Control+Alt+Shift+Q。')
  const parts = shortcut.toLowerCase().split('+')
  if (new Set(parts.slice(0, -1).map((part) => part === 'ctrl' ? 'control' : part)).size !== parts.length - 1) throw new Error('快捷键不能重复使用同一个修饰键。')
  return { hideTaskbar: value.hideTaskbar ?? DEFAULT_WINDOW_PRIVACY.hideTaskbar, hideAltTab: value.hideAltTab ?? DEFAULT_WINDOW_PRIVACY.hideAltTab, closeToBackground: value.closeToBackground ?? DEFAULT_WINDOW_PRIVACY.closeToBackground, shortcut }
}
