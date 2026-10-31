import { redactCredentialText } from './sourceQuality'
import { answerDetailRule } from './answerDetail'
import { answerContractText } from './answerContract'
import { spokenFactRegistry } from './spokenFacts'
import { buildSpokenTaskContract, spokenTaskText, type SpokenTaskContract } from './spokenTask'
import { sourceQuoteRegistry } from './sourceQuote'
import { SOURCE_QUOTE_MODULE_ID, sourceQuotePlanText } from './sourceQuoteProtocol'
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
import { buildConversationMemory, dialogueExcerptText, estimateContextTokens, CONTEXT_INPUT_SOFT_LIMIT, type ConversationMemory, type ContextBudgetReport } from './conversationMemory'

export interface ResolvedPromptSource {
  scheme: PromptScheme
  snapshot: PromptSchemeSnapshot
  versionId: string
  version: number
  versionSource: 'published' | 'draft'
}

export interface PromptAssembly {
  spokenTaskContract?: SpokenTaskContract
  source: ResolvedPromptSource
  modules: PromptResolvedModule[]
  messages: PromptMessage[]
  conversationMemory?: ConversationMemory
  contextBudget: ContextBudgetReport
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
  return answerDetailRule(request)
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
  const supplement = config?.supplementPolicy === 'facts-first-inference'
    ? '事实优先，允许方法推演；资料外只能用未来/假设语气给具体处理方案，不补造已经发生的行动、职责、数字或成果。'
    : config?.supplementPolicy === 'facts-only'
      ? '仅已确认事实；具体缺口简短说明，不补写过去经历，也不主动扩展未知方法。'
      : '围绕已确定事实补充行动与定性结果，均为待核实候选内容；身份和数字须有依据。'
  return `${language}\n${answerLengthRule(request)}\n${structure}${config ? `\n本轮独立补充权限：${supplement}\n${request.stage === 'outline' ? '此阶段只输出要点，不输出辅助JSON。' : '先完成口述正文，再按方案中的辅助区规则输出依据和新增推断。'}` : ''}`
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
  interactionMode: GenerateAnswerRequest['interactionMode'],
  request?: GenerateAnswerRequest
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
    const scope = module?.sourceScope
    const appliesToSources = !scope || Boolean(request?.materialContext?.jobDescriptionId === scope.jobDescriptionId && request?.candidateContext?.sourceDocumentIds.length && request.candidateContext.sourceDocumentIds.every((id) => scope.resumeIds.includes(id)) && scope.materialIds.every((id) => request?.materialContext?.documentIds.includes(id)))
    const included = Boolean(module?.enabled && module.content.trim() && appliesToMode && appliesToSources)
    const inclusionReason = !module
      ? '已从当前方案删除，未发送。'
      : !module.enabled
        ? '当前方案已关闭此模块，未发送。'
        : !module.content.trim()
          ? '模块内容为空，未发送。'
          : !appliesToMode
            ? id === 'preparation-rules' ? '仅用于强模型后台准备，不发送给实时回答模型。' : interactionMode === 'chat' ? '本轮为聊天模式，仅发送聊天规则。' : '本轮为提问模式，仅发送提问规则。'
            : !appliesToSources ? '本场绑定资料与 AI 策略来源不匹配，未发送；请为本场资料重新生成或绑定相同材料。' : '当前方案已启用并发送。'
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

