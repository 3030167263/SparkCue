import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
const service = vi.hoisted(() => ({ preview: vi.fn(), generate: vi.fn(), cancel: vi.fn() }))
vi.mock('../src/main/services/questionGenerationStorage', () => ({ localQuestionGeneration: () => service }))
import { registerQuestionGenerationIpc } from '../src/main/services/questionGenerationIpc'
beforeEach(() => vi.clearAllMocks())
describe('question generation IPC boundary', () => {
  function handlers() {
    const map = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
    registerQuestionGenerationIpc({ handle: (channel, listener) => { map.set(channel, listener) } } as Pick<IpcMain, 'handle'>)
    const send = vi.fn(), event = { sender: { isDestroyed: () => false, send } } as unknown as IpcMainInvokeEvent
    return { map, send, event }
  }
  it('registers only scoped preview, generation and cancellation', async () => {
    const f = handlers(), input = { requestId: 'test' }
    service.preview.mockResolvedValueOnce('preview')
    expect(await f.map.get('questions:preview')!(f.event, input)).toBe('preview')
    expect(service.preview).toHaveBeenCalledWith(input); expect(service.generate).not.toHaveBeenCalled()
    expect([...f.map.keys()]).toEqual(['questions:preview', 'questions:generate', 'questions:cancel'])
  })
  it('sends progress to the caller, not destroyed windows', async () => {
    const f = handlers(), progress = { requestId: 'p' }
    service.generate.mockImplementation(async (_input, changed) => { changed(progress); return 'done' })
    expect(await f.map.get('questions:generate')!(f.event, {})).toBe('done')
    expect(f.send).toHaveBeenCalledWith('questions:progress', progress)
    vi.spyOn(f.event.sender, 'isDestroyed').mockReturnValue(true)
    await f.map.get('questions:generate')!(f.event, {}); expect(f.send).toHaveBeenCalledTimes(1)
  })
  it('rejects invalid cancellation identifiers before touching the service', () => {
    const f = handlers()
    for (const value of [null, {}, '', 'a'.repeat(129), 'path/other']) expect(() => f.map.get('questions:cancel')!(f.event, value)).toThrow('编号无效')
    expect(service.cancel).not.toHaveBeenCalled()
    f.map.get('questions:cancel')!(f.event, 'request-123'); expect(service.cancel).toHaveBeenCalledWith('request-123')
  })
})
vi.mock('../src/main/services/aiTasks', () => ({ runAiOperation: (_purpose: string, operation: () => Promise<unknown>) => operation() }))
