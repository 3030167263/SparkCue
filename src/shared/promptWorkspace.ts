import { createDefaultState } from './defaults'
import { groundingGuidance } from './grounding'
import { validateNaturalAnswerSnapshot } from './prompts/naturalAnswerPrompts'
import {
  GROUNDING_DIMENSIONS,
  SYSTEM_DEFAULT_PROMPT_VERSION_ID,
  SYSTEM_DEFAULT_TEMPLATE_REVISION,
  createDefaultGroundingPrompts
} from './prompts/defaultGroundingPrompts'
import type {
  GroundingLevel,
  GroundingPromptPreset,
  PersistedState,
  PromptModule,
  PromptSchemeSnapshot,
  PromptWorkspace,
  ProviderProfile
} from './types'

export const PROMPT_WORKSPACE_SCHEMA_VERSION = 1 as const
export const COMPATIBILITY_TEMPLATE_REVISION = 'sparkcue-0.5.4-compat-v1'
export const SYSTEM_PROMPT_SCHEME_ID = 'scheme-sparkcue-default'
export const COMPATIBILITY_SYSTEM_PROMPT_VERSION_ID = 'version-sparkcue-default-v1'

function currentCompatibilityGroundingPrompts(): Record<GroundingLevel, GroundingPromptPreset> {
  return Object.fromEntries(Array.from({ length: 10 }, (_, index) => {
    const level = (index + 1) as GroundingLevel
    const guidance = groundingGuidance(level)
    return [level, {
      level,
      name: guidance.label,
      shortName: guidance.shortLabel,
      description: guidance.description,
      prompt: guidance.answerDirective,
      dimensions: {
        ...GROUNDING_DIMENSIONS[level],
        personalFactProtection: '默认禁止把通用知识、推测或虚构内容包装成用户真实经历。'
      },
      origin: 'system-default',
      templateRevision: COMPATIBILITY_TEMPLATE_REVISION
    } satisfies GroundingPromptPreset]
  })) as unknown as Record<GroundingLevel, GroundingPromptPreset>
}

function promptModules(customInstructions = '', templateRevision = COMPATIBILITY_TEMPLATE_REVISION): PromptModule[] {
  const module = (
    id: string,
    label: string,
    technicalName: string,
    description: string,
    impact: string,
    category: PromptModule['category'],
    content: string,
    order: number,
    origin: PromptModule['origin'] = 'system-default'
  ): PromptModule => ({
    id,
    key: id,
    label,
    technicalName,
    description,
    impact,
    category,
    content,
    enabled: true,
    editable: true,
    origin,
    templateRevision,
    order,
    warnings: []
  })

  return [
    module('assistant-role', '助手角色', 'assistant_role', '定义 SparkCue 如何协助用户组织回答。', '影响所有新的 AI 回答。', 'system', '你是面试回答辅助工具。内容必须自然、诚实、方便用户核实后口述。', 10),
    module('question-behavior', '提问回答规则', 'question_behavior', '控制明确提问、追问和压力问题的回答方式。', '只影响提问模式。', 'answer', '直接回应问题，并根据题型选择直接回答或 STAR 结构。', 20),
    module('chat-behavior', '聊天辅助规则', 'chat_behavior', '控制寒暄、岗位匹配交流和非疑问表达。', '只影响聊天辅助模式。', 'answer', '提供简短、自然且需要用户自行核实的聊天表达建议，不代替用户发送或发言。', 30),
    module('answer-format', '回答格式', 'answer_format', '控制回答长度、结构和口述方式。', '主要影响回答外形，不改变资料本身。', 'output', '根据当前回答种类和自动识别的回答结构输出。', 40),
    module('citation-rules', '资料引用规则', 'citation_rules', '控制资料事实和通用表达的区分方式。', '影响资料标记和事实透明度。', 'grounding', '资料事实使用对应 [资料N]；没有资料依据的通用内容不得伪造资料标记。', 50),
    module('user-instructions', '用户补充要求', 'user_instructions', '承接 0.5.4 中已有的自定义指令。', '影响所有新的 AI 回答。', 'answer', customInstructions.trim(), 60, customInstructions.trim() ? 'user-custom' : 'system-default')
  ]
}

