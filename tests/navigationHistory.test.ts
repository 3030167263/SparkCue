import { describe, it, expect } from 'vitest'
import { NavigationHistory } from '../src/renderer/src/services/navigationHistory'

describe('renderer navigation history', () => {
  it('returns through root, nested page and project without losing context', () => {
    const history = new NavigationHistory()
    history.push({ destination: 'projects', section: 'tasks', fields: { projectId: 'p1' } })
    history.push({ destination: 'settings', section: 'ai', fields: { promptSection: 'context' } })
    history.move(-1)
    expect(history.getSnapshot()).toMatchObject({ destination: 'projects', section: 'tasks', fields: { projectId: 'p1' } })
    history.move(1)
    expect(history.getSnapshot().fields.promptSection).toBe('context')
    history.push({ destination: 'projects' })
    expect(history.getSnapshot().fields.projectId).toBe('p1')
  })
  it('deduplicates, truncates forward branch and limits to 100 entries', () => {
    const history = new NavigationHistory()
    history.push({ destination: 'documents', section: 'ocr' })
    history.push({ destination: 'documents', section: 'ocr' })
    history.move(-1)
    expect(history.getSnapshot().destination).toBe('live')
    history.push({ destination: 'settings' })
    expect(history.canForward).toBe(false)
    for (let i = 0; i < 110; i++) history.push({ destination: 'projects', fields: { projectId: String(i) } })
    let count = 1
    while (history.canBack) { history.move(-1); count++ }
    expect(count).toBe(100)
  })
})
