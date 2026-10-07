import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createDefaultState } from '../src/shared/defaults'
import { createInterviewProject } from '../src/shared/interviewProjects'
import { parseDocumentStructure } from '../src/shared/documentStructure'
import { fingerprintContent } from '../src/shared/documentIdentity'
import { confirmCapabilityCard, extractLocalCapabilityCards } from '../src/shared/capabilityCards'
import { generateJobCapabilityMatrix } from '../src/shared/jobCapabilityMatrix'
import { createDefaultSimulationDirections, DEFAULT_SIMULATION_ADVANCED_SETTINGS } from '../src/shared/simulationPlanner'
import type { KnowledgeDocument, PersistedState, ProviderProfile } from '../src/shared/types'
import type { QuestionGenerationInput, QuestionGenerationProgress, QuestionGenerationSlot } from '../src/shared/questionGeneration'
import { QuestionGenerationService, parseGeneratedQuestions, QuestionGenerationFormatError } from '../src/main/services/questionGeneration'
import { QuestionBankRepository } from '../src/main/services/questionBankRepository'
import { prepareQuestionRequest, sendQuestionRequest } from '../src/main/services/questionGenerationRuntime'
import { QUESTION_GENERATION_PROMPT_VERSION } from '../src/shared/questionGenerationDefaults'

const roots: string[] = []
const KEY = 'synthetic-test-only-key'
const fakeProvider: ProviderProfile = { id: 'synthetic', name: '合成接口', kind: 'openai-compatible', endpoint: 'https://example.invalid/chat/completions', model: 'synthetic-model', enabled: true, temperature: .25, maxOutputTokens: 2400 }
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'sparkcue-question-service-unit-')); roots.push(root)
  const content = '项目经历\n客户服务项目\n负责客户接待与售后处理，核对业务记录。\n将处理时长缩短20%。'
  const doc = (id: string, type: KnowledgeDocument['type'], text: string): KnowledgeDocument => ({ id, rootId: id, version: 1, contentHash: fingerprintContent(text), name: id, type, content: text, createdAt: 1, metadata: { structure: parseDocumentStructure(text, type), ...(type === 'job-description' ? { jobDescription: { companyName: '合成公司', jobRequirements: text } } : {}) } })
  const documents = [doc('cv', 'resume', content), doc('jd', 'job-description', '岗位要求\n熟悉客户服务流程，并能说明真实个人经历。\n岗位职责\n负责客户服务和售后业务，核对服务记录。')]
  const project = createInterviewProject(documents, { companyName: '合成公司', targetRole: '客户服务', round: '初试', primaryResumeId: 'cv', jobDescriptionId: 'jd', supplementaryResumeIds: [], workMaterialIds: [] }, 1)
  const state = structuredClone(createDefaultState()); state.projects = [project]; state.documents = documents
  state.capabilityCards = extractLocalCapabilityCards(project).map((card) => confirmCapabilityCard(card))
  expect(state.capabilityCards.length).toBeGreaterThan(0)
  state.jobCapabilities = generateJobCapabilityMatrix(project, state.capabilityCards)
  const capability = state.jobCapabilities.find((item) => item.sourceLevel === 'jd-explicit')!
  expect(capability).toBeDefined()
  state.providers.push({ ...fakeProvider }); state.settings.activeProviderId = fakeProvider.id
  const input: QuestionGenerationInput = { requestId: 'generation-one', projectId: project.id, snapshotId: project.currentSnapshotId, method: 'model', selection: { kind: 'directed', primaryDirection: capability.name, primaryJobCapabilityId: capability.id, confirmedCardIds: state.capabilityCards.map((card) => card.id), questionCount: 3, answerLength: 'standard', usePreviousWeakQuestions: false } }
  const repository = new QuestionBankRepository(path.join(root, 'question-bank.json'))
  const getSecret = vi.fn(async () => KEY as string | undefined)
  const loadState = vi.fn(async () => structuredClone(state))
  const service = new QuestionGenerationService({ loadState, getSecret, repository })
  return { root, state, project, input, repository, getSecret, loadState, service }
}
function rows(count = 3, prefix = '合成题') {
  return { questions: Array.from({ length: count }, (_, index) => ({ slotId: `slot-${index + 1}`, text: `${prefix}${['：如果面对客户问题，你会怎样分析并验证解决方案？', '：请说明一段真实服务经历中的本人行动与可核验结果。', '：如果售后资源有限，你会怎样安排优先级并说明边界？', '：如果同事有不同意见，你会怎样核对信息并达成共识？', '：请复盘一次真实决策，说明依据与可以改进的地方。', '：如果现有方法效果不好，你会怎样组织下一轮验证？', '：请说明一个相关方法的适用条件及风险。', '：如果面对新业务，你会怎样安排学习与实践？', '：请用真实经验或假设场景说明如何验证业务目标。', '：如果数据不足，你会怎样收集证据并控制风险？', '：请说明怎样区分个人贡献和团队成果。', '：如果向非专业同事解释方案，你会如何组织重点？'][index]}`, questionType: 'behavioral', sourceFactIds: [] })) }
}
const response = (value: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: typeof value === 'string' ? value : JSON.stringify(value) } }] }))

beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
afterEach(async () => {
  vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers()
  for (const root of roots.splice(0)) {
    if (path.dirname(root) !== path.resolve(tmpdir()) || !path.basename(root).startsWith('sparkcue-question-service-unit-')) throw new Error('拒绝清理范围外路径')
    await rm(root, { recursive: true, force: true })
  }
})

describe('共享出题、上下文缓存与来源隔离', () => {
  it('预览不读密钥、不写库、不联网；首次调用正文与预览完全一致', async () => {
    const f = await fixture(), preview = await f.service.preview(f.input)
    expect(preview.status).toBe('preview'); expect(preview.promptVersion).toBe(QUESTION_GENERATION_PROMPT_VERSION)
    expect(preview.requests).toEqual([]); expect(fetch).not.toHaveBeenCalled(); expect(f.getSecret).not.toHaveBeenCalled()
    expect((await f.repository.load()).entries).toEqual([])
    vi.mocked(fetch).mockResolvedValueOnce(response(rows()))
    const events: QuestionGenerationProgress[] = []
    const result = await f.service.generate(f.input, (event) => events.push(event))
    expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string)).toEqual(preview.preview.providerRequest.body)
    expect(result.metadata.trace.requests).toHaveLength(1)
    expect(result.generated.plan.questionGeneration).toEqual(result.metadata)
    expect(events.map((event) => event.completed)).toEqual([0, 1, 2, 3, 4])
    expect(result.entries.map((entry) => entry.text)).toEqual(rows().questions.map((item) => item.text))
    expect((await f.repository.load()).batches).toHaveLength(1)
    expect(await readFile(path.join(f.root, 'question-bank.json'), 'utf8')).not.toContain('confirmedFacts')
    expect(JSON.stringify(result)).not.toContain(KEY)
  })

  it('缓存命中和重启复用不需要密钥也不调用模型，明确标记本次零请求', async () => {
    const f = await fixture(); vi.mocked(fetch).mockResolvedValueOnce(response(rows()))
    const first = await f.service.generate(f.input)
    f.getSecret.mockResolvedValue(undefined)
    const restarted = new QuestionGenerationService({ loadState: f.loadState, getSecret: f.getSecret, repository: new QuestionBankRepository(path.join(f.root, 'question-bank.json')) })
    const cached = await restarted.generate({ ...f.input, requestId: 'restart' })
    expect(cached.fromCache).toBe(true); expect(cached.metadata.batchId).toBe(first.metadata.batchId)
    expect(cached.entries).toEqual(first.entries); expect(cached.metadata.trace.status).toBe('cache')
    expect(cached.metadata.trace.requests).toEqual([])
    expect(fetch).toHaveBeenCalledTimes(1); expect(f.getSecret).toHaveBeenCalledTimes(1)
  })

  it('显式重新生成绕过缓存，题库去重仍保留收藏与原来源', async () => {
    const f = await fixture(); vi.mocked(fetch).mockImplementation(async () => response(rows()))
    const first = await f.service.generate(f.input)
    await f.repository.favorite(first.entries[0].id, true)
    const second = await f.service.generate({ ...f.input, forceRegenerate: true })
    expect(second.fromCache).toBe(false); expect(second.metadata.batchId).not.toBe(first.metadata.batchId)
    expect(second.entries[0].favorite).toBe(true)
    expect(second.entries.map((entry) => entry.id)).toEqual(first.entries.map((entry) => entry.id))
    expect((await f.repository.load()).entries).toHaveLength(3); expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each(['resume', 'jd', 'facts', 'model', 'temperature', 'tokens', 'endpoint', 'standards', 'count'] as const)('%s 改变导致缓存失效，不能只比较简历/JD编号', async (change) => {
    const f = await fixture(); vi.mocked(fetch).mockResolvedValueOnce(response(rows()))
    const first = await f.service.generate(f.input)
    const provider = f.state.providers.find((item) => item.id === fakeProvider.id)!
    if (change === 'resume') f.project.snapshots[0].primaryResume.content += '\n新增真实资料'
    if (change === 'jd') f.project.snapshots[0].jobDescription.content += '\n岗位职责：服务回访。'
    if (change === 'facts') f.state.capabilityCards[0].confirmedActions[0].confirmedText += ' 并整理记录'
    if (change === 'model') provider.model = 'different-model'
    if (change === 'temperature') provider.temperature = .5
    if (change === 'tokens') provider.maxOutputTokens = 3000
    if (change === 'endpoint') provider.endpoint += '/new'
    if (change === 'standards') f.state.jobCapabilities.find((item) => item.id === (f.input.selection.kind === 'directed' ? f.input.selection.primaryJobCapabilityId : ''))!.observationCriteria = ['新增观察标准']
    if (change === 'count' && f.input.selection.kind === 'directed') f.input.selection.questionCount = 4
    const count = f.input.selection.kind === 'directed' ? f.input.selection.questionCount : 3
    vi.mocked(fetch).mockResolvedValueOnce(response(rows(count)))
    const second = await f.service.generate(f.input)
    expect(second.fromCache).toBe(false); expect(second.metadata.trace.contextKey).not.toBe(first.metadata.trace.contextKey)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('不存在密钥、禁用模型和未知来源均不暗中使用本地替代', async () => {
    const f = await fixture(); f.getSecret.mockResolvedValue(undefined)
    await expect(f.service.generate(f.input)).rejects.toThrow('未使用本地替代')
    f.state.providers.find((item) => item.id === fakeProvider.id)!.enabled = false
    await expect(f.service.generate(f.input)).rejects.toThrow('当前模型不可用')
    expect((await f.repository.load()).entries).toEqual([]); expect(fetch).not.toHaveBeenCalled()
  })

  it('用户主动选择本地题目无需密钥，来源与模型批次分开，模拟长计划不重复题干', async () => {
    const f = await fixture(); f.getSecret.mockResolvedValue(undefined)
    const directed = await f.service.generate({ ...f.input, method: 'local-explicit' })
    expect(directed.metadata.method).toBe('local-explicit'); expect(directed.entries.every((entry) => entry.origins[0].kind === 'local-explicit')).toBe(true)
    expect(directed.metadata.trace.requests).toEqual([])
    const simulationInput: QuestionGenerationInput = { ...f.input, requestId: 'local-sim', method: 'local-explicit', selection: { kind: 'simulation', settings: { projectId: f.project.id, round: 'professional', difficulty: 'beginner', durationMinutes: 60, durationPreset: 60, directions: createDefaultSimulationDirections(f.project, f.state.jobCapabilities, []).slice(0, 1), advanced: { ...DEFAULT_SIMULATION_ADVANCED_SETTINGS } } } }
    const simulation = await f.service.generate(simulationInput)
    expect(simulation.generated.kind).toBe('simulation'); expect(simulation.entries).toHaveLength(12)
    expect(new Set(simulation.entries.map((entry) => entry.text)).size).toBe(12)
    expect(fetch).not.toHaveBeenCalled(); expect(f.getSecret).not.toHaveBeenCalled()
    await expect(f.service.generate(f.input)).rejects.toThrow('未使用本地替代')
  })

  it('模型模式下 Mock 也使用同一组装、保存与缓存路径，明确记录 mock 模型', async () => {
    const f = await fixture(); f.state.settings.activeProviderId = 'mock'
    const first = await f.service.generate(f.input), second = await f.service.generate(f.input)
    expect(first.entries[0].origins[0].providerId).toBe('mock'); expect(first.metadata.method).toBe('model')
    expect(second.fromCache).toBe(true); expect(fetch).not.toHaveBeenCalled(); expect(f.getSecret).not.toHaveBeenCalled()
  })
  it('页面进度监听已销毁不造成假保存失败，也不影响题库原子提交', async () => {
    const f = await fixture(); f.state.settings.activeProviderId = 'mock'
    const result = await f.service.generate(f.input, () => { throw new Error('synthetic disposed renderer') })
    expect(result.entries).toHaveLength(3)
    expect((await f.repository.load()).batches).toHaveLength(1)
  })

  it('共享模拟引擎保留方向、观察维度和时长预算，不信任前端提交的来源文字', async () => {
    const f = await fixture()
    const direction = createDefaultSimulationDirections(f.project, f.state.jobCapabilities, [])[0]
    direction.sourceQuote = '前端伪造条件'; direction.sourceLabel = '前端伪造标签'
    const input: QuestionGenerationInput = { ...f.input, selection: { kind: 'simulation', settings: { projectId: f.project.id, round: 'business', difficulty: 'standard', durationMinutes: 10, durationPreset: 10, directions: [direction], advanced: { ...DEFAULT_SIMULATION_ADVANCED_SETTINGS } } } }
    const preview = await f.service.preview(input)
    const context = JSON.parse(preview.preview.messages.find((item) => item.role === 'user')!.content)
    vi.mocked(fetch).mockResolvedValueOnce(response(rows(context.slots.length)))
    const result = await f.service.generate(input)
    expect(result.generated.kind).toBe('simulation')
    if (result.generated.kind !== 'simulation') throw new Error('wrong plan')
    expect(result.generated.plan.questions[0].mainDirectionId).toBe(direction.id)
    expect(result.generated.plan.questions[0].evaluationDimensions.length).toBeGreaterThan(0)
    expect(result.generated.plan.questions[0].timeBudget.totalMs).toBeGreaterThan(0)
    expect(JSON.stringify(result.metadata.trace)).not.toContain('前端伪造')
  })

  it('只有格式问题可修正一次，保存真实的两个请求而不重复计入题目', async () => {
    const f = await fixture(); vi.mocked(fetch).mockResolvedValueOnce(response('{invalid')).mockResolvedValueOnce(response(rows()))
    const result = await f.service.generate(f.input)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(result.metadata.trace.requests.map((trace) => trace.purpose)).toEqual(['generate', 'format-repair'])
    expect(result.entries).toHaveLength(3); expect((await f.repository.load()).batches).toHaveLength(1)
  })
  it('修正无效停止、网络/HTTP/未知事实引用不重试，库不变', async () => {
    const f = await fixture(); vi.mocked(fetch).mockResolvedValueOnce(response('{}')).mockResolvedValueOnce(response('{}'))
    await expect(f.service.generate(f.input)).rejects.toThrow('已停止重试')
    expect(fetch).toHaveBeenCalledTimes(2)
    vi.mocked(fetch).mockReset().mockResolvedValueOnce(new Response(KEY, { status: 429 }))
    const failed = f.service.generate(f.input)
    await expect(failed).rejects.toThrow('429'); await expect(failed).rejects.not.toThrow(KEY)
    expect(fetch).toHaveBeenCalledTimes(1)
    vi.mocked(fetch).mockReset().mockRejectedValueOnce(new Error(`network failure ${KEY}`))
    await expect(f.service.generate(f.input)).rejects.not.toThrow(KEY); expect(fetch).toHaveBeenCalledTimes(1)
    const invalid = rows(); invalid.questions[0].sourceFactIds = ['other-project-fact'] as never[]
    vi.mocked(fetch).mockReset().mockResolvedValueOnce(response(invalid))
    await expect(f.service.generate(f.input)).rejects.toThrow('其他项目'); expect(fetch).toHaveBeenCalledTimes(1)
    expect((await f.repository.load()).entries).toEqual([])
  })

  it('取消进行中的模型请求，无迟到收录或本地替代，释放请求与上下文锁', async () => {
    const f = await fixture()
    let entered!: () => void; const started = new Promise<void>((resolve) => { entered = resolve })
    vi.mocked(fetch).mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => { init!.signal!.addEventListener('abort', () => reject(new Error('synthetic aborted')), { once: true }); entered() }))
    const pending = f.service.generate(f.input), expected = expect(pending).rejects.toThrow('已取消')
    await started; f.service.cancel(f.input.requestId); await expected
    expect((await f.repository.load()).entries).toEqual([])
    vi.mocked(fetch).mockResolvedValueOnce(response(rows()))
    await expect(f.service.generate(f.input)).resolves.toHaveProperty('fromCache', false)
  })

  it('即使供应商忽略取消并返回成功，也不保存迟到结果', async () => {
    const f = await fixture(); let entered!: () => void, finish!: (value: Response) => void
    const started = new Promise<void>((resolve) => { entered = resolve })
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; entered() }))
    const pending = f.service.generate(f.input), expected = expect(pending).rejects.toThrow('已取消')
    await started; f.service.cancel(f.input.requestId); finish(response(rows())); await expected
    expect((await f.repository.load()).entries).toEqual([])
  })
  it('恢复/删除维护期间取消旧请求并阻止新出题，迟到结果不能重建题库', async () => {
    const f = await fixture(); let entered!: () => void, finish!: (value: Response) => void
    const started = new Promise<void>((resolve) => { entered = resolve })
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; entered() }))
    const pending = f.service.generate(f.input), expected = expect(pending).rejects.toThrow('已取消')
    await started
    await f.service.withMaintenance(async () => {
      await expect(f.service.generate({ ...f.input, requestId: 'during-import' })).rejects.toThrow('正在备份、恢复或删除')
      await expect(f.service.preview(f.input)).rejects.toThrow('正在备份、恢复或删除')
      await f.repository.replaceForRecovery({ schemaVersion: 1, entries: [], batches: [], updatedAt: Date.now() })
      finish(response(rows())); await expected
    })
    expect((await f.repository.load()).entries).toEqual([])
    vi.mocked(fetch).mockResolvedValueOnce(response(rows()))
    await expect(f.service.generate(f.input)).resolves.toHaveProperty('fromCache', false)
  })

  it('相同请求和不同请求ID的重复点击都不多次调用模型，也不错误解锁正在运行的请求', async () => {
    const f = await fixture(); let entered!: () => void, finish!: (value: Response) => void
    const started = new Promise<void>((resolve) => { entered = resolve })
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; entered() }))
    const pending = f.service.generate(f.input); await started
    await expect(f.service.generate(f.input)).rejects.toThrow('请勿重复')
    await expect(f.service.generate({ ...f.input, requestId: 'second' })).rejects.toThrow('相同资料')
    await expect(f.service.generate({ ...f.input, requestId: 'third' })).rejects.toThrow('相同资料')
    expect(fetch).toHaveBeenCalledTimes(1); finish(response(rows())); await pending
  })

  it.each(['snapshot', 'fact', 'model'])('生成期间 %s 改变拒绝收录，不覆盖旧库', async (change) => {
    const f = await fixture()
    vi.mocked(fetch).mockImplementationOnce(async () => {
      if (change === 'snapshot') f.project.currentSnapshotId = 'new-snapshot'
      if (change === 'fact') f.state.capabilityCards[0].confirmedActions[0].confirmedText += ' 新确认信息'
      if (change === 'model') f.state.providers.find((item) => item.id === fakeProvider.id)!.model = 'other-model'
      return response(rows())
    })
    await expect(f.service.generate(f.input)).rejects.toThrow('改变')
    expect((await f.repository.load()).entries).toEqual([])
  })

  it('主进程不接受草稿Prompt、外部正文/答案等额外参数，也拒绝跨项目卡片与方向', async () => {
    const f = await fixture()
    await expect(f.service.preview({ ...f.input, prompt: '伪造 Prompt' } as QuestionGenerationInput)).rejects.toThrow('参数无效')
    if (f.input.selection.kind !== 'directed') throw new Error('fixture')
    await expect(f.service.generate({ ...f.input, selection: { ...f.input.selection, confirmedCardIds: ['other-project-card'] } })).rejects.toThrow('不属于本场')
    await expect(f.service.generate({ ...f.input, snapshotId: 'other-snapshot' })).rejects.toThrow('资料已改变')
    expect(fetch).not.toHaveBeenCalled(); expect((await f.repository.load()).entries).toEqual([])
  })

  it('超过上下文上限明确拒绝，不静默截断或联网', async () => {
    const f = await fixture(); f.project.snapshots[0].jobDescription.content = '客户服务岗位要求。'.repeat(3000)
    await expect(f.service.generate(f.input)).rejects.toThrow('未静默截断')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('复制残留和凭据不进入请求，未确认事实不被发送', async () => {
    const f = await fixture()
    f.project.snapshots[0].jobDescription.content += '\n立即投递\nAPI Key: sk-synthetic000000000000000000000000000\n'
    const card = f.state.capabilityCards[0]; card.confirmedActions[0].status = 'pending'
    const preview = await f.service.preview(f.input)
    const context = JSON.parse(preview.preview.messages.find((item) => item.role === 'user')!.content)
    expect(context.confirmedFacts.some((fact: { id: string }) => fact.id === card.confirmedActions[0].id)).toBe(false)
    expect(context.jd).not.toContain('立即投递'); expect(JSON.stringify(preview)).not.toContain('sk-synthetic')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('两次尝试共用一个总时限，超时不产生第三次请求', async () => {
    const f = await fixture()
    const service = new QuestionGenerationService({ loadState: f.loadState, getSecret: f.getSecret, repository: f.repository, timeoutMs: 50 })
    vi.mocked(fetch).mockResolvedValueOnce(response('{}')).mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => { init!.signal!.addEventListener('abort', () => reject(new Error('synthetic deadline')), { once: true }) }))
    await expect(service.generate(f.input)).rejects.toThrow('超过等待时限')
    expect(fetch).toHaveBeenCalledTimes(2); expect((await f.repository.load()).entries).toEqual([])
  })
})

