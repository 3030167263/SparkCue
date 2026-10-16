import { SYSTEM_PROMPT_SCHEME_ID } from './promptWorkspace'
import { createDefaultGroundingPrompts, SYSTEM_DEFAULT_TEMPLATE_REVISION } from './prompts/defaultGroundingPrompts'
import { createSpecificityPrompts, naturalDefaultSnapshot } from './prompts/naturalAnswerPrompts'
import type {
  GroundingLevel,
  PromptModule,
  PromptScheme,
  PromptSchemeSnapshot,
  PromptValidationWarning,
  PromptWorkspace
} from './types'

export const STANDARD_GROUNDING_PROMPT_TEMPLATE = `# 回答原则
说明本档位的总体回答目标，以及资料与通用知识之间的关系。

## 资料使用
说明简历、JD、资料库和当前对话中的哪些信息可以使用，以及使用顺序。

## 信息边界
说明资料不足时如何处理。不得把推测、模型生成或虚构内容包装成用户真实经历。

## 通用知识
说明是否允许使用行业知识、岗位知识和通用方法，并要求与个人事实明确区分。

## 推演程度
说明允许进行何种程度的归纳、建议、推演和岗位关联。

## 示例规则
说明是否允许示例或假设场景；示例必须明确标记，不得冒充用户亲历。

## 输出要求
说明回答长度、结构、口述风格，以及资料不足时需要给出的提示。`

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function warning(code: string, severity: PromptValidationWarning['severity'], message: string, moduleId?: string): PromptValidationWarning {
  return { code, severity, message, ...(moduleId ? { moduleId } : {}) }
}

function hasObviousConflict(content: string): boolean {
  const forbidsFabrication = /(?:不得|不能|禁止|不允许).{0,24}(?:虚构|编造|捏造|包装成.{0,8}真实)/u.test(content)
  const allowsFabrication = /(?:允许|可以|需要).{0,16}(?:虚构|编造|捏造).{0,16}(?:经历|项目|公司|学历|数据|成果|事实)/u.test(content)
  return forbidsFabrication && allowsFabrication
}

export function validateGroundingPrompt(content: string): PromptValidationWarning[] {
  const normalized = content.trim()
  if (!normalized) {
    return [warning('empty-prompt', 'high-risk', '当前 Prompt 为空。保存仍被允许，但该档位将缺少资料与真实性边界。')]
  }

  const warnings: PromptValidationWarning[] = []
  if (normalized.length < 120) warnings.push(warning('prompt-too-short', 'advisory', '当前 Prompt 较短，可能不足以稳定表达完整的资料使用规则。'))
  if (!/(?:资料|信息).{0,12}(?:不足|没有|缺少|未提供|未覆盖)|没有.{0,6}依据|无法确认/u.test(normalized)) {
    warnings.push(warning('missing-material-fallback', 'advisory', '没有说明资料不足时应该如何处理，模型行为可能不稳定。'))
  }
  if (!/(?:不得|不能|禁止|不允许).{0,32}(?:真实经历|个人经历|用户经历|候选人经历|个人事实|虚构|编造|捏造)|不得把.{0,36}(?:包装|描述)成.{0,10}真实/u.test(normalized)) {
    warnings.push(warning('missing-personal-fact-boundary', 'high-risk', '没有明确保护个人事实，模型可能把推演或示例写成用户真实经历。'))
  }
  if (!/(?:通用|行业|岗位|专业).{0,10}(?:知识|常识|方法|框架|案例|说明)/u.test(normalized)) {
    warnings.push(warning('missing-external-knowledge-rule', 'advisory', '没有说明通用知识或行业知识能否使用。'))
  }
  if (!/(?:输出要求|回答长度|回答结构|结构清晰|口述|表达方式)/u.test(normalized)) {
    warnings.push(warning('missing-output-rule', 'advisory', '没有说明回答长度、结构或表达方式。'))
  }
  if (hasObviousConflict(normalized)) warnings.push(warning('conflicting-rules', 'advisory', '同时出现允许和禁止虚构个人事实的要求，请确认最终意图。'))
  return warnings
}

