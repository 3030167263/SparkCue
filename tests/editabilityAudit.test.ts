import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState, validatePromptWorkspace } from '../src/shared/promptWorkspace'
import { effectivePromptSnapshot, revisePromptConfiguration } from '../src/shared/promptConfiguration'
import { deletePromptScheme } from '../src/shared/promptSchemes'

describe('0.5.10 editability and visual guard', () => {
  it('does not disguise immutable original information as readonly editable controls', async () => {
    const directory = path.resolve('src/renderer/src/components')
    for (const file of await readdir(directory)) if (file.endsWith('.tsx')) expect(await readFile(path.join(directory, file), 'utf8'), file).not.toMatch(/\breadOnly\b/)
  })
  it('removes directional decoration without removing full borders or focus outlines', async () => {
    const css = await readFile('src/renderer/src/styles.css', 'utf8')
    expect(css).not.toMatch(/border-left:|inset 3px 0/)
    expect(css).toContain(':focus-visible'); expect(css).toContain('border-radius: 14px')
  })
  it('deletes user configuration references without modifying system originals', () => {
    const base = createPromptWorkspaceFromState(createDefaultState())
    const snapshot = effectivePromptSnapshot(base); snapshot.groundingLevel = 8
    const edited = revisePromptConfiguration(base, { schemeId: base.currentSchemeId, snapshot })
    const deleted = deletePromptScheme(edited, edited.currentSchemeId)
    expect(validatePromptWorkspace(deleted)).toEqual([])
    expect(deleted.configuration?.revisions.some((item) => item.schemeId === edited.currentSchemeId)).toBe(false)
    expect(deleted.versions).toEqual(base.versions)
  })
})
