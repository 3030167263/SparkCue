import { redactCredentialText } from './sourceQuality'
import type {
  GenerateAnswerRequest,
  GroundingLevel,
  PromptMessage,
  PromptResolvedModule,
  PromptScheme,
  PromptSchemeSnapshot,
  PromptSchemeVersion,
  PromptWorkspace
} from './types'
import { SYSTEM_PROMPT_SCHEME_ID } from './promptWorkspace'
import { naturalDefaultSnapshot } from './prompts/naturalAnswerPrompts'
import { validateGroupPromptContext } from './groupAssistance'
import { currentPromptConfiguration } from './promptConfiguration'

export interface ResolvedPromptSource {
  scheme: PromptScheme
  snapshot: PromptSchemeSnapshot
  versionId: string
  version: number
  versionSource: 'published' | 'draft'
}

export interface PromptAssembly {
  source: ResolvedPromptSource
  modules: PromptResolvedModule[]
  messages: PromptMessage[]
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function activeVersion(workspace: PromptWorkspace, scheme: PromptScheme): PromptSchemeVersion {
  const version = workspace.versions.find((item) => item.id === scheme.activeVersionId && item.schemeId === scheme.id)
  if (!version) throw new Error(`AI 方案“${scheme.name}”的当前发布版本不存在。`)
  return version
}

export function resolvePromptSource(
  workspace: PromptWorkspace,
  request: GenerateAnswerRequest,
  source: 'published' | 'draft' = 'published'
): ResolvedPromptSource {
  const requestedSchemeId = request.promptScheme?.schemeId || workspace.currentSchemeId
  const scheme = workspace.schemes.find((item) => item.id === requestedSchemeId)
  if (!scheme) throw new Error('请求引用的 AI 方案不存在。')

  if (source === 'draft') {
    if (!scheme.draft) throw new Error(`AI 方案“${scheme.name}”当前没有未发布草稿。`)
    const base = workspace.versions.find((item) => item.id === scheme.draft?.baseVersionId && item.schemeId === scheme.id)
      ?? activeVersion(workspace, scheme)
    return {
      scheme: clone(scheme),
      snapshot: clone(scheme.draft.snapshot),
      versionId: `draft:${scheme.id}:${scheme.draft.updatedAt}`,
      version: base.version,
      versionSource: 'draft'
    }
  }

  const revisionId = request.promptScheme?.configurationRevision ?? (request.promptScheme?.versionId.startsWith('configuration:') ? request.promptScheme.versionId : undefined)
  const configuration = revisionId
    ? workspace.configuration?.revisions.find((item) => item.id === revisionId && item.schemeId === scheme.id)
    : !request.promptScheme?.versionId ? currentPromptConfiguration(workspace, scheme.id) : undefined
  if (revisionId && !configuration) throw new Error('请求引用的即时配置修订不存在；未改用其他配置。')
  if (configuration) {
    const baseline = activeVersion(workspace, scheme)
    return { scheme: clone(scheme), snapshot: clone(configuration.snapshot), versionId: configuration.id, version: baseline.version, versionSource: 'published' }
  }

  if (request.promptScheme?.useDraft) throw new Error('未发布草稿只能用于预览，不能用于正式面试。')
  const requestedVersionId = request.promptScheme?.versionId || scheme.activeVersionId
  const version = workspace.versions.find((item) => item.id === requestedVersionId && item.schemeId === scheme.id)
  if (!version) throw new Error('请求引用的 AI 方案发布版本不存在或不属于该方案。')
  return {
    scheme: clone(scheme),
    snapshot: clone(version.snapshot),
    versionId: version.id,
    version: version.version,
    versionSource: 'published'
  }
}

function contentBlock(label: string, content: string): string {
  return `【${label}】\n${content.trim()}`
}

function answerLengthRule(request: GenerateAnswerRequest): string {
  if (request.stage === 'outline') {
    return request.interactionMode === 'chat'
      ? '当前输出为聊天回应骨架：只输出 2 到 4 条短要点，每条一句话。'
      : '当前输出为回答骨架：最多 6 条短要点，每条一句话，不输出完整口述稿。'
  }
  if (request.interactionMode === 'chat') {
    return request.answerLength === 'brief'
      ? '当前回答种类为简短提示：输出 2 到 4 条自然、可快速扫读的聊天回应建议。'
      : request.answerLength === 'standard'
        ? '当前回答种类为标准回答：输出约 30 秒可口述的聊天回应。'
        : '当前回答种类为详细回答：输出约 60 秒可口述的聊天回应，并提供一个可选追问方向。'
  }
  return request.answerLength === 'brief'
    ? '当前回答种类为简短提示：只输出 3 到 5 条可快速扫读的要点，不写长段落。'
    : request.answerLength === 'standard'
      ? '当前回答种类为标准回答：输出约 30 秒可口述答案，分成 2 个自然段。'
      : '当前回答种类为详细回答：输出约 60 秒可口述答案，分成 3 个自然段并保留一个可核实的细节。'
}

function languageAndStructureRule(request: GenerateAnswerRequest, snapshot?: PromptSchemeSnapshot): string {
  const language = request.language === 'en'
    ? '使用自然、可口述的英文回答。'
    : '使用自然、可口述的中文回答。'
  const structure = snapshot?.naturalAnswer
    ? request.framework === 'star' ? '经历题保持情境、个人行动、结果和反思的内在顺序，正文不写S/T/A/R标签。' : '直接回应重点，必要时解释理由，不机械重复固定结尾。'
    : request.framework === 'star'
    ? request.language === 'en'
      ? 'Use an explicit STAR structure: Situation, Task, Action, Result, followed by one short Reflection. Keep Action focused on the candidate’s own contribution.'
      : '使用明确的 STAR 结构：S（情境）、T（任务）、A（行动）、R（结果），最后补充一句复盘；行动部分重点说明求职者个人贡献。'
    : request.language === 'en'
      ? 'Use a direct structure: conclusion first, support second, and relevance to the role last.'
      : '使用直接回答结构：先给结论，再给理由或真实案例，最后说明与目标岗位的关联。'
  const config = snapshot?.naturalAnswer
  return `${language}\n${answerLengthRule(request)}\n${structure}${config ? `\n本轮独立补充权限：${config.supplementPolicy === 'facts-only' ? '仅已确认事实；未知经历改用我会如何做的方案，不补写过去经历。' : '围绕已确定事实补充行动与定性结果，均为待核实候选内容；身份和数字须有依据。'}\n${request.stage === 'outline' ? '此阶段只输出要点，不输出辅助JSON。' : '先完成口述正文，再按方案中的辅助区规则输出依据和新增推断。'}` : ''}`
}

function candidateFacts(request: GenerateAnswerRequest): string {
  const facts = request.candidateContext?.facts.map((item) => item.trim()).filter(Boolean).slice(0, 16) ?? []
  const name = request.candidateContext?.name?.trim()
  if (!name && facts.length === 0) return '本次请求没有可用的候选人简历预扫描事实。'
  return [
    ...(name ? [`候选人姓名：${name}`] : []),
    ...facts.map((fact, index) => `${index + 1}. ${fact}`)
  ].join('\n')
}

function evidenceText(request: GenerateAnswerRequest): string {
  if (request.evidence.length === 0) return '本次检索没有找到可发送的资料片段。'
  return request.evidence
    .map((item, index) => `[资料${index + 1}] [${item.documentName}] ${item.quote}`)
    .join('\n')
}

function capabilityText(request: GenerateAnswerRequest): string {
  const cards = request.capabilityContext?.slice(0, 4) ?? []
  if (!cards.length) return '本次没有已确认且与当前问题相关的能力卡片。'
  return cards.map((card, index) => [
    `【能力卡片${index + 1} · ${card.name}】`,
    card.payload,
    `来源文档：${card.sourceDocumentIds.join('、') || '未记录'}`
  ].join('\n')).join('\n\n')
}

function latestSystemModules(workspace: PromptWorkspace, snapshot?: PromptSchemeSnapshot): PromptSchemeSnapshot['modules'] {
  if (snapshot?.naturalAnswer) return naturalDefaultSnapshot(snapshot.model, snapshot.naturalAnswer.preparationModel).modules
  const version = workspace.versions
    .filter((item) => item.schemeId === SYSTEM_PROMPT_SCHEME_ID)
    .sort((a, b) => b.version - a.version)[0]
  return version?.snapshot.modules ?? []
}

function resolvedStaticModules(
  workspace: PromptWorkspace,
  snapshot: PromptSchemeSnapshot,
  interactionMode: GenerateAnswerRequest['interactionMode']
): PromptResolvedModule[] {
  const defaults = latestSystemModules(workspace, snapshot)
  const ids = new Set([...defaults.map((item) => item.id), ...snapshot.modules.map((item) => item.id)])
  return [...ids].map((id) => {
    const module = snapshot.modules.find((item) => item.id === id)
    const fallback = defaults.find((item) => item.id === id)
    const definition = module ?? fallback
    if (!definition) throw new Error(`Prompt 模块 ${id} 缺少定义。`)
    const appliesToMode = id === 'question-behavior'
      ? interactionMode !== 'chat'
      : id === 'chat-behavior'
        ? interactionMode === 'chat'
        : id !== 'preparation-rules'
    const included = Boolean(module?.enabled && module.content.trim() && appliesToMode)
    const inclusionReason = !module
      ? '已从当前方案删除，未发送。'
      : !module.enabled
        ? '当前方案已关闭此模块，未发送。'
        : !module.content.trim()
          ? '模块内容为空，未发送。'
          : !appliesToMode
            ? id === 'preparation-rules' ? '仅用于强模型后台准备，不发送给实时回答模型。' : interactionMode === 'chat' ? '本轮为聊天模式，仅发送聊天规则。' : '本轮为提问模式，仅发送提问规则。'
            : '当前方案已启用并发送。'
    return {
      id,
      label: definition.label,
      description: definition.description,
      category: definition.category,
      content: module?.content ?? '',
      origin: module?.origin ?? definition.origin,
      editable: Boolean(module?.editable ?? definition.editable),
      included,
      inclusionReason,
      order: definition.order
    }
  })
}

function runtimeModule(
  id: string,
  label: string,
  description: string,
  content: string,
  order: number,
  included = true,
  inclusionReason = '本次运行时上下文已发送。'
): PromptResolvedModule {
  return {
    id,
    label,
    description,
    category: 'context',
    content,
    origin: 'runtime',
    editable: false,
    included,
    inclusionReason,
    order
  }
}

function buildMessages(modules: PromptResolvedModule[]): PromptMessage[] {
  const systemIds = new Set([
    'assistant-role',
    'grounding-level',
    'question-behavior',
    'chat-behavior',
    'answer-format',
    'citation-rules',
    'user-instructions',
    'runtime-output'
  ])
  const system = modules
    .filter((item) => item.included && ([...systemIds].some((prefix) => item.id.startsWith(prefix)) || item.category !== 'context'))
    .sort((a, b) => a.order - b.order)
    .map((item) => contentBlock(item.label, item.content))
    .join('\n\n')
  const user = modules
    .filter((item) => item.included && !systemIds.has(item.id) && item.category === 'context')
    .sort((a, b) => a.order - b.order)
    .map((item) => contentBlock(item.label, item.content))
    .join('\n\n')
  return [
    ...(system ? [{ role: 'system' as const, content: system }] : []),
    ...(user ? [{ role: 'user' as const, content: user }] : [])
  ]
}

export function assemblePrompt(
  workspace: PromptWorkspace,
  request: GenerateAnswerRequest,
  source: 'published' | 'draft' = 'published'
): PromptAssembly {
  const resolved = resolvePromptSource(workspace, request, source)
  const interactionMode = request.interactionMode ?? 'question'
  const preset = resolved.snapshot.groundingPrompts[request.groundingLevel as GroundingLevel]
  if (!preset) throw new Error(`当前方案没有定义 ${request.groundingLevel} 档资料约束 Prompt。`)

  const modules = resolvedStaticModules(workspace, resolved.snapshot, interactionMode)
  if (request.groupContext) {
    validateGroupPromptContext(request.groupContext)
    modules.push({ id: 'group-behavior', label: '本场多人建议规则', description: '来自开始前面试形式设置；可编辑、清空和恢复默认，不改写已发布 AI 方案。', category: 'answer', content: request.groupContext.rules, origin: request.groupContext.ruleSource, editable: true, included: Boolean(request.groupContext.rules.trim()), inclusionReason: request.groupContext.rules.trim() ? '本场多人回答规则已发送。' : '本场规则已清空，未发送。', order: 45 })
    modules.push(runtimeModule('runtime-group-context', '多人发言与讨论节点', '本场角色、原文、议题、阶段及本人实际发言；身份和共识不确定性仍保留。', request.groupContext.context, 125))
  }
  modules.push({
    id: `grounding-level-${request.groundingLevel}`,
    label: `${resolved.snapshot.naturalAnswer ? '表达档位' : '资料使用规则'} · ${request.groundingLevel}/10 ${preset.name}`,
    description: resolved.snapshot.naturalAnswer ? '仅改变具体程度与方向数量，事实补充权限和回答时长独立。' : '控制本次回答对简历、JD、资料库、通用知识和假设示例的使用边界。',
    category: 'grounding',
    content: preset.prompt,
    origin: preset.origin,
    editable: true,
    included: Boolean(preset.prompt.trim()),
    inclusionReason: preset.prompt.trim() ? '已发送当前档位的完整 Prompt。' : '当前档位 Prompt 为空，未发送。',
    order: 15
  })
  modules.push(runtimeModule(
    'runtime-output',
    '本次输出要求',
    '反映本次语言、回答种类、骨架/完整回答和结构热切换。',
    languageAndStructureRule({ ...request, interactionMode }, resolved.snapshot),
    70
  ))
  modules.push(runtimeModule('runtime-role', '目标岗位', '帮助模型理解本场岗位方向。', request.role.trim() || '未填写', 100))
  modules.push(runtimeModule(
    'runtime-current-input',
    interactionMode === 'chat' ? '面试官当前表达' : '面试官当前问题',
    '本次需要模型回应的当前输入。',
    request.question.trim() || '未填写',
    110
  ))
  modules.push(runtimeModule('runtime-transcript', '最近对话', '帮助模型理解追问、指代和上下文。', request.transcriptContext.trim() || '无', 120))
  modules.push(runtimeModule('runtime-candidate-facts', '候选人简历事实', '来自本场已绑定简历的预扫描事实。', candidateFacts(request), 130))
  modules.push(runtimeModule('runtime-materials', '补充参考材料与准备摘要', '根据本轮相关性检索非简历/JD的补充资料，明确区分参考、预测、他人案例和待核实信息。', request.resolvedMaterials?.content ?? '', 131, Boolean(request.resolvedMaterials?.content), request.resolvedMaterials?.content ? '本次发送选中材料的相关原文与有效准备摘要。' : '没有选中补充材料，未发送。'))
  if (resolved.snapshot.naturalAnswer) modules.push(runtimeModule('runtime-preparation', '后台准备结果', '强模型预先整理的原文引用与通用方向；不是新增个人事实。', request.resolvedPreparation?.content ?? '', 132, Boolean(request.resolvedPreparation), request.resolvedPreparation ? '已校验资料与规则缓存；本次采用准备结果。' : '准备未就绪、无引用或已失效，直接使用原始资料。'))
  if (resolved.snapshot.naturalAnswer) modules.push(runtimeModule('runtime-speaking-style', '本人表达偏好', '使用本地表达统计及本人已采用的有依据表达建议；不复制样本经历事实、音色或情绪。', request.resolvedSpeakingStyle?.content ?? '', 133, Boolean(request.resolvedSpeakingStyle?.available), request.resolvedSpeakingStyle?.notice ?? '当前使用通用自然口语，不发送本人风格统计。'))
  const capabilities = request.capabilityContext?.length ?? 0
  modules.push(runtimeModule(
    'runtime-capability-cards',
    '本轮相关能力卡片',
    '从当前面试项目中只选择与问题最相关的已确认能力事实，减少整份简历重复发送。',
    capabilityText(request),
    135,
    capabilities > 0,
    capabilities > 0 ? `已发送 ${capabilities} 张与本轮相关的能力卡片。` : '本轮没有可用的已确认能力卡片，未发送。'
  ))
  modules.push(runtimeModule('runtime-evidence', 'JD 与检索资料', '本次从已绑定 JD 和必要资料中检索到的片段。', evidenceText(request), 140))
  const prior = request.priorAnswer?.trim()
  modules.push(runtimeModule(
    'runtime-prior-answer',
    '上一版回答',
    '仅在用户热切换回答策略并要求重写时提供。',
    prior?.slice(0, 1600) ?? '',
    150,
    Boolean(prior),
    prior ? '本次为重写请求，已发送上一版回答。' : '本次没有上一版回答，未发送。'
  ))

  modules.sort((a, b) => a.order - b.order)
  for (const module of modules) {
    const safeContent = redactCredentialText(module.content)
    if (safeContent !== module.content) module.inclusionReason += ' 疑似凭据已隐藏，不发送原值。'
    module.content = safeContent
    module.label = redactCredentialText(module.label)
  }
  return { source: resolved, modules, messages: resolved.snapshot.naturalAnswer ? buildNaturalMessages(modules) : buildMessages(modules) }
}

/** Stable instructions and facts precede turn-specific parameters and user input. */
function buildNaturalMessages(modules: PromptResolvedModule[]): PromptMessage[] {
  const active = modules.filter((item) => item.included)
  const controls = new Set(['runtime-output', ...active.filter((item) => item.id.startsWith('grounding-level-')).map((item) => item.id)])
  const stableIds = new Set(['runtime-role', 'runtime-candidate-facts', 'runtime-preparation', 'runtime-speaking-style'])
  const block = (items: PromptResolvedModule[]) => items.map((item) => contentBlock(item.label, item.content)).join('\n\n')
  const system = block(active.filter((item) => item.category !== 'context' && !controls.has(item.id)))
  const stable = block(active.filter((item) => stableIds.has(item.id)))
  const dynamic = block(active.filter((item) => !stableIds.has(item.id) && (item.category === 'context' || controls.has(item.id)))
    .sort((left, right) => left.id === 'runtime-current-input' ? 1 : right.id === 'runtime-current-input' ? -1 : left.order - right.order))
  return [...(system ? [{ role: 'system' as const, content: system }] : []), ...(stable ? [{ role: 'user' as const, content: stable }] : []), ...(dynamic ? [{ role: 'user' as const, content: dynamic }] : [])]
}
