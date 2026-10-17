import { describe, expect, it } from 'vitest'
import { ANSWER_DETAIL, ANSWER_DETAIL_OPTIONS, answerDetailRule, isAnswerDetail } from '../src/shared/answerDetail'
import { outputTokens } from '../src/main/services/promptRuntime'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { assemblePrompt } from '../src/shared/promptAssembler'
import { validateCurrentPromptSnapshot } from '../src/shared/promptConfiguration'
import type { GenerateAnswerRequest } from '../src/shared/types'
const request: GenerateAnswerRequest = { requestId: 'detail', providerId: 'mock', question: '你会怎么验证需求', role: '产品经理', stage: 'final', answerLength: 'standard', groundingLevel: 5, transcriptContext: '', evidence: [], customInstructions: '', language: 'zh', framework: 'direct' }
describe('content-oriented answer detail', () => {
  it('does not reuse an AI-authored strategy for a different JD or missing source material', () => {
    const state = createDefaultState(), workspace = createPromptWorkspaceFromState(state)
    const snapshot = workspace.versions[0].snapshot
    snapshot.modules.push({ ...snapshot.modules[0], id: 'ai-interview-strategy', key: 'ai-interview-strategy', category: 'answer', content: '本场策略内容，不得误用到其他岗位。', sourceScope: { jobDescriptionId: 'jd', resumeIds: ['cv'], materialIds: ['mat'] } })
    const forInterview = { ...request, candidateContext: { sourceDocumentIds: ['cv'], facts: [] }, materialContext: { jobDescriptionId: 'jd', documentIds: ['mat'] } }
    const included = (req: GenerateAnswerRequest) => assemblePrompt(workspace, req).modules.find((module) => module.id === 'ai-interview-strategy')!.included
    expect(included(forInterview)).toBe(true)
    expect(included({ ...forInterview, materialContext: { jobDescriptionId: 'other-jd', documentIds: ['mat'] } })).toBe(false)
    expect(included({ ...forInterview, materialContext: { jobDescriptionId: 'jd', documentIds: [] } })).toBe(false)
  })
  it('has six distinct content instructions and retains historical IDs', () => {
    expect(ANSWER_DETAIL_OPTIONS).toHaveLength(6)
    expect(new Set(Object.values(ANSWER_DETAIL).map((item) => item.rule)).size).toBe(6)
    expect(['brief', 'standard', 'detailed'].every(isAnswerDetail)).toBe(true)
    expect(isAnswerDetail('maximum')).toBe(false)
  })
  for (const { value, label } of ANSWER_DETAIL_OPTIONS) it(`persists and transparently sends ${value}`, () => {
    const state = createDefaultState(), workspace = createPromptWorkspaceFromState(state)
    const snapshot = workspace.versions[0].snapshot; snapshot.answerLength = value
    expect(() => validateCurrentPromptSnapshot(snapshot)).not.toThrow()
    const assembled = assemblePrompt(workspace, { ...request, answerLength: value })
    expect(assembled.messages.some((item) => item.content.includes(label))).toBe(true)
    expect(assembled.modules.some((item) => item.id === 'runtime-output' && item.content.includes('不放宽个人事实边界'))).toBe(true)
  })
  it('does not override output token limits and keeps the outline budget', () => {
    const provider = { ...createDefaultState().providers[0], maxOutputTokens: 1800 }
    expect(outputTokens(provider, { ...request, answerLength: 'deep' })).toBe(1600)
    expect(outputTokens({ ...provider, maxOutputTokens: 600 }, { ...request, answerLength: 'deep' }, true)).toBe(600)
    expect(outputTokens(provider, { ...request, answerLength: 'one-line' })).toBe(150)
    expect(outputTokens(provider, { ...request, answerLength: 'deep', stage: 'outline' })).toBe(250)
    expect(answerDetailRule({ ...request, interactionMode: 'chat' })).toContain('不是答辩')
  })
})
