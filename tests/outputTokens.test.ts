import { describe, it, expect } from 'vitest'
import { MAX_OUTPUT_TOKENS, validOutputTokens, normalizeOutputTokens, knownModelOutputLimit, isTruncatedFinishReason, preparationTimeoutMs } from '../src/shared/outputTokens'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { installNaturalAnswerScheme, NATURAL_SCHEME_ID } from '../src/shared/prompts/naturalAnswerPrompts'
import { currentPromptConfiguration, effectivePromptSnapshot, migratePromptConfiguration, revisePromptConfiguration, validateCurrentPromptSnapshot } from '../src/shared/promptConfiguration'
import { upgradePreparationBudget } from '../src/shared/preparationBudgetUpgrade'
import { prepareStructuredModelRequest } from '../src/main/services/structuredModel'
import { outputTokens } from '../src/main/services/promptRuntime'
import type { GenerateAnswerRequest } from '../src/shared/types'

const model = { providerId: 'deepseek', model: 'deepseek-v4-pro', temperature: .25, maxOutputTokens: 8192 }
function oldWorkspace() { const workspace = installNaturalAnswerScheme(createPromptWorkspaceFromState(createDefaultState(), 1), model, model, 2); workspace.currentSchemeId = NATURAL_SCHEME_ID; return migratePromptConfiguration(workspace, 3).workspace }
describe('output budgets and immutable preparation migration', () => {
  it('accepts finite integer 64..384K and rejects unlimited/partial values', () => {
    for (const value of [64, 8192, 65536, MAX_OUTPUT_TOKENS]) expect(validOutputTokens(value, model)).toBe(true)
    for (const value of [0, -1, 63, 64.5, MAX_OUTPUT_TOKENS + 1, Infinity, NaN]) expect(validOutputTokens(value, model)).toBe(false)
    expect(knownModelOutputLimit(model)).toBe(MAX_OUTPUT_TOKENS)
    expect(knownModelOutputLimit({ providerId: 'custom', model: 'unknown' })).toBeUndefined()
    expect(normalizeOutputTokens(Infinity, model)).toBe(900)
    expect(normalizeOutputTokens(999999, model)).toBe(MAX_OUTPUT_TOKENS)
    expect(preparationTimeoutMs(8192)).toBe(120000)
    expect(preparationTimeoutMs(65536)).toBe(600000)
    expect(preparationTimeoutMs(MAX_OUTPUT_TOKENS)).toBe(600000)
  })
  it('adds one current revision and preserves answer budget, rules and every historical original', () => {
    const original = oldWorkspace(), before = structuredClone(original), old = currentPromptConfiguration(original)!
    const result = upgradePreparationBudget(original, undefined, 100)
    expect(currentPromptConfiguration(result.workspace)!.snapshot.naturalAnswer!.preparationModel.maxOutputTokens).toBe(65536)
    expect(currentPromptConfiguration(result.workspace)!.snapshot.model.maxOutputTokens).toBe(old.snapshot.model.maxOutputTokens)
    expect(currentPromptConfiguration(result.workspace)!.snapshot.modules).toEqual(old.snapshot.modules)
    expect(result.workspace.versions).toEqual(before.versions)
    expect(result.workspace.configuration!.revisions.slice(0, -1)).toEqual(before.configuration!.revisions)
    expect(original).toEqual(before)
    expect(upgradePreparationBudget(result.workspace, undefined, 200).changed).toBe(false)
    const restored = revisePromptConfiguration(result.workspace, { schemeId: result.workspace.currentSchemeId, snapshot: old.snapshot }, 300)
    expect(upgradePreparationBudget(restored).workspace).toBe(restored)
  })
  it('uses the actual model binding, and preserves higher/custom budgets', () => {
    const workspace = oldWorkspace()
    currentPromptConfiguration(workspace)!.snapshot.naturalAnswer!.preparationModel.providerId = 'mock'
    currentPromptConfiguration(workspace)!.snapshot.naturalAnswer!.preparationModel.model = 'demo'
    const migrated = upgradePreparationBudget(workspace, { providerId: 'deepseek', modelId: 'deepseek-v4-pro' }).workspace
    expect(currentPromptConfiguration(migrated)!.snapshot.naturalAnswer!.preparationModel.maxOutputTokens).toBe(65536)
    for (const budget of [4096, 32768, 131072]) {
      const custom = oldWorkspace(); currentPromptConfiguration(custom)!.snapshot.naturalAnswer!.preparationModel.maxOutputTokens = budget
      const next = upgradePreparationBudget(custom).workspace
      expect(next.configuration!.revisions).toEqual(custom.configuration!.revisions)
    }
  })
  it('sends 64K structured requests without inflating live answer length', () => {
    const provider = { ...createDefaultState().providers[0], id: 'deepseek', model: 'deepseek-v4-pro', maxOutputTokens: 65536 }
    expect(prepareStructuredModelRequest(provider, 'request', 'test', 65536).body.max_tokens).toBe(65536)
    const request = { stage: 'final', answerLength: 'one-line' } as GenerateAnswerRequest
    expect(outputTokens(provider, request)).toBe(150)
    expect(outputTokens(provider, { ...request, stage: 'outline' })).toBe(250)
    const snapshot = effectivePromptSnapshot(oldWorkspace()); snapshot.model.maxOutputTokens = MAX_OUTPUT_TOKENS; snapshot.naturalAnswer!.preparationModel.maxOutputTokens = 65536
    expect(() => validateCurrentPromptSnapshot(snapshot)).not.toThrow()
    snapshot.model.maxOutputTokens = Infinity
    expect(() => validateCurrentPromptSnapshot(snapshot)).toThrow()
  })
  it('treats all supported truncation markers as unusable preparation output', () => {
    for (const value of ['length', 'max_tokens', 'MAX_TOKENS', 'max_output_tokens']) expect(isTruncatedFinishReason(value)).toBe(true)
    for (const value of ['stop', 'end_turn', undefined]) expect(isTruncatedFinishReason(value)).toBe(false)
  })
})
