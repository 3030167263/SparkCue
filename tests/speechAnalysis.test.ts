import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import type { PersistedState, PromptWorkspace } from '../src/shared/types'
const runtime = vi.hoisted(() => ({ directory: '', state: undefined as PersistedState | undefined, prompts: undefined as PromptWorkspace | undefined }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.directory } }))
vi.mock('../src/main/services/storage', () => ({ loadState: async () => runtime.state, getSecret: async () => 'fixture-key-not-a-cloud-secret' }))
vi.mock('../src/main/services/promptStorage', () => ({ loadPromptWorkspace: async () => runtime.prompts }))
import { configureSpeechStyle, loadSpeechStyle, saveSpeechSample, includeSpeechSample, editSpeechAnalysis, useSpeechStyleVersion } from '../src/main/services/speechStyle'
import { analyzeSpeechStyle, cancelSpeechAnalysis, previewSpeechAnalysis } from '../src/main/services/speechAnalysis'
import { parseSpeechAnalysis } from '../src/shared/speechAnalysis'
import { speechStyleContext, validateSpeechStyleWorkspace } from '../src/shared/speechStyle'
const texts = ['我理解这个问题需要先明确目标，再比较几种不同的做法。对我来说，沟通中最重要的是把双方关心的重点说清楚，所以我会先确认哪些事情已经达成共识，再解释需要补充验证的地方。这样下一步可以简单一些，也能避免因为信息不同而反复争论。', '具体来说，我通常会先了解对方为什么有这个判断，再说明我的想法。比如在信息不完整的时候，我会把假设写出来，找一个小范围验证的方法。对我来说，不是等所有信息都有了才行动，而是先确定哪个问题对结果影响最大，再决定下一步。', '我的想法是复盘的时候先把结果和过程分开看，再找到一个能调整的动作。其实只讲最终结果很难看出问题在哪里，所以我会解释当时有哪些限制，为什么这样判断，以及哪些证据后来证明需要改变。下一次再面对类似情况，就能更清楚地选择方法。']
beforeEach(async () => {
  runtime.directory = await mkdtemp(path.join(tmpdir(), 'sparkcue-analysis-test-'))
  runtime.state = createDefaultState()
  runtime.prompts = createPromptWorkspaceFromState(runtime.state)
  for (const text of texts) await saveSpeechSample({ mode: 'user-example', text, ownExpression: true })
})
afterEach(async () => { vi.unstubAllGlobals(); vi.restoreAllMocks(); if (path.resolve(runtime.directory).startsWith(path.resolve(tmpdir()) + path.sep) && path.basename(runtime.directory).startsWith('sparkcue-analysis-test-')) await rm(runtime.directory, { recursive: true, force: true }) })
async function preview() { return previewSpeechAnalysis((await loadSpeechStyle()).activeVersionId!) }
describe('optional speech semantic analysis', () => {
  it('previews without network and requires consent, while preserving the active local version', async () => {
    const fetchSpy = vi.fn(); vi.stubGlobal('fetch', fetchSpy)
    const old = await loadSpeechStyle(), before = JSON.stringify(runtime.state)
    const prepared = await preview()
    expect(fetchSpy).not.toHaveBeenCalled()
    await expect(analyzeSpeechStyle({ requestId: 'without-consent', versionId: prepared.versionId, previewHash: prepared.previewHash, confirmed: false })).rejects.toThrow('确认')
    const next = await analyzeSpeechStyle({ requestId: 'mock-analysis', versionId: prepared.versionId, previewHash: prepared.previewHash, confirmed: true })
    validateSpeechStyleWorkspace(next)
    expect(next.activeVersionId).toBe(old.activeVersionId)
    const candidate = next.versions.at(-1)!
    expect(candidate.analysis?.traits[0].sampleIds).toHaveLength(3)
    expect(JSON.stringify(candidate.analysis)).not.toContain('fixture-key-not-a-cloud-secret')
    const activated = await useSpeechStyleVersion(candidate.id)
    expect(activated.mode).toBe('personal')
    expect(speechStyleContext(candidate)).toContain('先用一句话回应重点')
    expect(JSON.stringify(runtime.state)).toBe(before)
  })
  it('invalidates a preview when samples or analysis rules change, before any request is sent', async () => {
    const prepared = await preview(), fetchSpy = vi.fn(); vi.stubGlobal('fetch', fetchSpy)
    await configureSpeechStyle({ analysisPrompt: '只比较表达结构，并为每条建议给出样本依据。' })
    await expect(analyzeSpeechStyle({ requestId: 'stale', versionId: prepared.versionId, previewHash: prepared.previewHash, confirmed: true })).rejects.toThrow('已变化')
    expect(fetchSpy).not.toHaveBeenCalled()
  })
  it('keeps edits immutable, and excluded evidence prevents reuse', async () => {
    const prepared = await preview()
    const analyzed = await analyzeSpeechStyle({ requestId: 'edit-test', versionId: prepared.versionId, previewHash: prepared.previewHash, confirmed: true })
    const base = analyzed.versions.at(-1)!, original = JSON.stringify(base)
    const edited = await editSpeechAnalysis(base.id, { summary: '本人确认后的说法。', traits: base.analysis!.traits.map((trait) => ({ ...trait, guidance: '开头更短，用一句话直接说明我的判断。' })) })
    expect(JSON.stringify(edited.versions.find((version) => version.id === base.id))).toBe(original)
    const latest = edited.versions.at(-1)!
    expect(latest.analysis?.editedByUser).toBe(true)
    await includeSpeechSample(prepared.sampleRefs[0].id, false)
    await expect(useSpeechStyleVersion(latest.id)).rejects.toThrow('样本')
  })
  it('rejects hallucinated sample links and malformed model results', () => {
    expect(() => parseSpeechAnalysis('not-json', ['a'])).toThrow('JSON')
    expect(() => parseSpeechAnalysis(JSON.stringify({ summary: '概括', traits: [{ category: 'tone', label: '自然', guidance: '自然表达', sampleIds: ['invented'] }] }), ['a'])).toThrow('依据')
  })
  it('uses identical preview/request bodies for compatible, Anthropic and Gemini adapters', async () => {
    for (const kind of ['openai-compatible', 'anthropic', 'gemini'] as const) {
      const connection = runtime.state!.providers.find((provider) => provider.id === 'mock')!
      connection.kind = kind; connection.endpoint = kind === 'gemini' ? 'https://example.invalid/v1beta' : 'https://example.invalid/v1/chat/completions'
      const prepared = await preview()
      const content = JSON.stringify({ summary: '测试分析结果', traits: [{ category: 'phrasing', label: '简短承接', guidance: '用简短自然的承接语推进回答，不重复样本事实。', sampleIds: prepared.sampleRefs.map((ref) => ref.id) }] })
      const fetchSpy = vi.fn(async (_url, init) => {
        expect(JSON.parse(init.body as string)).toEqual(prepared.providerRequest.body)
        return new Response(JSON.stringify(kind === 'anthropic' ? { content: [{ text: content }] } : kind === 'gemini' ? { candidates: [{ content: { parts: [{ text: content }] } }] } : { choices: [{ message: { content } }] }), { status: 200 })
      }); vi.stubGlobal('fetch', fetchSpy)
      const next = await analyzeSpeechStyle({ requestId: kind, versionId: prepared.versionId, previewHash: prepared.previewHash, confirmed: true })
      expect(fetchSpy).toHaveBeenCalledOnce()
      expect(next.versions.at(-1)?.analysis?.providerRequest.body).toEqual(prepared.providerRequest.body)
      expect(JSON.stringify(next)).not.toContain('fixture-key-not-a-cloud-secret')
    }
  })
  it('cancels a pending request without saving a candidate version', async () => {
    runtime.state!.providers.find((provider) => provider.id === 'mock')!.kind = 'openai-compatible'
    const prepared = await preview(), before = (await loadSpeechStyle()).versions.length
    let started!: () => void
    const entered = new Promise<void>((resolve) => { started = resolve })
    vi.stubGlobal('fetch', vi.fn((_url, init) => new Promise((_resolve, reject) => { started(); init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }) })))
    const result = analyzeSpeechStyle({ requestId: 'cancel-test', versionId: prepared.versionId, previewHash: prepared.previewHash, confirmed: true })
    await entered; cancelSpeechAnalysis('cancel-test')
    await expect(result).rejects.toThrow('已取消')
    expect((await loadSpeechStyle()).versions).toHaveLength(before)
  })
})
