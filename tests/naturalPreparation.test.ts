import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { GenerateAnswerRequest, PersistedState, PromptWorkspace } from '../src/shared/types'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { installNaturalAnswerScheme, NATURAL_SCHEME_ID, NATURAL_VERSION_ID } from '../src/shared/prompts/naturalAnswerPrompts'
import { parseNaturalPreparation, preparationSignature } from '../src/shared/naturalPreparation'
import { DEFAULT_ROLE_PREPARATION_INSTRUCTIONS, mockRoleBrief } from '../src/shared/rolePreparation'

const runtime = vi.hoisted(() => ({ directory: '', state: undefined as PersistedState | undefined, workspace: undefined as PromptWorkspace | undefined }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.directory } }))
vi.mock('../src/main/services/storage', () => ({ loadState: async () => runtime.state, getSecret: async () => 'local-fixture-only-secret' }))
vi.mock('../src/main/services/promptStorage', () => ({ loadPromptWorkspace: async () => runtime.workspace }))
import { cancelNaturalPreparation, hydrateNaturalPreparation, naturalPreparationStatus, startNaturalPreparation } from '../src/main/services/naturalPreparation'
import { preparePromptExecution } from '../src/main/services/promptRuntime'

const quote = '负责产品需求拆解与验证，并整理用户反馈。'
let fetchCount = 0
let body: Record<string, unknown> | undefined
beforeEach(async () => {
  runtime.directory = await mkdtemp(path.join(tmpdir(), 'sparkcue-preparation-test-'))
  runtime.state = createDefaultState()
  runtime.state.documents = [
    { id: 'cv', name: '简历', type: 'resume', content: quote, createdAt: 1 },
    { id: 'jd', name: '岗位', type: 'job-description', content: '产品经理负责用户调研和跨团队协作。', createdAt: 1 }
  ]
  const preparationProvider = { ...runtime.state.providers[0], id: 'deepseek', kind: 'openai-compatible' as const, endpoint: 'https://local.invalid/v1/chat/completions', enabled: true, model: 'deepseek-flash', temperature: .25, maxOutputTokens: 900 }
  // Replace the disabled built-in fixture profile, preserving unique IDs.
  runtime.state.providers = [...runtime.state.providers.filter((provider) => provider.id !== 'deepseek'), preparationProvider]
  runtime.workspace = installNaturalAnswerScheme(createPromptWorkspaceFromState(runtime.state, 1), { providerId: 'deepseek', model: 'deepseek-flash', temperature: .25, maxOutputTokens: 900 })
  fetchCount = 0; body = undefined
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => {
    fetchCount += 1; body = JSON.parse(String(options?.body))
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ facts: [{ documentId: 'cv', quote }], directions: ['围绕用户反馈说明验证方法。'], roleBrief: mockRoleBrief() }) } }] }), { status: 200 })
  })
})
afterEach(async () => {
  vi.restoreAllMocks()
  const resolved = path.resolve(runtime.directory)
  if (resolved.startsWith(path.resolve(tmpdir()) + path.sep) && path.basename(resolved).startsWith('sparkcue-preparation-test-')) await rm(resolved, { recursive: true, force: true })
})
const input = (id: string) => ({ requestId: id, schemeId: NATURAL_SCHEME_ID, versionId: NATURAL_VERSION_ID, documentIds: ['cv', 'jd'], role: '产品经理' })
const request = (ref?: { id: string; documentIds: string[] }): GenerateAnswerRequest => ({ requestId: 'live', providerId: 'deepseek', question: '请说个人贡献', role: '产品经理', stage: 'final', groundingLevel: 1, answerLength: 'standard', transcriptContext: '', evidence: [], language: 'zh', framework: 'direct', customInstructions: '', promptScheme: { schemeId: NATURAL_SCHEME_ID, versionId: NATURAL_VERSION_ID }, preparationRef: ref })

