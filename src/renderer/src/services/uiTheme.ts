import { DEFAULT_UI_THEME, normalizeUiTheme, type UiTheme } from '../../../shared/uiTheme'

const CACHE_KEY = 'sparkcue-ui-theme'

/** Cache only the visual preference for first paint. Saved settings win after hydration. */
export function cachedUiTheme(): UiTheme {
  try { return normalizeUiTheme(localStorage.getItem(CACHE_KEY)) } catch { return DEFAULT_UI_THEME }
}

export function applyUiTheme(theme: UiTheme, cache = false): void {
  document.documentElement.dataset.uiTheme = theme
  if (cache) {
    try { localStorage.setItem(CACHE_KEY, theme) } catch { /* The normal settings store remains authoritative. */ }
  }
}
