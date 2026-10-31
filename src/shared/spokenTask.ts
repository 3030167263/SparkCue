import { answerDeliveryRule, effectiveAnswerPolicy, explicitAnswerParts, requestsOnlyFirstStep, type AnswerPolicyInput, type AnswerTaskKind } from './answerPolicy'
import { spokenFactUnits } from './spokenFacts'
import type { SourceQuoteUnit } from './sourceQuote'
import type { GenerateAnswerRequest, NaturalAnswerConfiguration } from './types'
import { sourceQuotePolicy } from './sourceQuoteProtocol'
import { spokenIntroductionPlan, spokenIntroductionText, type SpokenIntroductionPlan } from './spokenIntroduction'
import { namesSpokenEvent, type SpokenEventScope } from './spokenEvents'
import { explanationSlots } from './spokenExplanation'
import { matchesRequestedCandidateContent } from './actionRequest'

type Request = AnswerPolicyInput & Partial<Pick<GenerateAnswerRequest, 'candidateContext' | 'evidence' | 'stage'>>
export interface SpokenTaskPart {
  id: string
  question: string
  kind: AnswerTaskKind
  label: string
  allowGeneral: boolean
  deliveryRule: string
  firstStepOnly: boolean
  planSlots: string[]
  planDescriptions?: Record<string, string>
  /** IDs refer to the one registry actually sent, never a renumbered subset. */
  factIds: string[]
  inheritedEvent?: { id: string; title: string }
  decisionReferencePartId?: string
}
export interface SpokenTaskContract {
  revision: 1
  firstStepOnly: boolean
  parts: SpokenTaskPart[]
  introduction?: SpokenIntroductionPlan
}
export interface SpokenTaskCoverage {
  contract: SpokenTaskContract
  parts: Array<{ id: string; status: 'received' | 'empty' | 'unassigned' | 'clarification'; facts: number; statements: number; decisionReference?: { eventId: string; actor: string } }>
  unassignedStatements: number
}
export function incompleteSpokenTask(coverage?: SpokenTaskCoverage): boolean {
  return Boolean(coverage?.parts.some(part => part.status !== 'received' && part.status !== 'clarification'))
}
const key = (unit: SourceQuoteUnit) => JSON.stringify([unit.sourceId, unit.start, unit.end, unit.quote])

/** Same derived contract feeds the visible Prompt module and the decoder. */
export function buildSpokenTaskContract(request: Request, policy: NaturalAnswerConfiguration['supplementPolicy'], registry?: SourceQuoteUnit[]): SpokenTaskContract {
  const effective = effectiveAnswerPolicy(request, policy)
  const context = { ...request, question: effective.question, evidence: request.evidence ?? [] }
  const units = registry ?? spokenFactUnits(context).units
  const questions = explicitAnswerParts(effective.question)
  const events = [...new Map(units.flatMap(unit => unit.eventScope ? [[unit.eventScope.id, unit.eventScope] as const] : [])).values()]
  let precedingEvents: SpokenEventScope[] = []
  const parts = questions.map((question, index): SpokenTaskPart => {
    const task = effectiveAnswerPolicy({ ...request, question, actualDialogue: undefined }, policy)
    const firstStepOnly = task.allowMethods && requestsOnlyFirstStep(question)
    const explanation = task.kind === 'concept' && task.allowMethods && !firstStepOnly ? explanationSlots(request.groundingLevel ?? 5, question) : undefined
    const named = events.filter(event => namesSpokenEvent(question, event))
    // Carry only a unique, explicitly named event from an earlier part of
    // this same question. Do not resolve unrelated or ambiguous dialogue.
    const inherited = !named.length && precedingEvents.length === 1 && /那个人|那位|(?<!其|别)他(?!人|们)|她(?!们)|(?:这|那|该)(?:个项目|段经历|件事)/u.test(question) ? precedingEvents[0] : undefined
    // The actor can instead be established by a verified decision in the
    // preceding part. This does not create an alias from a partial title.
    const decisionReferencePartId = !inherited && !named.length && !precedingEvents.length && index > 0 && /由谁决定|谁(?:来)?决定/u.test(questions[index - 1]) && /你(?:和|跟|与)(?:那个人|他|她).{0,8}(?:各自|分别)/u.test(question) ? `q${index}` : undefined
    if (named.length) precedingEvents = named
    const requestedAction = task.actionRequests?.find(action => action.personalOnly)
    const inheritedUnits = inherited ? units.filter(unit => unit.eventScope?.id === inherited.id && (!requestedAction || matchesRequestedCandidateContent(unit.baseText ?? unit.text, requestedAction))) : undefined
    const selected = questions.length > 1 ? new Set((inheritedUnits ?? (decisionReferencePartId ? units : spokenFactUnits({ ...context, question }).units)).map(key)) : undefined
    // With knowledge disabled, do not replace a missing explanation with an
    // arbitrary personal fact. Explicit factual examples remain available.
    const conceptOnly = task.kind === 'concept' && !task.allowKnowledge && !task.allowMethods && !named.length
      && !/结合.{0,16}(?:简历|资料|经历|项目)|(?:拿|用).{0,16}(?:经历|项目).{0,10}(?:举例|说明|解释)|(?:你|本人).{0,12}(?:经历|项目).{0,8}(?:举例|说明)/u.test(question)
    return { id: `q${index + 1}`, question, kind: task.kind, label: firstStepOnly ? '第一步' : task.label,
      allowGeneral: task.allowKnowledge || task.allowMethods, deliveryRule: answerDeliveryRule(task),
      firstStepOnly, planSlots: explanation ? explanation.map(([id]) => id) : sourceQuotePolicy({ question, groundingLevel: request.groundingLevel ?? 5, interactionMode: request.interactionMode }, policy).slots,
      ...(explanation ? { planDescriptions: Object.fromEntries(explanation) } : {}),
      factIds: firstStepOnly || conceptOnly ? [] : units.filter(unit => (!selected || selected.has(key(unit))) && (!requestedAction || matchesRequestedCandidateContent(unit.baseText ?? unit.text, requestedAction))).map(unit => unit.id),
      ...(inherited ? { inheritedEvent: { id: inherited.id, title: inherited.title } } : {}),
      ...(decisionReferencePartId ? { decisionReferencePartId } : {}) }
  })
  const introduction = parts.length === 1 && request.stage !== 'outline' ? spokenIntroductionPlan(effective, units) : undefined
  if (introduction?.onlyIdentity) { parts[0].factIds = introduction.identityFactIds; parts[0].allowGeneral = false }
  return { revision: 1, firstStepOnly: parts.length === 1 && parts[0].firstStepOnly, parts, ...(introduction ? { introduction } : {}) }
}

