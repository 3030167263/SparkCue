import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { useAppStore } from '../src/renderer/src/store/appStore'
import type { InterviewProject, PracticeSession, PreparationTask, SimulationSession } from '../src/shared/types'

const plan = { id: 'session-new', projectId: 'p', status: 'planned' } as PracticeSession
const project = { id: 'p', links: { practiceSessionIds: ['older'], simulationSessionIds: [], preparationTaskIds: [] }, updatedAt: 1 } as unknown as InterviewProject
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

describe('simulation review persistence', () => {
  const original = { id: 'simulation', projectId: 'p', state: 'COMPLETED', questionRuns: [{ answerTurns: [{ actualAnswer: '真实主答与追答' }] }] } as unknown as SimulationSession
  const reviewed = { ...original, review: { id: 'derived-review' } } as unknown as SimulationSession
  const newTask = { id: 'quality-task', projectId: 'p' } as PreparationTask
  it('rolls back an unsaved derived review while retaining submitted answers', async () => {
    useAppStore.setState({ simulationSessions: [original] })
    vi.stubGlobal('window', { interviewApi: { state: { save: vi.fn().mockRejectedValue(new Error('disk failure')) } } })
    await expect(useAppStore.getState().saveSimulationSession(reviewed, [newTask])).rejects.toThrow('disk failure')
    expect(useAppStore.getState().simulationSessions[0]).toBe(original)
    expect(useAppStore.getState().simulationSessions[0].questionRuns[0].answerTurns[0].actualAnswer).toBe('真实主答与追答')
    expect(useAppStore.getState().preparationTasks).toEqual([])
  })
  it('does not roll back unrelated sessions, project edits or concurrently edited tasks', async () => {
    useAppStore.setState({ simulationSessions: [original] })
    let reject!: (error: Error) => void
    vi.stubGlobal('window', { interviewApi: { state: { save: () => new Promise<void>((_yes, no) => { reject = no }) } } })
    const work = useAppStore.getState().saveSimulationSession(reviewed, [newTask])
    const other = { ...original, id: 'other-simulation' }
    const concurrentTasks = [newTask, { id: 'other-task', projectId: 'p' } as PreparationTask]
    useAppStore.setState((state) => ({ simulationSessions: [...state.simulationSessions, other], preparationTasks: concurrentTasks,
      projects: state.projects.map((item) => ({ ...item, targetRole: '并发编辑' })) }))
    reject(new Error('disk failure')); await expect(work).rejects.toThrow()
    expect(useAppStore.getState().simulationSessions).toEqual([original, other])
    expect(useAppStore.getState().projects[0].targetRole).toBe('并发编辑')
    expect(useAppStore.getState().preparationTasks).toBe(concurrentTasks)
  })
})

describe('quality review persistence', () => {
  const original = { ...plan, status: 'completed', reviews: [{ questionId: 'q' }], responses: [{ actualAnswer: '必须保留的真实回答' }] } as unknown as PracticeSession
  const updated = { ...original, reviews: [{ questionId: 'q', qualityApplied: true }] } as unknown as PracticeSession
  const newTask = { id: 'quality-task', projectId: 'p' } as PreparationTask
  it('rolls back a failed attempt save without tasks, allowing exactly one explicit retry', async () => {
    useAppStore.setState({ practiceSessions: [original] })
    const attempted = { ...original, reviews: [{ questionId: 'q', evaluationFailures: [{ message: '模型请求失败', createdAt: 1 }] }] } as PracticeSession
    const save = vi.fn().mockRejectedValueOnce(new Error('disk failure')).mockResolvedValue(undefined)
    vi.stubGlobal('window', { interviewApi: { state: { save } } })
    await expect(useAppStore.getState().savePracticeSession(attempted)).rejects.toThrow('disk failure')
    expect(useAppStore.getState().practiceSessions[0]).toBe(original)
    await useAppStore.getState().savePracticeSession(attempted)
    expect(useAppStore.getState().practiceSessions[0].reviews[0].evaluationFailures).toHaveLength(1)
    expect(save).toHaveBeenCalledTimes(2)
  })
  it('failed attempt rollback retains unrelated concurrent records and tasks', async () => {
    useAppStore.setState({ practiceSessions: [original] })
    const attempted = { ...original, reviews: [{ questionId: 'q', evaluationFailures: [{ message: '模型请求失败', createdAt: 1 }] }] } as PracticeSession
    let reject!: (error: Error) => void
    vi.stubGlobal('window', { interviewApi: { state: { save: () => new Promise<void>((_yes, no) => { reject = no }) } } })
    const work = useAppStore.getState().savePracticeSession(attempted)
    const other = { ...original, id: 'other-practice' }
    useAppStore.setState((state) => ({ practiceSessions: [...state.practiceSessions, other], preparationTasks: [newTask] }))
    reject(new Error('disk failure')); await expect(work).rejects.toThrow()
    expect(useAppStore.getState().practiceSessions).toEqual([original, other])
    expect(useAppStore.getState().preparationTasks).toEqual([newTask])
  })
  it('rolls back unsaved grade and tasks without losing actual answers', async () => {
    useAppStore.setState({ practiceSessions: [original] })
    vi.stubGlobal('window', { interviewApi: { state: { save: vi.fn().mockRejectedValue(new Error('disk failure')) } } })
    await expect(useAppStore.getState().savePracticeSession(updated, [newTask])).rejects.toThrow('disk failure')
    expect(useAppStore.getState().practiceSessions[0]).toBe(original)
    expect(useAppStore.getState().practiceSessions[0].responses[0].actualAnswer).toBe('必须保留的真实回答')
    expect(useAppStore.getState().preparationTasks).toEqual([])
    expect(useAppStore.getState().projects[0].links.preparationTaskIds).toEqual([])
  })
  it('does not overwrite tasks changed concurrently while saving the review', async () => {
    useAppStore.setState({ practiceSessions: [original] })
    let reject!: (error: Error) => void
    vi.stubGlobal('window', { interviewApi: { state: { save: () => new Promise<void>((_yes, no) => { reject = no }) } } })
    const work = useAppStore.getState().savePracticeSession(updated, [newTask])
    const concurrent = [newTask, { id: 'other-task', projectId: 'p' } as PreparationTask]
    useAppStore.setState({ preparationTasks: concurrent })
    reject(new Error('disk failure')); await expect(work).rejects.toThrow()
    expect(useAppStore.getState().practiceSessions[0]).toBe(original)
    expect(useAppStore.getState().preparationTasks).toBe(concurrent)
  })
})
