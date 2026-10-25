import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { normalizeUiTheme, UI_THEMES } from '../src/shared/uiTheme'

describe('UI theme preference', () => {
  it('defaults new installs and missing or invalid legacy preferences to clear', () => {
    expect(createDefaultState().settings.uiTheme).toBe('clear')
    for (const value of [undefined, null, '', 'system', 'ink', 1, {}]) expect(normalizeUiTheme(value)).toBe('clear')
  })

  it('preserves each explicitly selected theme', () => {
    expect(UI_THEMES.map((item) => item.id)).toEqual(['clear', 'dark'])
    for (const theme of UI_THEMES) expect(normalizeUiTheme(theme.id)).toBe(theme.id)
  })
})
