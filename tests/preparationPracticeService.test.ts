import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { PersistedState } from '../src/shared/types'
import { DEFAULT_PREPARATION_OPTIONS, type PreparationRun, type PreparationWorkspace } from '../src/shared/preparationWorkbench'
const runtime = vi.hoisted(() => ({ root: '', state: undefined as unknown as PersistedState, listeners: new Map<string, (chunk: any) => void>(), grade: '', answerRequests: [] as any[], sourceRejected: false }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.root } }))
vi.mock('../src/main/services/storage', () => ({ loadState: async () => structuredClone(runtime.state), getSecret: async () => 'fixture-key' }))
vi.mock('../src/main/services/aiTasks', () => ({ aiFetch: (...args: Parameters<typeof fetch>) => fetch(...args), observeAiTransport: (sent: (at: number) => void, operation: () => Promise<unknown>) => { sent(Date.now()); return operation() }, runAiOperation: async (_: unknown, operation: () => Promise<unknown>) => operation(), setAiTaskModel: () => {}, markAiTaskFailure: () => {} }))
vi.mock('../src/main/services/structuredModel', () => ({ requestStructuredModel: async () => runtime.grade }))
vi.mock('../src/main/services/llm', () => ({
  observeAnswerChunks: (id: string, cb: (chunk: any) => void) => { runtime.listeners.set(id, cb); return () => runtime.listeners.delete(id) },
  previewPrompt: async () => ({ speechProtocol: 3 }),
  cancelAnswer: () => {},
  generatePromptTest: async (_window: unknown, input: any) => {
    runtime.answerRequests.push(input.request)
    const emit = runtime.listeners.get(input.request.requestId)!
    emit({ requestId: input.request.requestId, text: '我会先核对需求。', done: false })
    emit({ requestId: input.request.requestId, text: '', done: true, ...(runtime.sourceRejected ? { speechSupport: { sourceCheck: { used: [], rejected: [{ text: '我主导了未确认项目', reason: '来源不足' }], missingSlots: [] } } } : {}) })
  }
}))
import { flushPreparationWorkbench, loadPreparationWorkbench, preparationInputSignature, replacePreparationWorkbench } from '../src/main/services/preparationWorkbench'
import { retryPreparationPractice, startPreparationPractice } from '../src/main/services/preparationPractice'

