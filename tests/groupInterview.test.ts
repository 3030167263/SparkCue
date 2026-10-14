import { describe, expect, it } from 'vitest'
import { DEFAULT_GROUP_CONFIG, createGroupInterview, registerGroupIdentity, assignGroupParticipant, mergeGroupParticipants, assignGroupSegment, resolvedParticipant, validateGroupInterview } from '../src/shared/groupInterview'
import type { InterviewSession } from '../src/shared/types'
const session = (): InterviewSession => ({ id: 'g', title: '测试群面', targetRole: '产品经理', startedAt: 1, documentIds: [], answers: [], groupInterview: createGroupInterview({ ...DEFAULT_GROUP_CONFIG, enabled: true }), transcripts: [{ id: 't', utteranceId: 'u', speaker: 'mixed', kind: 'final', timestamp: 1, text: '谈谈刚才提出的方案。' }] })
const identity = (participantId = 'g:speaker-1', utteranceId = 'u') => ({ sessionId: 'g', utteranceId, participantId, identityStatus: 'provisional' as const, similarity: .8 })
describe('group participant identity and correction', () => {
  it.each([2, 4, 6])('records %i anonymous voices without claiming everyone is an interviewer', (count) => {
    let next = session()
    for (let i = 0; i < count; i++) next = registerGroupIdentity(next, identity(`g:speaker-${i}`, `u${i}`), 'system')
    expect(next.groupInterview?.participants).toHaveLength(count)
    expect(next.groupInterview?.participants.every((participant) => participant.role === 'unknown')).toBe(true)
    validateGroupInterview(next)
  })
  it('applies late identity to existing text without regenerating or losing the text', () => {
    const initial = session(), next = registerGroupIdentity(initial, identity(), 'mixed')
    expect(next.transcripts[0].text).toBe(initial.transcripts[0].text)
    expect(next.transcripts[0].participantId).toBe('g:speaker-1')
    expect(next.transcripts[0].speaker).toBe('mixed')
    const confirmed = assignGroupParticipant(next, 'g:speaker-1', 'interviewer', '面试官 A')
    expect(confirmed.transcripts[0]).toMatchObject({ speaker: 'interviewer', speakerAssignment: 'user' })
    expect(registerGroupIdentity(confirmed, { ...identity(), participantId: undefined, identityStatus: 'unknown' }, 'mixed').transcripts[0]).toEqual(confirmed.transcripts[0])
  })
  it('keeps peers distinct, supports merging false splits, and redirects future events through the alias', () => {
    let next = registerGroupIdentity(session(), identity(), 'system')
    next = assignGroupParticipant(next, 'g:speaker-1', 'peer', '候选人 A')
    next = registerGroupIdentity(next, identity('g:speaker-2', 'u2'), 'system')
    next = mergeGroupParticipants(next, 'g:speaker-2', 'g:speaker-1')
    expect(resolvedParticipant(next.groupInterview!, 'g:speaker-2')?.role).toBe('peer')
    expect(next.transcripts[0].speaker).toBe('mixed')
    validateGroupInterview(next)
  })
  it('unassigns ambiguous windows while leaving explicit corrections intact', () => {
    const next = registerGroupIdentity(session(), identity(), 'system')
    const ambiguous = registerGroupIdentity(next, { sessionId: 'g', utteranceId: 'u', identityStatus: 'overlap', message: '重叠待确认' }, 'system')
    expect(ambiguous.transcripts[0].participantId).toBeUndefined()
    expect(ambiguous.transcripts[0].speakerIdentity).toBe('overlap')
    const corrected = assignGroupSegment(ambiguous, 't', 'g:speaker-1')
    expect(corrected.transcripts[0].speakerAssignment).toBe('user')
    expect(assignGroupSegment(corrected, 't', '').transcripts[0]).toMatchObject({ speaker: 'mixed', speakerIdentity: 'unknown' })
  })
  it('keeps one self identity even when microphone and registered voiceprint use different IDs', () => {
    const self = { sessionId: 'g', utteranceId: 'u', participantId: 'g:mic-self', identityStatus: 'confirmed' as const, isSelf: true }
    const next = registerGroupIdentity(registerGroupIdentity(session(), self, 'microphone'), { ...self, participantId: 'g:voice-self' }, 'mixed')
    expect(next.groupInterview?.participants.filter((participant) => participant.role === 'self' && !participant.mergedIntoId)).toHaveLength(1)
    expect(resolvedParticipant(next.groupInterview!, 'g:voice-self')?.id).toBe('g:mic-self')
  })
  it('rejects invalid group state and ignores foreign or repeated unchanged identity events', () => {
    const initial = session()
    expect(registerGroupIdentity(initial, { ...identity(), sessionId: 'other' }, 'mixed')).toBe(initial)
    const next = registerGroupIdentity(initial, identity(), 'mixed')
    expect(registerGroupIdentity(next, identity(), 'mixed')).toBe(next)
    const invalid = structuredClone(next); invalid.groupInterview!.participants[0].mergedIntoId = invalid.groupInterview!.participants[0].id
    expect(() => validateGroupInterview(invalid)).toThrow('循环')
  })
})
