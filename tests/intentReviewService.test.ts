import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import type { InterviewSession } from '../src/shared/types'
vi.mock('../src/main/services/storage', () => ({ loadState: vi.fn(), getSecret: vi.fn() }))
vi.mock('../src/main/services/aiTasks', () => ({ runAiOperation: (_purpose: string, operation: () => Promise<unknown>) => operation() }))
vi.mock('../src/main/services/structuredModel', () => ({ prepareStructuredModelRequest: vi.fn(() => ({ trace: { purpose: 'test', messages: [], providerRequest: {}, preparedAt: 1 } })), requestStructuredModel: vi.fn() }))
import { loadState, getSecret } from '../src/main/services/storage'
import { requestStructuredModel } from '../src/main/services/structuredModel'
import { cancelIntentReview, generateIntentReview } from '../src/main/services/intentReview'

function fixture() {
  const state = createDefaultState()
  state.settings.modelBindings = { preparation: { providerId: 'deepseek', modelId: 'fixture-selected' } }
  state.providers.find((item) => item.id === 'deepseek')!.enabled = true
  const session: InterviewSession = { id: 'review-s', title: '面试', targetRole: '产品', documentIds: [], startedAt: 1, endedAt: 3, answers: [], transcripts: [{ id: 'q', speaker: 'interviewer', kind: 'final', text: '你个人那部分呢', timestamp: 2 }] }
  state.sessions = [session]; return state
}
describe('bounded optional intent review service', () => {
  beforeEach(() => { vi.mocked(loadState).mockResolvedValue(fixture()); vi.mocked(getSecret).mockResolvedValue('fixture-key'); vi.mocked(requestStructuredModel).mockResolvedValue('{"items":[]}') })
  afterEach(() => vi.clearAllMocks())
  it('uses the selected preparation model, one call only, with editable-source review trace', async () => {
    const review = await generateIntentReview('review-s')
    expect(review.items).toEqual([]); expect(review.localOnly).toBe(false); expect(review.trace).toBeDefined()
    expect(requestStructuredModel).toHaveBeenCalledTimes(1)
    expect(vi.mocked(requestStructuredModel).mock.calls[0][0].model).toBe('fixture-selected')
    expect(vi.mocked(requestStructuredModel).mock.calls[0][2]).toContain('candidate实际转写')
  })
  it('does not silently retry invalid results and permits a later explicit retry', async () => {
    vi.mocked(requestStructuredModel).mockResolvedValueOnce('{"items":[{"segmentId":"missing"}]}')
    await expect(generateIntentReview('review-s')).rejects.toThrow('原文')
    expect(requestStructuredModel).toHaveBeenCalledTimes(1)
    await expect(generateIntentReview('review-s')).resolves.toHaveProperty('items', [])
    expect(requestStructuredModel).toHaveBeenCalledTimes(2)
  })
  it('rejects oversized input without silent truncation or model calls', async () => {
    const state = fixture(); state.sessions[0].transcripts[0].text = '字'.repeat(61000)
    vi.mocked(loadState).mockResolvedValue(state)
    await expect(generateIntentReview('review-s')).rejects.toThrow('60000')
    expect(requestStructuredModel).not.toHaveBeenCalled()
  })
  it('rejects duplicate work, cancellation and late results after the original was deleted', async () => {
    let finish!: (text: string) => void
    vi.mocked(requestStructuredModel).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const work = generateIntentReview('review-s')
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    await expect(generateIntentReview('review-s')).rejects.toThrow('正在进行')
    cancelIntentReview('review-s'); finish('{"items":[]}')
    await expect(work).rejects.toThrow('取消')
    vi.mocked(loadState).mockResolvedValueOnce(fixture()).mockResolvedValueOnce(createDefaultState())
    await expect(generateIntentReview('review-s')).rejects.toThrow('删除')
  })
})
