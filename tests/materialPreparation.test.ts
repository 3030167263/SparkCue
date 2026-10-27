import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createDefaultState } from '../src/shared/defaults'
import type { GenerateAnswerRequest, PersistedState } from '../src/shared/types'
import { materialAnswerContext, materialChunks, parseMaterialAnalysis } from '../src/shared/materialPreparation'
const runtime = vi.hoisted(() => ({ root: '', state: undefined as PersistedState | undefined, secret: 'fixture-material-key' }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.root } }))
vi.mock('../src/main/services/storage', () => ({ loadState: async () => structuredClone(runtime.state), getSecret: async () => runtime.secret }))
import { cancelMaterialPreparation, hydrateMaterialContext, materialPreparationStatus, startMaterialPreparation } from '../src/main/services/materialPreparation'
import { listAiTasks } from '../src/main/services/aiTasks'

const input = { requestId: 'material-unit', documentIds: ['material'], jobDescriptionId: 'jd', role: '产品经理' }
const request: GenerateAnswerRequest = { requestId: 'answer-material', providerId: 'mock', stage: 'final', question: '谈谈留存分析', role: '产品经理', answerLength: 'standard', groundingLevel: 4, transcriptContext: '', evidence: [], customInstructions: '', language: 'zh', framework: 'direct', materialContext: { documentIds: ['material'], jobDescriptionId: 'jd' } }
describe('supplementary material coverage and factual separation', () => {
  it('acknowledges immediately, reuses valid results and only force regenerates on explicit request', async () => {
    const pending = startMaterialPreparation({ ...input, requestId: 'feedback-first' })
    expect((await materialPreparationStatus({ ...input, requestId: 'feedback-first' })).phase).toBe('preparing')
    const first = await pending
    const cached = await startMaterialPreparation({ ...input, requestId: 'feedback-cached' })
    expect(cached.cacheHit).toBe(true)
    expect(cached.plan!.id).toBe(first.plan!.id)
    const forced = await startMaterialPreparation({ ...input, requestId: 'feedback-forced', force: true })
    expect(forced.phase).toBe('ready')
    expect(forced.plan!.id).not.toBe(first.plan!.id)
    expect((await listAiTasks()).find((row) => row.id === 'feedback-cached')?.actualCalls).toBe(0)
  })
  beforeEach(async () => {
    runtime.root = await mkdtemp(path.join(tmpdir(), 'sparkcue-materials-'))
    runtime.state = createDefaultState()
    runtime.state.documents = [{ id: 'jd', name: '岗位', type: 'job-description', content: '岗位职责：产品经理负责留存分析', metadata: { jobDescription: { companyName: '合成公司', jobTitle: '产品经理', jobRequirements: '' } }, createdAt: 1 }, { id: 'material', name: '可能考察方向与他人案例', type: 'other', content: '参考他人的留存分析案例。'.repeat(1000), createdAt: 1 }]
  })
  afterEach(async () => { vi.unstubAllGlobals(); await rm(runtime.root, { recursive: true, force: true }) })
  it('covers every character in long materials without silently truncating', async () => {
    const document = runtime.state!.documents[1], chunks = materialChunks([document])
    expect(chunks.map((item) => item.text).join('')).toBe(document.content)
    expect(chunks.at(-1)!.end).toBe(document.content.length)
    const ready = await startMaterialPreparation(input)
    expect(ready.phase).toBe('ready'); expect(ready.completedChunks).toBe(chunks.length); expect(ready.totalChunks).toBe(chunks.length)
    expect(ready.plan!.localOnly).toBe(true); expect(ready.plan!.requests).toHaveLength(0)
    expect((await materialPreparationStatus(input)).cacheHit).toBe(true)
    const hydrated = await hydrateMaterialContext(request, runtime.state!)
    expect(hydrated.resolvedMaterials!.content).toContain('非已确认个人事实')
    expect(hydrated.resolvedMaterials!.content).toContain(`准备已覆盖 ${chunks.length}/${chunks.length}`)
    expect(hydrated.candidateContext).toBeUndefined()
    expect(hydrated.evidence.length).toBeGreaterThan(0)
  })
  it('rejects resume/JD additions and invented anchors', async () => {
    expect(() => materialChunks([runtime.state!.documents[0]])).toThrow('不能新增')
    const chunk = materialChunks([runtime.state!.documents[1]])[0]
    expect(() => parseMaterialAnalysis(JSON.stringify({ summary: '假话', directions: [], uncertainties: [], quote: '不存在的原句', kind: 'other' }), chunk)).toThrow('无法定位')
    const invalid = await startMaterialPreparation({ ...input, requestId: 'bad-doc', documentIds: ['jd'] })
    expect(invalid.phase).toBe('failed')
  })
  it('keeps raw retrieval available after failure and invalidates old preparation on JD/model changes', async () => {
    const ready = await startMaterialPreparation({ ...input, requestId: 'before-change' })
    runtime.state!.documents[0].content += '新要求：行业研究'
    const stale = await hydrateMaterialContext({ ...request, materialContext: { ...request.materialContext!, preparationId: ready.plan!.id } }, runtime.state!)
    expect(stale.resolvedMaterials!.content).toContain('已过期')
    expect(stale.evidence.length).toBeGreaterThan(0)
    runtime.state!.settings.modelBindings = { preparation: { providerId: 'deepseek', modelId: 'unkeyed-model' } }
    runtime.secret = ''
    const failed = await startMaterialPreparation({ ...input, requestId: 'missing-key' })
    expect(failed.phase).toBe('failed'); expect(failed.message).toContain('面试不受阻止')
    expect((await hydrateMaterialContext(request, runtime.state!)).evidence.length).toBeGreaterThan(0)
    runtime.secret = 'fixture-material-key'
  })
  it('distinguishes full preparation coverage from limited per-turn retrieval', () => {
    const document = { ...runtime.state!.documents[1], content: '背景。'.repeat(4000) + '关键的留存分析方法。' }
    const context = materialAnswerContext('留存分析', [document])
    expect(context.content).toContain('不声称已完成 AI 分析')
    expect(context.evidence.some((item) => item.quote.includes('留存分析'))).toBe(true)
    const practice = materialAnswerContext('留存分析', [document], undefined, { maxChunks: 2, excerptCharacters: 450 })
    expect(practice.evidence).toHaveLength(2)
    expect(practice.evidence.every((item) => item.quote.length <= 450 && document.content.includes(item.quote))).toBe(true)
    expect(practice.content).toContain('每块最多发送450字符')
  })
  it('uses the explicitly selected model for each real protocol invocation, with truthful task counts', async () => {
    runtime.state!.settings.modelBindings = { overrides: { materials: { providerId: 'deepseek', modelId: 'chosen-material-model' } } }
    const transport = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body))
      expect(body.model).toBe('chosen-material-model')
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: '结合岗位准备留存分析方向。', directions: ['说明留存口径'], uncertainties: ['他人案例不能当成本人经历'], quote: '参考他人的留存分析案例。', kind: 'third-party-example' }) } }] }))
    })
    vi.stubGlobal('fetch', transport)
    const result = await startMaterialPreparation({ ...input, requestId: 'protocol-materials' })
    expect(result.phase).toBe('ready'); expect(result.plan!.localOnly).toBe(false)
    expect(transport).toHaveBeenCalledTimes(result.totalChunks)
    const task = (await listAiTasks()).find((item) => item.id === 'protocol-materials')!
    expect(task.actualCalls).toBe(result.totalChunks); expect(task.completedChunks).toBe(result.totalChunks)
    expect(JSON.stringify(task)).not.toContain(runtime.secret)
  })
  it('honors cancellation before the first transport and does not save a success plan', async () => {
    const transport = vi.fn(); vi.stubGlobal('fetch', transport)
    const pending = startMaterialPreparation({ ...input, requestId: 'cancel-immediately' })
    cancelMaterialPreparation('cancel-immediately')
    expect((await pending).phase).toBe('cancelled')
    expect(transport).not.toHaveBeenCalled()
  })
})
