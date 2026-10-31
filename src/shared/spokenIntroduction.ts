import type { SourceQuoteUnit } from './sourceQuote'
import type { EffectiveAnswerPolicy } from './answerPolicy'
import { hasSimpleOwnAction, spokenFactSyntax } from './spokenFactSyntax'

export interface SpokenIntroductionPlan {
  identityFactIds: string[]
  events: Array<{ id: string; title: string; factIds: string[] }>
  unscopedFactIds: string[]
  maxEvents: number
  wantsExperience: boolean
  wantsConnection: boolean
  onlyIdentity: boolean
}
export interface SpokenIntroductionCoverage {
  /** Records source/paragraph composition, not a semantic quality score. */
  kind: 'structure-only'
  sourceFacts: { available: number; used: number }
  connectingStatements: number
  missing: Array<'experience' | 'connection'>
}

export function spokenIntroductionPlan(policy: EffectiveAnswerPolicy, units: SourceQuoteUnit[]): SpokenIntroductionPlan | undefined {
  if (policy.kind !== 'introduction') return
  // An explicit narrow instruction takes priority over an introduction template.
  const onlyIdentity = /(?:只|仅)(?:报|说|介绍|回答)(?:一下)?(?:姓名|名字)/u.test(policy.question)
  const narrow = onlyIdentity || /(?:不要|不用|不必|不)(?:介绍|讲|说|提)(?:项目|经历)/u.test(policy.question)
  const events = new Map<string, SpokenIntroductionPlan['events'][number]>()
  for (const unit of units) {
    const syntax = spokenFactSyntax(unit)
    if (!syntax || syntax.kind === 'decision' || !unit.eventScope) continue
    const event = events.get(syntax.eventId) ?? { id: syntax.eventId, title: unit.eventScope.title, factIds: [] }
    event.factIds.push(unit.id); events.set(event.id, event)
  }
  return { identityFactIds: units.filter(unit => unit.sourceId === 'candidate-name').map(unit => unit.id), events: [...events.values()], unscopedFactIds: units.filter(unit => !unit.eventScope && hasSimpleOwnAction(unit)).map(unit => unit.id), onlyIdentity,
    maxEvents: policy.level <= 3 ? 1 : policy.level <= 7 ? 2 : 3,
    wantsExperience: !narrow, wantsConnection: !narrow && policy.allowKnowledge }
}

export function spokenIntroductionText(plan: SpokenIntroductionPlan): string {
  return [
    '本轮是自我介绍。把已确认的本人行动与目标岗位连接成一条自然的介绍主线，不把简历原文逐项排队。',
    `姓名如需介绍只用${plan.identityFactIds.join('、') || '已确认的姓名；本次没有姓名片段则省略姓名，不猜名字'}。当前问题要求省略的部分必须省略。`,
    plan.wantsExperience ? `最多选择${plan.maxEvents}个相关原文事件；上限不是必须凑足的数量。围绕目标岗位最相关的任务，优先选择少量能说明本人实际行动的F，不按资料顺序罗列全部数字和职责。先选完整F，不单独写“在某项目里”“二是”等残句，不为增加篇幅介绍全部项目。` : '本题限制了介绍范围，不强行补经历或岗位关联。',
    ...plan.events.map(event => `原文事件“${event.title}”可选F：${event.factIds.join('、')}。这些编号保持原人物和事件关系，不代表已完成岗位相关性排序。`),
    ...(plan.unscopedFactIds.length ? [`其他本人行动F：${plan.unscopedFactIds.join('、')}。原文未标注事件，不推断项目归属。`] : []),
    !plan.wantsExperience ? '不为补足介绍结构加入额外内容。' : plan.wantsConnection
      ? '在已确认行动之间或之后，用G写一段有内容的当前理解或未来应用，把这些工作连接到本题的岗位任务。可以说“我理解这个岗位需要……”或“如果继续做这类工作，我会……”。这是本次的观点或未来方案，不是过去事实。不要只选F后结束，也不要用“很适合、擅长、积累了丰富经验”等无依据的能力结论代替关联。'
      : '仅事实权限下不增加G或假设应用。用选中的相关F组成短介绍，未记录的个人能力、动机和结果不补写。',
    '按本档表达方式决定主线和展开程度；姓名、数字、人物、职责和结果不随档位变化。首个F立即输出，不等待整篇介绍写完。最后输出独立的辅助信息。'
  ].join('\n')
}

export function spokenIntroductionCoverage(plan: SpokenIntroductionPlan, used: SourceQuoteUnit[], connectingStatements: number): SpokenIntroductionCoverage {
  const factIds = new Set([...plan.events.flatMap(event => event.factIds), ...plan.unscopedFactIds])
  const usedCount = used.filter(unit => factIds.has(unit.id)).length
  return { kind: 'structure-only', sourceFacts: { available: factIds.size, used: usedCount }, connectingStatements,
    missing: [...(plan.wantsExperience && factIds.size > 0 && usedCount === 0 ? ['experience' as const] : []), ...(plan.wantsConnection && factIds.size > 0 && connectingStatements === 0 ? ['connection' as const] : [])] }
}