  const modules = resolvedStaticModules(workspace, resolved.snapshot, interactionMode, request)
  let spokenTaskContract: SpokenTaskContract | undefined
  if (request.practiceReference && request.requestId.startsWith('preparation-practice-')) {
    modules.push({ ...runtimeModule('runtime-practice-reference', '本次试答参考回答任务', '在当前回答设置下，结合本题、简历和本人输入形成参考表达；过去事实与未来建议分开。',
      '本次是在面试准备中生成参考回答。保留当前档位、详尽度和表达设置。个人过去事实只用已发送的简历原文或本人实际输入，不把题目假设或AI建议当经历。缺少记录只表示需要补充，不能说本人没有经验。\n事实使用来源片段协议，不自行改写或补入新步骤。补充方法另起一句，用“我会”说明未来建议。不要把未来建议接在“我当时”“实际做法是”后写成过去事实。', 127), category: 'output' })
    if (!((resolved.snapshot.naturalAnswer?.intentPolicyVersion ?? 0) >= 5 && modules.some((item) => item.id === SOURCE_QUOTE_MODULE_ID && item.included))) {
      modules.push(runtimeModule('runtime-verified-source-units', '本次试答可用原文片段', '个人事实由本地原文回填；编号不代表模型推断已被确认。', ((resolved.snapshot.naturalAnswer?.intentPolicyVersion ?? 0) >= 6 ? spokenFactRegistry(request) : sourceQuoteRegistry(request)), 124))
      modules.push({ ...runtimeModule('runtime-practice-source-protocol', '本次试答事实与建议输出方式', '只改变本次参考回答的事实呈现方式；保留当前档位对通用知识和推演的边界。',
        '本次参考回答使用片段标记，软件会去掉标记。个人事实只输出<<<F:S编号>>>，软件会回填对应原文，不要自行改写或添加过去行动。只选择与本题有关的片段，不为了凑长度复述简历。\n当前档位允许的观点、通用方法或未来建议写成<<<G>>>自然口述文字并换行。涉及新动作必须用“我会”“如果”等未来或条件语气，不能暗示本人已经做过。不允许用G补写个人经历。\n缺少真实个人信息时用<<<SPARKCUE_NEEDS_INPUT_V1>>>说明具体缺口，不能声称本人没有经历。最后输出<<<SPARKCUE_SUPPORT_V1>>>及JSON，intent包含act、focus、questionQuote，questionQuote必须摘自当前问题。不需要重复抄写引用。', 128), category: 'output' })
    }
  }
  if ((resolved.snapshot.naturalAnswer?.intentPolicyVersion ?? 0) >= 3 && modules.some((item) => item.id === 'interviewer-intent' && item.included)) {
    modules.push(runtimeModule('runtime-answer-contract', '本轮回答约束', '本轮任务提示、停止条件与个人事实来源索引；不把缺少记录推成否定事实。', answerContractText(request, resolved.snapshot.naturalAnswer!.supplementPolicy), 123))
  }
  if ((resolved.snapshot.naturalAnswer?.intentPolicyVersion ?? 0) >= 5 && modules.some((item) => item.id === SOURCE_QUOTE_MODULE_ID && item.included)) {
    modules.push(runtimeModule('runtime-verified-source-units', '本轮可核验事实片段', '仅显示本次已发送的来源编号与原文；个人事实只允许选择这些片段。', ((resolved.snapshot.naturalAnswer?.intentPolicyVersion ?? 0) >= 6 ? spokenFactRegistry(request) : sourceQuoteRegistry(request)), 124))
    modules.push({ ...runtimeModule('runtime-verified-response-frame', '本轮段落与校验规则', '按当前任务与档位选择输出段落；窄事实追问不会被扩展成方案。', sourceQuotePlanText(request, resolved.snapshot.naturalAnswer!.supplementPolicy), 126), category: 'output' })
  }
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
  if ((resolved.snapshot.naturalAnswer?.intentPolicyVersion ?? 0) >= 6 && modules.some(item => item.id === SOURCE_QUOTE_MODULE_ID && item.included)) {
    modules.find(item => item.id === 'runtime-output')!.content += '\n本次软件显示协议：个人事实必须输出<<<F:S编号>>>，不能重写成无编号的个人经历句。软件会把编号转换成已核验的自然口述句，用户不会看到标记。通用解释、观点和未来方案直接写自然短句。自我介绍也遵守此协议：姓名已知且本题未要求省略时选姓名，再选相关角色与本人行动；不是要求用户朗读编号。专业理解、观点和方案题的第一句用15～25字先给核心判断，不复述题干，不用空泛寒暄填首句，之后再展开。'
    const task = buildSpokenTaskContract(request, resolved.snapshot.naturalAnswer!.supplementPolicy)
    if (task.firstStepOnly || task.parts.length > 1 || task.introduction || task.parts.some(part => part.planSlots.length > 0 || part.kind === 'chat')) {
      spokenTaskContract = task
      modules.push(runtimeModule('runtime-spoken-task-contract', '本轮需要回应的部分', '说明本题的范围、各部分可用事实和输出关联方式。软件与模型使用同一份要求，控制标记不显示在正文。问题原文作为本轮数据发送。', spokenTaskText(task), 129))
    }
  }
  modules.push(runtimeModule('runtime-role', '目标岗位', '帮助模型理解本场岗位方向。', request.role.trim() || '未填写', 100))
  modules.push(runtimeModule('runtime-intent-corrections', '本人确认的同岗位意图纠正', '仅使用相同 JD 原文范围内、本人明确确认的复盘记录；不迁移到其他公司，不代替本轮语义判断。可在历史复盘撤回。', request.resolvedIntentCorrections?.content ?? '', 122, Boolean(request.resolvedIntentCorrections?.content)))
  modules.push(runtimeModule(
    'runtime-current-input',
    interactionMode === 'chat' ? '面试官当前表达' : '面试官当前问题',
    '本次需要模型回应的当前输入。',
    request.question.trim() || '未填写',
    110
  ))
  let conversationMemory = request.actualDialogue ? buildConversationMemory(request.actualDialogue, request.question) : undefined
  modules.push(runtimeModule('runtime-transcript', '最近实际对话', '仅面试官与参与者实际转写；不包含 AI 建议。身份待确认的内容不会自动归入本人经历。', conversationMemory ? dialogueExcerptText(conversationMemory.recent) || '尚无最终转写；当前输入单独列示。' : request.transcriptContext.trim() || '无', 120))
  if (conversationMemory) modules.push(runtimeModule('runtime-dialogue-memory', '较早实际对话 · 本地原文回忆', '按当前问题、纠正与限制从本场最终转写选取原文；不是模型推演，不保证涵盖所有旧发言，全文保存在本地复盘。', dialogueExcerptText(conversationMemory.recalled), 121, conversationMemory.recalled.length > 0))
  modules.push(runtimeModule('runtime-candidate-facts', '候选人已确认事实', '来自已绑定简历与本场书面确认信息；书面信息不视为实际转写。', candidateFacts(request), 130))
  modules.push(runtimeModule('runtime-materials', '补充参考材料与准备摘要', '根据本轮相关性检索非简历/JD的补充资料，明确区分参考、预测、他人案例和待核实信息。', request.resolvedMaterials?.content ?? '', 131, Boolean(request.resolvedMaterials?.content), request.resolvedMaterials?.content ? '本次发送选中材料的相关原文与有效准备摘要。' : '没有选中补充材料，未发送。'))
  if (request.resolvedPreparation || resolved.snapshot.naturalAnswer) modules.push(runtimeModule('runtime-preparation', '本场面试准备', '本场岗位、轮次、预测与原文依据；分析不是新增个人事实。', request.resolvedPreparation?.content ?? '', 132, Boolean(request.resolvedPreparation), request.resolvedPreparation ? '已校验本场资料；本次采用准备结果。' : '准备未就绪、无引用或已失效，直接使用原始资料。'))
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
    '上一版 AI 候选稿（并非用户已说内容）',
    '仅供主动重写比较，不得作为用户实际回答、承诺或经历依据。',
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
  const render = () => resolved.snapshot.naturalAnswer ? buildNaturalMessages(modules, Boolean(resolved.snapshot.naturalAnswer.intentPolicyVersion)) : buildMessages(modules)
  const size = () => render().reduce((sum, item) => sum + estimateContextTokens(item.content) + 16, 0)
  const beforeCompaction = size()
  // Compact only source-labelled conversation; never silently cut current input, rules or personal evidence.
  if (request.actualDialogue && beforeCompaction > CONTEXT_INPUT_SOFT_LIMIT) {
    for (const [recentSize, recalledSize] of [[6000, 1800], [3000, 800], [1600, 0]]) {
      conversationMemory = buildConversationMemory(request.actualDialogue, request.question, recentSize, recalledSize)
      const recent = modules.find((item) => item.id === 'runtime-transcript')!
      const memory = modules.find((item) => item.id === 'runtime-dialogue-memory')!
      recent.content = redactCredentialText(dialogueExcerptText(conversationMemory.recent))
      memory.content = redactCredentialText(dialogueExcerptText(conversationMemory.recalled))
      memory.included = conversationMemory.recalled.length > 0
      if (size() <= CONTEXT_INPUT_SOFT_LIMIT) break
    }
  }
  if (conversationMemory) {
    const memoryModule = modules.find((item) => item.id === 'runtime-dialogue-memory')!
    memoryModule.inclusionReason = `从 ${conversationMemory.totalTurns} 条最终转写中保留近期 ${conversationMemory.recent.length} 条、回忆 ${conversationMemory.recalled.length} 条；省略 ${conversationMemory.omittedTurns} 条，${conversationMemory.truncatedTurns} 条为节选。未调用模型整理，原始记录不变。`
  }
  const estimatedInput = size()
  if (estimatedInput > CONTEXT_INPUT_SOFT_LIMIT) throw new Error('回答规则、当前问题或资料超过本地上下文软预算；已尝试整理旧对话，但不会静默截断问题和事实。请缩短自定义规则或减少本次参考资料后重试，原始记录不变。')
  return { source: resolved, modules, messages: render(), conversationMemory, ...(spokenTaskContract ? { spokenTaskContract } : {}),
    contextBudget: { estimator: 'utf8-byte-upper-estimate-v1', inputSoftLimit: CONTEXT_INPUT_SOFT_LIMIT, estimatedInput, beforeCompaction,
      automaticallyCompacted: Boolean(conversationMemory && (conversationMemory.omittedTurns || conversationMemory.truncatedTurns || estimatedInput < beforeCompaction)), providerWindowKnown: false,
      note: '按 UTF-8 字节作保守估计，不是供应商实际 Token 数或模型最大窗口。自动整理只影响本次发送，完整转写保存在本地；输出额度另行保留，模型实际限制仍以供应商为准。' } }
}

