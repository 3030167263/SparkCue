import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createDefaultState } from '../src/shared/defaults'
const runtime = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.root } }))
vi.mock('../src/main/services/storage', () => ({ loadState: vi.fn(), saveState: vi.fn() }))
import { loadState, saveState } from '../src/main/services/storage'
import { configurePromptSnapshot, loadPromptWorkspace } from '../src/main/services/promptStorage'
import { currentPromptConfiguration, effectivePromptSnapshot } from '../src/shared/promptConfiguration'
describe('atomic immediate configuration transaction', () => {
  beforeEach(async () => { runtime.root = await mkdtemp(path.join(tmpdir(), 'sparkcue-config-')); vi.mocked(loadState).mockResolvedValue(createDefaultState()); vi.mocked(saveState).mockResolvedValue() })
  afterEach(async () => { await rm(runtime.root, { recursive: true, force: true }) })
  it('saves without a key and preserves historical versions', async () => {
    const previous = await loadPromptWorkspace(), snapshot = effectivePromptSnapshot(previous)
    snapshot.model.providerId = 'deepseek'; snapshot.model.model = 'chosen-but-unverified'
    const result = await configurePromptSnapshot({ schemeId: previous.currentSchemeId, baseRevision: currentPromptConfiguration(previous)?.id, snapshot })
    expect(result.settings.modelBindings?.answer?.modelId).toBe('chosen-but-unverified')
    expect(effectivePromptSnapshot(await loadPromptWorkspace()).model.model).toBe('chosen-but-unverified')
    expect(result.workspace.versions.slice(0, previous.versions.length)).toEqual(previous.versions)
  })
  it('rolls back Prompt activation on settings write failure and leaves failed input reusable', async () => {
    const previous = await loadPromptWorkspace(), snapshot = effectivePromptSnapshot(previous)
    snapshot.answerLength = 'brief'
    vi.mocked(saveState).mockRejectedValueOnce(new Error('injected disk failure'))
    await expect(configurePromptSnapshot({ schemeId: previous.currentSchemeId, snapshot })).rejects.toThrow('disk failure')
    expect((await loadPromptWorkspace()).configuration).toEqual(previous.configuration)
    const retried = await configurePromptSnapshot({ schemeId: previous.currentSchemeId, snapshot })
    expect(effectivePromptSnapshot(retried.workspace).answerLength).toBe('brief')
  })
  it('changes inference alone without overwriting live level, length or newer model settings', async () => {
    const workspace = await loadPromptWorkspace(), state = createDefaultState()
    state.settings.groundingLevel = 9; state.settings.answerLength = 'detailed'
    vi.mocked(loadState).mockResolvedValue(state)
    // The initial default scheme may not contain natural settings. Install a
    // natural configuration through the same public save transaction first.
    const { naturalDefaultSnapshot } = await import('../src/shared/prompts/naturalAnswerPrompts')
    const installed = await configurePromptSnapshot({ schemeId: workspace.currentSchemeId, snapshot: naturalDefaultSnapshot({ providerId: 'mock', model: 'demo-interview-model', temperature: .25, maxOutputTokens: 900 }) })
    vi.mocked(saveState).mockClear()
    const result = await configurePromptSnapshot({ schemeId: installed.workspace.currentSchemeId, baseRevision: 'stale-renderer', inferencePolicy: 'facts-only' })
    expect(result.settings.groundingLevel).toBe(9)
    expect(result.settings.answerLength).toBe('detailed')
    expect(effectivePromptSnapshot(result.workspace).naturalAnswer?.supplementPolicy).toBe('facts-only')
    expect(saveState).not.toHaveBeenCalled()
  })
})
