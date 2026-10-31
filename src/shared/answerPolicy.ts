import type { GenerateAnswerRequest, GroundingLevel, NaturalAnswerConfiguration } from './types'
import { redactCredentialText } from './sourceQuality'
import { analyzeActionRequest, type ActionRequest } from './actionRequest'
import { askedLiteralCount } from './literalCount'

export type AnswerTaskKind = 'introduction' | 'personal-fact' | 'experience' | 'concept' | 'opinion' | 'scenario' | 'chat' | 'open'
export const ANSWER_TASK_LABELS: Record<AnswerTaskKind, string> = {
  introduction: '自我介绍', 'personal-fact': '个人事实核对', experience: '经历深挖', concept: '专业理解',
  opinion: '观点与判断', scenario: '假设与处理方案', chat: '聊天承接', open: '开放提问'
}
export type AnswerPolicyInput = Pick<GenerateAnswerRequest, 'question'> & Partial<Pick<GenerateAnswerRequest, 'actualDialogue' | 'interactionMode' | 'groundingLevel'>>
const REPEAT = /^(?:请|麻烦)?(?:重新(?:回答|说)(?:一下|一遍)?|再(?:回答|说)(?:一下|一遍|一次)?|继续(?:说|讲)?|展开(?:一点|讲讲)?|具体(?:些|一点))(?:吧|呢|啊|嗯|。|！|!|\s)*$/u
const SHORT_FOLLOWUP = /^(?:那|那么)?(?:怎么处理|怎么解决|如何处理|如何解决|然后呢|后来呢|还有呢)[？?。\s]*$/u
const REPHRASE = /^(?:请|麻烦)?(?:说|讲|解释)得(?:再|更|再更)?(?:直白|通俗|具体|简单|清楚|简短)(?:一?点)?(?:吧|些|。|！|!|？|\?|\s)*$/u
const repeatsQuestion = (text: string) => REPEAT.test(text) || REPHRASE.test(text)
const INTRODUCTION = /自我介绍|介绍(?:一下|下)?(?:你)?自己|介绍一下你的基本情况/u
/** Narrow a past event to the candidate's own contribution. */
export function requestsPersonalContribution(question: string): boolean {
  if (INTRODUCTION.test(question)) return false
  return explicitAnswerParts(question).some(part => analyzeActionRequest(part).personalOnly)
}
export function requestsPersonalPreference(question: string): boolean {
  return /(?:你|本人).{0,8}(?:爱好|业余|休闲|平时怎么放松|最喜欢.{0,5}(?:运动|电影|书|音乐|休闲活动))/u.test(question)
}

/** Split only explicit questions/joiners. Keep narrative context with its
 * question; this is not a claim to identify every implicit sub-question. */
export function explicitAnswerParts(question: string): string[] {
  const fragments = question.split(/(?<=[？?])\s*(?=.)|(?:[，,；;\n]\s*)?(?:再说说|再谈谈|再说|也说说)/u).flatMap(fragment => {
    const boundary = /[，,；;\n](?=\s*(?:以后|将来|未来|如果|假设|假如).{0,30}(?:怎么|如何|怎样|你会))/u.exec(fragment)
    if (!boundary) return [fragment]
    const before = fragment.slice(0, boundary.index)
    // Only split when the first clause is itself an explicit request. A
    // background such as “你以前做过的项目，如果扩大…” is not another task.
    if (!/(?:做了|干了|负责过|参与过|承担了).{0,10}(?:哪些|什么)|当时.{0,24}(?:做了什么|做了哪些|负责什么|负责哪些|承担什么)/u.test(before)) return [fragment]
    return [before, fragment.slice(boundary.index + 1)]
  }).map(part => part.trim()).filter(Boolean)
  const parts: string[] = []
  for (const fragment of fragments) {
    const sameEventDetail = /^(?:请)?(?:讲讲|说说|说明|具体说说|展开(?:一下)?)(?:具体的?|当时的?)?(?:经过|过程|细节|做法|结果)[。！!？?\s]*$/u.test(fragment)
    if (parts.length && (sameEventDetail || !/你|怎么|如何|什么|为什么|多少|哪些|能否|是否|请|介绍|说说|说明|解释|谈谈|讲讲|原因|结果/u.test(fragment))) parts[parts.length - 1] += fragment
    else parts.push(fragment)
  }
  return parts.length ? parts : [question]
}