export function spokenTaskText(contract: SpokenTaskContract): string {
  if (contract.introduction) return spokenIntroductionText(contract.introduction)
  if (contract.firstStepOnly) return '当前只要求第一步。它优先于表达档位与详尽度。只输出一个<<<P:action>>>段落并换行，说明第一个动作及必要的判断。不要输出第二步、后续执行方案、无关经历或G扩展段。最后照常输出独立辅助信息。'
  if (contract.parts.length === 1 && contract.parts[0].kind === 'chat') {
    const part = contract.parts[0]
    return [
      '本轮是聊天承接。直接回应对方本句的具体对象或观点，不把普通交流改成完整答辩。',
      `本档表达方式：${part.deliveryRule}`,
      part.allowGeneral
        ? '用G写自然短句。第一句给具体判断，可以说明一个理由、影响或有内容的不同看法；不要单独用“对”“确实”“我认同”占据首句。不要求每次提出执行方案，也不硬贴岗位。'
        : '本轮未开启通用知识与方法。只在已有资料能回应对方时使用事实，不新增观点、方案或个人经历。缺少可用资料时另列权限与资料提示，不用认同句冒充完整回应。',
      `可用F编号：${part.factIds.join('、') || '无'}。仅在确有帮助时选少量事实，不用简历数字或项目列表代替观点。`,
      '当前观点与未来建议不等于个人习惯或过去经历。未确认的喜好、动机、职责和成果不补写。每个完整短句尽快输出，最后照常输出独立辅助信息。'
    ].join('\n')
  }
  return [contract.parts.length === 1 ? '本轮只有一个问题，按本轮任务与档位组织自然回答。' : '本轮有多个明确要求。按顺序回应，不能用其中一部分代替其他部分。',
    '每部分先写<<<T:q编号>>>，再用已允许的F事实片段或自然口述回答。T标记只用于关联，不显示给用户。每部分只用下列允许的事实编号；不能把其他事件的职责移入本题。个人经过缺少依据时，用独立补充区说明，不改成假设方案。',
    ...contract.parts.map(part => `${part.id}｜${part.label}：${part.question}\n${part.firstStepOnly ? '这一部分只输出一个P:action段落，给第一步及必要判断，不扩展后续动作。' : `本档表达方式：${part.deliveryRule}`}\n${part.decisionReferencePartId ? `本部分只承接${part.decisionReferencePartId}已核验的唯一项目与决策者；先输出前一部分的决定F，再用同项目的本人行动和该决策者F。无唯一依据时用C澄清，不选择其他项目或团队成果。\n` : ''}可用F编号：${part.factIds.join('、') || '无'}。${part.firstStepOnly ? '不要在这部分重复经历或用G扩展。' : part.allowGeneral ? `可使用当前观点、专业知识或明确的未来方法。${part.planSlots.length ? `可用P段落：${part.planSlots.map(id => part.planDescriptions?.[id] ? `${id}：${part.planDescriptions[id]}` : id).join('；')}。` : ''}` : ['experience', 'personal-fact'].includes(part.kind) ? '本人过去事实只用以上F；不以通用方法代替过去经过。' : '当前未开启通用知识与方法，仅使用以上资料；知识资料缺少时另列资料与权限提示，不索取本人经历。'}`),
    '解释题先直接给核心判断，再围绕本题展开。建议用本轮清单中的P段落组织；每个完整短句尽快输出，不等整篇写完。纯解释不强加个人经历或改造方案；同时询问处理动作时，仍须回应具体动作与完成标准。',
    '选择P段落时，逐项覆盖本轮列出的段落要求。标记后必须有可直接说的具体内容，不用认同句或简历片段代替。也可用允许的G自然回答；此时软件不会仅凭缺少P标记判定漏答。',
    '一个部分写完再进入下一个部分。不重复整份简历。最后照常输出独立辅助信息。'].join('\n')
}

/** A bounded scope check, not a semantic grader. Reject explicit later stages
 * rather than cutting a long sentence and displaying a broken first half. */
export function explicitLaterStep(text: string, alreadyAnswered = false): boolean {
  for (const match of text.matchAll(/第[二三四]步|再(?:制定|执行|实施|上线|落地)|再针对.{0,24}(?:制定|定一条|改进|执行)/gu)) {
    if (!/(?:不是|不要|不必|不用|不能)(?:直接)?$/u.test(text.slice(0, match.index))) return true
  }
  return alreadyAnswered && /^(?:接下来|下一步|之后再|然后再)/u.test(text)
}
