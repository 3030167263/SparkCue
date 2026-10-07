import { describe, expect, it, vi } from 'vitest'
import type { AppApi } from '../src/shared/types'
import type { QuestionGenerationInput, QuestionGenerationProgress, QuestionGenerationResult } from '../src/shared/questionGeneration'
import { QuestionGenerationTask, type QuestionGenerationUiState } from '../src/renderer/src/services/questionGenerationTask'

const input: QuestionGenerationInput = { requestId: 'req-ui', projectId: 'p', snapshotId: 's', method: 'model', selection: { kind: 'directed', primaryDirection: '需求分析', confirmedCardIds: [], questionCount: 3, answerLength: 'standard', usePreviousWeakQuestions: true } }
const result = { fromCache: false, metadata: { trace: { status: 'generated' } } } as QuestionGenerationResult
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
function setup() {
  let scope = 'scope-a'
  let listener: ((progress: QuestionGenerationProgress) => void) | undefined
  const unsubscribe = vi.fn()
  const api: AppApi['questions'] = {
    generate: vi.fn().mockResolvedValue(result), preview: vi.fn().mockResolvedValue({ status: 'preview' }), cancel: vi.fn().mockResolvedValue(undefined),
    onProgress: vi.fn((callback) => { listener = callback; return unsubscribe })
  }
  const states: QuestionGenerationUiState[] = []
  const persist = vi.fn().mockResolvedValue(undefined)
  const task = new QuestionGenerationTask({ api, persist, scope: () => scope, changed: (state) => states.push(state) })
  return { task, api, states, persist, unsubscribe, changeScope() { scope = 'scope-b' }, progress(value: QuestionGenerationProgress) { listener?.(value) } }
}

describe('shared question generation renderer lifecycle', () => {
  it('saves first, previews without generate, and releases listener', async () => {
    const t = setup(); await t.task.run(input, true)
    expect(t.persist).toHaveBeenCalledOnce(); expect(t.api.preview).toHaveBeenCalledWith(input); expect(t.api.generate).not.toHaveBeenCalled()
    expect(t.states.at(-1)?.trace?.status).toBe('preview'); expect(t.unsubscribe).toHaveBeenCalledOnce()
  })
  it('cancelling while persistence waits never starts IPC', async () => {
    const t = setup(), saving = deferred<void>(); t.persist.mockReturnValueOnce(saving.promise)
    const running = t.task.run(input); t.task.cancel(); saving.resolve(); expect(await running).toBeUndefined()
    expect(t.api.generate).not.toHaveBeenCalled(); expect(t.api.cancel).not.toHaveBeenCalled(); expect(t.states.at(-1)?.busy).toBe(false)
  })
  it('refuses duplicate clicks while waiting and ignores unrelated progress', async () => {
    const t = setup(), pending = deferred<QuestionGenerationResult>(); vi.mocked(t.api.generate).mockReturnValueOnce(pending.promise)
    const running = t.task.run(input); await Promise.resolve(); await t.task.run(input)
    expect(t.api.generate).toHaveBeenCalledOnce()
    const count = t.states.length
    t.progress({ requestId: 'other', projectId: 'p', completed: 2, total: 4, message: 'unrelated' }); expect(t.states.length).toBe(count)
    t.progress({ requestId: input.requestId, projectId: 'p', completed: 2, total: 4, message: '核验' }); expect(t.states.at(-1)?.message).toBe('核验')
    pending.resolve(result); expect(await running).toBe(result)
  })
  it('cancelled requests cannot adopt late results or late errors and can retry', async () => {
    const t = setup(), pending = deferred<QuestionGenerationResult>(); vi.mocked(t.api.generate).mockReturnValueOnce(pending.promise)
    const running = t.task.run(input); await Promise.resolve(); t.task.cancel(); const count = t.states.length
    pending.reject(new Error('late-secret-free-error')); expect(await running).toBeUndefined(); expect(t.states.length).toBe(count)
    expect(t.api.cancel).toHaveBeenCalledWith(input.requestId); expect(await t.task.run({ ...input, requestId: 'retry' })).toBe(result)
  })
  it('scope changes before persistence or after generation never yield an old plan', async () => {
    const t = setup(), pending = deferred<QuestionGenerationResult>(); vi.mocked(t.api.generate).mockReturnValueOnce(pending.promise)
    const running = t.task.run(input); await Promise.resolve(); t.changeScope(); pending.resolve(result)
    expect(await running).toBeUndefined(); expect(t.states.at(-1)?.busy).toBe(false)
    const second = setup(), saving = deferred<void>(); second.persist.mockReturnValueOnce(saving.promise)
    const before = second.task.run(input); second.changeScope(); saving.resolve(); await before; expect(second.api.generate).not.toHaveBeenCalled()
  })
  it('failure is explicit and never invokes local fallback; persistence failure never calls model', async () => {
    const t = setup(); vi.mocked(t.api.generate).mockRejectedValueOnce(new Error("Error invoking remote method 'questions:generate': Error: 缺少密钥"))
    await t.task.run(input); expect(t.states.at(-1)?.error).toBe('缺少密钥'); expect(t.api.generate).toHaveBeenCalledTimes(1)
    const second = setup(); second.persist.mockRejectedValueOnce(new Error('保存失败')); await second.task.run(input)
    expect(second.api.generate).not.toHaveBeenCalled(); expect(second.states.at(-1)?.error).toBe('保存失败')
  })
  it('disposal unsubscribes and performs no further UI updates', async () => {
    const t = setup(), pending = deferred<QuestionGenerationResult>(); vi.mocked(t.api.generate).mockReturnValueOnce(pending.promise)
    const running = t.task.run(input); await Promise.resolve(); t.task.cancel(false); const count = t.states.length
    pending.resolve(result); await running; expect(t.states.length).toBe(count); expect(t.unsubscribe).toHaveBeenCalled()
  })
})