function modelConfig(provider: ProviderProfile | undefined): PromptSchemeSnapshot['model'] {
  return {
    providerId: provider?.id ?? 'mock',
    model: provider?.model ?? 'demo-interview-model',
    temperature: provider?.temperature ?? 0.25,
    maxOutputTokens: provider?.maxOutputTokens ?? 900
  }
}

function systemSnapshot(): PromptSchemeSnapshot {
  const defaults = createDefaultState()
  const provider = defaults.providers.find((item) => item.id === defaults.settings.activeProviderId)
  return {
    groundingLevel: defaults.settings.groundingLevel,
    answerLength: defaults.settings.answerLength,
    modules: promptModules('', SYSTEM_DEFAULT_TEMPLATE_REVISION),
    groundingPrompts: createDefaultGroundingPrompts(),
    model: modelConfig(provider)
  }
}

function migratedSnapshot(state: PersistedState): PromptSchemeSnapshot {
  const provider = state.providers.find((item) => item.id === state.settings.activeProviderId) ?? state.providers[0]
  return {
    groundingLevel: state.settings.groundingLevel,
    answerLength: state.settings.answerLength,
    modules: promptModules(state.settings.customInstructions),
    groundingPrompts: currentCompatibilityGroundingPrompts(),
    model: modelConfig(provider)
  }
}

function needsMigratedScheme(state: PersistedState): boolean {
  const defaults = createDefaultState()
  const active = state.providers.find((item) => item.id === state.settings.activeProviderId)
  const defaultActive = defaults.providers.find((item) => item.id === defaults.settings.activeProviderId)
  return Boolean(
    state.settings.customInstructions.trim()
    || state.settings.activeProviderId !== defaults.settings.activeProviderId
    || state.settings.answerLength !== defaults.settings.answerLength
    || state.settings.groundingLevel !== defaults.settings.groundingLevel
    || active?.model !== defaultActive?.model
    || active?.temperature !== defaultActive?.temperature
    || active?.maxOutputTokens !== defaultActive?.maxOutputTokens
  )
}

/** Creates the independent prompt workspace without mutating the 0.5.4 state. */
export function createPromptWorkspaceFromState(state: PersistedState, now = Date.now()): PromptWorkspace {
  const defaultSnapshot = systemSnapshot()
  const versions: PromptWorkspace['versions'] = [{
    id: SYSTEM_DEFAULT_PROMPT_VERSION_ID,
    schemeId: SYSTEM_PROMPT_SCHEME_ID,
    version: 1,
    schemeName: 'SparkCue 默认方案',
    createdAt: now,
    updatedAt: now,
    notes: 'SparkCue 0.5.5 内置的十档正式默认 Prompt。',
    templateRevision: SYSTEM_DEFAULT_TEMPLATE_REVISION,
    snapshot: defaultSnapshot
  }]
  const schemes: PromptWorkspace['schemes'] = [{
    id: SYSTEM_PROMPT_SCHEME_ID,
    name: 'SparkCue 默认方案',
    source: 'system-default',
    activeVersionId: SYSTEM_DEFAULT_PROMPT_VERSION_ID,
    createdAt: now,
    updatedAt: now
  }]
  let currentSchemeId = SYSTEM_PROMPT_SCHEME_ID
  let templateUpdate: PromptWorkspace['templateUpdate']

  if (needsMigratedScheme(state)) {
    const suffix = now.toString(36)
    const schemeId = `scheme-migrated-${suffix}`
    const versionId = `version-migrated-${suffix}-v1`
    versions.push({
      id: versionId,
      schemeId,
      version: 1,
      schemeName: '从 0.5.4 迁移',
      createdAt: now,
      updatedAt: now,
      notes: '保留升级前的模型、回答长度、资料约束和自定义指令。',
      templateRevision: COMPATIBILITY_TEMPLATE_REVISION,
      snapshot: migratedSnapshot(state)
    })
    schemes.push({
      id: schemeId,
      name: '从 0.5.4 迁移',
      source: 'user-custom',
      activeVersionId: versionId,
      createdAt: now,
      updatedAt: now
    })
    currentSchemeId = schemeId
    templateUpdate = {
      fromRevision: COMPATIBILITY_TEMPLATE_REVISION,
      toRevision: SYSTEM_DEFAULT_TEMPLATE_REVISION,
      availableVersionId: SYSTEM_DEFAULT_PROMPT_VERSION_ID,
      detectedAt: now
    }
  }

  return {
    schemaVersion: PROMPT_WORKSPACE_SCHEMA_VERSION,
    templateRevision: SYSTEM_DEFAULT_TEMPLATE_REVISION,
    currentSchemeId,
    mode: 'basic',
    reviewBeforeSend: false,
    schemes,
    versions,
    ...(templateUpdate ? { templateUpdate } : {}),
    createdAt: now,
    updatedAt: now
  }
}

