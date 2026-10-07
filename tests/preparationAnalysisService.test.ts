import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { createInterviewProject } from '../src/shared/interviewProjects'
import { parseDocumentStructure } from '../src/shared/documentStructure'
import { extractLocalCapabilityCards, validateCapabilityCard } from '../src/shared/capabilityCards'
import { evidenceFor } from '../src/shared/jobCapabilityMatrix'
import type { KnowledgeDocument, PersistedState, PreparationAnalysisProgress } from '../src/shared/types'

const runtime = vi.hoisted(() => ({ state: undefined as PersistedState | undefined }))
vi.mock('../src/main/services/storage', () => ({ loadState: async () => runtime.state, getSecret: async () => 'synthetic-test-only-key' }))
import { cancelPreparationAnalysis, extractCapabilityCandidates } from '../src/main/services/capabilityExtraction'
import { analyzeProjectJob, JobAnalysisFormatError, parseJobAnalysis } from '../src/main/services/jobAnalysis'

function setup(text = '负责客户维护与售后处理，核对服务记录。本文为合成验收资料，不对应真实用户。') {
  const doc = (id: string, type: KnowledgeDocument['type'], content: string): KnowledgeDocument => ({ id, name: id, type, content, createdAt: 1, metadata: { structure: parseDocumentStructure(content, type), ...(type === 'job-description' ? { jobDescription: { companyName: '合成公司', jobRequirements: content } } : {}) } })
  const documents = [doc('cv', 'resume', text), doc('jd', 'job-description', '岗位要求：熟悉客户服务流程并说明真实个人经历。\n岗位职责：为客户提供售后服务并核对业务材料。')]
  const project = createInterviewProject(documents, { companyName: '合成公司', targetRole: '客服', round: '初试', primaryResumeId: 'cv', jobDescriptionId: 'jd', supplementaryResumeIds: [], workMaterialIds: [] }, 1)
  runtime.state = createDefaultState()
  runtime.state.projects = [project]
  runtime.state.providers.push({ id: 'synthetic', name: '测试接口', kind: 'openai-compatible', endpoint: 'https://example.invalid/chat/completions', model: 'synthetic', enabled: true, temperature: .1, maxOutputTokens: 500 })
  runtime.state.settings.activeProviderId = 'synthetic'
  return project
}

