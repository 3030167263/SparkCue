import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import {
  COMPATIBILITY_SYSTEM_PROMPT_VERSION_ID,
  COMPATIBILITY_TEMPLATE_REVISION,
  SYSTEM_PROMPT_SCHEME_ID,
  createPromptWorkspaceFromState,
  sanitizePromptWorkspace,
  upgradePromptWorkspaceDefaults,
  validatePromptWorkspace
} from '../src/shared/promptWorkspace'
import {
  SYSTEM_DEFAULT_PROMPT_VERSION_ID,
  SYSTEM_DEFAULT_TEMPLATE_REVISION
} from '../src/shared/prompts/defaultGroundingPrompts'
import type { PromptWorkspace } from '../src/shared/types'

function asPhase2Workspace(workspace: PromptWorkspace): PromptWorkspace {
  const phase2 = JSON.parse(JSON.stringify(workspace)) as PromptWorkspace
  const systemScheme = phase2.schemes.find((scheme) => scheme.id === SYSTEM_PROMPT_SCHEME_ID)!
  const systemVersion = phase2.versions.find((version) => version.schemeId === SYSTEM_PROMPT_SCHEME_ID)!
  systemVersion.id = COMPATIBILITY_SYSTEM_PROMPT_VERSION_ID
  systemVersion.templateRevision = COMPATIBILITY_TEMPLATE_REVISION
  systemVersion.notes = '从 SparkCue 0.5.4 行为建立的兼容基线。'
  systemVersion.snapshot.modules.forEach((module) => { module.templateRevision = COMPATIBILITY_TEMPLATE_REVISION })
  Object.values(systemVersion.snapshot.groundingPrompts).forEach((prompt) => { prompt.templateRevision = COMPATIBILITY_TEMPLATE_REVISION })
  systemScheme.activeVersionId = COMPATIBILITY_SYSTEM_PROMPT_VERSION_ID
  phase2.templateRevision = COMPATIBILITY_TEMPLATE_REVISION
  delete phase2.templateUpdate
  return phase2
}

