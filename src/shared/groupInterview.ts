import type { InterviewSession, Speaker, TranscriptSegment } from './types'

export type GroupInterviewMode = 'panel' | 'discussion'
export type ParticipantRole = 'self' | 'interviewer' | 'peer' | 'facilitator' | 'unknown'
export type SpeakerIdentityStatus = 'provisional' | 'confirmed' | 'unknown' | 'overlap'
export interface GroupInterviewConfig { enabled: boolean; mode: GroupInterviewMode; topic: string; durationMinutes: number; panelRules?: string; discussionRules?: string }
export interface GroupParticipant { id: string; name: string; role: ParticipantRole; source: 'system' | 'microphone' | 'mixed'; confirmedBy?: 'channel' | 'voiceprint' | 'user' | 'simulation'; createdAt: number; mergedIntoId?: string }
export interface GroupIdentityEvent { sessionId: string; utteranceId: string; participantId?: string; identityStatus: SpeakerIdentityStatus; similarity?: number; isSelf?: boolean; message?: string }
export interface GroupInterviewState { config: GroupInterviewConfig; participants: GroupParticipant[]; identityNotes: string[] }
export const DEFAULT_GROUP_CONFIG: GroupInterviewConfig = { enabled: false, mode: 'panel', topic: '', durationMinutes: 30 }
export const PARTICIPANT_ROLE_LABELS: Record<ParticipantRole, string> = { self: '本人', interviewer: '面试官', peer: '其他候选人', facilitator: '主持人', unknown: '身份待确认' }

export function validateGroupConfig(config: GroupInterviewConfig): void {
  if (!config || typeof config.enabled !== 'boolean' || !['panel', 'discussion'].includes(config.mode) || typeof config.topic !== 'string' || config.topic.length > 3000 || !Number.isFinite(config.durationMinutes) || config.durationMinutes < 1 || config.durationMinutes > 180) throw new Error('多人面试设置无效。')
  for (const rules of [config.panelRules, config.discussionRules]) if (rules !== undefined && (typeof rules !== 'string' || rules.length > 10_000)) throw new Error('多人回答规则无效。')
}
export function validateGroupInterview(session: InterviewSession): void {
  const group = session.groupInterview
  if (group === undefined) return
  if (!group) throw new Error('多人面试数据格式无效。')
  validateGroupConfig(group.config)
  if (!group.config.enabled || !Array.isArray(group.participants) || !Array.isArray(group.identityNotes) || group.identityNotes.length > 10 || group.identityNotes.some((note) => typeof note !== 'string') || new Set(group.participants.map((participant) => participant.id)).size !== group.participants.length) throw new Error('多人面试参与者数据无效。')
  for (const participant of group.participants) {
    if (typeof participant.id !== 'string' || !participant.id || participant.id.length > 240 || typeof participant.name !== 'string' || !participant.name.trim() || participant.name.length > 60 || !Object.hasOwn(PARTICIPANT_ROLE_LABELS, participant.role) || !['system', 'microphone', 'mixed'].includes(participant.source) || !Number.isFinite(participant.createdAt)) throw new Error('参与者字段无效。')
    const visited = new Set<string>()
    let item: GroupParticipant | undefined = participant
    while (item?.mergedIntoId) {
      if (visited.has(item.id)) throw new Error('参与者合并关系存在循环。')
      visited.add(item.id)
      item = group.participants.find((target) => target.id === item!.mergedIntoId)
      if (!item) throw new Error('参与者合并目标不存在。')
    }
  }
  if (group.participants.filter((participant) => participant.role === 'self' && !participant.mergedIntoId).length > 1) throw new Error('多人面试存在重复本人身份。')
}

