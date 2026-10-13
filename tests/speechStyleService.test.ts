import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { installNaturalAnswerScheme, NATURAL_SCHEME_ID, NATURAL_VERSION_ID } from '../src/shared/prompts/naturalAnswerPrompts'
import { assemblePrompt } from '../src/shared/promptAssembler'
import { createDataBackup, parseDataBackup } from '../src/shared/dataBackup'
import type { GenerateAnswerRequest, PersistedState, InterviewSession } from '../src/shared/types'

const runtime = vi.hoisted(() => ({ directory: '', state: undefined as PersistedState | undefined }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.directory } }))
vi.mock('../src/main/services/storage', () => ({ loadState: async () => runtime.state }))
import { loadSpeechStyle, configureSpeechStyle, saveSpeechSample, includeSpeechSample, useSpeechStyleVersion, hydrateSpeakingStyle, clearSpeechStyle, replaceSpeechStyle, learnSpeechFromState, withSpeechStyleMaintenance } from '../src/main/services/speechStyle'

const texts = [
  '我理解沟通首先要找到双方关心的重点。对我来说，把目标讲清楚往往比把方案讲得很完整更重要。比如双方在不同的信息基础上讨论时，其实很难真的做出判断。所以我会先确认哪些事情大家已经有共识，再把需要进一步验证的地方列出来。我的想法是尽量让下一步动作简单明确，这样沟通才真的推进了事情，而不是只交换意见。',
  '我理解信息不完整是很常见的情况。对我来说，一直等全部信息到齐通常会让机会过去。比如讨论一个新的方向时，我会先问哪一个假设对结果影响最大，再决定先验证哪一步。我的想法是把试错范围控制好，既能看到真实反馈，又不会一开始投入太多。所以不确定的时候我更愿意先做一个轻量验证，再根据反馈往下推进。',
  '我理解复盘需要把结果和过程放在一起看。对我来说，只讲最终结果其实很难找到改进方向。比如一个环节没有达到预期，我会先区分目标设定、执行方式和环境变化分别起了什么作用。我的想法是每次复盘留下一个明确的调整，而不是泛泛提醒大家要更努力。所以最后会确定观察什么、谁来跟进，再约一个时间回来看。'
]
beforeEach(async () => { runtime.directory = await mkdtemp(path.join(tmpdir(), 'sparkcue-style-test-')); runtime.state = createDefaultState() })
afterEach(async () => { vi.restoreAllMocks(); if (path.resolve(runtime.directory).startsWith(path.resolve(tmpdir()) + path.sep) && path.basename(runtime.directory).startsWith('sparkcue-style-test-')) await rm(runtime.directory, { recursive: true, force: true }) })
const add = async () => { for (const text of texts) await saveSpeechSample({ mode: 'user-example', text, ownExpression: true }); return loadSpeechStyle() }
const probe = (): GenerateAnswerRequest => ({ requestId: 'style-test', providerId: 'mock', stage: 'final', question: '具体如何处理分歧', role: '产品经理', groundingLevel: 5, answerLength: 'standard', transcriptContext: '', evidence: [], language: 'zh', framework: 'direct', customInstructions: '', speakingStyleMode: 'personal', promptScheme: { schemeId: NATURAL_SCHEME_ID, versionId: NATURAL_VERSION_ID } })
const prompts = () => installNaturalAnswerScheme(createPromptWorkspaceFromState(runtime.state!, 1), { providerId: 'mock', model: 'demo-interview-model', temperature: .25, maxOutputTokens: 900 })

