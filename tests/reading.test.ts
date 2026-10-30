import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_READING, emptyReadingSession, mergeReadingVersions, normalizeReadingSettings, normalizeReadingShortcut, readingKey, readingStep, type ReadingVersion } from '../src/shared/reading'
import { ReadingControl } from '../src/main/services/readingControl'

describe('continuous reading identity and preservation', () => {
  const version = (id: string, turnId: string, text = '第一段'): ReadingVersion => ({ id, turnId, text, question: '同一句问题', kind: 'answer', phase: 'generating' })
  it('appends while preserving selection, distinguishes identical questions, and retains cancelled text', () => {
    let state = mergeReadingVersions(emptyReadingSession(), 'session', [version('a', 'turn1')])
    state.anchors.a = { character: 2, inset: 3, offset: 100, follow: false }
    state = mergeReadingVersions(state, 'session', [version('a', 'turn1', '第一段\n第二段'), version('b', 'turn2')])
    expect(state.selectedId).toBe('a'); expect(state.anchors.a.offset).toBe(100); expect(state.versions).toHaveLength(2)
    state = mergeReadingVersions(state, 'session', [{ ...version('a', 'turn1', ''), phase: 'cancelled' }])
    expect(state.versions[0].text).toContain('第二段')
    expect(mergeReadingVersions(state, 'next-session', []).versions).toEqual([])
  })
  it('does not replace a read outline or old rewrite, but upgrades empty placeholders', () => {
    const outline = { ...version('outline', 'turn1'), kind: 'outline' as const }
    const state = mergeReadingVersions(emptyReadingSession('s'), 's', [outline])
    expect(mergeReadingVersions(state, 's', [version('final', 'turn1')]).selectedId).toBe('outline')
    const empty = mergeReadingVersions(emptyReadingSession('s'), 's', [{ ...outline, text: '' }])
    expect(mergeReadingVersions(empty, 's', [version('final', 'turn1')]).selectedId).toBe('final')
  })
  it('keeps two lines of overlap and validates controls and custom key recording', () => {
    expect(readingStep(500, 30, 50)).toBe(250); expect(readingStep(100, 30, 75)).toBe(40)
    expect(normalizeReadingSettings({})).toEqual(DEFAULT_READING)
    expect(normalizeReadingShortcut('commandorcontrol+alt+q')).toBe('Control+Alt+Q')
    expect(normalizeReadingSettings({ ...DEFAULT_READING, shortcuts: { next: 'Shift+Super+Down' } }).shortcuts.next).toBe('Shift+Super+Down')
    expect(() => normalizeReadingSettings({ ...DEFAULT_READING, duration: NaN })).toThrow()
    expect(() => normalizeReadingSettings({ ...DEFAULT_READING, shortcuts: { next: 'PageDown' } })).toThrow()
    expect(normalizeReadingSettings({ ...DEFAULT_READING, scope: 'panel', shortcuts: { next: 'PageDown' } }).shortcuts.next).toBe('PageDown')
    expect(() => normalizeReadingSettings({ ...DEFAULT_READING, shortcuts: { next: 'Alt+Down', previous: 'Alt+Down' } })).toThrow('同一个')
    expect(readingKey({ code: 'ArrowDown', ctrlKey: true, altKey: true, shiftKey: false, metaKey: false })).toBe('Control+Alt+Down')
    expect(() => normalizeReadingSettings({ ...DEFAULT_READING, shortcuts: { next: 'Control+Shift+Space' } })).toThrow('暂停生成')
    expect(() => normalizeReadingSettings({ ...DEFAULT_READING, scope: 'panel', shortcuts: { next: 'Control+Alt+Shift+M' } })).toThrow('面板切换')
  })
})

describe('reading shortcut lifecycle', () => {
  it('migrates old reading settings and rejects transparency or invalid color input', () => {
    const old = normalizeReadingSettings({ scope: 'panel', distance: 50, duration: 300, shortcuts: { next: 'PageDown' } })
    expect(old.backgroundColor).toBe('#f5f5f7')
    expect(old.shortcuts.next).toBe('PageDown')
    expect(old.shortcuts.rewrite).toBe('')
    expect(normalizeReadingSettings({ ...old, backgroundColor: '#112233', textColor: '#eeeeee' }).textColor).toBe('#eeeeee')
    for (const color of ['transparent', '#00000000', 'url(test)', '#xyzxyz']) expect(() => normalizeReadingSettings({ ...old, backgroundColor: color })).toThrow('颜色')
    expect(() => normalizeReadingSettings({ ...old, shortcuts: { rewrite: 'Alt+R', next: 'Alt+R' } })).toThrow('同一个')
  })
  function fixture() {
    const registered = new Map<string, () => void>(), save = vi.fn(async () => {}), emit = vi.fn(), dispatch = vi.fn()
    registered.set('Control+Alt+Shift+Q', () => {})
    const keys = { register: vi.fn((key: string, callback: () => void) => { if (registered.has(key)) return false; registered.set(key, callback); return true }), unregister: vi.fn((key: string) => registered.delete(key)), isRegistered: (key: string) => registered.has(key) }
    const controller = new ReadingControl(keys, save, emit, dispatch, () => ['Control+Alt+Shift+Q'])
    return { controller, registered, save, dispatch }
  }
  const settings = { ...DEFAULT_READING, shortcuts: { ...DEFAULT_READING.shortcuts, next: 'Control+Alt+Down' } }
  it('probes without retaining inactive keys, activates only when visible, and preserves privacy registration', async () => {
    const f = fixture(); await f.controller.configure(settings)
    expect(f.registered.size).toBe(1)
    f.controller.setActive(true); f.registered.get(settings.shortcuts.next)!(); expect(f.dispatch).toHaveBeenCalledWith('next')
    f.controller.suspend(true); expect(f.registered.size).toBe(1)
    f.controller.suspend(false); expect(f.registered.size).toBe(2)
    f.controller.setActive(false); expect(f.registered.size).toBe(1)
    f.controller.dispose(); expect(f.registered.has('Control+Alt+Shift+Q')).toBe(true)
  })
  it('rolls back on occupied keys and storage failure without overwriting valid configuration', async () => {
    const f = fixture(); await f.controller.configure(settings); f.controller.setActive(true)
    f.registered.set('Alt+F9', () => {})
    await expect(f.controller.configure({ ...settings, shortcuts: { ...settings.shortcuts, next: 'Alt+F9' } })).rejects.toThrow('无法注册')
    expect(f.controller.status().settings).toEqual(settings); expect(f.registered.has(settings.shortcuts.next)).toBe(true)
    f.save.mockRejectedValueOnce(new Error('磁盘只读'))
    await expect(f.controller.configure({ ...settings, duration: 450 })).rejects.toThrow('磁盘只读')
    expect(f.controller.status().settings.duration).toBe(300)
    await expect(f.controller.configure({ ...settings, shortcuts: { ...settings.shortcuts, next: 'Control+Alt+Shift+Q' } })).rejects.toThrow('窗口唤起')
  })
})
