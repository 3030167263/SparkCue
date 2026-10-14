import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { activePromptScheme, ensureEditablePromptDraft, updatePromptModuleDraft } from '../src/shared/promptEditing'
import { updatePromptSchemeConfigurationDraft, publishedPromptSchemeSnapshot } from '../src/shared/promptSchemes'
import { preparePromptQuickApply } from '../src/shared/promptQuickApply'

describe('ordinary settings save and apply', () => {
  const state = createDefaultState()
  it('copies a default before editing, publishes changes and preserves immutable originals', () => {
    const original = createPromptWorkspaceFromState(state, 1)
    const baseline = JSON.stringify(original)
    const draft = updatePromptSchemeConfigurationDraft(original, { answerLength: 'brief', groundingLevel: 8 }, 2)
    const next = preparePromptQuickApply(draft, state.providers, 3)
    expect(activePromptScheme(next).source).toBe('user-custom')
    expect(activePromptScheme(next).draft).toBeUndefined()
    expect(publishedPromptSchemeSnapshot(next, next.currentSchemeId)).toMatchObject({ answerLength: 'brief', groundingLevel: 8 })
    expect(JSON.stringify(original)).toBe(baseline)
    expect(next.versions.filter((v) => v.schemeId === next.currentSchemeId)).toHaveLength(2)
  })
  it('does not create repeated versions for unchanged drafts or repeated saves', () => {
    const draft = ensureEditablePromptDraft(createPromptWorkspaceFromState(state, 1), 2)
    const next = preparePromptQuickApply(draft, state.providers, 3)
    expect(next.versions).toHaveLength(draft.versions.length)
    expect(preparePromptQuickApply(next, state.providers, 4).versions).toEqual(next.versions)
  })
  it('does not mutate or publish the original draft when activation is unavailable', () => {
    const draft = updatePromptSchemeConfigurationDraft(createPromptWorkspaceFromState(state, 1), { model: { providerId: 'deepseek' } }, 2)
    const baseline = JSON.stringify(draft)
    expect(() => preparePromptQuickApply(draft, state.providers, 3)).toThrow('API Key')
    expect(JSON.stringify(draft)).toBe(baseline)
  })
  it('includes explicitly continued advanced draft changes rather than silently discarding them', () => {
    const draft = updatePromptModuleDraft(createPromptWorkspaceFromState(state, 1), 'user-instructions', { content: '先讲结论，再讲理由。' }, 2)
    const continued = updatePromptSchemeConfigurationDraft(draft, { answerLength: 'brief' }, 3)
    const next = preparePromptQuickApply(continued, state.providers, 4)
    expect(publishedPromptSchemeSnapshot(next, next.currentSchemeId).modules.find((m) => m.id === 'user-instructions')?.content).toBe('先讲结论，再讲理由。')
  })
})
