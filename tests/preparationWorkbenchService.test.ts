import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { PersistedState, ProviderProfile } from '../src/shared/types'
import { DEFAULT_PREPARATION_OPTIONS, type PreparationDraft } from '../src/shared/preparationWorkbench'
const runtime = vi.hoisted(() => ({ root: '', state: undefined as unknown as PersistedState }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.root } }))
vi.mock('../src/main/services/storage', () => ({ loadState: async () => structuredClone(runtime.state), getSecret: async () => 'fixture-key-not-real' }))
vi.mock('../src/main/services/aiTasks', () => ({ aiFetch: (...args: Parameters<typeof fetch>) => fetch(...args), observeAiTransport: (sent: (at: number) => void, operation: () => Promise<unknown>) => { sent(Date.now()); return operation() }, runAiOperation: async (_: unknown, operation: () => Promise<unknown>) => operation(), setAiTaskModel: () => {} }))
import { buildPreparationRequest, changePreparationQuestion, flushPreparationWorkbench, hydrateWorkbenchPreparation, loadPreparationWorkbench, preparationForInterview, preparationWorkbenchStatus, retryPreparationSearch, startPreparationWorkbench } from '../src/main/services/preparationWorkbench'
import { preparationRunContext } from '../src/shared/preparationWorkbench'
import { readFileSync } from 'node:fs'
const extraQuestionResponses = JSON.parse(readFileSync(new URL('./fixtures/preparation-0520-extra-questions.json', import.meta.url), 'utf8')) as Array<{ id: string; response: unknown }>
const draft: PreparationDraft = { id: 'test', company: '合成公司', role: '产品经理', round: '业务面', primaryResumeId: 'cv', jobDescriptionId: 'jd', materialIds: [] }
function modules(invalid = false): unknown[] { return [
  { module: 'company', items: [{ text: '岗位要求用户研究。', sourceIds: ['D2S1'] }] },
  { module: 'capabilities', items: [{ text: '需要用户研究能力。', sourceIds: [invalid ? 'missing' : 'D2S1'] }] },
  { module: 'round', items: [{ text: '业务面重点解释行动与验证。', sourceIds: [] }] },
  { module: 'gaps', items: [{ text: '未提供公司文化，建议手动补充。', sourceIds: [] }] },
  { module: 'directions', items: [{ text: '按本人访谈经历说明判断。', sourceIds: ['D1S1'] }] },
  { module: 'questions', questions: ['如何从用户访谈中发现值得解决的问题？', '业务要求与调研结论冲突时，你会如何取舍？', '上线后用哪些信号验证方案是否有效？'].map((question) => ({ question, text: '岗位要求用户研究。', intent: '判断验证方法', dimension: '用户研究', sourceIds: ['D2S1'], followUps: ['如何排除偏差？'] })) }
] }
function generated(rows = modules()): Response { return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: rows.map((row) => JSON.stringify(row)).join('\n') } }] })}\n\ndata: ${JSON.stringify({ choices: [{ finish_reason: 'stop', delta: {} }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } }) }
async function finished(id: string) { for (let n = 0; n < 100; n++) { const run = await preparationWorkbenchStatus(id); if (run && !['preparing', 'searching', 'generating', 'repairing'].includes(run.phase)) return run; await new Promise((resolve) => setTimeout(resolve, 10)) } throw new Error('Test preparation did not finish') }
beforeEach(async () => {
  runtime.root = await mkdtemp(path.join(tmpdir(), 'sparkcue-prepare-unit-'))
  runtime.state = { settings: { activeProviderId: 'custom' }, providers: [{ id: 'custom', name: '本地夹具', kind: 'openai-compatible', model: 'fixture', endpoint: 'http://127.0.0.1/chat/completions', enabled: true, temperature: 1.5, maxOutputTokens: 100 }], documents: [{ id: 'cv', type: 'resume', name: '合成简历', content: '参与访谈并整理产品需求。', createdAt: 1 }, { id: 'jd', type: 'job-description', name: '合成JD', content: '岗位需要用户研究能力。', createdAt: 1 }], sessions: [] } as unknown as PersistedState
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('/tools/search') ? new Response('{"results":[]}') : generated()))
})
afterEach(async () => { await flushPreparationWorkbench(); vi.unstubAllGlobals(); await rm(runtime.root, { recursive: true, force: true }) })
describe('independent preparation service', () => {
  it.each(extraQuestionResponses)('replays actual extra-question response $id and adopts only one valid question', async ({ response }) => {
    const initial = await finished((await startPreparationWorkbench({ draft, options: { ...DEFAULT_PREPARATION_OPTIONS, questionCount: 3 } })).id)
    const original = initial.modules.questions!.questions![0]
    vi.mocked(fetch).mockResolvedValue(generated([response]))
    const changed = await changePreparationQuestion({ runId: initial.id, questionId: 'Q1' })
    expect(changed.lastQuestionChange?.phase).toBe('complete')
    expect(changed.modules.questions?.questions).toHaveLength(3)
    expect(changed.modules.questions!.questions![0].question).not.toBe(original.question)
    expect(changed.modules.questions!.questions![0].sourceIds).toEqual(original.sourceIds)
    expect(changed.modules.questions!.questions![0].dimension).toBe(original.dimension)
    expect(changed.questionHistory).toContainEqual(original)
  })
  it('shares one repair allowance between long reading and the final modules', async () => {
    runtime.state.providers.push({ ...runtime.state.providers[0], id: 'deepseek', endpoint: 'https://api.deepseek.com/chat/completions' })
    runtime.state.documents[0].content = '访谈记录与需求核对过程。'.repeat(10000)
    let readingCalls = 0
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).includes('/tools/search')) return new Response('{"results":[]}')
      const prompt = JSON.parse(String(init?.body)).messages[0].content as string
      if (prompt.includes('你在分段阅读本场面试资料')) {
        readingCalls++
        const id = [...prompt.matchAll(/\[(D\d+S\d+)\]/gu)][0][1]
        return generated([{ module: 'reading', items: [{ text: '本批围绕访谈记录与需求核对，保留原文依据。', sourceIds: [readingCalls === 1 ? 'invented' : id] }] }])
      }
      return generated(modules(true))
    })
    const result = await finished((await startPreparationWorkbench({ draft, options: { ...DEFAULT_PREPARATION_OPTIONS, questionCount: 3 } })).id)
    expect(result.phase).toBe('partial'); expect(result.repairUsed).toBe(true)
    expect(result.reading!.completed).toBe(result.reading!.total)
    expect(result.calls).toBe(result.reading!.total + 2)
    expect(result.modules.capabilities?.phase).toBe('failed')
  })
  it('never relabels old analysis quotes with the URL from a new search', async () => {
    runtime.state.providers.push({ ...runtime.state.providers[0], id: 'deepseek', endpoint: 'https://api.deepseek.com/chat/completions' })
    let url = 'https://old.example/company'
    vi.mocked(fetch).mockImplementation(async (endpoint) => String(endpoint).includes('/tools/search') ? new Response(JSON.stringify({ results: [{ title: '合成公司公开岗位', url, content: '合成公司介绍与岗位要求。' }] })) : generated())
    const original = await finished((await startPreparationWorkbench({ draft, options: { ...DEFAULT_PREPARATION_OPTIONS, questionCount: 3 } })).id)
    url = 'https://new.example/company'
    const updated = await retryPreparationSearch(original.id)
    expect(updated.search.results[0].url).toBe(url)
    expect(updated.analysisSearch?.results[0].url).toBe('https://old.example/company')
    expect(preparationRunContext(updated)).toContain('https://old.example/company')
    expect(preparationRunContext(updated)).not.toContain(url)
    expect(updated.stale).toBe(true)
  })
  it('continues using the previous valid result when a same-input reprepare fails', async () => {
    runtime.state.providers.push({ ...runtime.state.providers[0], id: 'deepseek', endpoint: 'https://api.deepseek.com/chat/completions' })
    const result = await finished((await startPreparationWorkbench({ draft, options: { ...DEFAULT_PREPARATION_OPTIONS, questionCount: 3 } })).id)
    expect(result.phase).toBe('complete')
    vi.mocked(fetch).mockRejectedValueOnce(new Error('fixture network failure'))
    const failed = await finished((await startPreparationWorkbench({ draft, options: { ...DEFAULT_PREPARATION_OPTIONS, questionCount: 3 }, force: true })).id)
    expect(failed.phase).toBe('failed')
    const current = await preparationForInterview({ primaryResumeId: 'cv', jobDescriptionId: 'jd', materialIds: [] })
    expect(current).toMatchObject({ id: result.id, phase: 'complete', usingPrevious: true, stale: false })
    runtime.state.documents[0].content += '资料已经改变。'
    expect((await preparationForInterview({ primaryResumeId: 'cv', jobDescriptionId: 'jd', materialIds: [] }))?.stale).toBe(true)
  })
  it('does not inherit live limits or force high thinking', () => {
    const provider = { ...runtime.state.providers[0], id: 'deepseek', model: 'deepseek-v4-pro' } as ProviderProfile
    const body = buildPreparationRequest(provider, DEFAULT_PREPARATION_OPTIONS, 'test').body
    expect(body).toMatchObject({ stream: true, thinking: { type: 'enabled' }, reasoning_effort: 'low' })
    expect(body).not.toHaveProperty('max_tokens'); expect(body).not.toHaveProperty('temperature')
    expect(buildPreparationRequest(provider, { ...DEFAULT_PREPARATION_OPTIONS, effort: 'off' }, 'test').body).toMatchObject({ thinking: { type: 'disabled' }, temperature: 0.3 })
    const anthropic = { ...provider, kind: 'anthropic', model: 'claude-fixture', maxOutputTokens: 100 } as ProviderProfile
    expect(buildPreparationRequest(anthropic, DEFAULT_PREPARATION_OPTIONS, 'test').body.max_tokens).toBe(65536)
  })
  it('keeps successful model modules but does not count failed search as complete', async () => {
    const start = await startPreparationWorkbench({ draft, options: { ...DEFAULT_PREPARATION_OPTIONS, questionCount: 3 } })
    const result = await finished(start.id)
    expect(result.phase).toBe('partial'); expect(result.search.phase).toBe('failed'); expect(result.calls).toBe(1)
    expect(Object.values(result.modules).every((row) => row?.phase === 'ready')).toBe(true)
    expect(result.timing.firstModuleMs).toBeGreaterThanOrEqual(0)
    expect((await loadPreparationWorkbench()).runs[0].id).toBe(result.id)
    const live = await preparationForInterview({ primaryResumeId: 'cv', jobDescriptionId: 'jd', materialIds: [], round: '业务面' })
    expect(live?.id).toBe(result.id); expect(live).not.toHaveProperty('anchors'); expect(live).not.toHaveProperty('requests')
    expect(JSON.stringify(live).length).toBeLessThan(2000)
  })
  it('makes one search and one targeted repair, preserving valid modules', async () => {
    runtime.state.providers.push({ ...runtime.state.providers[0], id: 'deepseek', endpoint: 'https://api.deepseek.com/chat/completions' })
    let calls = 0
    vi.mocked(fetch).mockImplementation(async (url) => { if (String(url).includes('/tools/search')) return new Response('{"results":[]}'); calls++; return calls === 1 ? generated(modules(true)) : generated([modules()[1], { module: 'company', items: [{ text: '不能用这个额外模块覆盖已通过的结果。', sourceIds: ['missing'] }] }]) })
    const result = await finished((await startPreparationWorkbench({ draft, options: { ...DEFAULT_PREPARATION_OPTIONS, questionCount: 3 } })).id)
    expect(result.phase).toBe('complete'); expect(result.calls).toBe(2); expect(result.search.phase).toBe('empty')
    expect(result.modules.company?.items[0].text).toBe('岗位要求用户研究。')
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/tools/search'))).toHaveLength(1)
    const prompt = JSON.parse(String(vi.mocked(fetch).mock.calls.at(-1)![1]!.body)).messages[0].content
    expect(prompt).toContain('仅修复以下失败或缺失模块'); expect(prompt).toContain('capabilities')
    const again = await startPreparationWorkbench({ draft, options: { ...DEFAULT_PREPARATION_OPTIONS, questionCount: 3 } })
    expect(again.id).toBe(result.id); expect(calls).toBe(2)
    const answer = { question: '如何开展访谈？', role: draft.role, preparationRef: { id: result.id, documentIds: ['cv', 'jd'] }, candidateContext: { sourceDocumentIds: ['cv'], facts: [] } } as unknown as Parameters<typeof hydrateWorkbenchPreparation>[0]
    expect((await hydrateWorkbenchPreparation(answer, runtime.state)).resolvedPreparation?.content).toContain('本场准备')
    expect((await hydrateWorkbenchPreparation(answer, runtime.state)).candidateContext?.facts.some((fact) => fact.includes('本场准备原文'))).toBe(true)
    runtime.state.documents[0].content += '用户后来修改了资料。'
    expect((await hydrateWorkbenchPreparation(answer, runtime.state)).resolvedPreparation).toBeUndefined()
  })
  it('does not retry an HTTP authentication failure or switch model', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('invalid key', { status: 401 }))
    const result = await finished((await startPreparationWorkbench({ draft, options: { ...DEFAULT_PREPARATION_OPTIONS, questionCount: 3 } })).id)
    expect(result.phase).toBe('failed'); expect(result.calls).toBe(1); expect(result.message).toContain('未完整通过')
  })
  it('manually retries only invalid modules and ignores replacements for reused modules', async () => {
    runtime.state.providers.push({ ...runtime.state.providers[0], id: 'deepseek', endpoint: 'https://api.deepseek.com/chat/completions' })
    let requests = 0
    vi.mocked(fetch).mockImplementation(async (url) => { if (String(url).includes('/tools/search')) return new Response('{"results":[]}'); requests++; return generated(requests <= 2 ? modules(true) : [modules()[1], { module: 'company', items: [{ text: '不应覆盖复用模块。', sourceIds: ['D2S1'] }] }]) })
    const options = { ...DEFAULT_PREPARATION_OPTIONS, questionCount: 3 }
    const first = await finished((await startPreparationWorkbench({ draft, options })).id)
    expect(first.phase).toBe('partial'); expect(first.calls).toBe(2)
    const second = await finished((await startPreparationWorkbench({ draft, options, force: true })).id)
    expect(second.phase).toBe('complete'); expect(second.calls).toBe(1); expect(second.reusedModules).toHaveLength(5)
    expect(second.modules.company?.items[0].text).toBe(first.modules.company?.items[0].text)
    const prompt = JSON.parse(String(vi.mocked(fetch).mock.calls.at(-1)![1]!.body)).messages[0].content
    expect(prompt).toContain('本次增量分析只返回capabilities模块')
    expect((await preparationWorkbenchStatus(first.id))!.modules.capabilities!.phase).toBe('failed')
  })
  it('reads long sources in bounded batches and reports complete actual coverage', async () => {
    runtime.state.documents[0].content = '访谈记录与需求验证过程'.repeat(10000)
    runtime.state.providers.push({ ...runtime.state.providers[0], id: 'deepseek', endpoint: 'https://api.deepseek.com/chat/completions' })
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).includes('/tools/search')) return new Response('{"results":[]}')
      const prompt = JSON.parse(String(init?.body)).messages[0].content as string
      if (prompt.includes('你在分段阅读本场面试资料')) { const ids = [...prompt.matchAll(/\[(D\d+S\d+)\]/gu)].map((match) => match[1]); return generated([{ module: 'reading', items: [{ text: '本批原文涉及访谈过程与需求验证，保留原文编号。', sourceIds: [...new Set([ids[0], ...ids.filter((id) => id.startsWith('D2'))])].slice(0, 3) }] }]) }
      return generated()
    })
    const result = await finished((await startPreparationWorkbench({ draft, options: { ...DEFAULT_PREPARATION_OPTIONS, questionCount: 3 } })).id)
    expect(result.phase).toBe('complete'); expect(result.reading!.total).toBeGreaterThan(1); expect(result.reading!.completed).toBe(result.reading!.total)
    expect(result.calls).toBe(result.reading!.total + 1)
    expect(result.coverage.every((row) => row.sentCharacters === row.totalCharacters)).toBe(true)
  })
  it('retains original evidence and dimension even if the model returns different metadata', async () => {
    const result = await finished((await startPreparationWorkbench({ draft, options: { ...DEFAULT_PREPARATION_OPTIONS, questionCount: 3 } })).id)
    vi.mocked(fetch).mockResolvedValue(generated([{ module: 'questions', questions: [{ question: '换个角度谈谈访谈判断依据好吗？', text: '依据改变', intent: '判断', dimension: '错误维度', sourceIds: ['D2S1'], followUps: [] }] }]))
    const changed = await changePreparationQuestion({ runId: result.id, questionId: 'Q1' })
    expect(changed.modules.questions!.questions![0]).toMatchObject({ dimension: '用户研究', sourceIds: ['D2S1'], text: '岗位要求用户研究。' })
    expect(changed.questionHistory?.[0].question).toBe(result.modules.questions!.questions![0].question)
    const request = JSON.parse(String(vi.mocked(fetch).mock.calls.at(-1)![1]!.body))
    expect(request.messages[0].content).not.toContain('只返回六个独立JSON对象')
  })
  it('accepts a top-level questions array and keeps the original source metadata', async () => {
    const result = await finished((await startPreparationWorkbench({ draft, options: { ...DEFAULT_PREPARATION_OPTIONS, questionCount: 3 } })).id)
    vi.mocked(fetch).mockResolvedValue(generated([{ questions: [{ question: '如果调研对象意见矛盾，你会怎样设计后续核验？', intent: '判断核验方法', followUps: [] }] }]))
    const changed = await changePreparationQuestion({ runId: result.id, questionId: 'Q1' })
    expect(changed.modules.questions!.questions![0]).toMatchObject({ dimension: '用户研究', sourceIds: ['D2S1'] })
  })
  it('retains the original question when the model repeats it or invents a personal result', async () => {
    const result = await finished((await startPreparationWorkbench({ draft, options: { ...DEFAULT_PREPARATION_OPTIONS, questionCount: 3 } })).id)
    const original = result.modules.questions!.questions![0]
    vi.mocked(fetch).mockResolvedValueOnce(generated([{ module: 'questions', questions: [{ question: original.question, intent: '判断', followUps: [] }] }]))
    await expect(changePreparationQuestion({ runId: result.id, questionId: original.id })).rejects.toThrow('高度相似')
    vi.mocked(fetch).mockResolvedValueOnce(generated([{ module: 'questions', questions: [{ question: '你当时主导了项目并提升了50%，能解释具体原因吗？', intent: '判断', followUps: [] }] }]))
    await expect(changePreparationQuestion({ runId: result.id, questionId: original.id })).rejects.toThrow(/未确认/u)
    expect((await preparationWorkbenchStatus(result.id))!.modules.questions!.questions![0].question).toBe(original.question)
  })
})
