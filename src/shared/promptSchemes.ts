import { activePromptScheme, activePromptSnapshot, ensureEditablePromptDraft } from './promptEditing'
import { SYSTEM_PROMPT_SCHEME_ID } from './promptWorkspace'
import type {
  AnswerLength,
  GroundingLevel,
  PromptModelConfig,
  PromptScheme,
  PromptSchemeSnapshot,
  PromptWorkspace,
  NaturalAnswerConfiguration,
  ProviderProfile
} from './types'

export interface PromptSchemeAvailability {
  available: boolean
  message: string
  provider?: ProviderProfile
}

export interface PromptSchemeActivation {
  workspace: PromptWorkspace
  snapshot: PromptSchemeSnapshot
  provider: ProviderProfile
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function uniqueId(prefix: string, used: Set<string>, now: number): string {
  const base = `${prefix}-${now.toString(36)}`
  if (!used.has(base)) return base
  let suffix = 2
  while (used.has(`${base}-${suffix}`)) suffix += 1
  return `${base}-${suffix}`
}

function normalizedName(name: string): string {
  return name.trim().replace(/\s+/gu, ' ')
}

function assertSchemeName(workspace: PromptWorkspace, name: string, excludeId?: string): string {
  const normalized = normalizedName(name)
  if (normalized.length < 2) throw new Error('方案名称至少需要 2 个字符。')
  if (normalized.length > 40) throw new Error('方案名称不能超过 40 个字符。')
  const duplicate = workspace.schemes.some((scheme) => (
    scheme.id !== excludeId && scheme.name.trim().toLocaleLowerCase() === normalized.toLocaleLowerCase()
  ))
  if (duplicate) throw new Error('已经存在同名 AI 方案，请换一个名称。')
  return normalized
}

export function promptSchemeSnapshot(workspace: PromptWorkspace, schemeId: string): PromptSchemeSnapshot {
  const scheme = workspace.schemes.find((item) => item.id === schemeId)
  if (!scheme) throw new Error('AI 方案不存在。')
  if (scheme.draft) return scheme.draft.snapshot
  const configuration = workspace.configuration?.revisions.find((item) => item.id === workspace.configuration?.current[schemeId] && item.schemeId === schemeId)
  if (configuration) return configuration.snapshot
  const version = workspace.versions.find((item) => item.id === scheme.activeVersionId && item.schemeId === scheme.id)
  if (!version) throw new Error('AI 方案的当前版本不存在。')
  return version.snapshot
}

/** Returns only an immutable published snapshot. Drafts are preview/editing state. */
export function publishedPromptSchemeSnapshot(workspace: PromptWorkspace, schemeId: string): PromptSchemeSnapshot {
  const scheme = workspace.schemes.find((item) => item.id === schemeId)
  if (!scheme) throw new Error('AI 方案不存在。')
  const configuration = workspace.configuration?.revisions.find((item) => item.id === workspace.configuration?.current[schemeId] && item.schemeId === schemeId)
  if (configuration) return configuration.snapshot
  const version = workspace.versions.find((item) => item.id === scheme.activeVersionId && item.schemeId === scheme.id)
  if (!version) throw new Error('AI 方案的当前发布版本不存在。')
  return version.snapshot
}

function createUserScheme(
  workspace: PromptWorkspace,
  name: string,
  sourceSchemeId: string,
  notes: string,
  now: number,
  sourceVersionId?: string
): PromptWorkspace {
  const next = clone(workspace)
  const finalName = assertSchemeName(next, name)
  const source = next.schemes.find((item) => item.id === sourceSchemeId)
  if (!source) throw new Error('用于创建方案的来源不存在。')
  const sourceVersion = next.versions.find((item) => item.id === (sourceVersionId ?? source.activeVersionId) && item.schemeId === source.id)
  if (!sourceVersion) throw new Error('来源方案的当前版本不存在。')
  const snapshot = sourceVersionId ? clone(sourceVersion.snapshot) : clone(promptSchemeSnapshot(next, source.id))
  const schemeId = uniqueId('scheme-user', new Set(next.schemes.map((item) => item.id)), now)
  const versionId = uniqueId('version-user-v1', new Set(next.versions.map((item) => item.id)), now)

  next.versions.push({
    id: versionId,
    schemeId,
    version: 1,
    schemeName: finalName,
    createdAt: now,
    updatedAt: now,
    notes,
    templateRevision: sourceVersion.templateRevision,
    snapshot: clone(snapshot)
  })
  next.schemes.push({
    id: schemeId,
    name: finalName,
    source: 'user-custom',
    activeVersionId: versionId,
    createdAt: now,
    updatedAt: now
  })
  next.currentSchemeId = schemeId
  next.updatedAt = now
  return next
}

/** Creates a clean user scheme from the latest system default. */
export function createPromptScheme(workspace: PromptWorkspace, name: string, now = Date.now()): PromptWorkspace {
  const latestSystemVersion = workspace.versions
    .filter((item) => item.schemeId === SYSTEM_PROMPT_SCHEME_ID)
    .sort((a, b) => b.version - a.version)[0]
  if (!latestSystemVersion) throw new Error('SparkCue 系统默认方案不存在。')
  return createUserScheme(
    workspace,
    name,
    SYSTEM_PROMPT_SCHEME_ID,
    '基于 SparkCue 最新系统默认方案创建。',
    now,
    latestSystemVersion.id
  )
}

/** Copies the current draft/version exactly into a new immutable V1 baseline. */
export function copyCurrentPromptScheme(workspace: PromptWorkspace, name: string, now = Date.now()): PromptWorkspace {
  return createUserScheme(workspace, name, workspace.currentSchemeId, '由当前 AI 方案复制创建。', now)
}

export function renamePromptScheme(workspace: PromptWorkspace, schemeId: string, name: string, now = Date.now()): PromptWorkspace {
  const next = clone(workspace)
  const scheme = next.schemes.find((item) => item.id === schemeId)
  if (!scheme) throw new Error('AI 方案不存在。')
  if (scheme.source === 'system-default') throw new Error('系统默认方案不能重命名。')
  scheme.name = assertSchemeName(next, name, schemeId)
  scheme.updatedAt = now
  next.updatedAt = now
  return next
}

export function deletePromptScheme(workspace: PromptWorkspace, schemeId: string, now = Date.now()): PromptWorkspace {
  const next = clone(workspace)
  const scheme = next.schemes.find((item) => item.id === schemeId)
  if (!scheme) throw new Error('AI 方案不存在。')
  if (scheme.source === 'system-default') throw new Error('系统默认方案不能删除。')
  next.schemes = next.schemes.filter((item) => item.id !== schemeId)
  next.versions = next.versions.filter((item) => item.schemeId !== schemeId)
  if (next.configuration) {
    delete next.configuration.current[schemeId]
    next.configuration.revisions = next.configuration.revisions.filter((item) => item.schemeId !== schemeId)
    next.configuration.archivedDrafts = next.configuration.archivedDrafts.filter((item) => item.schemeId !== schemeId)
  }
  if (next.currentSchemeId === schemeId) next.currentSchemeId = SYSTEM_PROMPT_SCHEME_ID
  next.updatedAt = now
  return next
}

export function updatePromptSchemeConfigurationDraft(
  workspace: PromptWorkspace,
  patch: {
    groundingLevel?: GroundingLevel
    answerLength?: AnswerLength
    model?: Partial<PromptModelConfig>
    naturalAnswer?: Partial<Omit<NaturalAnswerConfiguration, 'version' | 'levelMeaning'>>
  },
  now = Date.now()
): PromptWorkspace {
  const next = ensureEditablePromptDraft(workspace, now)
  const scheme = activePromptScheme(next)
  if (!scheme.draft) throw new Error('AI 方案草稿创建失败。')
  const snapshot = scheme.draft.snapshot
  if (patch.groundingLevel !== undefined) snapshot.groundingLevel = patch.groundingLevel
  if (patch.answerLength !== undefined) snapshot.answerLength = patch.answerLength
  if (patch.model) snapshot.model = { ...snapshot.model, ...patch.model }
  if (patch.naturalAnswer) {
    if (!snapshot.naturalAnswer) throw new Error('旧资料约束方案不能隐式改为表达档位，请创建自然口语方案。')
    snapshot.naturalAnswer = { ...snapshot.naturalAnswer, ...patch.naturalAnswer }
  }
  scheme.draft.updatedAt = now
  scheme.updatedAt = now
  next.updatedAt = now
  return next
}

export function promptSchemeAvailability(
  workspace: PromptWorkspace,
  schemeId: string,
  providers: ProviderProfile[]
): PromptSchemeAvailability {
  let snapshot: PromptSchemeSnapshot
  try {
    snapshot = publishedPromptSchemeSnapshot(workspace, schemeId)
  } catch (error) {
    return { available: false, message: error instanceof Error ? error.message : 'AI 方案不可用。' }
  }
  const provider = providers.find((item) => item.id === snapshot.model.providerId)
  if (!provider) return { available: false, message: '方案引用的模型提供商已不存在。' }
  if (!provider.enabled) return { available: false, message: `${provider.name} 已停用，请先在“模型连接”中启用。`, provider }
  if (!snapshot.model.model.trim()) return { available: false, message: '方案尚未填写模型名称。', provider }
  if (provider.kind !== 'mock' && !provider.hasApiKey) {
    return { available: false, message: `${provider.name} 尚未配置 API Key，请先在“模型连接”中完成配置。`, provider }
  }
  return { available: true, message: `${provider.name} · ${snapshot.model.model} 可用于实时面试。`, provider }
}

/**
 * Validates before switching. A failed activation returns no mutated workspace,
 * which prevents the UI from silently falling back to another model.
 */
export function preparePromptSchemeActivation(
  workspace: PromptWorkspace,
  schemeId: string,
  providers: ProviderProfile[],
  now = Date.now()
): PromptSchemeActivation {
  const availability = promptSchemeAvailability(workspace, schemeId, providers)
  if (!availability.available || !availability.provider) throw new Error(availability.message)
  const next = clone(workspace)
  next.currentSchemeId = schemeId
  next.updatedAt = now
  return {
    workspace: next,
    snapshot: clone(publishedPromptSchemeSnapshot(next, schemeId)),
    provider: clone(availability.provider)
  }
}

export function currentPromptScheme(workspace: PromptWorkspace): PromptScheme {
  return activePromptScheme(workspace)
}

export function currentPromptSchemeSnapshot(workspace: PromptWorkspace): PromptSchemeSnapshot {
  return activePromptSnapshot(workspace)
}
