import type { GroundingLevel, GroundingPromptPreset, PromptModelConfig, PromptModule, PromptSchemeSnapshot, PromptWorkspace } from '../types'
import { DEFAULT_NATURAL_PREPARATION_RULES } from '../naturalPreparation'
import { DEFAULT_PREPARATION_TOKENS, knownModelOutputLimit, validOutputTokens } from '../outputTokens'
import { withIntentStrategy } from './intentAnswerStrategy'

export const NATURAL_SCHEME_ID = 'scheme-sparkcue-natural-0.5.8'
export const NATURAL_VERSION_ID = 'version-sparkcue-natural-0.5.8-v1'
export const NATURAL_TEMPLATE_REVISION = 'sparkcue-0.5.8-natural-v1'
/** A tail section, never an inline citation or a mandatory JSON envelope. */
export const SPEECH_SUPPORT_DELIMITER = '\n<<<SPARKCUE_SUPPORT_V1>>>\n'

const LEVELS = [
  ['具体执行', '聚焦一个最相关情境。说明具体对象、行动顺序、判断依据和结果；有依据的细节优先，不扩展其他方向。'],
  ['执行与判断', '围绕同一情境给出主要行动，再解释一个关键判断或取舍，避免泛泛谈能力。'],
  ['经历与方法', '用一段具体经历回应问题，并归纳一种可复用方法；经历仍是正文主体。'],
  ['方法与应用', '先讲解决方法，再用相关经历说明如何应用；允许补充必要背景，不铺开多个框架。'],
  ['平衡表达', '直接回应问题，结合具体经历与岗位方法组织回答；保持一条清晰主线。'],
  ['方法优先', '先说明处理路径，再选择少量经历支撑；可增加一个关键约束或适用条件。'],
  ['多方向比较', '给出两个可行方向，说明各自适用条件，并明确推荐一个；不平均展开所有方向。'],
  ['框架与推演', '用通用框架解释问题，补充风险、取舍和实施思路；个人经历作为可选锚点。'],
  ['开放分析', '从多个合理角度解释问题，比较策略与边界；减少对单段经历的依赖，但仍贴合当前岗位。'],
  ['发散探索', '提供更广的理解、假设场景和备选策略，最后收束到一条可表达的主线；不无限展开。']
] as const

export function createSpecificityPrompts(): Record<GroundingLevel, GroundingPromptPreset> {
  return Object.fromEntries(LEVELS.map(([name, directive], index) => {
    const level = (index + 1) as GroundingLevel
    return [level, { level, name, shortName: name, description: directive,
      prompt: `# 表达档位 ${level}：${name}\n${directive}\n\n## 输出要求\n只改变具体程度、内容重心及方向数量，不改变回答时长或个人事实权限。不用随机换词或编新经历制造差异；自然口述，不写分析报告。资料不足时按本次独立补充权限处理，通用方案不要冒充亲历。`,
      dimensions: { materialPriority: 80, externalKnowledgeUsage: 60, inferenceLevel: 60, answerExpansion: 40 + index * 5, expressionFreedom: 30 + index * 6,
        exampleUsage: level <= 3 ? '一个具体情境' : level <= 6 ? '一条主线与必要例子' : '有限备选方向与适用条件',
        personalFactProtection: '事实补充权限独立于十档；新行动与定性结果始终待核实，身份和数字须有依据。' },
      origin: 'system-default', templateRevision: NATURAL_TEMPLATE_REVISION } satisfies GroundingPromptPreset]
  })) as Record<GroundingLevel, GroundingPromptPreset>
}

function module(id: string, label: string, description: string, category: PromptModule['category'], content: string, order: number): PromptModule {
  return { id, key: id, label, technicalName: id.replaceAll('-', '_'), description, impact: '仅影响启用自然口语方案后的新回答；旧答案不变。',
    category, content, order, enabled: true, editable: true, origin: 'system-default', templateRevision: NATURAL_TEMPLATE_REVISION, warnings: [] }
}

export function naturalDefaultSnapshot(model: PromptModelConfig, preparationModel?: PromptModelConfig): PromptSchemeSnapshot {
  const legacy = legacyNaturalDefaultSnapshot(model, preparationModel)
  if (!preparationModel && (knownModelOutputLimit(legacy.naturalAnswer!.preparationModel) ?? 0) >= DEFAULT_PREPARATION_TOKENS) legacy.naturalAnswer!.preparationModel.maxOutputTokens = DEFAULT_PREPARATION_TOKENS
  return withIntentStrategy(legacy, legacy)
}

