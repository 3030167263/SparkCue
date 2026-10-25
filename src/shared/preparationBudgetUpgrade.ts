import type { PromptWorkspace } from './types'
import type { ModelRef } from './modelCatalog'
import { currentPromptConfiguration, migratePromptConfiguration } from './promptConfiguration'
import { DEFAULT_PREPARATION_TOKENS, knownModelOutputLimit } from './outputTokens'

/** Only the current effective 8K preparation budget is migrated. Originals remain immutable. */
export function upgradePreparationBudget(workspace: PromptWorkspace, actualModel?: ModelRef, now = Date.now()): { workspace: PromptWorkspace; changed: boolean } {
  if (workspace.preparationBudgetUpgradeVersion === 1) return { workspace, changed: false }
  const next = structuredClone(migratePromptConfiguration(workspace, now).workspace)
  const current = currentPromptConfiguration(next)
  const preparation = current?.snapshot.naturalAnswer?.preparationModel
  const identity = actualModel ? { providerId: actualModel.providerId, model: actualModel.modelId } : preparation
  if (current && preparation?.maxOutputTokens === 8192 && identity && (knownModelOutputLimit(identity) ?? 0) >= DEFAULT_PREPARATION_TOKENS) {
    const snapshot = structuredClone(current.snapshot)
    snapshot.naturalAnswer!.preparationModel.maxOutputTokens = DEFAULT_PREPARATION_TOKENS
    const revision = Math.max(...next.configuration!.revisions.filter(item => item.schemeId === current.schemeId).map(item => item.revision)) + 1
    const id = `configuration:${current.schemeId}:${revision}`
    next.configuration!.revisions.push({ id, schemeId: current.schemeId, revision, checkpointId: id, createdAt: now,
      notes: '0.5.17：准备输出上限从 8192 升级为 65536；回答额度、规则与历史原件保留。', snapshot })
    next.configuration!.current[current.schemeId] = id
    const scheme = next.schemes.find(item => item.id === current.schemeId)
    if (scheme) scheme.updatedAt = now
  }
  next.preparationBudgetUpgradeVersion = 1
  next.updatedAt = now
  return { workspace: next, changed: true }
}
