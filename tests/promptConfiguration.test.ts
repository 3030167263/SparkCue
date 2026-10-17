import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { ensureEditablePromptDraft } from '../src/shared/promptEditing'
import { currentPromptConfiguration, effectivePromptSnapshot, migratePromptConfiguration, revisePromptConfiguration, validateCurrentPromptSnapshot } from '../src/shared/promptConfiguration'
import { preparePromptExecution } from '../src/main/services/promptRuntime'
import type { GenerateAnswerRequest } from '../src/shared/types'
import { copyCurrentPromptScheme } from '../src/shared/promptSchemes'
import { installNaturalAnswerScheme, NATURAL_SCHEME_ID } from '../src/shared/prompts/naturalAnswerPrompts'

describe('immediate Prompt configurations', () => {
  it('initializes newly installed defaults without treating activation as a custom edit', () => {
    const existing = migratePromptConfiguration(createPromptWorkspaceFromState(createDefaultState(), 1), 2).workspace
    const originalRevision = structuredClone(currentPromptConfiguration(existing))
    const installed = installNaturalAnswerScheme(existing, effectivePromptSnapshot(existing).model, undefined, 3)
    const migrated = migratePromptConfiguration(installed, 4).workspace
    expect(currentPromptConfiguration(migrated, existing.currentSchemeId)).toEqual(originalRevision)
    const activated = revisePromptConfiguration(migrated, { schemeId: NATURAL_SCHEME_ID, snapshot: effectivePromptSnapshot(migrated, NATURAL_SCHEME_ID) }, 5)
    expect(activated.currentSchemeId).toBe(NATURAL_SCHEME_ID)
    expect(activated.schemes).toHaveLength(installed.schemes.length)
    expect(currentPromptConfiguration(activated)?.snapshot.naturalAnswer).toBeDefined()
    expect(migratePromptConfiguration(activated, 6).changed).toBe(false)
    expect(activated.versions).toEqual(installed.versions)
  })
  it('archives old unapplied changes without activating or losing them; migration is idempotent', () => {
    const workspace = ensureEditablePromptDraft(createPromptWorkspaceFromState(createDefaultState(), 1), 2)
    const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)!
    scheme.draft!.snapshot.groundingPrompts[5].prompt = '未应用的专属规则'
    const previous = JSON.stringify(workspace.versions)
    const result = migratePromptConfiguration(workspace, 3)
    expect(JSON.stringify(result.workspace.versions)).toBe(previous)
    expect(effectivePromptSnapshot(result.workspace).groundingPrompts[5].prompt).not.toBe('未应用的专属规则')
    expect(result.workspace.configuration!.archivedDrafts[0].draft.snapshot.groundingPrompts[5].prompt).toBe('未应用的专属规则')
    expect(result.workspace.schemes.find((item) => item.id === scheme.id)!.draft).toBeUndefined()
    expect(migratePromptConfiguration(result.workspace).changed).toBe(false)
  })
  it('copies system defaults on edit, freezes every save and groups continuous changes', () => {
    const original = migratePromptConfiguration(createPromptWorkspaceFromState(createDefaultState(), 1), 2).workspace
    const snapshot = effectivePromptSnapshot(original); snapshot.groundingPrompts[5].prompt = '第一处修改'
    const one = revisePromptConfiguration(original, { schemeId: original.currentSchemeId, snapshot }, 100)
    expect(one.currentSchemeId).not.toBe(original.currentSchemeId)
    expect(JSON.stringify(original.versions)).toBe(JSON.stringify(one.versions.slice(0, original.versions.length)))
    const first = currentPromptConfiguration(one)!
    const secondSnapshot = effectivePromptSnapshot(one); secondSnapshot.groundingPrompts[5].prompt = '第二处修改'
    const two = revisePromptConfiguration(one, { schemeId: one.currentSchemeId, baseRevision: first.id, snapshot: secondSnapshot }, 500)
    expect(currentPromptConfiguration(two)!.checkpointId).toBe(first.checkpointId)
    expect(two.configuration!.revisions.find((item) => item.id === first.id)!.snapshot.groundingPrompts[5].prompt).toBe('第一处修改')
    const thirdSnapshot = effectivePromptSnapshot(two); thirdSnapshot.model.temperature = 0.8
    const three = revisePromptConfiguration(two, { schemeId: two.currentSchemeId, snapshot: thirdSnapshot }, 20_000)
    expect(currentPromptConfiguration(three)!.checkpointId).not.toBe(first.checkpointId)
    const copied = copyCurrentPromptScheme(three, '复制当前有效配置', 21_000)
    expect(effectivePromptSnapshot(copied).model.temperature).toBe(.8)
    expect(effectivePromptSnapshot(copied).groundingPrompts[5].prompt).toBe('第二处修改')
    const restored = revisePromptConfiguration(two, { schemeId: two.currentSchemeId, snapshot: first.snapshot, notes: '恢复历史设置' }, 600)
    expect(currentPromptConfiguration(restored)!.checkpointId).not.toBe(first.checkpointId)
    expect(restored.configuration!.revisions.find((item) => item.id === first.id)).toEqual(first)
  })
  it('rejects incomplete values and stale revision writes without overwriting saved values', () => {
    const workspace = migratePromptConfiguration(createPromptWorkspaceFromState(createDefaultState())).workspace
    const snapshot = effectivePromptSnapshot(workspace)
    snapshot.model.maxOutputTokens = 0
    expect(() => validateCurrentPromptSnapshot(snapshot)).toThrow('64')
    expect(effectivePromptSnapshot(workspace).model.maxOutputTokens).toBeGreaterThan(0)
    snapshot.model.maxOutputTokens = 900
    expect(() => revisePromptConfiguration(workspace, { schemeId: workspace.currentSchemeId, baseRevision: 'stale', snapshot })).toThrow('另一处')
  })
  it('allows configuring an unkeyed provider; frozen revisions keep the actual request unchanged', () => {
    const state = createDefaultState()
    state.settings.modelBindings = { answer: { providerId: 'deepseek', modelId: 'next-model' } }
    const original = migratePromptConfiguration(createPromptWorkspaceFromState(state)).workspace
    const snapshot = effectivePromptSnapshot(original); snapshot.model.providerId = 'deepseek'; snapshot.model.model = 'frozen-model'
    const workspace = revisePromptConfiguration(original, { schemeId: original.currentSchemeId, snapshot })
    const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)!
    const request: GenerateAnswerRequest = { requestId: 'freeze', providerId: 'deepseek', question: '介绍项目', role: '产品', stage: 'final', answerLength: 'brief', groundingLevel: 3, transcriptContext: '', evidence: [], customInstructions: '', language: 'zh', framework: 'direct', promptScheme: { schemeId: scheme.id, versionId: scheme.activeVersionId, configurationRevision: currentPromptConfiguration(workspace)!.id } }
    const before = preparePromptExecution(workspace, state, request)
    const next = effectivePromptSnapshot(workspace); next.model.model = 'later-model'
    const changed = revisePromptConfiguration(workspace, { schemeId: scheme.id, snapshot: next })
    expect(preparePromptExecution(changed, state, request).body).toEqual(before.body)
    expect(before.body.model).toBe('frozen-model')
  })
})