export function requestsOnlyFirstStep(question: string): boolean {
  return /(?:只|仅).{0,8}(?:第一步|第一个动作)/u.test(question) && !/(?:不只|不仅|不要只|不能只|别只|不必只).{0,8}(?:第一步|第一个动作)/u.test(question)
}

/** Resolve only dialogue-backed continuations. Never use an AI draft or pick a resume project. */
export function resolveAnswerQuestion(input: AnswerPolicyInput): { question: string; current: string; inherited: boolean } {
  const current = input.question.trim()
  if (!repeatsQuestion(current) && !SHORT_FOLLOWUP.test(current)) return { question: current, current, inherited: false }
  const previous = [...(input.actualDialogue?.turns ?? [])].reverse().find((turn) => turn.speaker === 'interviewer' && turn.text.trim() !== current && !repeatsQuestion(turn.text.trim()) && !SHORT_FOLLOWUP.test(turn.text.trim()))?.text.trim()
  if (!previous) return { question: current, current, inherited: false }
  return { question: repeatsQuestion(current) ? previous : `${previous}\n本轮追问：${current}`, current, inherited: true }
}

export function classifyAnswerTask(input: AnswerPolicyInput): { kind: AnswerTaskKind; question: string; current: string; inherited: boolean; mixed: boolean } {
  const resolved = resolveAnswerQuestion(input)
  // Keep the full text for the model and history. Classification alone omits
  // a quoted quantity comparison that is not asking for a candidate fact.
  const question = input.interactionMode === 'chat' ? resolved.question.split(/[，,。；;！？!?]/u).filter(clause => !/(?:不只|不仅|不光|不单|而不是|不是只?)(?:看|比|在于|取决于).{0,30}(?:多少|多久|几(?:个|条|份|天|周))/u.test(clause)).join('，') : resolved.question
  const introduction = INTRODUCTION.test(question)
  const hypothetical = /^(?:那|你)?(?:如果|假设|假如)/u.test(question)
  const actions = explicitAnswerParts(question).map(analyzeActionRequest)
  const past = actions.some(action => action.time === 'past') || !hypothetical && !actions.every(action => action.time === 'future') && /当时|以前|过去|做过|负责过|参与过|(?:后来|那次).{0,16}(?:怎么|怎样|如何|重新安排|处理)|怎么做的|如何推动|怎么定的|为什么停|(?:最近|之前|那段).{0,10}(?:实习|经历|项目)|(?:你|本人).{0,8}(?:做了什么|做了哪些|负责什么|负责哪些|承担什么)|具体.{0,6}经历/u.test(question)
  const concept = /如何理解|怎么理解|怎样理解|什么是|是什么意思|解释(?:一下|下)?|(?:原理|机制|概念|区别|为什么会)|谈谈.{0,10}(?:认识|理解)/u.test(question)
  const opinion = /怎么看|怎么看待|你觉得|你认为|你的看法|你认同|你赞同|如何看待/u.test(question)
  const scenario = !past && (actions.some(action => action.time === 'future') || /如果|假设|假如|你会|会怎样|你打算|如何设计|怎么设计|你建议|应当如何|(?:怎么|如何|怎样)(?:处理|解决|验证|优化|治理|判断|安排)/u.test(question))
  const personalFact = requestsPersonalPreference(question) || Boolean(askedLiteralCount(question)) || /薪资|月薪|工资|收入|家庭住址|住在哪|住哪里|家住|居住地|绩效|离职原因|为什么离职|(?:你|本人).{0,6}(?:爱好|业余|休闲|平时怎么放松|叫什么|毕业于|学历|年龄)|(?:只|就).{0,8}(?:数量|时间|结果|原因)|多少|多久|几(?:个|条|份|天|周)/u.test(question)
  const mixed = (past || personalFact) && (concept || opinion || scenario)
  const kind: AnswerTaskKind = introduction ? 'introduction' : past ? 'experience' : scenario ? 'scenario' : concept ? 'concept' : opinion ? 'opinion' : personalFact ? 'personal-fact' : input.interactionMode === 'chat' ? 'chat' : 'open'
  return { ...resolved, kind, mixed }
}