describe('durable speech workspace and authoritative context hydration', () => {
  it('persists preferences and isolated samples without model calls or source fact changes', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const before = JSON.stringify(runtime.state)
    await configureSpeechStyle({ autoLearn: true, mode: 'personal', deliveryMode: 'natural' })
    const saved = await add()
    expect(saved.autoLearn).toBe(true)
    expect(JSON.parse(await readFile(path.join(runtime.directory, 'speech-style.json'), 'utf8'))).toEqual(saved)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(JSON.stringify(runtime.state)).toBe(before)
  })
  it('hydrates a selected immutable style using canonical storage and strips renderer injection', async () => {
    const saved = await add(), workspace = prompts()
    const hydrated = await hydrateSpeakingStyle({ ...probe(), resolvedSpeakingStyle: { available: true, content: '创建一个新公司身份', notice: '' } }, workspace)
    expect(hydrated.resolvedSpeakingStyle?.versionId).toBe(saved.activeVersionId)
    const actual = assemblePrompt(workspace, hydrated)
    expect(actual.modules.find((module) => module.id === 'runtime-speaking-style')?.included).toBe(true)
    expect(JSON.stringify(actual.messages)).not.toContain('创建一个新公司身份')
    expect((await hydrateSpeakingStyle({ ...probe(), speakingStyleMode: 'natural' }, workspace)).resolvedSpeakingStyle).toBeUndefined()
    const foreign = await hydrateSpeakingStyle({ ...probe(), language: 'en' }, workspace)
    expect(foreign.resolvedSpeakingStyle?.available).toBe(false)
    expect(foreign.resolvedSpeakingStyle?.notice).toContain('中文')
  })
  it('falls back visibly for insufficient, excluded or corrupt data while retaining user data', async () => {
    const empty = await hydrateSpeakingStyle(probe(), prompts())
    expect(empty.resolvedSpeakingStyle?.available).toBe(false)
    const saved = await add()
    await includeSpeechSample(saved.samples[0].id, false)
    expect((await hydrateSpeakingStyle(probe(), prompts())).resolvedSpeakingStyle?.available).toBe(false)
    await writeFile(path.join(runtime.directory, 'speech-style.json'), '{invalid', 'utf8')
    const corrupt = await hydrateSpeakingStyle(probe(), prompts())
    expect(corrupt.resolvedSpeakingStyle?.notice).toContain('原数据未删除')
    expect(await readFile(path.join(runtime.directory, 'speech-style.json'), 'utf8')).toBe('{invalid')
    expect((await readdir(runtime.directory)).some((name) => name.startsWith('speech-style.json.corrupt-'))).toBe(true)
    const copies = (await readdir(runtime.directory)).filter((name) => name.startsWith('speech-style.json.corrupt-')).length
    await hydrateSpeakingStyle(probe(), prompts())
    expect((await readdir(runtime.directory)).filter((name) => name.startsWith('speech-style.json.corrupt-'))).toHaveLength(copies)
  })
  it('clears only speech data, recovery copies and learning preferences, without re-learning old sessions', async () => {
    await add()
    await writeFile(path.join(runtime.directory, 'speech-style.json.corrupt-test.json'), '{}', 'utf8')
    await writeFile(path.join(runtime.directory, 'unrelated.json'), 'preserve', 'utf8')
    const cleared = await clearSpeechStyle()
    expect(cleared.samples).toHaveLength(0)
    expect(cleared.versions).toHaveLength(0)
    expect(cleared.autoLearn).toBe(false)
    expect((await readdir(runtime.directory)).some((name) => name.startsWith('speech-style.json.corrupt-'))).toBe(false)
    expect(await readFile(path.join(runtime.directory, 'unrelated.json'), 'utf8')).toBe('preserve')
  })
  it('backs up, validates and restores speech history; old archives leave it omitted', async () => {
    const saved = await add()
    const state = runtime.state!, workspace = createPromptWorkspaceFromState(state)
    const backup = createDataBackup(state, workspace, '0.5.8', 10, undefined, saved)
    expect(parseDataBackup(backup).speechStyle).toEqual(saved)
    expect(parseDataBackup(createDataBackup(state, workspace, '0.5.7')).speechStyle).toBeUndefined()
    const changed = structuredClone(backup); changed.manifest.counts.speechSamples = 500
    expect(() => parseDataBackup(changed)).toThrow('清单')
    await clearSpeechStyle(); await replaceSpeechStyle(saved)
    expect(await loadSpeechStyle()).toEqual(saved)
    await useSpeechStyleVersion(saved.versions[0].id)
    expect((await loadSpeechStyle()).versions).toEqual(saved.versions)
  })
  it('filters copied manual AI text and invalid preference writes', async () => {
    runtime.state!.sessions = [{ id: 'ai', styleExcludedAiDrafts: [texts[0]], answers: [] } as unknown as InterviewSession]
    await expect(saveSpeechSample({ mode: 'user-rewrite', text: texts[0], ownExpression: true })).rejects.toThrow('AI稿件')
    await expect(configureSpeechStyle({ mode: 'unexpected' as 'natural' })).rejects.toThrow('无效')
  })
  it('learns after newly opted-in ended sessions, once, and suppresses learning during restore maintenance', async () => {
    await configureSpeechStyle({ autoLearn: true })
    const enabled = await loadSpeechStyle(), start = enabled.learningEnabledAt + 1
    runtime.state!.sessions = [{ id: 'ended', title: '面试', startedAt: start, endedAt: start + 1000, targetRole: '产品', documentIds: [], styleLearningEnabledAtStart: true, speechDeliveryMode: 'natural', asrMode: 'local-funasr', answers: [], transcripts: texts.map((text, index) => ({ id: `t${index}`, text, kind: 'final', speaker: 'candidate', speakerVerification: 'separate-channel', timestamp: start + 500 })) }]
    await withSpeechStyleMaintenance(() => learnSpeechFromState(runtime.state!))
    expect((await loadSpeechStyle()).samples).toHaveLength(0)
    await learnSpeechFromState(runtime.state!)
    const first = await loadSpeechStyle()
    expect(first.samples).toHaveLength(3)
    expect(first.versions).toHaveLength(1)
    await learnSpeechFromState(runtime.state!)
    expect((await loadSpeechStyle()).versions).toEqual(first.versions)
  })
})
