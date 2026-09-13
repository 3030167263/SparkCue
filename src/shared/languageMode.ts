import type { LanguageMode } from './types'

export function cloudAsrLanguage(mode: LanguageMode): 'zh' | 'en' | undefined {
  return mode === 'auto' ? undefined : mode
}

export function realtimeLanguages(mode: LanguageMode): string[] {
  if (mode === 'zh') return ['zh-cn']
  if (mode === 'en') return ['en']
  return ['zh-cn', 'en']
}
