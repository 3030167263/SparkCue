import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { useAppStore } from '../src/renderer/src/store/appStore'
import type { InterviewProject, PracticeSession } from '../src/shared/types'

const plan = { id: 'session-new', projectId: 'p', status: 'planned' } as PracticeSession
const project = { id: 'p', links: { practiceSessionIds: ['older'], preparationTaskIds: [] }, updatedAt: 1 } as unknown as InterviewProject
beforeEach(() => useAppStore.setState({ ...structuredClone(createDefaultState()), projects: [structuredClone(project)] }))
afterEach(() => vi.unstubAllGlobals())
describe('new directed plan persistence', () => {
  it('failed first save removes the unsaved recoverable plan and its link', async () => {
    vi.stubGlobal('window', { interviewApi: { state: { save: vi.fn().mockRejectedValue(new Error('disk failure')) } } })
    await expect(useAppStore.getState().savePracticeSession(plan)).rejects.toThrow('disk failure')
    expect(useAppStore.getState().practiceSessions).toEqual([])
    expect(useAppStore.getState().projects[0].links.practiceSessionIds).toEqual(['older'])
    expect(useAppStore.getState().storageError).toBe('disk failure')
  })
  it('successful first save retains the plan and does not duplicate project links', async () => {
    vi.stubGlobal('window', { interviewApi: { state: { save: vi.fn().mockResolvedValue(undefined) } } })
    await useAppStore.getState().savePracticeSession(plan); await useAppStore.getState().savePracticeSession(plan)
    expect(useAppStore.getState().practiceSessions).toEqual([plan])
    expect(useAppStore.getState().projects[0].links.practiceSessionIds).toEqual(['older', 'session-new'])
  })
  it('failed insertion does not roll back unrelated concurrent edits', async () => {
    let reject!: (error: Error) => void
    vi.stubGlobal('window', { interviewApi: { state: { save: () => new Promise<void>((_yes, no) => { reject = no }) } } })
    const work = useAppStore.getState().savePracticeSession(plan)
    const other = { ...plan, id: 'other' }
    useAppStore.setState((state) => ({ practiceSessions: [...state.practiceSessions, other], projects: state.projects.map((item) => ({ ...item, targetRole: '并发更新', links: { ...item.links, practiceSessionIds: [...item.links.practiceSessionIds, other.id] } })) }))
    reject(new Error('disk failure')); await expect(work).rejects.toThrow()
    expect(useAppStore.getState().practiceSessions).toEqual([other]); expect(useAppStore.getState().projects[0].targetRole).toBe('并发更新')
    expect(useAppStore.getState().projects[0].links.practiceSessionIds).toEqual(['older', 'other'])
  })
})
