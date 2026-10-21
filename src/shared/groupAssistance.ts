import { participantLabel, resolvedParticipant, type GroupInterviewMode } from './groupInterview'
import type { InterviewSession, TranscriptSegment } from './types'

export type GroupNodeKind = 'panel-question' | 'addressed' | 'clarify' | 'disagreement' | 'summary' | 'closing' | 'manual'
export interface GroupAdviceNode {
  kind: GroupNodeKind
  segmentIds: string[]
  utteranceIds: string[]
  participantId?: string
  triggeredAt: number
  question: string
}
export interface GroupPromptContext {
  sessionId: string
  mode: GroupInterviewMode
  node: GroupAdviceNode
  rules: string
  ruleSource: 'system-default' | 'user-custom'
  context: string
}
export const GROUP_NODE_LABELS: Record<GroupNodeKind, string> = {
  'panel-question': '面试问题', addressed: '轮到本人', clarify: '澄清议题', disagreement: '协调分歧', summary: '阶段总结', closing: '收尾总结', manual: '手动建议'
}
export const DEFAULT_PANEL_RULES = '针对当前发言者的提问或交流，给候选人准备简洁自然的回答建议。不同面试官的观点不得自动合并成同一个人的观点。身份待确认时说明不确定性，不推定对方职位或姓名。只根据已确认的本人资料谈个人经历，不能将其他参与者的经历写成我的经历。'
export const DEFAULT_DISCUSSION_RULES = '你是本人的小组讨论思路助手，不是替全组发言的人。结合议题、发言原文、讨论阶段与本人的已确认资料，只为当前节点准备一个简短可参考的发言或行动建议。先承接他人观点，再给一个明确补充；澄清节点先确认目标和标准，分歧节点中性比较条件与取舍，总结节点区分明确共识和未决分歧，收尾节点提出可执行结论。不得因沉默推定同意，不把他人观点或经历写成我的事实，不宣称原文没有形成的共识；建议和真实发言必须区分。'

export function groupAdviceNode(session: InterviewSession, segment: TranscriptSegment | undefined, kind: GroupNodeKind, now = Date.now()): GroupAdviceNode {
  const question = kind === 'manual' ? '结合目前讨论，给我一条下一步发言或行动建议。' : segment?.text ?? '请根据当前讨论阶段准备收尾建议。'
  return { kind, segmentIds: segment ? [segment.id] : [], utteranceIds: segment?.utteranceId ? [segment.utteranceId] : [], participantId: segment?.participantId, triggeredAt: now, question }
}

export function shouldRetractGroupAdvice(session: InterviewSession, node: GroupAdviceNode): boolean {
  if (!session.groupInterview || node.kind === 'manual') return false
  return session.transcripts.some((segment) => {
    if (!node.segmentIds.includes(segment.id) && !(segment.utteranceId && node.utteranceIds.includes(segment.utteranceId))) return false
    const role = resolvedParticipant(session.groupInterview!, segment.participantId)?.role
    return segment.speaker === 'candidate' || role === 'self' || session.groupInterview!.config.mode === 'panel' && role === 'peer'
  })
}

/** Local node recognition, not a semantic claim of consensus or speaker certainty. */
export function detectDiscussionNode(session: InterviewSession, segment: TranscriptSegment, lastNode?: GroupAdviceNode, now = segment.timestamp): GroupAdviceNode | undefined {
  const group = session.groupInterview
  if (!group || group.config.mode !== 'discussion' || segment.kind !== 'final' || !segment.text.trim()) return undefined
  const participant = resolvedParticipant(group, segment.participantId)
  if (segment.speaker === 'candidate' || participant?.role === 'self') return undefined
  if (lastNode?.segmentIds.includes(segment.id) || Boolean(segment.utteranceId && lastNode?.utteranceIds.includes(segment.utteranceId))) return undefined
  const text = segment.text
  let kind: GroupNodeKind | undefined
  const minutes = (now - session.startedAt) / 60_000
  if (/时间(?:快)?(?:到|不多)|最后.{0,8}(?:总结|结论)|收尾|结束前|closing|wrap up/iu.test(text)) kind = 'closing'
  else if (/你(?:来|先|说说|觉得|怎么看)|轮到你|请.{0,12}(?:发言|谈谈|说说)|your turn|what do you think/iu.test(text)) kind = 'addressed'
  else if (/总结(?:一下|一下子)?|梳理(?:一下)?|达成.{0,6}(?:一致|共识)|阶段.{0,6}(?:结论|小结)|summari[sz]e/iu.test(text)) kind = 'summary'
  else if (/先(?:明确|确认|界定)|讨论.{0,8}(?:目标|范围|标准)|需要澄清|clarify/iu.test(text)) kind = 'clarify'
  else if (/不同意|分歧|不能认同|但是.{0,15}(?:风险|代价|成本|不行)|disagree/iu.test(text)) kind = 'disagreement'
  else if (minutes >= group.config.durationMinutes - 2 && !session.answers.some((answer) => answer.groupNode?.kind === 'closing')) kind = 'closing'
  if (!kind) return undefined
  // Explicit invitations must not be dropped by the incidental-node cooldown.
  if (kind !== 'addressed' && lastNode && now - lastNode.triggeredAt < 8_000) return undefined
  return groupAdviceNode(session, segment, kind, now)
}

