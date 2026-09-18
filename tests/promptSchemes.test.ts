import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { activePromptSnapshot } from '../src/shared/promptEditing'
import {
  copyCurrentPromptScheme,
  createPromptScheme,
  deletePromptScheme,
  preparePromptSchemeActivation,
  promptSchemeAvailability,
  renamePromptScheme,
  updatePromptSchemeConfigurationDraft
} from '../src/shared/promptSchemes'
import { createPromptWorkspaceFromState, SYSTEM_PROMPT_SCHEME_ID, validatePromptWorkspace } from '../src/shared/promptWorkspace'
import { publishPromptSchemeVersion } from '../src/shared/promptVersions'

describe('prompt scheme management', () => {
  it('creates a named user scheme from the system default without mutating its source', () => {
    const original = createPromptWorkspaceFromState(createDefaultState(), 100)
    const systemBefore = JSON.stringify(original.versions)
    const created = createPromptScheme(original, '产品经理面试方案', 200)
    const current = created.schemes.find((item) => item.id === created.currentSchemeId)!

    expect(current).toMatchObject({ name: '产品经理面试方案', source: 'user-custom' })
    expect(created.versions.find((item) => item.schemeId === current.id)).toMatchObject({ version: 1 })
    expect(JSON.stringify(original.versions)).toBe(systemBefore)
    expect(validatePromptWorkspace(created)).toEqual([])
  })

  it('starts a new scheme from the latest system version without changing the system active version', () => {
    const original = createPromptWorkspaceFromState(createDefaultState(), 100)
    const systemScheme = original.schemes.find((item) => item.id === SYSTEM_PROMPT_SCHEME_ID)!
    const activeVersionId = systemScheme.activeVersionId
    const newer = JSON.parse(JSON.stringify(original.versions[0])) as typeof original.versions[number]
    newer.id = 'version-system-v2-test'
    newer.version = 2
    newer.snapshot.modules[0].content = '新版系统助手角色。'
    original.versions.push(newer)

    const created = createPromptScheme(original, '采用新版模板', 200)
    expect(activePromptSnapshot(created).modules[0].content).toBe('新版系统助手角色。')
    expect(original.schemes.find((item) => item.id === SYSTEM_PROMPT_SCHEME_ID)?.activeVersionId).toBe(activeVersionId)
  })

  it('copies the complete current draft into an independent V1 snapshot', () => {
    const original = createPromptWorkspaceFromState(createDefaultState(), 100)
    const edited = updatePromptSchemeConfigurationDraft(original, {
      groundingLevel: 8,
      answerLength: 'brief',
      model: { providerId: 'deepseek', model: 'deepseek-chat', temperature: 0.6, maxOutputTokens: 1200 }
    }, 200)
    const copied = copyCurrentPromptScheme(edited, '技术岗开放方案', 300)
    const copySnapshot = activePromptSnapshot(copied)

    expect(copySnapshot).toMatchObject({
      groundingLevel: 8,
      answerLength: 'brief',
      model: { providerId: 'deepseek', model: 'deepseek-chat', temperature: 0.6, maxOutputTokens: 1200 }
    })
    expect(copied.schemes.find((item) => item.id === copied.currentSchemeId)?.draft).toBeUndefined()
    expect(validatePromptWorkspace(copied)).toEqual([])
  })

  it('renames a user scheme without rewriting immutable version metadata', () => {
    const created = createPromptScheme(createPromptWorkspaceFromState(createDefaultState(), 100), '旧名称', 200)
    const current = created.schemes.find((item) => item.id === created.currentSchemeId)!
    const versionBefore = JSON.stringify(created.versions.find((item) => item.schemeId === current.id))
    const renamed = renamePromptScheme(created, current.id, '新名称', 300)

    expect(renamed.schemes.find((item) => item.id === current.id)?.name).toBe('新名称')
    expect(JSON.stringify(renamed.versions.find((item) => item.schemeId === current.id))).toBe(versionBefore)
    expect(() => renamePromptScheme(renamed, current.id, 'SparkCue 默认方案', 400)).toThrow('同名')
  })

  it('deletes only user schemes and falls back to the system scheme', () => {
    const created = createPromptScheme(createPromptWorkspaceFromState(createDefaultState(), 100), '临时方案', 200)
    const deletedId = created.currentSchemeId
    const deleted = deletePromptScheme(created, deletedId, 300)

    expect(deleted.currentSchemeId).toBe(SYSTEM_PROMPT_SCHEME_ID)
    expect(deleted.schemes.some((item) => item.id === deletedId)).toBe(false)
    expect(deleted.versions.some((item) => item.schemeId === deletedId)).toBe(false)
    expect(() => deletePromptScheme(deleted, SYSTEM_PROMPT_SCHEME_ID, 400)).toThrow('不能删除')
  })

  it('keeps model drafts out of formal activation and rejects an unavailable provider after publication', () => {
    const state = createDefaultState()
    const base = createPromptWorkspaceFromState(state, 100)
    const edited = updatePromptSchemeConfigurationDraft(base, {
      model: { providerId: 'deepseek', model: 'deepseek-chat' }
    }, 200)

    const draftIgnored = promptSchemeAvailability(edited, edited.currentSchemeId, state.providers)
    expect(draftIgnored).toMatchObject({ available: true, provider: { id: 'mock' } })
    const published = publishPromptSchemeVersion(edited, '切换到 DeepSeek', 250).workspace
    const unavailable = promptSchemeAvailability(published, published.currentSchemeId, state.providers)
    expect(unavailable).toMatchObject({ available: false })
    expect(unavailable.message).toContain('API Key')
    expect(() => preparePromptSchemeActivation(published, published.currentSchemeId, state.providers, 300)).toThrow('API Key')
    expect(base.currentSchemeId).toBe(SYSTEM_PROMPT_SCHEME_ID)
  })

  it('returns the exact scheme model and keeps API key state outside the workspace', () => {
    const state = createDefaultState()
    state.providers.find((item) => item.id === 'deepseek')!.hasApiKey = true
    const base = createPromptWorkspaceFromState(state, 100)
    const edited = updatePromptSchemeConfigurationDraft(base, {
      groundingLevel: 7,
      answerLength: 'standard',
      model: { providerId: 'deepseek', model: 'deepseek-chat', temperature: 0.45, maxOutputTokens: 1500 }
    }, 200)
    const published = publishPromptSchemeVersion(edited, '发布正式模型配置', 250).workspace
    const activation = preparePromptSchemeActivation(published, published.currentSchemeId, state.providers, 300)

    expect(activation.snapshot).toMatchObject({
      groundingLevel: 7,
      answerLength: 'standard',
      model: { providerId: 'deepseek', model: 'deepseek-chat', temperature: 0.45, maxOutputTokens: 1500 }
    })
    expect(activation.provider.hasApiKey).toBe(true)
    expect(JSON.stringify(activation.workspace)).not.toContain('hasApiKey')
    expect(JSON.stringify(activation.workspace)).not.toContain('apiKey')
    expect(validatePromptWorkspace(activation.workspace)).toEqual([])
  })
})