describe('independent background preparation and validated cache', () => {
  it('carries sourced role analysis into the formal request and invalidates it when material or instructions change', async () => {
    const jdQuote = runtime.state!.documents[1].content
    runtime.state!.documents.push({ id: 'company', name: '公司介绍', type: 'other', content: '公司重视用户体验和跨团队的可靠交付。', createdAt: 1 })
    const roleBrief = { ...mockRoleBrief(), matches: [{ text: '可以用需求验证经历回应用户调研要求。', sources: [{ documentId: 'cv', quote }, { documentId: 'jd', quote: jdQuote }] }] }
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ facts: [{ documentId: 'cv', quote }], directions: [], roleBrief }) } }] }), { status: 200 }))
    const selection = { ...input('role-context'), documentIds: ['cv', 'jd', 'company'] }
    const ready = await startNaturalPreparation(selection)
    expect(ready.phase).toBe('ready')
    expect(ready.plan!.coverage).toHaveLength(3)
    expect(JSON.stringify(ready.plan!.providerRequest.body)).toContain('公司重视用户体验')
    expect(JSON.stringify(ready.plan!.providerRequest.body)).toContain('当前明确问题 > 实际对话 > JD > 公司背景')
    const live = request({ id: ready.plan!.id, documentIds: selection.documentIds })
    const hydrated = await hydrateNaturalPreparation(live, runtime.state!, runtime.workspace!)
    expect(hydrated.resolvedPreparation?.content).toContain('经历匹配 · 待核实分析')
    expect(preparePromptExecution(runtime.workspace!, runtime.state!, hydrated).trace.modules.find((item) => item.id === 'runtime-preparation')?.content).toContain('需求验证经历')
    runtime.state!.settings.rolePreparation = { enabled: true, instructions: DEFAULT_ROLE_PREPARATION_INSTRUCTIONS + '\n优先说明未知。' }
    expect((await hydrateNaturalPreparation(live, runtime.state!, runtime.workspace!)).resolvedPreparation).toBeUndefined()
    runtime.state!.settings.rolePreparation = undefined
    runtime.state!.documents[2].content += '新的公司业务。'
    expect((await hydrateNaturalPreparation(live, runtime.state!, runtime.workspace!)).resolvedPreparation).toBeUndefined()
  })
  it('honors disabled role preparation without adding undisclosed rules', async () => {
    runtime.state!.settings.rolePreparation = { enabled: false, instructions: '关闭后不得发送这段规则' }
    const ready = await startNaturalPreparation(input('role-disabled'))
    expect(ready.phase).toBe('ready')
    expect(ready.plan!.roleBrief).toBeUndefined()
    expect(JSON.stringify(body)).not.toContain('关闭后不得发送这段规则')
    expect(JSON.stringify(body)).not.toContain('talentProfile')
  })
  it('rejects malformed role research without a fabricated fallback or extra repair calls', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ facts: [], directions: [], roleBrief: { company: [] } }) } }] }), { status: 200 }))
    const failed = await startNaturalPreparation(input('missing-role-profile'))
    expect(failed.phase).toBe('failed')
    expect(failed.plan).toBeUndefined()
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1)
    expect(naturalPreparationStatus('missing-role-profile').failure?.code).toBe('invalid-source')
  })
  it('keeps cache reuse explicit and bypasses it for manual preparation retry', async () => {
    const first = await startNaturalPreparation(input('force-first'))
    const cached = await startNaturalPreparation(input('force-cache'))
    expect(cached.cacheHit).toBe(true)
    expect(cached.plan!.id).toBe(first.plan!.id)
    expect(fetchCount).toBe(1)
    const forced = await startNaturalPreparation({ ...input('force-manual'), force: true })
    expect(forced.phase).toBe('ready')
    expect(forced.plan!.id).not.toBe(first.plan!.id)
    expect(fetchCount).toBe(2)
  })
  it('uses Pro thinking only for preparation, persists a redacted real request and keeps Flash live', async () => {
    const ready = await startNaturalPreparation(input('ready'))
    expect(ready.phase).toBe('ready')
    expect(body?.model).toBe('deepseek-v4-pro')
    expect(body?.thinking).toEqual({ type: 'enabled' })
    expect(body?.max_tokens).toBe(65536)
    expect(JSON.stringify(ready.plan)).not.toContain('local-fixture-only-secret')
    const hydrated = await hydrateNaturalPreparation(request({ id: ready.plan!.id, documentIds: ['cv', 'jd'] }), runtime.state!, runtime.workspace!)
    const prepared = preparePromptExecution(runtime.workspace!, runtime.state!, hydrated)
    expect(prepared.provider.model).toBe('deepseek-flash')
    expect(prepared.body.thinking).toEqual({ type: 'disabled' })
    expect(prepared.trace.preparationVersionId).toBe(ready.plan!.id)
    expect(prepared.trace.modules.find((item) => item.id === 'runtime-preparation')?.content).toContain('非个人事实')
  })
  it('reuses cache across tasks and style-only changes but invalidates changed content, endpoint and rules', async () => {
    const first = await startNaturalPreparation(input('cache-one'))
    runtime.workspace!.versions.find((version) => version.id === NATURAL_VERSION_ID)!.snapshot.naturalAnswer!.styleMode = 'personal'
    expect((await startNaturalPreparation(input('cache-two'))).plan!.id).toBe(first.plan!.id)
    expect(fetchCount).toBe(1)
    runtime.state!.documents[0].content += '\n另外负责方案复盘。'
    expect((await startNaturalPreparation(input('cache-three'))).cacheHit).toBe(false)
    runtime.state!.providers.find((provider) => provider.id === 'deepseek')!.endpoint = 'https://another.invalid/chat/completions'
    await startNaturalPreparation(input('cache-four'))
    runtime.workspace!.versions.find((version) => version.id === NATURAL_VERSION_ID)!.snapshot.modules[0].content += '关注本轮重点。'
    await startNaturalPreparation(input('cache-five'))
    expect(fetchCount).toBe(4)
    expect((await hydrateNaturalPreparation(request({ id: first.plan!.id, documentIds: ['cv', 'jd'] }), runtime.state!, runtime.workspace!)).resolvedPreparation).toBeUndefined()
  })
  it('does not accept renderer-generated preparation or invalid source anchors', async () => {
    expect((await hydrateNaturalPreparation({ ...request(), resolvedPreparation: { id: 'fake', content: '虚假经历' } }, runtime.state!, runtime.workspace!)).resolvedPreparation).toBeUndefined()
    expect(() => parseNaturalPreparation(JSON.stringify({ facts: [{ documentId: 'jd', quote: runtime.state!.documents[1].content }], directions: [] }), runtime.state!.documents)).toThrow()
    expect(() => parseNaturalPreparation(JSON.stringify({ facts: [{ documentId: 'cv', quote: '虚构了项目与五十人团队' }], directions: [] }), runtime.state!.documents)).toThrow()
  })
  it('remains nonblocking when a preparation fails and does not change facts', async () => {
    const before = JSON.stringify(runtime.state!.documents)
    vi.mocked(fetch).mockResolvedValueOnce(new Response('local-fixture-only-secret', { status: 429 }))
    const result = await startNaturalPreparation(input('failure'))
    expect(result.phase).toBe('failed')
    expect(result.message).not.toContain('local-fixture-only-secret')
    expect(preparePromptExecution(runtime.workspace!, runtime.state!, request()).provider.model).toBe('deepseek-flash')
    expect(JSON.stringify(runtime.state!.documents)).toBe(before)
  })
  it('requests JSON mode, retries malformed JSON only once, and still validates original facts', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: '{"facts":[' } }] }), { status: 200 }))
    const result = await startNaturalPreparation(input('malformed-once'))
    expect(result.phase).toBe('ready')
    expect(body?.response_format).toEqual({ type: 'json_object' })
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(body)).toContain('上次返回未通过 JSON')
  })
  it('exposes actionable failure after the bounded format retry and accepts a subsequent manual retry', async () => {
    const bad = () => new Response(JSON.stringify({ choices: [{ message: { content: '{"facts":[' } }] }), { status: 200 })
    vi.mocked(fetch).mockResolvedValueOnce(bad()).mockResolvedValueOnce(bad())
    const failed = await startNaturalPreparation(input('retryable-failure'))
    expect(failed.phase).toBe('failed')
    expect(failed.failure?.code).toBe('invalid-json')
    expect(failed.message).toContain('JSON')
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2)
    const recovered = await startNaturalPreparation({ ...input('retryable-failure'), force: true })
    expect(recovered.phase).toBe('ready')
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3)
  })
  it('does not retry fabricated evidence or a truncated output as a generic format problem', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ facts: [{ documentId: 'cv', quote: '没有提供的事实不应被写入资料' }], directions: [] }) } }] }), { status: 200 }))
    expect((await startNaturalPreparation(input('bad-source'))).failure?.code).toBe('invalid-source')
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1)
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '{"facts":[' } }] }), { status: 200 }))
    expect((await startNaturalPreparation(input('truncated'))).failure?.code).toBe('output-limit')
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2)
  })
  it('returns the failed field and redacts its quote without calling AI to repair it', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ facts: [{ documentId: 'cv', quote: '不在资料内 local-fixture-only-secret' }], directions: [] }) } }] }), { status: 200 }))
    const result = await startNaturalPreparation(input('source-details'))
    expect(result.failure?.issue).toMatchObject({ field: '第1条事实引用', reason: 'quote-mismatch', documentName: runtime.state!.documents[0].name })
    expect(JSON.stringify(result)).not.toContain('local-fixture-only-secret')
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1)
  })
  it.each([[401, 'authentication'], [402, 'quota'], [429, 'rate-limit'], [404, 'model-unavailable']] as const)('diagnoses HTTP %s without automatic retry', async (status, code) => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response('fixture service error', { status }))
    const result = await startNaturalPreparation(input(`http-${status}`))
    expect(result.failure).toMatchObject({ code, httpStatus: status })
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1)
  })
  it('retains the last valid preparation when a retry is truncated, even if its JSON is parseable', async () => {
    const first = await startNaturalPreparation(input('valid-before-truncation'))
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: JSON.stringify({ facts: [], directions: ['incomplete'] }) } }] }), { status: 200 }))
    const failed = await startNaturalPreparation({ ...input('truncated-retry'), force: true })
    expect(failed.failure?.code).toBe('output-limit')
    expect(failed.plan).toBeUndefined()
    const hydrated = await hydrateNaturalPreparation(request({ id: first.plan!.id, documentIds: ['cv', 'jd'] }), runtime.state!, runtime.workspace!)
    expect(hydrated.resolvedPreparation?.id).toBe(first.plan!.id)
    const cached = await startNaturalPreparation(input('still-valid-cache'))
    expect(cached.cacheHit).toBe(true)
    expect(cached.plan!.id).toBe(first.plan!.id)
    expect(runtime.state!.documents).toHaveLength(2)
  })
  it('cancels independently without publishing an incomplete result', async () => {
    vi.mocked(fetch).mockImplementationOnce(async (_url, options) => await new Promise<Response>((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })))
    const task = startNaturalPreparation(input('cancel-preparation'))
    for (let attempt = 0; attempt < 100 && naturalPreparationStatus('cancel-preparation').phase !== 'generating'; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 2))
    cancelNaturalPreparation('cancel-preparation')
    const result = await task
    expect(result.phase).toBe('cancelled')
    expect(result.plan).toBeUndefined()
  })
  it('fails safely on invalid binding and keeps style out of preparation signature', async () => {
    const result = await startNaturalPreparation({ ...input('bad-binding'), documentIds: ['cv'] })
    expect(result.phase).toBe('failed')
    expect(fetchCount).toBe(0)
    const snapshot = runtime.workspace!.versions.find((version) => version.id === NATURAL_VERSION_ID)!.snapshot
    const signature = preparationSignature(snapshot)
    snapshot.naturalAnswer!.styleMode = 'personal'
    expect(preparationSignature(snapshot)).toBe(signature)
  })
  it('honors editable preparation rules and never includes them in live messages', async () => {
    const snapshot = runtime.workspace!.versions.find((version) => version.id === NATURAL_VERSION_ID)!.snapshot
    const module = snapshot.modules.find((item) => item.id === 'preparation-rules')!
    module.content += '\n额外要求：聚焦岗位面试。'
    await startNaturalPreparation(input('custom-preparation'))
    expect(JSON.stringify(body)).toContain('额外要求：聚焦岗位面试')
    const live = preparePromptExecution(runtime.workspace!, runtime.state!, request())
    expect(JSON.stringify(live.trace.messages)).not.toContain('额外要求：聚焦岗位面试')
    expect(live.trace.modules.find((item) => item.id === 'preparation-rules')?.included).toBe(false)
    module.enabled = false
    const result = await startNaturalPreparation(input('disabled-preparation'))
    expect(result.phase).toBe('failed')
    expect(fetchCount).toBe(1)
  })
})