function cloneWorkspace(workspace: PromptWorkspace): PromptWorkspace {
  return JSON.parse(JSON.stringify(workspace)) as PromptWorkspace
}

function availableSystemVersionId(workspace: PromptWorkspace): string {
  const usedIds = new Set(workspace.versions.map((version) => version.id))
  if (!usedIds.has(SYSTEM_DEFAULT_PROMPT_VERSION_ID)) return SYSTEM_DEFAULT_PROMPT_VERSION_ID
  let suffix = 2
  while (usedIds.has(`${SYSTEM_DEFAULT_PROMPT_VERSION_ID}-${suffix}`)) suffix += 1
  return `${SYSTEM_DEFAULT_PROMPT_VERSION_ID}-${suffix}`
}

/** Adds a newer system template without changing any active version or user content. */
export function upgradePromptWorkspaceDefaults(
  workspace: PromptWorkspace,
  now = Date.now()
): { workspace: PromptWorkspace; changed: boolean } {
  const upgraded = cloneWorkspace(workspace)
  let changed = false
  if (upgraded.mode !== 'basic' && upgraded.mode !== 'advanced') {
    upgraded.mode = 'basic'
    changed = true
  }
  if (typeof upgraded.reviewBeforeSend !== 'boolean') {
    upgraded.reviewBeforeSend = false
    changed = true
  }
  const systemScheme = upgraded.schemes.find((scheme) => scheme.id === SYSTEM_PROMPT_SCHEME_ID)
  if (!systemScheme) {
    if (changed) upgraded.updatedAt = now
    return { workspace: upgraded, changed }
  }
  let latestVersion = upgraded.versions.find((version) => (
    version.schemeId === SYSTEM_PROMPT_SCHEME_ID
    && version.templateRevision === SYSTEM_DEFAULT_TEMPLATE_REVISION
  ))
  if (!latestVersion) {
    const nextVersion = Math.max(0, ...upgraded.versions
      .filter((version) => version.schemeId === SYSTEM_PROMPT_SCHEME_ID)
      .map((version) => version.version)) + 1
    latestVersion = {
      id: availableSystemVersionId(upgraded),
      schemeId: SYSTEM_PROMPT_SCHEME_ID,
      version: nextVersion,
      schemeName: systemScheme.name,
      createdAt: now,
      updatedAt: now,
      notes: '发现 SparkCue 0.5.5 十档正式默认 Prompt；保留当前版本，等待用户选择。',
      templateRevision: SYSTEM_DEFAULT_TEMPLATE_REVISION,
      snapshot: systemSnapshot()
    }
    upgraded.versions.push(latestVersion)
    changed = true
  }

  if (upgraded.templateRevision !== SYSTEM_DEFAULT_TEMPLATE_REVISION) {
    upgraded.templateRevision = SYSTEM_DEFAULT_TEMPLATE_REVISION
    changed = true
  }

  const currentScheme = upgraded.schemes.find((scheme) => scheme.id === upgraded.currentSchemeId)
  const currentVersion = currentScheme
    ? upgraded.versions.find((version) => version.id === currentScheme.activeVersionId && version.schemeId === currentScheme.id)
    : undefined
  const needsUpdate = Boolean(currentVersion && currentVersion.templateRevision !== SYSTEM_DEFAULT_TEMPLATE_REVISION)
  if (needsUpdate && currentVersion) {
    const sameNotice = upgraded.templateUpdate?.fromRevision === currentVersion.templateRevision
      && upgraded.templateUpdate.toRevision === SYSTEM_DEFAULT_TEMPLATE_REVISION
      && upgraded.templateUpdate.availableVersionId === latestVersion.id
    if (!sameNotice) {
      upgraded.templateUpdate = {
        fromRevision: currentVersion.templateRevision,
        toRevision: SYSTEM_DEFAULT_TEMPLATE_REVISION,
        availableVersionId: latestVersion.id,
        detectedAt: now
      }
      changed = true
    }
  } else if (upgraded.templateUpdate) {
    delete upgraded.templateUpdate
    changed = true
  }

  if (changed) upgraded.updatedAt = now
  return { workspace: upgraded, changed }
}

