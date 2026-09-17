import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import {
  SYSTEM_PROMPT_SCHEME_ID,
  createPromptWorkspaceFromState,
  sanitizePromptWorkspace,
  validatePromptWorkspace
} from '../src/shared/promptWorkspace'
import type { PromptWorkspace } from '../src/shared/types'

describe('prompt workspace migration', () => {
  it('creates a valid system workspace without changing default 0.5.4 state', () => {
    const state = createDefaultState()
    const before = JSON.stringify(state)
    const workspace = createPromptWorkspaceFromState(state, 1_700_000_000_000)

    expect(JSON.stringify(state)).toBe(before)
    expect(workspace.currentSchemeId).toBe(SYSTEM_PROMPT_SCHEME_ID)
    expect(workspace.schemes).toHaveLength(1)
    expect(workspace.versions).toHaveLength(1)
    expect(validatePromptWorkspace(workspace)).toEqual([])
    expect(Object.keys(workspace.versions[0].snapshot.groundingPrompts)).toHaveLength(10)
  })

  it('preserves customized 0.5.4 answer settings in a separate user scheme', () => {
    const state = createDefaultState()
    state.settings.activeProviderId = 'deepseek'
    state.settings.answerLength = 'brief'
    state.settings.groundingLevel = 8
    state.settings.customInstructions = '优先回答产品指标。'
    const provider = state.providers.find((item) => item.id === 'deepseek')!
    provider.model = 'deepseek-custom'
    provider.temperature = 0.6
    provider.maxOutputTokens = 1200

    const workspace = createPromptWorkspaceFromState(state, 1_700_000_000_001)
    const currentScheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)!
    const currentVersion = workspace.versions.find((item) => item.id === currentScheme.activeVersionId)!

    expect(currentScheme).toMatchObject({ name: '从 0.5.4 迁移', source: 'user-custom' })
    expect(currentVersion.snapshot).toMatchObject({
      groundingLevel: 8,
      answerLength: 'brief',
      model: {
        providerId: 'deepseek',
        model: 'deepseek-custom',
        temperature: 0.6,
        maxOutputTokens: 1200
      }
    })
    expect(currentVersion.snapshot.modules.find((item) => item.id === 'user-instructions')).toMatchObject({
      content: '优先回答产品指标。',
      origin: 'user-custom'
    })
    expect(validatePromptWorkspace(workspace)).toEqual([])
  })

  it('reports broken references and duplicate identifiers', () => {
    const workspace = createPromptWorkspaceFromState(createDefaultState(), 1_700_000_000_002)
    workspace.schemes.push({ ...workspace.schemes[0] })
    workspace.currentSchemeId = 'missing-scheme'

    expect(validatePromptWorkspace(workspace)).toEqual(expect.arrayContaining([
      'Prompt 方案 ID 为空或重复。',
      '当前 Prompt 方案不存在。'
    ]))
  })

  it('removes secret-shaped fields before persistence', () => {
    const workspace = createPromptWorkspaceFromState(createDefaultState(), 1_700_000_000_003) as PromptWorkspace & {
      apiKey?: string
      nested?: { authorization?: string; secret?: string; safe: string }
    }
    workspace.apiKey = 'should-not-survive'
    workspace.nested = {
      authorization: 'Bearer should-not-survive',
      secret: 'should-not-survive',
      safe: 'preserved'
    }

    const sanitized = sanitizePromptWorkspace(workspace) as PromptWorkspace & {
      apiKey?: string
      nested?: { authorization?: string; secret?: string; safe: string }
    }
    expect(sanitized.apiKey).toBeUndefined()
    expect(sanitized.nested).toEqual({ safe: 'preserved' })
    expect(JSON.stringify(sanitized)).not.toContain('should-not-survive')
  })
})