/** Stable instructions and facts precede turn-specific parameters and user input. */
function buildNaturalMessages(modules: PromptResolvedModule[], intentControls = false): PromptMessage[] {
  const active = modules.filter((item) => item.included)
  const controls = new Set(['runtime-output', ...active.filter((item) => item.id.startsWith('grounding-level-')).map((item) => item.id)])
  const stableIds = new Set(['runtime-role', 'runtime-candidate-facts', 'runtime-preparation', 'runtime-speaking-style'])
  const block = (items: PromptResolvedModule[]) => items.map((item) => contentBlock(item.label, item.content)).join('\n\n')
  const rules = active.filter((item) => item.category !== 'context' && !controls.has(item.id))
  // New intent policies keep behavioral controls in the instruction role.
  // Append to the stable instruction prefix; never promote retrieved data.
  // Historical schemes retain their original message layout for trace parity.
  const system = block(intentControls ? [...rules, ...active.filter((item) => controls.has(item.id))] : rules)
  const stable = block(active.filter((item) => stableIds.has(item.id)))
  const dynamic = block(active.filter((item) => !stableIds.has(item.id) && (intentControls ? item.category === 'context' && !controls.has(item.id) : item.category === 'context' || controls.has(item.id)))
    .sort((left, right) => left.id === 'runtime-current-input' ? 1 : right.id === 'runtime-current-input' ? -1 : left.order - right.order))
  return [...(system ? [{ role: 'system' as const, content: system }] : []), ...(stable ? [{ role: 'user' as const, content: stable }] : []), ...(dynamic ? [{ role: 'user' as const, content: dynamic }] : [])]
}