const question = { id: 'Q1', question: '请说说你怎样整理访谈结果？', text: '岗位要求用户研究。', intent: '了解方法', dimension: '用户研究', sourceIds: ['D2S1'], followUps: [] }
const draft = { id: 'draft', company: '合成公司', role: '产品经理', round: '业务面', primaryResumeId: 'cv', jobDescriptionId: 'jd', materialIds: [] }
const answer = '我先整理访谈记录，再和团队确认优先级。'
function evaluation(quote = '我先整理访谈记录') { return JSON.stringify({ dimensions: [
  { id: 'relevance', score: 24, reason: '回答了整理方式。', evidenceQuote: quote }, { id: 'action', score: 20, reason: '描述了行动。', evidenceQuote: quote },
  { id: 'evidence', score: 15, reason: '有访谈材料。', evidenceQuote: quote }, { id: 'expression', score: 12, reason: '顺序清楚。', evidenceQuote: quote }
], strengths: [{ point: '说明了步骤。', evidenceQuote: quote }], improvements: [{ point: '可补充核对方法。', evidenceQuote: '' }], approach: ['先说方法，再说明依据。'] }) }
function workspace(): PreparationWorkspace {
  const model = { providerId: 'custom', modelId: 'fixture' }
  const run = { id: 'prepare-test', draft, signature: preparationInputSignature(draft, runtime.state.documents, DEFAULT_PREPARATION_OPTIONS, model, 'http://127.0.0.1/chat/completions'), createdAt: 1, updatedAt: 1, phase: 'complete', message: '完成', model, options: DEFAULT_PREPARATION_OPTIONS, search: { phase: 'empty', results: [], query: '', message: '' }, anchors: [{ id: 'D2S1', documentId: 'jd', documentName: 'JD', quote: '岗位要求用户研究。', start: 0, end: 9, type: 'job-description' }], coverage: [], modules: { questions: { id: 'questions', phase: 'ready', items: [question], questions: [question], updatedAt: 1 } }, calls: 0, requests: [], timing: {}, errors: [] } as unknown as PreparationRun
  return { schemaVersion: 1, drafts: [draft], options: DEFAULT_PREPARATION_OPTIONS, runs: [run] }
}
const window = { isDestroyed: () => false, webContents: { send: vi.fn() } } as any
function input() { return { runId: 'prepare-test', questionId: 'Q1', questionText: question.question, answer, request: { requestId: 'ignored', question: question.question, role: draft.role, preparationRef: { id: 'prepare-test', documentIds: ['cv', 'jd'] }, evidence: [] } as any } }
beforeEach(async () => {
  runtime.root = await mkdtemp(path.join(tmpdir(), 'sparkcue-05120-practice-'))
  runtime.state = { settings: { activeProviderId: 'custom', modelBindings: { answer: { providerId: 'custom', modelId: 'answer' }, overrides: { 'preparation-grade': { providerId: 'custom', modelId: 'grade' } } } }, providers: [{ id: 'custom', name: '夹具', kind: 'openai-compatible', model: 'answer', endpoint: 'http://127.0.0.1/chat/completions', enabled: true, maxOutputTokens: 3000, temperature: 0.2 }], documents: [{ id: 'cv', type: 'resume', content: '参与访谈。' }, { id: 'jd', type: 'job-description', content: '岗位要求用户研究。' }], sessions: [] } as unknown as PersistedState
  runtime.grade = evaluation(); runtime.answerRequests = []; runtime.listeners.clear(); runtime.sourceRejected = false
  await replacePreparationWorkbench(workspace())
})
afterEach(async () => { await flushPreparationWorkbench(true); await rm(runtime.root, { recursive: true, force: true }) })
describe('逐题试答服务', () => {
  it('未通过来源的参考回答不报完成，并保留评分、有效正文与失败原因', async () => {
    runtime.sourceRejected = true
    await startPreparationPractice(window, input())
    await flushPreparationWorkbench()
    expect((await loadPreparationWorkbench()).practiceAttempts![0]).toMatchObject({ grade: { phase: 'complete' }, reference: { phase: 'failed', text: '我会先核对需求。', rejectedClaims: ['来源不足 我主导了未确认项目'] } })
  })
  it('重试前重新验证本场资料，资料变化不覆盖原结果', async () => {
    runtime.grade = evaluation('不存在的原句')
    const attempt = await startPreparationPractice(window, input())
    await flushPreparationWorkbench()
    runtime.state.documents[0].content = '新版本简历。'
    await expect(retryPreparationPractice(window, { attemptId: attempt.id, part: 'grade' })).rejects.toThrow('资料或规则已变化')
    expect((await loadPreparationWorkbench()).practiceAttempts![0].grade.phase).toBe('failed')
  })
  it('评分与参考回答分别落盘，并只把本人输入传作本次自述', async () => {
    const attempt = await startPreparationPractice(window, input())
    await flushPreparationWorkbench()
    const saved = (await loadPreparationWorkbench()).practiceAttempts![0]
    expect(saved.id).toBe(attempt.id)
    expect(saved.grade).toMatchObject({ phase: 'complete', result: { score: 71 } })
    expect(saved.reference).toMatchObject({ phase: 'complete', text: '我会先核对需求。' })
    expect(saved.gradeModel.modelId).toBe('grade'); expect(saved.answerModel.modelId).toBe('answer')
    expect(runtime.answerRequests[0].actualDialogue.turns).toMatchObject([{ speaker: 'candidate', text: answer }])
    expect(runtime.state.sessions).toHaveLength(0)
  })
  it('评分失败不覆盖已完成参考回答；只重试评分不再次生成回答', async () => {
    runtime.grade = evaluation('不存在的原句')
    const attempt = await startPreparationPractice(window, input())
    await flushPreparationWorkbench()
    expect((await loadPreparationWorkbench()).practiceAttempts![0]).toMatchObject({ grade: { phase: 'failed' }, reference: { phase: 'complete' } })
    runtime.grade = evaluation()
    await retryPreparationPractice(window, { attemptId: attempt.id, part: 'grade' })
    await flushPreparationWorkbench()
    expect((await loadPreparationWorkbench()).practiceAttempts![0]).toMatchObject({ grade: { phase: 'complete' }, reference: { text: '我会先核对需求。' } })
    expect(runtime.answerRequests).toHaveLength(1)
  })
  it('直接查看参考回答不调用评分，也不伪造用户作答', async () => {
    await startPreparationPractice(window, { ...input(), answer: '', direct: true })
    await flushPreparationWorkbench()
    expect((await loadPreparationWorkbench()).practiceAttempts![0]).toMatchObject({ answer: '', grade: { phase: 'cancelled' }, reference: { phase: 'complete' } })
    expect(runtime.answerRequests[0].actualDialogue).toBeUndefined()
  })
})
