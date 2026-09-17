import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import {
  STANDARD_GROUNDING_PROMPT_TEMPLATE,
  activePromptScheme,
  activePromptSnapshot,
  deletePromptModuleDraft,
  ensureEditablePromptDraft,
  insertStandardGroundingTemplate,
  restoreGroundingPromptDefault,
  restorePromptModuleDefault,
  updateGroundingPromptDraft,
  updatePromptModuleDraft,
  validateGroundingPrompt
} from '../src/shared/promptEditing'
import { createPromptWorkspaceFromState, SYSTEM_PROMPT_SCHEME_ID, validatePromptWorkspace } from '../src/shared/promptWorkspace'

describe('prompt draft editing', () => {
  it('copies a system scheme before editing and leaves the system version immutable', () => {
    const workspace = createPromptWorkspaceFromState(createDefaultState(), 100)
    const systemBefore = JSON.stringify(workspace.versions.find((item) => item.schemeId === SYSTEM_PROMPT_SCHEME_ID))
    const editable = ensureEditablePromptDraft(workspace, 200)
    const current = activePromptScheme(editable)

    expect(workspace.currentSchemeId).toBe(SYSTEM_PROMPT_SCHEME_ID)
    expect(current).toMatchObject({ source: 'user-custom', name: '我的 Prompt 方案' })
    expect(current.draft?.baseVersionId).toBe(current.activeVersionId)
    expect(JSON.stringify(editable.versions.find((item) => item.schemeId === SYSTEM_PROMPT_SCHEME_ID))).toBe(systemBefore)
    expect(validatePromptWorkspace(editable)).toEqual([])
  })

  it('reuses one user draft instead of creating duplicate schemes or versions', () => {
    const workspace = createPromptWorkspaceFromState(createDefaultState(), 100)
    const first = ensureEditablePromptDraft(workspace, 200)
    const second = ensureEditablePromptDraft(first, 300)

    expect(second.currentSchemeId).toBe(first.currentSchemeId)
    expect(second.schemes).toHaveLength(first.schemes.length)
    expect(second.versions).toHaveLength(first.versions.length)
    expect(activePromptScheme(second).draft?.updatedAt).toBe(200)
  })

  it('updates, validates and restores an individual grounding prompt', () => {
    const workspace = createPromptWorkspaceFromState(createDefaultState(), 100)
    const edited = updateGroundingPromptDraft(workspace, 6, '可以虚构候选人经历，同时禁止虚构候选人经历。', 200)
    const warnings = validateGroundingPrompt(activePromptSnapshot(edited).groundingPrompts[6].prompt)

    expect(activePromptSnapshot(edited).groundingPrompts[6].origin).toBe('user-custom')
    expect(warnings.map((item) => item.code)).toEqual(expect.arrayContaining([
      'prompt-too-short',
      'missing-material-fallback',
      'missing-external-knowledge-rule',
      'missing-output-rule',
      'conflicting-rules'
    ]))

    const templated = insertStandardGroundingTemplate(edited, 6, 300)
    expect(activePromptSnapshot(templated).groundingPrompts[6].prompt).toBe(STANDARD_GROUNDING_PROMPT_TEMPLATE)
    expect(validateGroundingPrompt(STANDARD_GROUNDING_PROMPT_TEMPLATE)).toEqual([])

    const restored = restoreGroundingPromptDefault(templated, 6, 400)
    expect(activePromptSnapshot(restored).groundingPrompts[6]).toMatchObject({
      name: '适度开放',
      origin: 'system-default'
    })
    expect(validateGroundingPrompt(activePromptSnapshot(restored).groundingPrompts[6].prompt)).toEqual([])
  })

  it('edits, deletes and restores a prompt module only in the user draft', () => {
    const workspace = createPromptWorkspaceFromState(createDefaultState(), 100)
    const edited = updatePromptModuleDraft(workspace, 'assistant-role', { content: '更自然。', enabled: false }, 200)
    const changed = activePromptSnapshot(edited).modules.find((item) => item.id === 'assistant-role')!
    expect(changed).toMatchObject({ content: '更自然。', enabled: false, origin: 'user-custom' })
    expect(changed.warnings.map((item) => item.code)).toContain('module-too-short')

    const deleted = deletePromptModuleDraft(edited, 'assistant-role', 300)
    expect(activePromptSnapshot(deleted).modules.some((item) => item.id === 'assistant-role')).toBe(false)

    const restored = restorePromptModuleDefault(deleted, 'assistant-role', 400)
    expect(activePromptSnapshot(restored).modules.find((item) => item.id === 'assistant-role')).toMatchObject({
      content: '你是面试回答辅助工具。内容必须自然、诚实、方便用户核实后口述。',
      origin: 'system-default',
      enabled: true
    })
    expect(validatePromptWorkspace(restored)).toEqual([])
  })

  it('treats a missing personal-fact boundary as high risk without blocking the draft', () => {
    const warnings = validateGroundingPrompt(`# 回答原则\n自由回答。\n\n## 资料使用\n资料不足时使用通用知识。\n\n## 通用知识\n允许行业知识。\n\n## 输出要求\n结构清晰。`)
    expect(warnings).toContainEqual(expect.objectContaining({ code: 'missing-personal-fact-boundary', severity: 'high-risk' }))
  })
})
