import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { updateGroundingPromptDraft } from '../src/shared/promptEditing'
import { createPromptScheme, updatePromptSchemeConfigurationDraft } from '../src/shared/promptSchemes'
import {
  copyPromptSchemeVersion,
  deletePromptSchemeVersion,
  discardPromptSchemeDraft,
  promptSchemeVersions,
  publishPromptSchemeVersion,
  restorePromptSchemeVersionToDraft,
  setPromptSchemeActiveVersion,
  summarizePromptVersionChanges
} from '../src/shared/promptVersions'
import { createPromptWorkspaceFromState, validatePromptWorkspace } from '../src/shared/promptWorkspace'

function userWorkspace() {
  return createPromptScheme(createPromptWorkspaceFromState(createDefaultState(), 100), '版本测试方案', 200)
}

describe('prompt scheme version history', () => {
  it('publishes an immutable incrementing version and removes the draft', () => {
    const base = userWorkspace()
    const edited = updatePromptSchemeConfigurationDraft(base, { groundingLevel: 8, answerLength: 'brief' }, 300)
    const v1Before = JSON.stringify(promptSchemeVersions(edited)[0])
    const published = publishPromptSchemeVersion(edited, '调整资料边界与回答长度', 400)

    expect(published.version).toMatchObject({ version: 2, notes: '调整资料边界与回答长度' })
    expect(published.changes.map((item) => item.id)).toEqual(expect.arrayContaining(['default-grounding', 'answer-length']))
    expect(published.changes.find((item) => item.id === 'answer-length')?.detail).toBe('详细 · 60 秒 → 简短提示')
    expect(JSON.stringify(promptSchemeVersions(published.workspace).find((item) => item.version === 1))).toBe(v1Before)
    expect(published.workspace.schemes.find((item) => item.id === published.workspace.currentSchemeId)?.draft).toBeUndefined()
    expect(validatePromptWorkspace(published.workspace)).toEqual([])
  })

  it('generates module-level notes and never publishes an identical draft', () => {
    const base = userWorkspace()
    const unchanged = restorePromptSchemeVersionToDraft(base, promptSchemeVersions(base)[0].id, 300)
    expect(() => publishPromptSchemeVersion(unchanged, '', 400)).toThrow('完全一致')

    const edited = updateGroundingPromptDraft(base, 6, `${promptSchemeVersions(base)[0].snapshot.groundingPrompts[6].prompt}\n补充测试规则。`, 500)
    const published = publishPromptSchemeVersion(edited, '', 600)
    expect(published.version.notes).toContain('松紧度 6')
    expect(published.changes).toContainEqual(expect.objectContaining({ id: 'grounding-6' }))
  })

  it('switches to an old immutable version only when no draft is pending', () => {
    const edited = updatePromptSchemeConfigurationDraft(userWorkspace(), { groundingLevel: 9 }, 300)
    const published = publishPromptSchemeVersion(edited, '', 400).workspace
    const versions = promptSchemeVersions(published)
    const switched = setPromptSchemeActiveVersion(published, versions.find((item) => item.version === 1)!.id, 500)

    expect(switched.schemes.find((item) => item.id === switched.currentSchemeId)?.activeVersionId).toBe(versions.find((item) => item.version === 1)!.id)
    const withDraft = restorePromptSchemeVersionToDraft(switched, versions[0].id, 600)
    expect(() => setPromptSchemeActiveVersion(withDraft, versions[0].id, 700)).toThrow('未发布草稿')
  })

  it('restores a version to a replaceable draft and supports discarding it', () => {
    const edited = updatePromptSchemeConfigurationDraft(userWorkspace(), { groundingLevel: 10 }, 300)
    const published = publishPromptSchemeVersion(edited, '', 400).workspace
    const v1 = promptSchemeVersions(published).find((item) => item.version === 1)!
    const restored = restorePromptSchemeVersionToDraft(published, v1.id, 500)

    expect(restored.schemes.find((item) => item.id === restored.currentSchemeId)?.draft).toMatchObject({ baseVersionId: v1.id })
    expect(restored.schemes.find((item) => item.id === restored.currentSchemeId)?.draft?.snapshot.groundingLevel).toBe(v1.snapshot.groundingLevel)
    expect(discardPromptSchemeDraft(restored, 600).schemes.find((item) => item.id === restored.currentSchemeId)?.draft).toBeUndefined()
  })

  it('keeps the restored draft template source when publishing a later version', () => {
    const edited = updatePromptSchemeConfigurationDraft(userWorkspace(), { groundingLevel: 10 }, 300)
    const published = publishPromptSchemeVersion(edited, '', 400).workspace
    const v1 = promptSchemeVersions(published).find((item) => item.version === 1)!
    v1.templateRevision = 'legacy-template-v1'
    const restored = restorePromptSchemeVersionToDraft(published, v1.id, 500)
    const changed = updatePromptSchemeConfigurationDraft(restored, { answerLength: 'brief' }, 600)
    const v3 = publishPromptSchemeVersion(changed, '', 700).version

    expect(v3.version).toBe(3)
    expect(v3.templateRevision).toBe('legacy-template-v1')
  })

  it('copies any version into an independent user scheme', () => {
    const base = userWorkspace()
    const sourceVersion = promptSchemeVersions(base)[0]
    const copied = copyPromptSchemeVersion(base, sourceVersion.id, '旧版本副本', 300)
    const copiedVersion = promptSchemeVersions(copied)[0]

    expect(copied.schemes.find((item) => item.id === copied.currentSchemeId)).toMatchObject({ name: '旧版本副本', source: 'user-custom' })
    expect(copiedVersion.version).toBe(1)
    expect(copiedVersion.snapshot).toEqual(sourceVersion.snapshot)
    expect(copiedVersion.snapshot).not.toBe(sourceVersion.snapshot)
  })

  it('protects system, active and draft-base versions from deletion', () => {
    const system = createPromptWorkspaceFromState(createDefaultState(), 100)
    expect(() => deletePromptSchemeVersion(system, promptSchemeVersions(system)[0].id, 200)).toThrow('系统默认版本')

    const edited = updatePromptSchemeConfigurationDraft(userWorkspace(), { groundingLevel: 7 }, 300)
    const published = publishPromptSchemeVersion(edited, '', 400).workspace
    const [v2, v1] = promptSchemeVersions(published)
    expect(() => deletePromptSchemeVersion(published, v2.id, 500)).toThrow('当前使用版本')
    const restored = restorePromptSchemeVersionToDraft(published, v1.id, 600)
    expect(() => deletePromptSchemeVersion(restored, v1.id, 700)).toThrow('草稿基于此版本')
    const cleaned = discardPromptSchemeDraft(restored, 800)
    const deleted = deletePromptSchemeVersion(cleaned, v1.id, 900)
    expect(promptSchemeVersions(deleted).map((item) => item.version)).toEqual([2])
  })

  it('summarizes only changed modules and settings', () => {
    const base = promptSchemeVersions(userWorkspace())[0].snapshot
    const changed = JSON.parse(JSON.stringify(base)) as typeof base
    changed.model.temperature = 0.8
    changed.modules[0].enabled = false
    const summary = summarizePromptVersionChanges(base, changed)
    expect(summary.map((item) => item.id)).toEqual(['model-config', `module-${changed.modules[0].id}`])
  })
})
