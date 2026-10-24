import type { PromptWorkspace } from './types'
import { currentPromptConfiguration, migratePromptConfiguration } from './promptConfiguration'
import { legacyNaturalDefaultSnapshot } from './prompts/naturalAnswerPrompts'
import { withIntentStrategy } from './prompts/intentAnswerStrategy'

/** One-time immutable revision. Restoring an old revision later is intentional. */
export function upgradeIntentConfiguration(workspace: PromptWorkspace, now = Date.now()): { workspace: PromptWorkspace; changed: boolean } {
  if (workspace.intentUpgradeVersion === 2) return { workspace, changed: false }
  const next = structuredClone(migratePromptConfiguration(workspace, now).workspace)
  for (const scheme of next.schemes) {
    const previous = currentPromptConfiguration(next, scheme.id)
    if (!previous?.snapshot.naturalAnswer || previous.snapshot.naturalAnswer.intentPolicyVersion === 2) continue
    const snapshot = withIntentStrategy(previous.snapshot, legacyNaturalDefaultSnapshot(previous.snapshot.model, previous.snapshot.naturalAnswer.preparationModel))
    const revision = Math.max(...next.configuration!.revisions.filter((item) => item.schemeId === scheme.id).map((item) => item.revision)) + 1
    const id = `configuration:${scheme.id}:${revision}`
    next.configuration!.revisions.push({ id, schemeId: scheme.id, revision, checkpointId: id, createdAt: now,
      notes: '0.5.15 v2：先消解指代、再核对个人断言；禁止扩张职责及由未知反推否定事实。仅更新未改动的内置正文，自定义规则与历史原件保留。', snapshot })
    next.configuration!.current[scheme.id] = id
    scheme.updatedAt = now
  }
  next.intentUpgradeVersion = 2; next.updatedAt = now
  return { workspace: next, changed: true }
}