export function validatePromptModule(module: PromptModule): PromptValidationWarning[] {
  const normalized = module.content.trim()
  if (!normalized) return [warning('empty-module', 'advisory', `${module.label}为空；启用后不会提供有效规则。`, module.id)]
  const warnings: PromptValidationWarning[] = []
  if (normalized.length < 16) warnings.push(warning('module-too-short', 'advisory', `${module.label}内容较短，可能无法稳定控制模型行为。`, module.id))
  if (hasObviousConflict(normalized)) warnings.push(warning('conflicting-rules', 'advisory', `${module.label}中同时出现允许和禁止虚构个人事实的要求。`, module.id))
  return warnings
}

export function activePromptScheme(workspace: PromptWorkspace): PromptScheme {
  const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)
  if (!scheme) throw new Error('当前 Prompt 方案不存在。')
  return scheme
}

export function activePromptSnapshot(workspace: PromptWorkspace): PromptSchemeSnapshot {
  const scheme = activePromptScheme(workspace)
  if (scheme.draft) return scheme.draft.snapshot
  const current = workspace.configuration?.revisions.find((item) => item.id === workspace.configuration?.current[scheme.id] && item.schemeId === scheme.id)
  if (current) return current.snapshot
  const version = workspace.versions.find((item) => item.id === scheme.activeVersionId && item.schemeId === scheme.id)
  if (!version) throw new Error('当前 Prompt 方案版本不存在。')
  return version.snapshot
}

function uniqueId(prefix: string, used: Set<string>, now: number): string {
  const base = `${prefix}-${now.toString(36)}`
  if (!used.has(base)) return base
  let suffix = 2
  while (used.has(`${base}-${suffix}`)) suffix += 1
  return `${base}-${suffix}`
}

/**
 * Returns an editable user draft. A system scheme is never mutated: the first
 * edit creates an immutable user V1 baseline plus a separate working draft.
 */
export function ensureEditablePromptDraft(workspace: PromptWorkspace, now = Date.now()): PromptWorkspace {
  const next = clone(workspace)
  const current = activePromptScheme(next)
  if (current.source === 'user-custom') {
    if (!current.draft) {
      const version = next.versions.find((item) => item.id === current.activeVersionId && item.schemeId === current.id)
      if (!version) throw new Error('当前 Prompt 方案版本不存在。')
      current.draft = { baseVersionId: version.id, updatedAt: now, snapshot: clone(version.snapshot) }
      current.updatedAt = now
      next.updatedAt = now
    }
    return next
  }

  const sourceVersion = next.versions.find((item) => item.id === current.activeVersionId && item.schemeId === current.id)
  if (!sourceVersion) throw new Error('系统 Prompt 方案版本不存在。')
  const schemeId = uniqueId('scheme-my-prompt', new Set(next.schemes.map((item) => item.id)), now)
  const versionId = uniqueId('version-my-prompt-v1', new Set(next.versions.map((item) => item.id)), now)
  const snapshot = clone(sourceVersion.snapshot)
  next.versions.push({
    id: versionId,
    schemeId,
    version: 1,
    schemeName: '我的 Prompt 方案',
    createdAt: now,
    updatedAt: now,
    notes: '由系统默认方案复制，作为可编辑草稿的不可变基线。',
    templateRevision: sourceVersion.templateRevision,
    snapshot: clone(snapshot)
  })
  next.schemes.push({
    id: schemeId,
    name: '我的 Prompt 方案',
    source: 'user-custom',
    activeVersionId: versionId,
    createdAt: now,
    updatedAt: now,
    draft: { baseVersionId: versionId, updatedAt: now, snapshot }
  })
  next.currentSchemeId = schemeId
  next.updatedAt = now
  return next
}

function mutateDraft(
  workspace: PromptWorkspace,
  mutate: (snapshot: PromptSchemeSnapshot) => void,
  now = Date.now()
): PromptWorkspace {
  const next = ensureEditablePromptDraft(workspace, now)
  const scheme = activePromptScheme(next)
  if (!scheme.draft) throw new Error('Prompt 草稿创建失败。')
  mutate(scheme.draft.snapshot)
  scheme.draft.updatedAt = now
  scheme.updatedAt = now
  next.updatedAt = now
  return next
}