describe('题目内容校验与供应商透明请求', () => {
  const slots: QuestionGenerationSlot[] = [{ id: 'slot-1', direction: '客户服务', dimensions: ['本人行动'], localQuestion: '请说明本人行动', localQuestionType: 'behavioral', allowedFactIds: ['confirmed'] }]
  const question = { slotId: 'slot-1', text: '如果面对客户服务问题，你会怎样组织解决方案？', questionType: 'behavioral', sourceFactIds: [] as string[] }
  it('按槽位顺序整理，拒绝多余字段、未知事实、重复和未经确认的个人数据', () => {
    expect(parseGeneratedQuestions(JSON.stringify({ questions: [question] }), slots, [], '')[0].text).toBe(question.text)
    expect(() => parseGeneratedQuestions(JSON.stringify([{ ...question, answer: '不应返回' }]), slots, [], '')).toThrow(QuestionGenerationFormatError)
    expect(() => parseGeneratedQuestions(JSON.stringify([{ ...question, sourceFactIds: ['unknown'] }]), slots, [], '')).toThrow('未确认')
    expect(() => parseGeneratedQuestions(JSON.stringify([{ ...question, text: '你已经完成80%的业绩提升，请说明具体做法。' }]), slots, [], '')).toThrow('资料未确认')
    expect(() => parseGeneratedQuestions(JSON.stringify([{ ...question, text: '你曾负责这个公司项目，请说明完成方式。' }]), slots, [], '')).toThrow('未经确认')
    expect(() => parseGeneratedQuestions(JSON.stringify([{ ...question, sourceFactIds: ['confirmed'] }]), [{ ...slots[0], allowedFactIds: [] }], [{ id: 'confirmed', text: '负责客户服务' }], '')).toThrow('其他槽位')
  })
  it('明确的假设案例不包装为真实经历，允许提出数字条件', () => {
    const hypothetical = { ...question, text: '假设客户投诉增加80%，你会怎样定位原因并安排验证？' }
    expect(parseGeneratedQuestions(JSON.stringify([hypothetical]), slots, [], '')).toHaveLength(1)
  })
  it.each(['openai-compatible', 'anthropic', 'gemini'] as const)('%s 的预览与真实请求正文完全一致，密钥仅用于认证', async (kind) => {
    const provider = { ...fakeProvider, kind }, prepared = prepareQuestionRequest(provider, [{ role: 'system', content: '规则' }, { role: 'user', content: '合成资料' }])
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(kind === 'anthropic' ? { content: [{ text: '{}' }] } : kind === 'gemini' ? { candidates: [{ content: { parts: [{ text: '{}' }] } }] } : { choices: [{ message: { content: '{}' } }] })))
    await expect(sendQuestionRequest(prepared, provider, KEY, new AbortController().signal)).resolves.toBe('{}')
    const [, init] = vi.mocked(fetch).mock.calls[0]
    expect(JSON.parse(init!.body as string)).toEqual(prepared.trace.providerRequest.body)
    expect(JSON.stringify(prepared.trace)).not.toContain(KEY)
    if (kind === 'anthropic') expect(prepared.body.system).toBe('规则')
    if (kind === 'gemini') expect(prepared.body.systemInstruction).toEqual({ parts: [{ text: '规则' }] })
    if (kind === 'openai-compatible') expect(prepared.body.messages).toEqual(prepared.trace.messages)
  })
  it('端点敏感查询参数和资料凭据脱敏，预览没有认证头', () => {
    const provider = { ...fakeProvider, endpoint: 'https://name:passwd@example.invalid/chat?api_key=private-query&v=1' }
    const prepared = prepareQuestionRequest(provider, [{ role: 'system', content: '规则' }, { role: 'user', content: 'API Key: sk-synthetic000000000000000000000000000' }])
    expect(JSON.stringify(prepared.trace)).not.toMatch(/private-query|passwd|sk-synthetic|Authorization/u)
    expect(prepared.endpoint).toContain('private-query'); expect(prepared.trace.providerRequest.endpoint).toContain('v=1')
  })
})