/** Retained to identify untouched defaults and preserve historical requests. */
export function legacyNaturalDefaultSnapshot(model: PromptModelConfig, preparationModel?: PromptModelConfig): PromptSchemeSnapshot {
  return { groundingLevel: 5, answerLength: 'standard', model: { ...model }, groundingPrompts: createSpecificityPrompts(),
    naturalAnswer: { version: 1, levelMeaning: 'specificity', supplementPolicy: 'anchored-actions-qualitative', styleMode: 'natural',
      preparationModel: { ...(preparationModel ?? { ...model, maxOutputTokens: 8192, model: model.providerId === 'deepseek' ? 'deepseek-v4-pro' : model.model }) } },
    modules: [
      module('assistant-role', '口述候选稿角色', '生成候选人可参考的口述稿，而不是分析报告或自动发言。', 'system', '你为候选人生成实时面试口述候选稿，不代替候选人发言。回应当前表达的真实重点，先给有信息的直接回应，不复述问题、不展示分析过程。', 10),
      module('question-behavior', '提问与追问', '直接作答；追问只补新增内容，压力交流不夸大。', 'answer', '先回应面试官现在真正关心的内容。追问优先补充新增信息，不重复整段旧答案。受到质疑时平静说明个人行动和判断，不急于辩解、讨好或夸大贡献。', 20),
      module('chat-behavior', '自然聊天', '自然承接聊天，不把每句话变成答辩。', 'answer', '自然承接对方观点，简短、具体地回应。不要每句都套完整项目故事，不机械赞同；必要时保留有理由的不同看法。', 30),
      module('answer-format', '自然口语', '控制短句、分段、内在逻辑与可被打断的表达。', 'output', '使用自然第一人称和简洁短句。避免公文式表达、术语堆砌、机械首先其次最后，以及每次结尾硬贴岗位。不刻意加嗯啊、不模拟结巴。经历题保留情境、行动、结果的内在逻辑，正文不写S/T/A/R标签。每个小段能独立成立，关键信息在前，便于被打断后继续。', 40),
      module('fact-supplement', '独立事实补充权限', '十档不改变该权限；补充始终是待核实候选内容。', 'grounding', '已确认资料是经历锚点。若本轮开启补充权限，可围绕这些锚点提出合理行动细节、沟通方式、判断逻辑和定性结果，作为待核实候选稿而非确认事实。不得凭空另造经历、独立项目、公司、学历、项目身份；具体日期、人数、金额、百分比和成果数字须有依据。资料没写不等于本人没做过；不能仅因未记载就断言“我没做过”或“我没有经验”。完全没有相关经历依据时给具体的“我会如何处理”方案，不另造过去经历。', 45),
      module('citation-rules', '辅助依据与核实清单', '正文无编号；完成正文后提供机器可核验的辅助区。', 'output', `完整回答必须有两部分，写完第二部分才结束：第一部分为可口述正文，不放引用编号、风险提示、核实操作指令或思维过程；第二部分是供软件单独展示的核实清单，不是口述正文。即使无补充也不能省略第二部分。固定格式：\n口述正文\n${SPEECH_SUPPORT_DELIMITER.trim()}\n{"citations":[1],"supplements":[{"text":"新增候选细节","anchor":"资料或候选人事实中的连续逐字原文","kind":"action","reason":"为何能围绕该事实推断"}]}\n列出正文全部新增行动或定性结果，最多4项，合并同一锚点的相关行动，避免长篇解释。无引用或补充时分别用空数组。citations为本次[资料N]有效编号；kind只允许action或qualitative-result。不伪造引用。唯一例外：输出阶段为骨架时只给要点，不输出分隔符或JSON。`, 50),
      module('user-instructions', '用户补充要求', '可追加本人的表达偏好，不自动修改资料。', 'answer', '', 60),
      module('preparation-rules', '后台准备规则', '仅供强模型后台整理；关闭或删除后不自动追加隐藏规则。修改需保持JSON和原文锚点格式。', 'context', DEFAULT_NATURAL_PREPARATION_RULES, 80)
    ] }
}

/** Explicit install only: no migration silently switches the user's active scheme. */
export function installNaturalAnswerScheme(workspace: PromptWorkspace, model: PromptModelConfig, preparationModel?: PromptModelConfig, now = Date.now()): PromptWorkspace {
  const next: PromptWorkspace = JSON.parse(JSON.stringify(workspace))
  if (next.schemes.some((item) => item.id === NATURAL_SCHEME_ID)) return next
  if (next.versions.some((item) => item.id === NATURAL_VERSION_ID)) throw new Error('自然口语方案版本ID已被占用。')
  next.schemes.push({ id: NATURAL_SCHEME_ID, name: '实时自然口语 · 0.5.8', source: 'system-default', activeVersionId: NATURAL_VERSION_ID, createdAt: now, updatedAt: now })
  next.versions.push({ id: NATURAL_VERSION_ID, schemeId: NATURAL_SCHEME_ID, version: 1, schemeName: '实时自然口语 · 0.5.8', createdAt: now, updatedAt: now,
    notes: '十档为具体→发散；推断权限独立，口述正文与核实说明分离。', templateRevision: NATURAL_TEMPLATE_REVISION, snapshot: naturalDefaultSnapshot(model, preparationModel) })
  next.updatedAt = now
  return next
}

export function validateNaturalAnswerSnapshot(snapshot: PromptSchemeSnapshot): string[] {
  if (snapshot.naturalAnswer === undefined) return []
  const config = snapshot.naturalAnswer
  const errors: string[] = []
  if (!config || config.version !== 1 || config.levelMeaning !== 'specificity') errors.push('自然口语方案档位定义无效。')
  if (!config || !['anchored-actions-qualitative', 'facts-only', 'facts-first-inference'].includes(config.supplementPolicy)) errors.push('自然口语补充权限无效。')
  if (config?.intentPolicyVersion !== undefined && ![1, 2, 3, 4, 5, 6].includes(config.intentPolicyVersion)) errors.push('意图规则版本无效。')
  if (!config || !['natural', 'personal'].includes(config.styleMode)) errors.push('个人口语模式无效。')
  const model = config?.preparationModel
  if (!model || !model.providerId?.trim() || !model.model?.trim() || !Number.isFinite(model.temperature) || model.temperature < 0 || model.temperature > 2 || !validOutputTokens(model.maxOutputTokens, model)) errors.push('后台准备模型配置无效。')
  for (let level = 1; level <= 10; level += 1) if (!snapshot.groundingPrompts?.[level as GroundingLevel]) errors.push(`缺少表达档位${level}。`)
  return errors
}
