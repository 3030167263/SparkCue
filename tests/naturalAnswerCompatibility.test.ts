import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState, validatePromptWorkspace, upgradePromptWorkspaceDefaults } from '../src/shared/promptWorkspace'
import { createSpecificityPrompts, installNaturalAnswerScheme, NATURAL_SCHEME_ID, naturalDefaultSnapshot } from '../src/shared/prompts/naturalAnswerPrompts'
import { copyCurrentPromptScheme, preparePromptSchemeActivation, updatePromptSchemeConfigurationDraft } from '../src/shared/promptSchemes'
import { ensureEditablePromptDraft, restoreGroundingPromptDefault, restorePromptModuleDefault, updateGroundingPromptDraft } from '../src/shared/promptEditing'
import { publishPromptSchemeVersion, restorePromptSchemeVersionToDraft } from '../src/shared/promptVersions'
import { FACT_FIRST_RULES } from '../src/shared/prompts/intentAnswerStrategy'

const model = { providerId: 'mock', model: 'demo-interview-model', temperature: .25, maxOutputTokens: 900 }
const original = () => createPromptWorkspaceFromState(createDefaultState(), 1)
describe('0.5.8 explicit natural scheme and immutable legacy meanings', () => {
  it('creates isolated provider lists and objects for each new state', () => {
    const first = createDefaultState(), second = createDefaultState()
    first.providers[0].model = 'changed-in-fixture'
    first.providers.push({ ...first.providers[0], id: 'fixture-only' })
    expect(second.providers[0].model).not.toBe('changed-in-fixture')
    expect(second.providers.some((provider) => provider.id === 'fixture-only')).toBe(false)
  })
  it('does not reinterpret or switch any legacy version on installation or upgrade', () => {
    const workspace = original(), before = JSON.stringify(workspace)
    const next = installNaturalAnswerScheme(workspace, model, undefined, 2)
    expect(JSON.stringify(workspace)).toBe(before)
    expect(next.currentSchemeId).toBe(workspace.currentSchemeId)
    expect(next.versions.slice(0, workspace.versions.length)).toEqual(workspace.versions)
    expect(next.versions[0].snapshot.naturalAnswer).toBeUndefined()
    expect(upgradePromptWorkspaceDefaults(next, 3).workspace.versions).toEqual(next.versions)
    expect(validatePromptWorkspace(next)).toEqual([])
  })
  it('installs idempotently without altering original model or custom contents', () => {
    const next = installNaturalAnswerScheme(original(), model, undefined, 2)
    expect(installNaturalAnswerScheme(next, { ...model, temperature: 1 }, undefined, 4)).toEqual(next)
  })
  it('keeps specificity and factual permissions independent across all ten unique templates', () => {
    const presets = createSpecificityPrompts()
    expect(new Set(Object.values(presets).map((item) => item.prompt)).size).toBe(10)
    const values = Object.values(presets)
    expect(values[0].name).toBe('具体执行')
    expect(values[9].name).toBe('发散探索')
    expect(new Set(values.map((item) => item.dimensions.materialPriority)).size).toBe(1)
    expect(new Set(values.map((item) => item.dimensions.personalFactProtection)).size).toBe(1)
    expect(values.every((item) => item.prompt.includes('不改变回答时长或个人事实权限'))).toBe(true)
  })
  it('requires explicit activation and copies/publishes/restores the new configuration', () => {
    const next = installNaturalAnswerScheme(original(), model, undefined, 2)
    const activated = preparePromptSchemeActivation(next, NATURAL_SCHEME_ID, createDefaultState().providers, 3).workspace
    expect(activated.currentSchemeId).toBe(NATURAL_SCHEME_ID)
    const copy = copyCurrentPromptScheme(activated, '我的自然口语', 4)
    const draft = ensureEditablePromptDraft(copy, 5)
    const scheme = draft.schemes.find((item) => item.id === draft.currentSchemeId)!
    scheme.draft!.snapshot.naturalAnswer!.styleMode = 'personal'
    const published = publishPromptSchemeVersion(draft, '', 6)
    expect(published.changes.some((item) => item.id === 'natural-answer')).toBe(true)
    expect(published.version.snapshot.naturalAnswer?.styleMode).toBe('personal')
    expect(published.workspace.versions.find((item) => item.id === scheme.draft?.baseVersionId)?.snapshot.naturalAnswer?.styleMode).toBe('natural')
    const restored = restorePromptSchemeVersionToDraft(published.workspace, published.version.id, 7)
    expect(restored.schemes.find((item) => item.id === restored.currentSchemeId)?.draft?.snapshot).toEqual(published.version.snapshot)
  })
  it('separates preparation model from the live model without embedding keys', () => {
    const live = { ...model, providerId: 'deepseek', model: 'deepseek-flash' }
    const snapshot = naturalDefaultSnapshot(live)
    expect(snapshot.model.model).toBe('deepseek-flash')
    expect(snapshot.naturalAnswer?.preparationModel.model).toBe('deepseek-v4-pro')
    expect(JSON.stringify(snapshot)).not.toMatch(/api[_-]?key|authorization|password/i)
    expect(naturalDefaultSnapshot({ ...model, providerId: 'anthropic', model: 'my-claude' }).naturalAnswer?.preparationModel.model).toBe('my-claude')
  })
  it('rejects malformed new policy while retaining valid legacy snapshots', () => {
    const workspace = installNaturalAnswerScheme(original(), model, undefined, 2)
    const snapshot = workspace.versions.at(-1)!.snapshot
    snapshot.naturalAnswer!.styleMode = 'bad' as never
    expect(validatePromptWorkspace(workspace)).toContain('个人口语模式无效。')
  })
  it('restores natural defaults, not legacy no-inference/explicit-STAR instructions', () => {
    const next = installNaturalAnswerScheme(original(), model, undefined, 2)
    next.currentSchemeId = NATURAL_SCHEME_ID
    const draft = updateGroundingPromptDraft(next, 1, '自定义', 3)
    const restored = restoreGroundingPromptDefault(draft, 1, 4)
    const scheme = restored.schemes.find((item) => item.id === restored.currentSchemeId)!
    expect(scheme.draft!.snapshot.groundingPrompts[1].name).toBe('具体执行')
    const restoredModule = restorePromptModuleDefault(restored, 'fact-supplement', 5)
    expect(restoredModule.schemes.find((item) => item.id === restoredModule.currentSchemeId)!.draft!.snapshot.modules.find((item) => item.id === 'fact-supplement')?.content).toBe(FACT_FIRST_RULES)
    expect(FACT_FIRST_RULES).toContain('未出现的信息是“未知”')
  })
  it('allows a policy draft without changing the immutable published version', () => {
    const next = installNaturalAnswerScheme(original(), model, undefined, 2)
    next.currentSchemeId = NATURAL_SCHEME_ID
    const changed = updatePromptSchemeConfigurationDraft(next, { naturalAnswer: { supplementPolicy: 'facts-only' } }, 3)
    expect(changed.schemes.find((item) => item.id === changed.currentSchemeId)?.draft?.snapshot.naturalAnswer?.supplementPolicy).toBe('facts-only')
    expect(changed.versions.at(-1)?.snapshot.naturalAnswer?.supplementPolicy).toBe('facts-first-inference')
    expect(() => updatePromptSchemeConfigurationDraft(original(), { naturalAnswer: { styleMode: 'personal' } }, 4)).toThrow('旧资料约束')
  })
})