export interface EffectiveAnswerPolicy {
  revision: 1
  kind: AnswerTaskKind
  label: string
  question: string
  currentQuestion: string
  inheritedQuestion: boolean
  mixed: boolean
  level: GroundingLevel
  factMode: NaturalAnswerConfiguration['supplementPolicy']
  allowKnowledge: boolean
  allowMethods: boolean
  personalFacts: 'source-backed'
  bodyAudience: 'candidate-speaking-to-interviewer'
  actionRequests?: ActionRequest[]
}

/** One decision is shared by Prompt generation, stream validation, preview and Trace. */
export function effectiveAnswerPolicy(input: AnswerPolicyInput, factMode: NaturalAnswerConfiguration['supplementPolicy'] = 'facts-first-inference'): EffectiveAnswerPolicy {
  const task = classifyAnswerTask(input)
  const canExtend = factMode !== 'facts-only'
  const subTasks = explicitAnswerParts(task.question).map(question => classifyAnswerTask({ question, interactionMode: input.interactionMode }))
  const isGeneral = (kind: AnswerTaskKind) => ['introduction', 'concept', 'opinion', 'scenario', 'chat', 'open'].includes(kind)
  const mixed = task.mixed || (subTasks.some(part => ['experience', 'personal-fact'].includes(part.kind)) && subTasks.some(part => isGeneral(part.kind)))
  const general = isGeneral(task.kind) || mixed
  return { revision: 1, kind: task.kind, label: ANSWER_TASK_LABELS[task.kind],
    inheritedQuestion: task.inherited, mixed, level: input.groundingLevel ?? 5, factMode,
    allowKnowledge: canExtend && general,
    allowMethods: canExtend && general,
    personalFacts: 'source-backed', bodyAudience: 'candidate-speaking-to-interviewer', question: redactCredentialText(task.question), currentQuestion: redactCredentialText(task.current), actionRequests: explicitAnswerParts(task.question).map(analyzeActionRequest) }
}

