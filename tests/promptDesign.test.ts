import { beforeEach, describe, expect, it, vi } from 'vitest'
import { promptDesignChunks, parsePromptAnalysis, parsePromptDesign } from '../src/shared/promptDesign'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { migratePromptConfiguration } from '../src/shared/promptConfiguration'
import type { PersistedState, PromptWorkspace } from '../src/shared/types'
const runtime = vi.hoisted(() => ({ state: undefined as PersistedState | undefined, workspace: undefined as PromptWorkspace | undefined, invoke: vi.fn(), configure: vi.fn() }))
vi.mock('../src/main/services/storage', () => ({ loadState: async () => structuredClone(runtime.state), getSecret: async () => 'local-fixture-key' }))
vi.mock('../src/main/services/promptStorage', () => ({ loadPromptWorkspace: async () => structuredClone(runtime.workspace), configurePromptSnapshot: (...args: unknown[]) => runtime.configure(...args) }))
vi.mock('../src/main/services/structuredModel', () => ({ requestStructuredModel: (...args: unknown[]) => runtime.invoke(...args) }))
vi.mock('../src/main/services/aiTasks', () => ({ runAiOperation: async (_purpose: string, job: () => Promise<unknown>) => job(), updateAiTaskProgress: vi.fn(), listAiTasks: async () => [] }))
import { startPromptDesign, applyPromptDesign, cancelPromptDesign, clearPromptDesign } from '../src/main/services/promptDesign'
const input = () => ({ requestId: crypto.randomUUID(), documentIds: ['cv', 'jd', 'mat'], role: 'AI 产品经理', preferences: '追问直说判断' })
describe('AI-authored prompt proposals', () => {
  beforeEach(async () => {
    await clearPromptDesign(); runtime.invoke.mockReset(); runtime.configure.mockReset()
    runtime.state = createDefaultState()
    runtime.state.documents = [
      { id: 'cv', type: 'resume', name: '简历', content: '我负责需求分析、用户访谈和验收。', createdAt: 1 },
      { id: 'jd', type: 'job-description', name: 'JD', content: '职责：AI 产品需求分析，跨团队协作。', createdAt: 1 },
      { id: 'mat', type: 'other', name: '他人案例', content: '这是他人的方案案例，不能当成本人经历。'.repeat(800), createdAt: 1 }
    ]
    runtime.workspace = migratePromptConfiguration(createPromptWorkspaceFromState(runtime.state)).workspace
  })
  it('covers every character and rejects empty documents', () => {
    const doc = runtime.state!.documents[2]
    expect(promptDesignChunks([doc]).map((item) => item.text).join('')).toBe(doc.content)
    expect(() => promptDesignChunks([{ ...doc, content: '' }])).toThrow('没有可读正文')
  })
  it('rejects invented evidence and malformed or short rules', () => {
    expect(() => parsePromptAnalysis('{"summary":"我已读取全部资料内容","quote":"伪造事实"}', '原文')).toThrow('原文锚点')
    expect(() => parsePromptDesign('{"summary":"一个测试概括说明","prompt":"太短","risks":[],"focus":[]}')).toThrow('过短')
    expect(() => parsePromptDesign('not json')).toThrow()
  })
  it('does not implicitly adopt; preserves all original modules when explicitly adopted', async () => {
    const selected = input(), before = structuredClone(runtime.workspace)
    const result = await startPromptDesign(selected)
    expect(result.phase).toBe('ready'); expect(result.completedChunks).toBe(result.totalChunks)
    expect(result.result!.coverage.map((doc) => doc.documentId)).toEqual(['cv', 'jd', 'mat'])
    expect(result.result!.localOnly).toBe(true); expect(runtime.invoke).not.toHaveBeenCalled(); expect(runtime.configure).not.toHaveBeenCalled()
    await applyPromptDesign(selected)
    const configured = runtime.configure.mock.calls[0][0]
    expect(configured.snapshot.modules.slice(0, -1)).toEqual(before!.configuration!.revisions[0].snapshot.modules)
    expect(configured.snapshot.modules.at(-1)).toMatchObject({ id: 'ai-interview-strategy', enabled: true, editable: true })
    expect(configured.snapshot.modules.at(-1).content).toContain('JD是岗位要求')
    expect(runtime.workspace).toEqual(before)
  })
  it('rejects stale adoption when sources or settings change', async () => {
    const selected = input(); await startPromptDesign(selected)
    runtime.state!.documents[0].content += '新增本人事实。'
    await expect(applyPromptDesign(selected)).rejects.toThrow('已过期')
    expect(runtime.configure).not.toHaveBeenCalled()
  })
  it('requires a resume and exactly one JD, and caps work before any request', async () => {
    expect((await startPromptDesign({ ...input(), documentIds: ['mat'] })).phase).toBe('failed')
    runtime.state!.documents[2].content = '长'.repeat(240_001)
    const tooLarge = await startPromptDesign(input())
    expect(tooLarge.phase).toBe('failed'); expect(tooLarge.message).toContain('40块')
    expect(runtime.invoke).not.toHaveBeenCalled()
  })
  it('does not silently fall back when real generation fails', async () => {
    runtime.state!.settings.modelBindings = { overrides: { 'prompt-design': { providerId: 'deepseek', modelId: 'fixture' } } }
    runtime.invoke.mockRejectedValue(new Error('network unavailable'))
    const result = await startPromptDesign(input())
    expect(result.phase).toBe('failed'); expect(result.result).toBeUndefined(); expect(runtime.configure).not.toHaveBeenCalled()
  })
  it('serializes duplicate IDs and cancellation leaves rules unchanged', async () => {
    runtime.state!.settings.modelBindings = { overrides: { 'prompt-design': { providerId: 'deepseek', modelId: 'fixture' } } }
    let signal: AbortSignal | undefined
    runtime.invoke.mockImplementation((_p, _key, _prompt, _purpose, _tokens, options) => { signal = options.signal; return new Promise((_resolve, reject) => signal!.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })) })
    const selected = input(), first = startPromptDesign(selected)
    expect(startPromptDesign(selected)).toBe(first)
    await vi.waitFor(() => expect(signal).toBeDefined())
    cancelPromptDesign(selected.requestId)
    expect((await first).phase).toBe('cancelled'); expect(runtime.configure).not.toHaveBeenCalled()
  })
})