export function createGroupInterview(config: GroupInterviewConfig): GroupInterviewState {
  validateGroupConfig(config)
  if (!config.enabled) throw new Error('多人面试未开启。')
  return { config: { ...config }, participants: [], identityNotes: [] }
}
export function participantSpeaker(role: ParticipantRole): Speaker {
  return role === 'self' ? 'candidate' : role === 'interviewer' || role === 'facilitator' ? 'interviewer' : 'mixed'
}
export function resolvedParticipant(state: GroupInterviewState, id: string | undefined): GroupParticipant | undefined {
  if (!id) return undefined
  const visited = new Set<string>()
  let participant = state.participants.find((item) => item.id === id)
  while (participant?.mergedIntoId && !visited.has(participant.id)) { visited.add(participant.id); participant = state.participants.find((item) => item.id === participant!.mergedIntoId) }
  return participant
}
export function participantLabel(session: InterviewSession, segment: TranscriptSegment): string {
  const participant = session.groupInterview && resolvedParticipant(session.groupInterview, segment.participantId)
  if (!participant) return session.groupInterview ? '发言者待确认' : segment.speaker === 'candidate' ? '我' : segment.speaker === 'interviewer' ? '面试官' : '待确认'
  return `${participant.name} · ${PARTICIPANT_ROLE_LABELS[participant.role]}`
}
export function registerGroupIdentity(session: InterviewSession, event: GroupIdentityEvent, source: GroupParticipant['source'], now = Date.now()): InterviewSession {
  if (!session.groupInterview || event.sessionId !== session.id || typeof event.utteranceId !== 'string' || !['provisional', 'confirmed', 'unknown', 'overlap'].includes(event.identityStatus) || event.participantId !== undefined && (typeof event.participantId !== 'string' || !event.participantId || event.participantId.length > 240)) return session
  const group = { ...session.groupInterview, participants: [...session.groupInterview.participants] }
  let changed = false
  let participant: GroupParticipant | undefined = event.participantId ? resolvedParticipant(group, event.participantId) : undefined
  if (event.participantId && !participant) {
    const self = group.participants.find((item) => item.role === 'self' && !item.mergedIntoId)
    if (event.isSelf && self) {
      group.participants.push({ ...self, id: event.participantId, source, mergedIntoId: self.id })
      participant = self
      changed = true
    }
    else {
      const number = group.participants.filter((item) => item.role !== 'self' && !item.mergedIntoId).length + 1
      participant = { id: event.participantId, name: event.isSelf ? '我' : `发言者 ${number}`, role: event.isSelf ? 'self' : 'unknown', source, ...(event.isSelf ? { confirmedBy: source === 'microphone' ? 'channel' as const : 'voiceprint' as const } : {}), createdAt: now }
      group.participants.push(participant)
      changed = true
    }
  }
  const transcripts = session.transcripts.map((segment): TranscriptSegment => {
    if (!event.utteranceId || segment.utteranceId !== event.utteranceId || segment.speakerAssignment === 'user') return segment
    const speaker = participant ? participantSpeaker(participant.role) : 'mixed'
    if (segment.participantId === participant?.id && segment.speaker === speaker && segment.speakerIdentity === event.identityStatus && segment.speakerSimilarity === event.similarity && segment.speakerAssignment === 'automatic') return segment
    changed = true
    return { ...segment, participantId: participant?.id, speaker, speakerIdentity: event.identityStatus, speakerSimilarity: event.similarity, speakerAssignment: 'automatic' }
  })
  if (event.message && !group.identityNotes.includes(event.message)) { group.identityNotes = [...group.identityNotes.slice(-9), event.message.slice(0, 500)]; changed = true }
  return changed ? { ...session, groupInterview: group, transcripts } : session
}
export function assignGroupParticipant(session: InterviewSession, participantId: string, role: ParticipantRole, name: string): InterviewSession {
  if (!session.groupInterview || !Object.hasOwn(PARTICIPANT_ROLE_LABELS, role) || !name.trim() || name.length > 60) throw new Error('参与者名称或角色无效。')
  const next = structuredClone(session), participant = resolvedParticipant(next.groupInterview!, participantId)
  if (!participant) throw new Error('参与者不存在。')
  if (role === 'self' && next.groupInterview!.participants.some((item) => item.role === 'self' && !item.mergedIntoId && item.id !== participant.id)) throw new Error('已有本人身份；若声纹误拆，请先合并到本人。')
  Object.assign(participant, { role, name: name.trim(), confirmedBy: 'user' })
  next.transcripts = next.transcripts.map((segment) => resolvedParticipant(next.groupInterview!, segment.participantId)?.id === participant.id ? { ...segment, speaker: participantSpeaker(role), speakerIdentity: 'confirmed', speakerAssignment: 'user', ...(role === 'self' ? { speakerVerification: 'user-confirmed' as const } : {}) } : segment)
  return next
}
export function mergeGroupParticipants(session: InterviewSession, fromId: string, intoId: string): InterviewSession {
  if (!session.groupInterview) throw new Error('此记录不是多人面试。')
  const next = structuredClone(session), group = next.groupInterview!
  const from = resolvedParticipant(group, fromId), into = resolvedParticipant(group, intoId)
  if (!from || !into || from.id === into.id) throw new Error('请选择两个不同的发言者进行合并。')
  if (from.role === 'self' && into.role !== 'self') throw new Error('不能将本人合并到其他身份；请反向合并到本人。')
  from.mergedIntoId = into.id
  next.transcripts = next.transcripts.map((segment) => segment.participantId === from.id ? { ...segment, participantId: into.id, speaker: participantSpeaker(into.role), speakerIdentity: 'confirmed', speakerAssignment: 'user', speakerVerification: into.role === 'self' ? 'user-confirmed' : 'unknown' } : segment)
  return next
}
export function assignGroupSegment(session: InterviewSession, segmentId: string, participantId: string): InterviewSession {
  if (!session.groupInterview) throw new Error('此记录不是多人面试。')
  if (!participantId) {
    if (!session.transcripts.some((segment) => segment.id === segmentId)) throw new Error('发言不存在。')
    return { ...session, transcripts: session.transcripts.map((segment) => segment.id === segmentId ? { ...segment, participantId: undefined, speaker: 'mixed', speakerIdentity: 'unknown', speakerAssignment: 'user', speakerVerification: 'unknown' } : segment) }
  }
  const participant = resolvedParticipant(session.groupInterview, participantId)
  if (!participant || !session.transcripts.some((segment) => segment.id === segmentId)) throw new Error('发言或参与者不存在。')
  return { ...session, transcripts: session.transcripts.map((segment) => segment.id === segmentId ? { ...segment, participantId: participant.id, speaker: participantSpeaker(participant.role), speakerIdentity: 'confirmed', speakerAssignment: 'user', ...(participant.role === 'self' ? { speakerVerification: 'user-confirmed' as const } : {}) } : segment) }
}
