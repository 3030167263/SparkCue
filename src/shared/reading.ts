export const READING_ACTIONS = ['next', 'previous', 'latest', 'question', 'follow', 'previous-question', 'next-version', 'previous-version', 'restore', 'transcription', 'generation', 'rewrite', 'answer-now', 'model', 'detail', 'inference', 'stop'] as const
export type ReadingAction = typeof READING_ACTIONS[number]
export const READING_LABELS: Record<ReadingAction, string> = { next: '接着读', previous: '回看上文', latest: '跳到最新', question: '查看新追问', follow: '跟随生成', 'previous-question': '查看上一题', 'next-version': '查看下一版答案', 'previous-version': '查看上一版答案', restore: '返回完整面板', transcription: '暂停或恢复转写', generation: '暂停或恢复生成', rewrite: '按新设置重写', 'answer-now': '立即回答', model: '打开模型选择', detail: '切换回答详尽度', inference: '切换事实与推演', stop: '结束面试' }
export interface ReadingSettings {
  scope: 'global' | 'panel'
  distance: number
  duration: number
  shortcuts: Partial<Record<ReadingAction, string>>
  backgroundColor?: string
  textColor?: string
}
export const DEFAULT_READING: ReadingSettings = { scope: 'global', distance: 50, duration: 300, backgroundColor: '#f5f5f7', textColor: '#242830', shortcuts: Object.fromEntries(READING_ACTIONS.map(action => [action, ''])) }
const MODIFIERS = ['Control', 'Alt', 'Shift', 'Super']
export function normalizeReadingShortcut(value: string): string {
  if (!value) return ''
  const parts = value.split('+')
  const inputKey = parts.pop()!
  const namedKeys = ['PageDown', 'PageUp', 'Up', 'Down', 'Left', 'Right', 'Home', 'End', 'Space']
  const key = namedKeys.find((item) => item.toLowerCase() === inputKey.toLowerCase()) ?? inputKey.toUpperCase()
  const modifiers = parts.map((part) => ['ctrl', 'commandorcontrol'].includes(part.toLowerCase()) ? 'Control' : MODIFIERS.find((item) => item.toLowerCase() === part.toLowerCase()) ?? part)
  if (new Set(modifiers).size !== modifiers.length || modifiers.some((part) => !MODIFIERS.includes(part))
    || !/^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|PageDown|PageUp|Up|Down|Left|Right|Home|End|Space)$/u.test(key)) throw new Error('请录制有效按键，支持字母、数字、方向键、翻页键和功能键。')
  return [...MODIFIERS.filter((part) => modifiers.includes(part)), key].join('+')
}
export function normalizeReadingSettings(raw: unknown): ReadingSettings {
  const value = (raw ?? {}) as Partial<ReadingSettings>
  const scope = value.scope ?? DEFAULT_READING.scope
  const distance = value.distance ?? DEFAULT_READING.distance, duration = value.duration ?? DEFAULT_READING.duration
  if (!['global', 'panel'].includes(scope) || !Number.isFinite(distance) || distance < 25 || distance > 75 || !Number.isFinite(duration) || duration < 150 || duration > 600) throw new Error('续读距离应为 25%～75%，平滑时长应为 150～600 毫秒。')
  const shortcuts = { ...DEFAULT_READING.shortcuts }
  for (const action of READING_ACTIONS) {
    const rawKey = value.shortcuts?.[action] ?? ''
    if (typeof rawKey !== 'string') throw new Error('快捷键格式无效。')
    const key = normalizeReadingShortcut(rawKey)
    if (scope === 'global' && key && !key.split('+').some((part) => ['Control', 'Alt', 'Super'].includes(part)) && !/^F\d+$/.test(key)) throw new Error('全局快捷键请加入 Ctrl、Alt 或 Win，或使用功能键，避免拦截正常输入。')
    if (key && Object.values(shortcuts).includes(key)) throw new Error('两个阅读操作不能使用同一个快捷键。')
    const parts = key.split('+')
    if (parts.includes('Control') && parts.includes('Shift') && ['M', 'Space'].includes(parts.at(-1) ?? '')) throw new Error('此快捷键已用于面板切换或暂停生成，请换一个。')
    shortcuts[action] = key
  }
  const backgroundColor = value.backgroundColor ?? DEFAULT_READING.backgroundColor!, textColor = value.textColor ?? DEFAULT_READING.textColor!
  if (![backgroundColor, textColor].every(color => /^#[0-9a-f]{6}$/iu.test(color))) throw new Error('颜色请使用六位色值，例如 #242830。背景必须不透明。')
  return { scope, distance, duration, shortcuts, backgroundColor, textColor }
}
export function readingKey(event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>): string {
  const map: Record<string, string> = { ArrowDown: 'Down', ArrowUp: 'Up', ArrowLeft: 'Left', ArrowRight: 'Right' }
  const key = map[event.code] ?? event.code.replace(/^Key|^Digit/, '')
  if (!key || ['ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight'].includes(key)) return ''
  try { return normalizeReadingShortcut([event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Super', key].filter(Boolean).join('+')) } catch { return '' }
}
export interface ReadingStatus { settings: ReadingSettings; active: boolean; registered: ReadingAction[]; error: string }
export interface ReadingVersion { id: string; turnId: string; question: string; text: string; needsInput?: string[]; kind: 'outline' | 'answer'; phase: 'generating' | 'complete' | 'error' | 'cancelled'; error?: string }
export interface ReadingAnchor { offset: number; character: number; inset: number; follow: boolean }
export interface ReadingSession { sessionId: string; versions: ReadingVersion[]; selectedId: string; selectedVersions: Record<string, string>; anchors: Record<string, ReadingAnchor> }
export function emptyReadingSession(sessionId = ''): ReadingSession { return { sessionId, versions: [], selectedId: '', selectedVersions: {}, anchors: {} } }
/** Versions and turns are keyed by identity, never by question wording. */
export function mergeReadingVersions(previous: ReadingSession, sessionId: string, incoming: ReadingVersion[]): ReadingSession {
  const state = previous.sessionId === sessionId ? previous : emptyReadingSession(sessionId)
  const versions = state.versions.map((version) => ({ ...version }))
  for (const next of incoming) {
    const index = versions.findIndex((version) => version.id === next.id)
    if (index < 0) versions.push(next)
    else versions[index] = { ...next, text: next.text || versions[index].text }
  }
  let selectedId = state.selectedId
  const selected = versions.find((version) => version.id === selectedId)
  // A placeholder has not yet been read; upgrade it to the available answer.
  if (!selected || (!selected.text && !selected.needsInput?.length)) selectedId = [...versions].reverse().find((version) => !selected || version.turnId === selected.turnId)?.id ?? ''
  const selectedVersions = { ...state.selectedVersions }
  const chosen = versions.find((version) => version.id === selectedId)
  if (chosen) selectedVersions[chosen.turnId] = chosen.id
  return { ...state, versions, selectedId, selectedVersions }
}
export function readingStep(height: number, lineHeight: number, distance: number): number {
  return Math.max(0, Math.min(height * distance / 100, height - 2 * lineHeight))
}