describe('preparation analysis service boundaries', () => {
  const validRow = () => ({ name: '客户服务', definition: '说明真实客服经验', quote: '熟悉客户服务流程并说明真实个人经历。', sourceLevel: 'jd-explicit', importance: 'high', observationCriteria: ['说明具体服务场景'], questionDirections: ['客户服务'], links: [] })
  const modelResponse = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }))
  beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
  afterEach(() => vi.unstubAllGlobals())

  it.each(['array', 'requirements', 'capabilities', 'jobCapabilities', 'data-array', 'data-object', 'fenced'])('accepts the known %s wrapper without weakening source validation', (shape) => {
    const project = setup()
    const rows = [validRow()]
    const value = shape === 'array' || shape === 'fenced' ? rows : shape === 'data-array' ? { data: rows }
      : shape === 'data-object' ? { data: { requirements: rows } } : { [shape]: rows }
    const content = shape === 'fenced' ? `\uFEFF\n\`\`\`json\n${JSON.stringify(value)}\n\`\`\`` : JSON.stringify(value)
    const result = parseJobAnalysis(content, project, [])
    expect(result[0].sourceAnchor?.quote).toBe(validRow().quote)
    expect(result[0].definition).toBe(validRow().definition)
    expect(() => parseJobAnalysis(JSON.stringify([{ ...validRow(), quote: '不存在的业绩要求' }]), project, [])).toThrow('无法定位')
  })

  it.each([{}, [], { requirements: [1], capabilities: [2] }, { unrelated: [1] }, Array.from({ length: 31 }, validRow)])('rejects missing, ambiguous, arbitrary and oversized lists', (value) => {
    expect(() => parseJobAnalysis(JSON.stringify(value), setup(), [])).toThrow(JobAnalysisFormatError)
  })

  it('repairs format once, emits real phases and leaves stored local results untouched', async () => {
    const project = setup()
    const before = JSON.stringify(runtime.state)
    vi.mocked(fetch).mockResolvedValueOnce(modelResponse('{invalid'))
      .mockResolvedValueOnce(modelResponse(JSON.stringify({ requirements: [validRow()] })))
    const progress: PreparationAnalysisProgress[] = []
    const result = await analyzeProjectJob({ projectId: project.id, requestId: 'job-format-repair' }, (value) => progress.push(value))
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(result.warnings.join('')).toContain('一次修正')
    expect(progress.map((item) => item.completed)).toEqual([0, 1, 2, 3, 4])
    expect(progress.every((item) => item.operation === 'job-analysis')).toBe(true)
    expect(JSON.stringify(runtime.state)).toBe(before)
  })

  it('stops after the single failed repair and releases the request id for a fresh attempt', async () => {
    const project = setup()
    vi.mocked(fetch).mockResolvedValueOnce(modelResponse('{}')).mockResolvedValueOnce(modelResponse('{}'))
    const input = { projectId: project.id, requestId: 'job-repair-limit' }
    await expect(analyzeProjectJob(input)).rejects.toThrow('已停止重试')
    expect(fetch).toHaveBeenCalledTimes(2)
    vi.mocked(fetch).mockResolvedValueOnce(modelResponse(JSON.stringify([validRow()])))
    await expect(analyzeProjectJob(input)).resolves.toHaveProperty('usedModel', true)
  })

  it.each([401, 429, 500])('never format-retries an HTTP %s failure', async (status) => {
    const project = setup()
    vi.mocked(fetch).mockResolvedValueOnce(new Response('synthetic-test-only-key', { status }))
    const pending = analyzeProjectJob({ projectId: project.id, requestId: `job-http-${status}` })
    await expect(pending).rejects.toThrow(String(status))
    await expect(pending).rejects.not.toThrow('synthetic-test-only-key')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('does not format-retry a fabricated source quote', async () => {
    const project = setup()
    vi.mocked(fetch).mockResolvedValueOnce(modelResponse(JSON.stringify([{ ...validRow(), quote: '不存在的公司门槛' }])))
    await expect(analyzeProjectJob({ projectId: project.id, requestId: 'job-source-reject' })).rejects.toThrow('无法定位')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('cancels while requesting and does not enter a repair request', async () => {
    const project = setup()
    let entered!: () => void
    const started = new Promise<void>((resolve) => { entered = resolve })
    vi.mocked(fetch).mockImplementationOnce((_url, request) => new Promise((_resolve, reject) => {
      request!.signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); entered()
    }))
    const pending = analyzeProjectJob({ projectId: project.id, requestId: 'job-cancel' })
    const expectation = expect(pending).rejects.toThrow('已取消')
    await started; cancelPreparationAnalysis('job-cancel'); await expectation
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('does not call a model unless the user opts in, even when a key is saved', async () => {
    const project = setup('负责客户接待与售后维护，将处理时长缩短20%。\n本文为合成验收简历，仅用于本地测试，无实际用户信息。')
    const result = await extractCapabilityCandidates({ projectId: project.id })
    expect(result.cards.length).toBeGreaterThan(0)
    expect(result.usedModel).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('cancels the repair, keeps local data and never makes a third request', async () => {
    const project = setup()
    const before = JSON.stringify(runtime.state)
    let entered!: () => void
    const started = new Promise<void>((resolve) => { entered = resolve })
    vi.mocked(fetch).mockResolvedValueOnce(modelResponse('{}')).mockImplementationOnce((_url, request) => new Promise((_resolve, reject) => {
      request!.signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); entered()
    }))
    const pending = analyzeProjectJob({ projectId: project.id, requestId: 'job-cancel-repair' })
    const expectation = expect(pending).rejects.toThrow('已取消')
    await started; cancelPreparationAnalysis('job-cancel-repair'); await expectation
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(runtime.state)).toBe(before)
  })

  it('does not retry network errors or send oversized JD context', async () => {
    const project = setup()
    vi.mocked(fetch).mockRejectedValueOnce(new Error('network unavailable'))
    await expect(analyzeProjectJob({ projectId: project.id, requestId: 'job-network' })).rejects.toThrow('network unavailable')
    expect(fetch).toHaveBeenCalledTimes(1)
    project.snapshots[0].jobDescription.content = '岗位要求：负责业务处理。'.repeat(2_401)
    await expect(analyzeProjectJob({ projectId: project.id, requestId: 'job-size' })).rejects.toThrow('资料过长')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('shares one overall deadline across the initial request and format repair', async () => {
    vi.useFakeTimers()
    try {
      const project = setup()
      const deadlineController = new AbortController()
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((delay) => {
        setTimeout(() => deadlineController.abort(), delay)
        return deadlineController.signal
      })
      let entered!: () => void
      const started = new Promise<void>((resolve) => { entered = resolve })
      vi.mocked(fetch).mockImplementationOnce(async () => {
        await new Promise((resolve) => setTimeout(resolve, 60_000))
        return modelResponse('{}')
      }).mockImplementationOnce((_url, request) => new Promise((_resolve, reject) => {
        request!.signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); entered()
      }))
      const pending = analyzeProjectJob({ projectId: project.id, requestId: 'job-deadline' })
      const expectation = expect(pending).rejects.toThrow('含格式修正）超过 90 秒')
      await vi.advanceTimersByTimeAsync(60_000)
      await started
      await vi.advanceTimersByTimeAsync(30_000)
      await expectation
      expect(fetch).toHaveBeenCalledTimes(2)
    } finally { vi.restoreAllMocks(); vi.useRealTimers() }
  })

  it('sends missed raw blocks to optional AI, reports real block counts and keeps source quotes', async () => {
    const text = '售后服务专员，客户满意度95%。\n本文为合成验收简历，文本只描述已核对的岗位与成果，无实际用户信息。'
    const project = setup(text)
    expect(extractLocalCapabilityCards(project)).toHaveLength(0)
    const response = { name: '售后服务', roles: [{ text: '售后服务专员', quote: '售后服务专员，客户满意度95%。' }], actions: [], results: [{ text: '客户满意度95%', quote: '售后服务专员，客户满意度95%。' }], metrics: [], tools: [], unknowns: [], capabilityDirections: ['客户服务'], questionTypes: ['结果与影响'] }
    vi.stubGlobal('fetch', vi.fn(async (_url, request) => {
      expect(JSON.parse(request.body).messages[0].content).toContain(text)
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(response) } }] }))
    }))
    const progress: PreparationAnalysisProgress[] = []
    const result = await extractCapabilityCandidates({ projectId: project.id, useModel: true, requestId: 'raw-test' }, (value) => progress.push(value))
    expect(result.cards).toHaveLength(1)
    expect(result.cards[0].status).toBe('pending')
    expect(result.processedBlocks).toBe(result.totalBlocks)
    expect(progress[0].completed).toBe(0)
    expect(progress.at(-1)?.completed).toBe(result.totalBlocks)
    expect(validateCapabilityCard(result.cards[0], [project.snapshots[0].primaryResume])).toEqual([])
  })

  it('cancels the in-flight request, preserves local results and permits a fresh request', async () => {
    const project = setup('负责客户接待与售后维护，将处理时长缩短20%。\n本文为合成验收简历，仅用于本地测试，无实际用户信息。')
    let entered!: () => void
    const started = new Promise<void>((resolve) => { entered = resolve })
    vi.stubGlobal('fetch', vi.fn((_url, request) => new Promise((_resolve, reject) => {
      request.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      entered()
    })))
    const pending = extractCapabilityCandidates({ projectId: project.id, useModel: true, requestId: 'cancel-test' })
    await started
    cancelPreparationAnalysis('cancel-test')
    const result = await pending
    expect(result.cancelled).toBe(true)
    expect(result.cards.length).toBeGreaterThan(0)
    expect(result.processedBlocks).toBe(0)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect((await extractCapabilityCandidates({ projectId: project.id, requestId: 'cancel-test' })).cancelled).not.toBe(true)
  })

  it('never borrows unrelated results from the same card to label an action-only link strong', () => {
    const project = setup('负责客户接待与售后维护，将处理时长缩短20%。\n本文为合成验收简历，仅用于本地测试，无实际用户信息。')
    const card = extractLocalCapabilityCards(project)[0]
    const confirmed = { ...card, status: 'confirmed' as const, confirmedActions: card.confirmedActions.map((fact) => ({ ...fact, status: 'confirmed' as const })), confirmedResults: card.confirmedResults.map((fact) => ({ ...fact, status: 'confirmed' as const })) }
    const link = { cardId: card.id, reason: '仅关联行动', factIds: [card.confirmedActions[0].id] }
    expect(evidenceFor([link], [confirmed])).toEqual({ strength: 'medium', missing: ['可确认结果'] })
    expect(evidenceFor([{ ...link, factIds: [...link.factIds, card.confirmedResults[0].id] }], [confirmed]).strength).toBe('strong')
  })

  it('does not send rejected or stale card facts to optional job analysis', async () => {
    const project = setup('负责客户接待与售后维护，将处理时长缩短20%。\n本文为合成验收简历，仅用于本地测试，无实际用户信息。')
    const card = extractLocalCapabilityCards(project)[0]
    runtime.state!.capabilityCards = [{ ...card, status: 'rejected', confirmedActions: [{ ...card.confirmedActions[0], status: 'confirmed', confirmedText: 'REJECTED_ONLY_FACT' }] }]
    vi.stubGlobal('fetch', vi.fn(async (_url, request) => {
      expect(JSON.parse(request.body).messages[0].content).not.toContain('REJECTED_ONLY_FACT')
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify([{ name: '客户服务', definition: '说明真实客服经验', quote: '熟悉客户服务流程并说明真实个人经历。', sourceLevel: 'jd-explicit', importance: 'high', observationCriteria: ['说明具体服务场景'], questionDirections: ['客户服务'], links: [] }]) } }] }))
    }))
    const result = await analyzeProjectJob({ projectId: project.id, requestId: 'exclude-test' })
    expect(result.capabilities[0].evidenceStrength).toBe('gap')
    expect(result.usedModel).toBe(true)
  })
})