const OPEN_DELIVERY: Record<GroundingLevel, string> = {
  1: '选一个具体对象，给核心判断、一个优先动作和完成标准；解释题用一个具体例子讲清核心机制。',
  2: '围绕同一对象说明两个有先后关系的动作或因果环节，讲清触发下一步的条件。',
  3: '从一个相关事实或具体例子出发，归纳一条可迁移的方法；没有亲历时使用明确的假设例子。',
  4: '讲清一种可复用的方法或原理，再说明它在当前问题中的具体应用。',
  5: '沿一条主线连接成因、影响、处理与验证，再说根据什么继续或调整。',
  6: '给主要判断或处理路径，指出一个会令它失效的前提，并说明前提不成立时怎样调整。',
  7: '比较两个实质不同的解释或路径，分别说明适用条件，再推荐一个。',
  8: '解释跨环节的因果联系，指出主要瓶颈和代价，并给验证这些联系的方法。',
  9: '比较用户价值、业务成本和实施可行性，说明优先目标变化时如何改变判断或策略。',
  10: '检验题目隐含的前提，比较常规思路和改变前提后的备选思路，收束到一个可验证的判断或动作。'
}
const INTRO_DELIVERY: Record<GroundingLevel, string> = {
  1: '围绕最相关的一段经历，直接说身份和本人具体行动；确有已确认结果才说明，不强补结果。',
  2: '围绕一段经历，按两项真实工作组织介绍，说明已确认的职责边界。',
  3: '以一段真实经历为主线，提炼其中可由事实支持的方法，不堆技能名词。',
  4: '先说明本次介绍的工作方向，再用具体行动说明，以当前理解连接岗位任务，不补造长期能力结论。',
  5: '按背景、两项相关经历和岗位关联组织，保留一条贯穿的能力主线。',
  6: '围绕岗位最需要的能力介绍，用少量真实经历支撑，并说明未来想怎样应用。',
  7: '从两类有事实支撑的工作方向介绍，说明各自可用于什么岗位任务，再突出一个重点。',
  8: '用跨经历的方法主线组织介绍，体现不同经历的联系，避免逐条复读简历。',
  9: '从岗位业务价值说明本次介绍的重点，用真实行动及确有的成果支撑，再说未来贡献方向。',
  10: '从更广的能力组合和岗位挑战组织介绍，用已确认经历落地，最后收束到未来合作方向。'
}
const CHAT_DELIVERY: Record<GroundingLevel, string> = {
  1: '直接承接对方的一个具体点，用一句有内容的回应。',
  2: '承接一个具体点，补一个紧贴它的理由。',
  3: '从一个具体交流点提炼一条看法，不转成个人故事。',
  4: '回应对方的看法，再解释它在当前工作中的含义。',
  5: '连接对方的顾虑与自己的判断，保持一条交流主线。',
  6: '表达判断，并说清它在什么情况下需要调整。',
  7: '自然比较两种可能的看法，说明自己更认同哪一种及原因。',
  8: '把交流点与一个相关环节联系起来，说清它们怎样相互影响。',
  9: '从不同立场看当前交流点，说明取舍，再回到对方的关切。',
  10: '可温和提出另一个视角或检视默认前提，随后收束到双方正在讨论的事。'
}
export function answerDeliveryRule(policy: EffectiveAnswerPolicy): string {
  if (policy.mixed) return `逐部分回应。过去经历只用已确认来源；专业理解与明确的未来方案不要求本人已经做过。按各部分的任务分别运用本档位：${OPEN_DELIVERY[policy.level]}`
  if (policy.kind === 'personal-fact') return '只回答所问的已知事实。固定数字不因档位变化；缺少的个人事实放入独立补充区。'
  if (policy.kind === 'introduction') return INTRO_DELIVERY[policy.level] + ' 全部使用自然第一人称；不补造动机、职责、经历、数据或成果。'
  if (policy.kind === 'experience') return `围绕本人真实经历回答。${OPEN_DELIVERY[policy.level]} 这里的方法、理由和结果只用来源支持的内容；知识补充与过去经过分开，不改写成新经历。`
  if (policy.kind === 'chat') return `自然承接对方的话，不机械套项目。${CHAT_DELIVERY[policy.level]} 不编个人习惯或生活事实；一句能说清就停止，不为档位凑篇幅。`
  return OPEN_DELIVERY[policy.level]
}
export function answerPolicyText(policy: EffectiveAnswerPolicy): string {
  return [`本轮回答任务：${policy.label}。${policy.inheritedQuestion ? `本次“${policy.currentQuestion}”承接原问题：${policy.question}` : ''}`,
    `知识与方法：${policy.allowKnowledge ? '允许使用与本题相关的通用知识。' : '不使用通用知识代替所问个人事实。'}${policy.allowMethods ? '允许提出明确的未来或假设方法，不要求简历里已经做过。' : ''}`,
    `个人事实：只用已确认来源。资料未写不等于本人没有经历。表达档位${policy.level}/10：${answerDeliveryRule(policy)}`,
    '正文只写候选人能向面试官直接说出口的话。不要写“根据你的简历”“建议你这样回答”、页码、联系字段或资料核验说明。缺口、来源与错误说明放在独立辅助区。'
  ].join('\n')
}