/** Removes accidental secret-shaped fields before any prompt workspace is persisted. */
export function sanitizePromptWorkspace(workspace: PromptWorkspace): PromptWorkspace {
  const sensitiveKey = /^(?:api[_-]?key|authorization|password|secret|token)$/iu
  return JSON.parse(JSON.stringify(workspace, (key, value) => sensitiveKey.test(key) ? undefined : value)) as PromptWorkspace
}

export function validatePromptWorkspace(workspace: PromptWorkspace): string[] {
  const issues: string[] = []
  if (workspace.configuration) {
    const configuration = workspace.configuration
    if (configuration.schemaVersion !== 1 || !Array.isArray(configuration.revisions) || !Array.isArray(configuration.archivedDrafts)) issues.push('即时配置结构无效。')
    else {
      const ids = configuration.revisions.map((item) => item.id)
      if (new Set(ids).size !== ids.length) issues.push('即时配置修订编号重复。')
      for (const [schemeId, id] of Object.entries(configuration.current)) if (!configuration.revisions.some((item) => item.id === id && item.schemeId === schemeId)) issues.push('即时配置指向无效修订。')
    }
  }
  if (workspace.schemaVersion !== PROMPT_WORKSPACE_SCHEMA_VERSION) issues.push('Prompt 工作区版本不受支持。')
  if (workspace.mode !== 'basic' && workspace.mode !== 'advanced') issues.push('Prompt 工作区显示模式不受支持。')
  if (typeof workspace.reviewBeforeSend !== 'boolean') issues.push('发送前审阅配置无效。')
  const schemeIds = new Set<string>()
  const versionIds = new Set<string>()
  for (const scheme of workspace.schemes) {
    if (!scheme.id.trim() || schemeIds.has(scheme.id)) issues.push('Prompt 方案 ID 为空或重复。')
    schemeIds.add(scheme.id)
  }
  for (const version of workspace.versions) {
    issues.push(...validateNaturalAnswerSnapshot(version.snapshot))
    if (!version.id.trim() || versionIds.has(version.id)) issues.push('Prompt 版本 ID 为空或重复。')
    versionIds.add(version.id)
    if (!schemeIds.has(version.schemeId)) issues.push(`Prompt 版本 ${version.id} 没有对应方案。`)
  }
  const current = workspace.schemes.find((scheme) => scheme.id === workspace.currentSchemeId)
  if (!current) issues.push('当前 Prompt 方案不存在。')
  for (const scheme of workspace.schemes) {
    if (!workspace.versions.some((version) => version.id === scheme.activeVersionId && version.schemeId === scheme.id)) {
      issues.push(`Prompt 方案 ${scheme.name} 的当前版本不存在。`)
    }
    if (scheme.source === 'system-default' && scheme.draft) issues.push(`系统 Prompt 方案 ${scheme.name} 不允许保存用户草稿。`)
    if (scheme.draft && !workspace.versions.some((version) => version.id === scheme.draft?.baseVersionId && version.schemeId === scheme.id)) {
      issues.push(`Prompt 方案 ${scheme.name} 的草稿基线版本不存在。`)
    }
    if (scheme.draft) issues.push(...validateNaturalAnswerSnapshot(scheme.draft.snapshot))
  }
  if (workspace.templateUpdate) {
    const available = workspace.versions.find((version) => version.id === workspace.templateUpdate?.availableVersionId)
    if (!available || available.schemeId !== SYSTEM_PROMPT_SCHEME_ID || available.templateRevision !== workspace.templateUpdate.toRevision) {
      issues.push('Prompt 模板更新指向的系统版本不存在。')
    }
  }
  return [...new Set(issues)]
}
