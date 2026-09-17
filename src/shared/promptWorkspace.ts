import { createDefaultState } from './defaults'
import { groundingGuidance } from './grounding'
import type {
  GroundingLevel,
  GroundingPromptDimensions,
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
export const SYSTEM_PROMPT_VERSION_ID = 'version-sparkcue-default-v1'

const DIMENSIONS: Record<GroundingLevel, Omit<GroundingPromptDimensions, 'personalFactProtection'>> = {
  1: { materialPriority: 100, externalKnowledgeUsage: 0, inferenceLevel: 0, answerExpansion: 10, expressionFreedom: 5, exampleUsage: '禁止示例，只引用资料' },
  2: { materialPriority: 95, externalKnowledgeUsage: 5, inferenceLevel: 5, answerExpansion: 18, expressionFreedom: 10, exampleUsage: '仅重组和归纳已有事实' },
  3: { materialPriority: 85, externalKnowledgeUsage: 20, inferenceLevel: 10, answerExpansion: 28, expressionFreedom: 15, exampleUsage: '可补充明确标记的通用解释' },
  4: { materialPriority: 75, externalKnowledgeUsage: 30, inferenceLevel: 20, answerExpansion: 38, expressionFreedom: 22, exampleUsage: '可补背景、结构和轻量方法' },
  5: { materialPriority: 65, externalKnowledgeUsage: 45, inferenceLevel: 30, answerExpansion: 50, expressionFreedom: 35, exampleUsage: '事实与通用框架平衡' },
  6: { materialPriority: 55, externalKnowledgeUsage: 60, inferenceLevel: 45, answerExpansion: 62, expressionFreedom: 45, exampleUsage: '可主动使用岗位知识和通用案例' },
  7: { materialPriority: 45, externalKnowledgeUsage: 72, inferenceLevel: 60, answerExpansion: 72, expressionFreedom: 58, exampleUsage: '多方向、最佳实践和假设场景' },
  8: { materialPriority: 35, externalKnowledgeUsage: 84, inferenceLevel: 75, answerExpansion: 82, expressionFreedom: 72, exampleUsage: '深度推演和结构化示例' },
  9: { materialPriority: 25, externalKnowledgeUsage: 93, inferenceLevel: 88, answerExpansion: 92, expressionFreedom: 86, exampleUsage: '多案例、多角度和备选表达' },
  10: { materialPriority: 15, externalKnowledgeUsage: 100, inferenceLevel: 100, answerExpansion: 100, expressionFreedom: 100, exampleUsage: '完整方案、假设场景和多策略' }
}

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
        ...DIMENSIONS[level],
        personalFactProtection: '默认禁止把通用知识、推测或虚构内容包装成用户真实经历。'
      },
      origin: 'system-default',
      templateRevision: COMPATIBILITY_TEMPLATE_REVISION
    } satisfies GroundingPromptPreset]
  })) as unknown as Record<GroundingLevel, GroundingPromptPreset>
}

function compatibilityModules(customInstructions = ''): PromptModule[] {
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
    templateRevision: COMPATIBILITY_TEMPLATE_REVISION,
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
    modules: compatibilityModules(),
    groundingPrompts: currentCompatibilityGroundingPrompts(),
    model: modelConfig(provider)
  }
}

function migratedSnapshot(state: PersistedState): PromptSchemeSnapshot {
  const provider = state.providers.find((item) => item.id === state.settings.activeProviderId) ?? state.providers[0]
  return {
    groundingLevel: state.settings.groundingLevel,
    answerLength: state.settings.answerLength,
    modules: compatibilityModules(state.settings.customInstructions),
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
    id: SYSTEM_PROMPT_VERSION_ID,
    schemeId: SYSTEM_PROMPT_SCHEME_ID,
    version: 1,
    schemeName: 'SparkCue 默认方案',
    createdAt: now,
    updatedAt: now,
    notes: '从 SparkCue 0.5.4 行为建立的兼容基线。',
    templateRevision: COMPATIBILITY_TEMPLATE_REVISION,
    snapshot: defaultSnapshot
  }]
  const schemes: PromptWorkspace['schemes'] = [{
    id: SYSTEM_PROMPT_SCHEME_ID,
    name: 'SparkCue 默认方案',
    source: 'system-default',
    activeVersionId: SYSTEM_PROMPT_VERSION_ID,
    createdAt: now,
    updatedAt: now
  }]
  let currentSchemeId = SYSTEM_PROMPT_SCHEME_ID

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
  }

  return {
    schemaVersion: PROMPT_WORKSPACE_SCHEMA_VERSION,
    templateRevision: COMPATIBILITY_TEMPLATE_REVISION,
    currentSchemeId,
    mode: 'basic',
    schemes,
    versions,
    createdAt: now,
    updatedAt: now
  }
}

/** Removes accidental secret-shaped fields before any prompt workspace is persisted. */
export function sanitizePromptWorkspace(workspace: PromptWorkspace): PromptWorkspace {
  const sensitiveKey = /^(?:api[_-]?key|authorization|password|secret|token)$/iu
  return JSON.parse(JSON.stringify(workspace, (key, value) => sensitiveKey.test(key) ? undefined : value)) as PromptWorkspace
}

export function validatePromptWorkspace(workspace: PromptWorkspace): string[] {
  const issues: string[] = []
  if (workspace.schemaVersion !== PROMPT_WORKSPACE_SCHEMA_VERSION) issues.push('Prompt 工作区版本不受支持。')
  const schemeIds = new Set<string>()
  const versionIds = new Set<string>()
  for (const scheme of workspace.schemes) {
    if (!scheme.id.trim() || schemeIds.has(scheme.id)) issues.push('Prompt 方案 ID 为空或重复。')
    schemeIds.add(scheme.id)
  }
  for (const version of workspace.versions) {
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
  }
  return [...new Set(issues)]
}
