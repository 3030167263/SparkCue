import type { PromptConfigurationRevision, PromptSchemeSnapshot, PromptWorkspace } from './types'
import { ensureEditablePromptDraft } from './promptEditing'
import { validateNaturalAnswerSnapshot } from './prompts/naturalAnswerPrompts'

export function currentPromptConfiguration(workspace: PromptWorkspace, schemeId = workspace.currentSchemeId): PromptConfigurationRevision | undefined {
  const id = workspace.configuration?.current[schemeId]
  return workspace.configuration?.revisions.find((item) => item.id === id && item.schemeId === schemeId)
}
export function effectivePromptSnapshot(workspace: PromptWorkspace, schemeId = workspace.currentSchemeId): PromptSchemeSnapshot {
  const current = currentPromptConfiguration(workspace, schemeId)
  if (current) return structuredClone(current.snapshot)
  const scheme = workspace.schemes.find((item) => item.id === schemeId)
  const version = workspace.versions.find((item) => item.id === scheme?.activeVersionId && item.schemeId === schemeId)
  if (!version) throw new Error('当前回答设置不存在。')
  return structuredClone(version.snapshot)
}
export function migratePromptConfiguration(workspace: PromptWorkspace, now = Date.now()): { workspace: PromptWorkspace; changed: boolean } {
  if (workspace.configuration && workspace.schemes.every((scheme) => workspace.configuration!.current[scheme.id])) return { workspace, changed: false }
  const next = structuredClone(workspace)
  const configuration: NonNullable<PromptWorkspace['configuration']> = next.configuration ?? { schemaVersion: 1, current: {}, revisions: [], archivedDrafts: [] }
  for (const scheme of next.schemes) {
    // Newly installed/copied schemes need a baseline too. Do not recreate or
    // switch any existing effective revision, and never treat activation as edit.
    if (configuration.current[scheme.id]) continue
    const version = next.versions.find((item) => item.id === scheme.activeVersionId && item.schemeId === scheme.id)
    if (!version) throw new Error('不能迁移缺失基线的方案。')
    const revision = Math.max(0, ...configuration.revisions.filter((item) => item.schemeId === scheme.id).map((item) => item.revision)) + 1
    const id = `configuration:${scheme.id}:${revision}`
    configuration.current[scheme.id] = id
    configuration.revisions.push({ id, schemeId: scheme.id, revision, checkpointId: id, createdAt: now, notes: '升级为即时配置：保留原已应用内容。', snapshot: structuredClone(version.snapshot) })
    if (scheme.draft) {
      configuration.archivedDrafts.push({ schemeId: scheme.id, archivedAt: now, label: '升级前未应用修改', draft: structuredClone(scheme.draft) })
      delete scheme.draft
    }
  }
  next.configuration = configuration; next.updatedAt = now
  return { workspace: next, changed: true }
}
export function validateCurrentPromptSnapshot(snapshot: PromptSchemeSnapshot): void {
  if (!snapshot || !snapshot.model || !snapshot.model.providerId || !snapshot.model.model.trim()) throw new Error('请先选择回答模型。')
  if (!Number.isFinite(snapshot.model.temperature) || snapshot.model.temperature < 0 || snapshot.model.temperature > 2) throw new Error('温度必须为 0～2；未完整输入的值不会覆盖现有设置。')
  if (!Number.isInteger(snapshot.model.maxOutputTokens) || snapshot.model.maxOutputTokens < 64 || snapshot.model.maxOutputTokens > 8192) throw new Error('输出上限必须为 64～8192 的整数。')
  if (!Number.isInteger(snapshot.groundingLevel) || snapshot.groundingLevel < 1 || snapshot.groundingLevel > 10) throw new Error('请选择 1～10 档。')
  if (!['one-line', 'brief', 'standard', 'detailed', 'deep', 'adaptive'].includes(snapshot.answerLength)) throw new Error('回答种类无效。')
  if (!Array.isArray(snapshot.modules) || new Set(snapshot.modules.map((item) => item.id)).size !== snapshot.modules.length) throw new Error('回答模块必须具有唯一编号。')
  for (const module of snapshot.modules) if (module.sourceScope && (typeof module.sourceScope.jobDescriptionId !== 'string' || !Array.isArray(module.sourceScope.resumeIds) || !Array.isArray(module.sourceScope.materialIds) || [...module.sourceScope.resumeIds, ...module.sourceScope.materialIds].some((id) => typeof id !== 'string'))) throw new Error('AI 策略的资料绑定范围无效。')
  for (let level = 1; level <= 10; level++) if (typeof snapshot.groundingPrompts?.[level as keyof typeof snapshot.groundingPrompts]?.prompt !== 'string') throw new Error('必须保留十档规则，内容可编辑为空但不能丢失档位。')
  if (snapshot.naturalAnswer) {
    const issues = validateNaturalAnswerSnapshot(snapshot)
    if (issues.length) throw new Error(issues.join('；'))
    const preparation = snapshot.naturalAnswer.preparationModel
    if (!preparation?.providerId || !preparation.model.trim() || !Number.isInteger(preparation.maxOutputTokens) || preparation.maxOutputTokens < 64 || preparation.maxOutputTokens > 8192) throw new Error('准备模型及输出上限无效。')
  }
}
/** Each autosave is immutable; close edits share a visible history checkpoint. */
export function revisePromptConfiguration(workspace: PromptWorkspace, input: { schemeId: string; baseRevision?: string; snapshot: PromptSchemeSnapshot; notes?: string }, now = Date.now()): PromptWorkspace {
  validateCurrentPromptSnapshot(input.snapshot)
  let next = migratePromptConfiguration(workspace, now).workspace
  const original = next.schemes.find((item) => item.id === input.schemeId)
  if (!original) throw new Error('要修改的方案不存在。')
  const previous = currentPromptConfiguration(next, input.schemeId)
  if (input.baseRevision && input.baseRevision !== previous?.id) throw new Error('设置已在另一处更新。输入仍保留，请重新加载最新配置后重试。')
  // Configuration can target a non-current scheme without a separate UI write.
  if (next.currentSchemeId !== input.schemeId) next = { ...next, currentSchemeId: input.schemeId, updatedAt: now }
  if (previous && JSON.stringify(previous.snapshot) === JSON.stringify(input.snapshot)) return next
  next = structuredClone(next)
  next.currentSchemeId = input.schemeId
  if (original.source === 'system-default') {
    next = ensureEditablePromptDraft(next, now)
    delete next.schemes.find((item) => item.id === next.currentSchemeId)!.draft
  }
  const schemeId = next.currentSchemeId
  const revisions = next.configuration!.revisions.filter((item) => item.schemeId === schemeId)
  const last = revisions.at(-1)
  const revision = (last?.revision ?? 0) + 1
  const id = `configuration:${schemeId}:${revision}`
  const checkpointId = last && !input.notes?.trim() && now - last.createdAt < 10_000 && last.notes === '即时修改回答设置' ? last.checkpointId : id
  next.configuration!.revisions.push({ id, schemeId, revision, checkpointId, createdAt: now, notes: input.notes?.trim() || '即时修改回答设置', snapshot: structuredClone(input.snapshot) })
  next.configuration!.current[schemeId] = id
  next.schemes.find((item) => item.id === schemeId)!.updatedAt = now
  next.updatedAt = now
  return next
}
