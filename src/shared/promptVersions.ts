import { SYSTEM_PROMPT_SCHEME_ID } from './promptWorkspace'
import type {
  PromptSchemeSnapshot,
  PromptSchemeVersion,
  PromptWorkspace
} from './types'

export interface PromptVersionChange {
  id: string
  category: 'rules' | 'model' | 'answer' | 'grounding'
  label: string
  detail: string
}

const answerLengthLabels: Record<PromptSchemeSnapshot['answerLength'], string> = {
  'one-line': '一句直答', deep: '深度方案', adaptive: '按需自适应',
  brief: '简短提示',
  standard: '标准 · 30 秒',
  detailed: '详细 · 60 秒'
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function uniqueId(prefix: string, used: Set<string>, now: number): string {
  const base = `${prefix}-${now.toString(36)}`
  if (!used.has(base)) return base
  let suffix = 2
  while (used.has(`${base}-${suffix}`)) suffix += 1
  return `${base}-${suffix}`
}

function schemeAndVersion(workspace: PromptWorkspace, versionId: string): {
  scheme: PromptWorkspace['schemes'][number]
  version: PromptSchemeVersion
} {
  const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)
  if (!scheme) throw new Error('当前 AI 方案不存在。')
  const version = workspace.versions.find((item) => item.id === versionId && item.schemeId === scheme.id)
  if (!version) throw new Error('所选版本不属于当前 AI 方案。')
  return { scheme, version }
}

export function promptSchemeVersions(workspace: PromptWorkspace, schemeId = workspace.currentSchemeId): PromptSchemeVersion[] {
  return workspace.versions
    .filter((item) => item.schemeId === schemeId)
    .sort((a, b) => b.version - a.version)
}

export function summarizePromptVersionChanges(
  previous: PromptSchemeSnapshot,
  current: PromptSchemeSnapshot
): PromptVersionChange[] {
  const changes: PromptVersionChange[] = []
  if (!same(previous.naturalAnswer, current.naturalAnswer)) {
    changes.push({ id: 'natural-answer', category: 'answer', label: '口语与表达策略', detail: '档位含义、补充权限、个人风格或后台准备模型已修改。' })
  }
  if (previous.groundingLevel !== current.groundingLevel) {
    changes.push({ id: 'default-grounding', category: 'grounding', label: '默认资料约束', detail: `${previous.groundingLevel} 档 → ${current.groundingLevel} 档` })
  }
  if (previous.answerLength !== current.answerLength) {
    changes.push({ id: 'answer-length', category: 'answer', label: '默认回答长度', detail: `${answerLengthLabels[previous.answerLength]} → ${answerLengthLabels[current.answerLength]}` })
  }
  if (!same(previous.model, current.model)) {
    const modelParts: string[] = []
    if (previous.model.providerId !== current.model.providerId) modelParts.push(`提供商 ${previous.model.providerId} → ${current.model.providerId}`)
    if (previous.model.model !== current.model.model) modelParts.push(`模型 ${previous.model.model} → ${current.model.model}`)
    if (previous.model.temperature !== current.model.temperature) modelParts.push(`温度 ${previous.model.temperature} → ${current.model.temperature}`)
    if (previous.model.maxOutputTokens !== current.model.maxOutputTokens) modelParts.push(`Token ${previous.model.maxOutputTokens} → ${current.model.maxOutputTokens}`)
    changes.push({ id: 'model-config', category: 'model', label: '模型与生成参数', detail: modelParts.join('；') })
  }

  const previousModules = new Map(previous.modules.map((item) => [item.id, item]))
  const currentModules = new Map(current.modules.map((item) => [item.id, item]))
  for (const moduleId of new Set([...previousModules.keys(), ...currentModules.keys()])) {
    const before = previousModules.get(moduleId)
    const after = currentModules.get(moduleId)
    if (same(before, after)) continue
    changes.push({
      id: `module-${moduleId}`,
      category: 'rules',
      label: after?.label ?? before?.label ?? moduleId,
      detail: !before ? '新增模块' : !after ? '移除模块' : before.enabled !== after.enabled ? `${before.enabled ? '启用' : '停用'} → ${after.enabled ? '启用' : '停用'}` : 'Prompt 内容或模块设置已修改'
    })
  }

  for (let level = 1; level <= 10; level += 1) {
    const key = level as keyof typeof previous.groundingPrompts
    if (same(previous.groundingPrompts[key], current.groundingPrompts[key])) continue
    changes.push({ id: `grounding-${level}`, category: 'grounding', label: `松紧度 ${level}`, detail: '档位 Prompt 或行为说明已修改' })
  }
  return changes
}

function automaticNotes(changes: PromptVersionChange[]): string {
  if (!changes.length) return '保存当前方案配置。'
  const summary = changes.slice(0, 3).map((item) => item.label).join('、')
  return `更新${summary}${changes.length > 3 ? `等 ${changes.length} 项` : ''}。`
}