export function buildGroupPromptContext(session: InterviewSession, node: GroupAdviceNode, now = node.triggeredAt, dialogueInMemory = false): GroupPromptContext | undefined {
  const group = session.groupInterview
  if (!group) return undefined
  const mode = group.config.mode
  const defaultRules = mode === 'panel' ? DEFAULT_PANEL_RULES : DEFAULT_DISCUSSION_RULES
  const custom = mode === 'panel' ? group.config.panelRules : group.config.discussionRules
  const rules = custom === undefined ? defaultRules : custom
  const elapsed = Math.max(0, (now - session.startedAt) / 60_000)
  const remaining = Math.max(0, group.config.durationMinutes - elapsed)
  const stage = mode === 'panel' ? '多人面试' : remaining <= 2 ? '收尾' : elapsed < 3 ? '开场与澄清' : '讨论与比较'
  const allFinal = session.transcripts.filter((segment) => segment.kind === 'final')
  const final = allFinal.slice(-24)
  // Bounded chronological text; "共识/分歧" remain attributed quotes, not inferred facts.
  const signals = allFinal.filter((segment) => /同意|一致|共识|不同意|分歧|disagree|agree/iu.test(segment.text)).slice(-6)
  const own = allFinal.filter((segment) => segment.speaker === 'candidate').slice(-6)
  const lastByParticipant = new Map<string, TranscriptSegment>()
  for (const segment of allFinal) {
    const participant = resolvedParticipant(group, segment.participantId)
    if (participant && participant.role !== 'self') lastByParticipant.set(participant.id, segment)
  }
  const priorPositions = [...lastByParticipant.values()].filter((segment) => !final.some((recent) => recent.id === segment.id)).slice(-24)
  const context = [
    `形式：${mode === 'panel' ? '多人面试我' : '无领导小组讨论'}；节点：${GROUP_NODE_LABELS[node.kind]}`,
    `议题：${group.config.topic || '未预设，请根据发言原文理解，不猜测'}`,
    `阶段：${stage}；已进行 ${elapsed.toFixed(1)} 分钟；${mode === 'discussion' ? `计划剩余 ${remaining.toFixed(1)} 分钟（本机计时，并非主持人确认）` : '无讨论倒计时'}`,
    `参与者：${group.participants.filter((participant) => !participant.mergedIntoId).slice(0, 32).map((participant) => `${participant.name}（${participant.role}，${participant.confirmedBy ?? '匿名待确认'}）`).join('；') || '身份尚待确认'}`,
    '本人实际发言（与 AI 建议分开）：',
    ...own.map((segment) => `[${segment.id}] ${segment.text.slice(0, 400)}`),
    '原文中的一致/分歧信号（不代表全组已形成共识）：',
    ...signals.map((segment) => `${participantLabel(session, segment)}：${segment.text.slice(0, 300)}`),
    '较早的参与者最近一次发言索引（原文节选，不代表立场未变化）：',
    ...priorPositions.map((segment) => `[${segment.id}] ${participantLabel(session, segment)}：${segment.text.slice(0, 180)}`),
    '近期发言（包含他人观点，不能作为本人资料）：',
    ...final.map((segment) => `[${segment.id}] ${participantLabel(session, segment)}：${segment.text.slice(0, 220)}`)
  ].filter((_line, index) => !dialogueInMemory || index < 4).join('\n').slice(0, 16_000)
  return { sessionId: session.id, mode, node: structuredClone(node), rules: rules.slice(0, 10_000), ruleSource: rules === defaultRules ? 'system-default' : 'user-custom', context }
}

export function validateGroupPromptContext(value: GroupPromptContext): void {
  if (!value || typeof value.sessionId !== 'string' || !['panel', 'discussion'].includes(value.mode) || typeof value.context !== 'string' || value.context.length > 16_000 || typeof value.rules !== 'string' || value.rules.length > 10_000 || !['system-default', 'user-custom'].includes(value.ruleSource) || !value.node || !Object.hasOwn(GROUP_NODE_LABELS, value.node.kind) || !Number.isFinite(value.node.triggeredAt) || !Array.isArray(value.node.segmentIds) || !Array.isArray(value.node.utteranceIds) || value.node.segmentIds.length > 32 || value.node.utteranceIds.length > 32 || [...value.node.segmentIds, ...value.node.utteranceIds].some((id) => typeof id !== 'string' || id.length > 240) || typeof value.node.question !== 'string' || value.node.question.length > 10_000) throw new Error('多人建议上下文无效。')
}

export function validateGroupAdviceNode(value: GroupAdviceNode): void {
  validateGroupPromptContext({ sessionId: 'validation', mode: 'panel', node: value, rules: '', ruleSource: 'system-default', context: '' })
}