export function updateGroundingPromptDraft(
  workspace: PromptWorkspace,
  level: GroundingLevel,
  content: string,
  now = Date.now()
): PromptWorkspace {
  return mutateDraft(workspace, (snapshot) => {
    snapshot.groundingPrompts[level] = {
      ...snapshot.groundingPrompts[level],
      prompt: content,
      origin: 'user-custom'
    }
  }, now)
}

export function restoreGroundingPromptDefault(
  workspace: PromptWorkspace,
  level: GroundingLevel,
  now = Date.now()
): PromptWorkspace {
  const preset = (activePromptSnapshot(workspace).naturalAnswer ? createSpecificityPrompts() : createDefaultGroundingPrompts())[level]
  return mutateDraft(workspace, (snapshot) => {
    snapshot.groundingPrompts[level] = clone(preset)
  }, now)
}

export function insertStandardGroundingTemplate(
  workspace: PromptWorkspace,
  level: GroundingLevel,
  now = Date.now()
): PromptWorkspace {
  const template = activePromptSnapshot(workspace).naturalAnswer
    ? '# 表达目标\n说明本档位的具体程度、主线与可选方向。\n\n## 输出要求\n保持自然口语，遵守本轮独立事实补充权限和回答时长；不改变个人事实边界。'
    : STANDARD_GROUNDING_PROMPT_TEMPLATE
  return updateGroundingPromptDraft(workspace, level, template, now)
}

export function updatePromptModuleDraft(
  workspace: PromptWorkspace,
  moduleId: string,
  patch: Partial<Pick<PromptModule, 'content' | 'enabled'>>,
  now = Date.now()
): PromptWorkspace {
  return mutateDraft(workspace, (snapshot) => {
    const index = snapshot.modules.findIndex((item) => item.id === moduleId)
    if (index < 0) throw new Error('Prompt 模块不存在。')
    const updated: PromptModule = {
      ...snapshot.modules[index],
      ...patch,
      origin: 'user-custom',
      templateRevision: snapshot.modules[index].templateRevision || SYSTEM_DEFAULT_TEMPLATE_REVISION,
      warnings: []
    }
    updated.warnings = validatePromptModule(updated)
    snapshot.modules[index] = updated
  }, now)
}

export function deletePromptModuleDraft(workspace: PromptWorkspace, moduleId: string, now = Date.now()): PromptWorkspace {
  return mutateDraft(workspace, (snapshot) => {
    snapshot.modules = snapshot.modules.filter((item) => item.id !== moduleId)
  }, now)
}

export function restorePromptModuleDefault(workspace: PromptWorkspace, moduleId: string, now = Date.now()): PromptWorkspace {
  const systemVersion = workspace.versions
    .filter((item) => item.schemeId === SYSTEM_PROMPT_SCHEME_ID)
    .sort((a, b) => b.version - a.version)
    .find((item) => item.snapshot.modules.some((module) => module.id === moduleId))
  const current = activePromptSnapshot(workspace)
  const defaultModule = (current.naturalAnswer ? naturalDefaultSnapshot(current.model, current.naturalAnswer.preparationModel).modules : systemVersion?.snapshot.modules)?.find((item) => item.id === moduleId)
  if (!defaultModule) throw new Error('系统默认模块不存在。')
  return mutateDraft(workspace, (snapshot) => {
    const existingIndex = snapshot.modules.findIndex((item) => item.id === moduleId)
    if (existingIndex >= 0) snapshot.modules[existingIndex] = clone(defaultModule)
    else snapshot.modules.push(clone(defaultModule))
    snapshot.modules.sort((a, b) => a.order - b.order)
  }, now)
}

export function latestSystemPromptSnapshot(workspace: PromptWorkspace): PromptSchemeSnapshot {
  const version = workspace.versions
    .filter((item) => item.schemeId === SYSTEM_PROMPT_SCHEME_ID)
    .sort((a, b) => b.version - a.version)[0]
  if (!version) throw new Error('系统默认 Prompt 版本不存在。')
  return version.snapshot
}
