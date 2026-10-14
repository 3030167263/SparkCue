import { activePromptScheme } from './promptEditing'
import { preparePromptSchemeActivation } from './promptSchemes'
import { discardPromptSchemeDraft, publishPromptSchemeVersion, summarizePromptVersionChanges } from './promptVersions'
import type { PromptWorkspace, ProviderProfile } from './types'

/** Pure preparation: invalid settings never publish or activate partial changes. */
export function preparePromptQuickApply(workspace: PromptWorkspace, providers: ProviderProfile[], now = Date.now()): PromptWorkspace {
  const scheme = activePromptScheme(workspace)
  let next = workspace
  if (scheme.draft) {
    const published = workspace.versions.find((version) => version.id === scheme.activeVersionId && version.schemeId === scheme.id)
    if (!published) throw new Error('当前发布版本不存在，请重新加载方案。')
    next = summarizePromptVersionChanges(published.snapshot, scheme.draft.snapshot).length
      ? publishPromptSchemeVersion(workspace, '普通设置：保存并应用', now).workspace
      : discardPromptSchemeDraft(workspace, now)
  }
  return preparePromptSchemeActivation(next, next.currentSchemeId, providers, now).workspace
}