describe('prompt workspace migration', () => {
  it('creates a valid system workspace without changing default 0.5.4 state', () => {
    const state = createDefaultState()
    const before = JSON.stringify(state)
    const workspace = createPromptWorkspaceFromState(state, 1_700_000_000_000)

    expect(JSON.stringify(state)).toBe(before)
    expect(workspace.currentSchemeId).toBe(SYSTEM_PROMPT_SCHEME_ID)
    expect(workspace.mode).toBe('basic')
    expect(workspace.reviewBeforeSend).toBe(false)
    expect(workspace.schemes).toHaveLength(1)
    expect(workspace.versions).toHaveLength(1)
    expect(workspace.versions[0]).toMatchObject({
      id: SYSTEM_DEFAULT_PROMPT_VERSION_ID,
      templateRevision: SYSTEM_DEFAULT_TEMPLATE_REVISION
    })
    expect(workspace.templateUpdate).toBeUndefined()
    expect(validatePromptWorkspace(workspace)).toEqual([])
    expect(Object.keys(workspace.versions[0].snapshot.groundingPrompts)).toHaveLength(10)
    expect(workspace.versions[0].snapshot.groundingPrompts[5].prompt).toContain('## 资料使用')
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
    expect(workspace.templateUpdate).toMatchObject({
      fromRevision: COMPATIBILITY_TEMPLATE_REVISION,
      toRevision: SYSTEM_DEFAULT_TEMPLATE_REVISION,
      availableVersionId: SYSTEM_DEFAULT_PROMPT_VERSION_ID
    })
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
    expect(currentVersion.snapshot.groundingPrompts[5].prompt).not.toContain('## 资料使用')
    expect(validatePromptWorkspace(workspace)).toEqual([])
  })

  it('adds the new system template to a Phase 2 workspace without activating it', () => {
    const phase2 = asPhase2Workspace(createPromptWorkspaceFromState(createDefaultState(), 1_700_000_000_010))
    const originalActiveVersionId = phase2.schemes[0].activeVersionId
    const originalVersion = JSON.stringify(phase2.versions[0])

    const result = upgradePromptWorkspaceDefaults(phase2, 1_700_000_000_011)
    const latest = result.workspace.versions.find((version) => version.templateRevision === SYSTEM_DEFAULT_TEMPLATE_REVISION)!

    expect(result.changed).toBe(true)
    expect(result.workspace.currentSchemeId).toBe(SYSTEM_PROMPT_SCHEME_ID)
    expect(result.workspace.schemes[0].activeVersionId).toBe(originalActiveVersionId)
    expect(JSON.stringify(result.workspace.versions.find((version) => version.id === originalActiveVersionId))).toBe(originalVersion)
    expect(latest).toMatchObject({ schemeId: SYSTEM_PROMPT_SCHEME_ID, version: 2 })
    expect(result.workspace.templateUpdate).toEqual({
      fromRevision: COMPATIBILITY_TEMPLATE_REVISION,
      toRevision: SYSTEM_DEFAULT_TEMPLATE_REVISION,
      availableVersionId: latest.id,
      detectedAt: 1_700_000_000_011
    })
    expect(validatePromptWorkspace(result.workspace)).toEqual([])
  })

  it('preserves a migrated user version and draft while detecting an update', () => {
    const state = createDefaultState()
    state.settings.customInstructions = '只讨论真实产品指标。'
    const phase2 = asPhase2Workspace(createPromptWorkspaceFromState(state, 1_700_000_000_020))
    const currentScheme = phase2.schemes.find((scheme) => scheme.id === phase2.currentSchemeId)!
    const currentVersion = phase2.versions.find((version) => version.id === currentScheme.activeVersionId)!
    currentScheme.draft = {
      baseVersionId: currentVersion.id,
      updatedAt: 1_700_000_000_021,
      snapshot: JSON.parse(JSON.stringify(currentVersion.snapshot))
    }
    currentScheme.draft.snapshot.modules[0].content = '用户尚未发布的助手角色草稿。'
    const userDataBefore = JSON.stringify({ scheme: currentScheme, version: currentVersion })

    const result = upgradePromptWorkspaceDefaults(phase2, 1_700_000_000_022)
    const upgradedScheme = result.workspace.schemes.find((scheme) => scheme.id === currentScheme.id)!
    const upgradedVersion = result.workspace.versions.find((version) => version.id === currentVersion.id)!

    expect(JSON.stringify({ scheme: upgradedScheme, version: upgradedVersion })).toBe(userDataBefore)
    expect(result.workspace.currentSchemeId).toBe(currentScheme.id)
    expect(result.workspace.templateUpdate?.fromRevision).toBe(COMPATIBILITY_TEMPLATE_REVISION)
  })

  it('is idempotent and keeps the original update detection time', () => {
    const phase2 = asPhase2Workspace(createPromptWorkspaceFromState(createDefaultState(), 1_700_000_000_030))
    const first = upgradePromptWorkspaceDefaults(phase2, 1_700_000_000_031)
    const second = upgradePromptWorkspaceDefaults(first.workspace, 1_700_000_000_099)

    expect(first.changed).toBe(true)
    expect(second.changed).toBe(false)
    expect(second.workspace).toEqual(first.workspace)
    expect(second.workspace.templateUpdate?.detectedAt).toBe(1_700_000_000_031)
    expect(new Set(second.workspace.versions.map((version) => version.id)).size).toBe(second.workspace.versions.length)
  })

  it('fills Phase 9 display preferences without changing active prompt content', () => {
    const legacy = createPromptWorkspaceFromState(createDefaultState(), 1_700_000_000_040)
    Reflect.deleteProperty(legacy, 'reviewBeforeSend')
    const before = JSON.stringify({ schemes: legacy.schemes, versions: legacy.versions })

    const upgraded = upgradePromptWorkspaceDefaults(legacy, 1_700_000_000_041)

    expect(upgraded.changed).toBe(true)
    expect(upgraded.workspace.mode).toBe('basic')
    expect(upgraded.workspace.reviewBeforeSend).toBe(false)
    expect(JSON.stringify({ schemes: upgraded.workspace.schemes, versions: upgraded.workspace.versions })).toBe(before)
    expect(validatePromptWorkspace(upgraded.workspace)).toEqual([])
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
