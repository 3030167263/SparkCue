import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { GenerateAnswerRequest, PersistedState, PromptWorkspace, StreamChunk } from '../src/shared/types'
import { createDefaultState } from '../src/shared/defaults'
import { updateGroundingPromptDraft } from '../src/shared/promptEditing'
import { createPromptScheme } from '../src/shared/promptSchemes'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'

const runtime = vi.hoisted(() => ({
  state: undefined as PersistedState | undefined,
  workspace: undefined as PromptWorkspace | undefined,
  secret: ''
}))

vi.mock('../src/main/services/storage', () => ({
  loadState: async () => runtime.state,
  getSecret: async () => runtime.secret
}))

vi.mock('../src/main/services/promptStorage', () => ({
  loadPromptWorkspace: async () => runtime.workspace
}))

import { cancelAnswer, generatePromptTest } from '../src/main/services/llm'

function request(requestId: string, providerId = 'mock'): GenerateAnswerRequest {
  const scheme = runtime.workspace?.schemes.find((item) => item.id === runtime.workspace?.currentSchemeId)
  if (!scheme) throw new Error('测试方案没有初始化')
  return {
    requestId,
    providerId,
    stage: 'final',
    interactionMode: 'question',
    dialogueAct: 'question',
    question: '请介绍一次最相关的产品经历。',
    role: '产品经理',
    answerLength: 'brief',
    groundingLevel: 5,
    transcriptContext: '此前讨论了岗位职责。',
    evidence: [{ documentId: 'jd', documentName: '产品经理 JD', documentType: 'job-description', quote: '负责跨团队协作。', score: .9 }],
    candidateContext: { facts: ['CV-TEST · 项目经历：负责智能体产品验证。'], sourceDocumentIds: ['cv'] },
    customInstructions: '',
    language: 'zh',
    framework: 'direct',
    promptScheme: { schemeId: scheme.id, versionId: scheme.activeVersionId }
  }
}

function captureWindow(chunks: StreamChunk[]): BrowserWindow {
  return {
    isDestroyed: () => false,
    webContents: { send: (_channel: string, chunk: StreamChunk) => chunks.push(chunk) }
  } as unknown as BrowserWindow
}

describe('Prompt sandbox generation', () => {
  beforeEach(() => {
    const state = createDefaultState()
    runtime.state = state
    runtime.workspace = createPromptWorkspaceFromState(state, 100)
    runtime.secret = ''
  })

  it('streams an unpublished draft and returns the exact draft trace', async () => {
    runtime.workspace = updateGroundingPromptDraft(
      createPromptScheme(runtime.workspace!, 'Phase 8 草稿测试', 200),
      5,
      '# Phase 8 草稿专属规则\n只用于 Prompt 测试。',
      300
    )
    const chunks: StreamChunk[] = []
    await generatePromptTest(captureWindow(chunks), { source: 'draft', request: request('draft-test') })

    const completed = chunks.find((chunk) => chunk.requestId === 'draft-test' && chunk.done)
    expect(chunks.filter((chunk) => chunk.text).length).toBeGreaterThan(3)
    expect(completed?.error).toBeUndefined()
    expect(completed?.promptTrace?.versionSource).toBe('draft')
    expect(completed?.promptTrace?.messages.map((item) => item.content).join('\n')).toContain('Phase 8 草稿专属规则')
  }, 10_000)

  it('cancels a running sandbox stream without emitting a false completion', async () => {
    const chunks: StreamChunk[] = []
    const running = generatePromptTest(captureWindow(chunks), { source: 'published', request: request('cancel-test') })
    await new Promise((resolve) => setTimeout(resolve, 70))
    cancelAnswer('cancel-test')
    await running

    expect(chunks.some((chunk) => chunk.requestId === 'cancel-test' && chunk.text)).toBe(true)
    expect(chunks.some((chunk) => chunk.requestId === 'cancel-test' && chunk.done)).toBe(false)
  }, 10_000)

  it('returns provider errors to the sandbox without touching interview sessions', async () => {
    const initialSessions = runtime.state!.sessions
    runtime.state!.providers.push({
      id: 'missing-key',
      name: 'Missing Key',
      kind: 'openai-compatible',
      endpoint: 'https://example.invalid/chat/completions',
      model: 'missing-key',
      enabled: true,
      temperature: .2,
      maxOutputTokens: 500
    })
    const chunks: StreamChunk[] = []
    await generatePromptTest(captureWindow(chunks), { source: 'published', request: request('error-test', 'missing-key') })

    const completed = chunks.find((chunk) => chunk.requestId === 'error-test' && chunk.done)
    expect(completed?.error).toContain('API Key')
    expect(completed?.promptTrace).toBeDefined()
    expect(runtime.state!.sessions).toBe(initialSessions)
    expect(runtime.state!.sessions).toHaveLength(0)
  })
})