export function publishPromptSchemeVersion(
  workspace: PromptWorkspace,
  notes = '',
  now = Date.now()
): { workspace: PromptWorkspace; version: PromptSchemeVersion; changes: PromptVersionChange[] } {
  const next = clone(workspace)
  const scheme = next.schemes.find((item) => item.id === next.currentSchemeId)
  if (!scheme) throw new Error('当前 AI 方案不存在。')
  if (scheme.source === 'system-default') throw new Error('系统默认方案不能发布用户版本，请先复制为自定义方案。')
  if (!scheme.draft) throw new Error('当前方案没有可发布的草稿。')
  const base = next.versions.find((item) => item.id === scheme.activeVersionId && item.schemeId === scheme.id)
  if (!base) throw new Error('当前方案基线版本不存在。')
  const draftBase = next.versions.find((item) => item.id === scheme.draft?.baseVersionId && item.schemeId === scheme.id)
  if (!draftBase) throw new Error('草稿来源版本不存在。')
  const changes = summarizePromptVersionChanges(base.snapshot, scheme.draft.snapshot)
  if (!changes.length) throw new Error('草稿与当前版本完全一致，无需发布新版本。')
  const versionNumber = Math.max(0, ...next.versions.filter((item) => item.schemeId === scheme.id).map((item) => item.version)) + 1
  const versionId = uniqueId(`version-${scheme.id}-v${versionNumber}`, new Set(next.versions.map((item) => item.id)), now)
  const version: PromptSchemeVersion = {
    id: versionId,
    schemeId: scheme.id,
    version: versionNumber,
    schemeName: scheme.name,
    createdAt: now,
    updatedAt: now,
    notes: notes.trim() || automaticNotes(changes),
    templateRevision: draftBase.templateRevision,
    snapshot: clone(scheme.draft.snapshot)
  }
  next.versions.push(version)
  scheme.activeVersionId = version.id
  scheme.updatedAt = now
  delete scheme.draft
  next.updatedAt = now
  return { workspace: next, version: clone(version), changes }
}

export function setPromptSchemeActiveVersion(workspace: PromptWorkspace, versionId: string, now = Date.now()): PromptWorkspace {
  const next = clone(workspace)
  const { scheme, version } = schemeAndVersion(next, versionId)
  if (scheme.draft) throw new Error('当前存在未发布草稿，请先发布或放弃草稿后再切换版本。')
  scheme.activeVersionId = version.id
  scheme.updatedAt = now
  next.updatedAt = now

  if (scheme.id === SYSTEM_PROMPT_SCHEME_ID) {
    if (version.templateRevision === next.templateRevision) delete next.templateUpdate
    else {
      const latest = promptSchemeVersions(next, SYSTEM_PROMPT_SCHEME_ID)
        .find((item) => item.templateRevision === next.templateRevision)
      if (latest) {
        next.templateUpdate = {
          fromRevision: version.templateRevision,
          toRevision: latest.templateRevision,
          availableVersionId: latest.id,
          detectedAt: now
        }
      }
    }
  }
  return next
}

export function restorePromptSchemeVersionToDraft(workspace: PromptWorkspace, versionId: string, now = Date.now()): PromptWorkspace {
  const next = clone(workspace)
  const { scheme, version } = schemeAndVersion(next, versionId)
  if (scheme.source === 'system-default') throw new Error('系统默认版本不能直接恢复为草稿，请复制为自定义方案。')
  scheme.draft = { baseVersionId: version.id, updatedAt: now, snapshot: clone(version.snapshot) }
  scheme.updatedAt = now
  next.updatedAt = now
  return next
}

export function discardPromptSchemeDraft(workspace: PromptWorkspace, now = Date.now()): PromptWorkspace {
  const next = clone(workspace)
  const scheme = next.schemes.find((item) => item.id === next.currentSchemeId)
  if (!scheme) throw new Error('当前 AI 方案不存在。')
  if (!scheme.draft) throw new Error('当前方案没有未发布草稿。')
  delete scheme.draft
  scheme.updatedAt = now
  next.updatedAt = now
  return next
}

export function copyPromptSchemeVersion(
  workspace: PromptWorkspace,
  versionId: string,
  name: string,
  now = Date.now()
): PromptWorkspace {
  const next = clone(workspace)
  const { version } = schemeAndVersion(next, versionId)
  const finalName = name.trim().replace(/\s+/gu, ' ')
  if (finalName.length < 2 || finalName.length > 40) throw new Error('方案名称需要 2～40 个字符。')
  if (next.schemes.some((item) => item.name.trim().toLocaleLowerCase() === finalName.toLocaleLowerCase())) throw new Error('已经存在同名 AI 方案。')
  const schemeId = uniqueId('scheme-user', new Set(next.schemes.map((item) => item.id)), now)
  const copyVersionId = uniqueId('version-user-v1', new Set(next.versions.map((item) => item.id)), now)
  next.versions.push({
    id: copyVersionId,
    schemeId,
    version: 1,
    schemeName: finalName,
    createdAt: now,
    updatedAt: now,
    notes: `由“${version.schemeName}”V${version.version} 复制创建。`,
    templateRevision: version.templateRevision,
    snapshot: clone(version.snapshot)
  })
  next.schemes.push({ id: schemeId, name: finalName, source: 'user-custom', activeVersionId: copyVersionId, createdAt: now, updatedAt: now })
  next.currentSchemeId = schemeId
  next.updatedAt = now
  return next
}

export function deletePromptSchemeVersion(workspace: PromptWorkspace, versionId: string, now = Date.now()): PromptWorkspace {
  const next = clone(workspace)
  const { scheme, version } = schemeAndVersion(next, versionId)
  if (scheme.source === 'system-default') throw new Error('系统默认版本不能删除。')
  if (scheme.activeVersionId === version.id) throw new Error('当前使用版本不能删除。')
  if (scheme.draft?.baseVersionId === version.id) throw new Error('当前草稿基于此版本，不能删除。')
  if (promptSchemeVersions(next, scheme.id).length <= 1) throw new Error('方案至少需要保留一个版本。')
  next.versions = next.versions.filter((item) => item.id !== version.id)
  scheme.updatedAt = now
  next.updatedAt = now
  return next
}
