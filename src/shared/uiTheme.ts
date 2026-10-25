export type UiTheme = 'clear' | 'dark'

export const DEFAULT_UI_THEME: UiTheme = 'clear'

export const UI_THEMES: ReadonlyArray<{ id: UiTheme; name: string; description: string }> = [
  { id: 'clear', name: '清晰灰白', description: '灰白实色界面，清晰阅读，专注任务。' },
  { id: 'dark', name: '深灰专注', description: '深灰底与浅色正文，减少大面积亮光。' }
]

export function normalizeUiTheme(value: unknown): UiTheme {
  return value === 'clear' || value === 'dark' ? value : DEFAULT_UI_THEME
}
