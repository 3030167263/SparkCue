import { describe, expect, it } from 'vitest'
import { cancelPracticeSession, createPracticeSession, recordPracticeResponse, startPracticeSession } from '../src/shared/practice'
import { beginPracticeAnswerTiming, recoverPracticeAnswerTiming, snapshotPracticeAnswerTiming, validatePracticeAnswerTiming, validatePracticeResponseTiming } from '../src/shared/practiceTiming'
import type { PracticePlan } from '../src/shared/types'

const NOW = 1_900_000_000_000
const plan: PracticePlan = {
  id: 'plan-timing', projectId: 'project-timing', projectSnapshotId: 'snapshot-timing', primaryDirection: '协作',
  recommendedCardIds: [], confirmedCardIds: [], questionCount: 3, answerLength: 'standard', usePreviousWeakQuestions: false,
  previousWeakDimensions: [], createdAt: NOW,
  questions: [1, 2, 3].map((order) => ({ id: `q-${order}`, order, text: '说明一次协作经历', mainDirection: '协作',
    sources: [{ type: 'general-intent', sourceId: 'collaboration', label: '通用协作', detail: '限定通用意图' }], capabilityCardIds: [], evaluationDimensions: ['行动'] }))
}
const answer = { actualAnswer: '我负责协调团队，按期完成任务。', inputMode: 'manual' as const }
const running = () => startPracticeSession(createPracticeSession(plan, NOW), NOW + 10)

describe('directed answer activity timing', () => {
  it('starts on input and records manual duration instead of question display time', () => {
    const session = beginPracticeAnswerTiming(running(), NOW + 1_000)
    expect(recordPracticeResponse(session, answer, NOW + 4_000).responses[0]).toMatchObject({ durationMs: 3_000,
      timing: { source: 'active-answer-clock', stoppedAt: NOW + 4_000, recoveredFromCheckpoint: false } })
  })
  it('freezes before final transcription and counts no finalization wait', () => {
    const started = beginPracticeAnswerTiming(running(), NOW + 1_000)
    const stopped = snapshotPracticeAnswerTiming(started, NOW + 4_000)
    expect(snapshotPracticeAnswerTiming(stopped, NOW + 6_000)).toBe(stopped)
    expect(recordPracticeResponse(stopped, { ...answer, inputMode: 'voice', voiceRecorded: true }, NOW + 12_000).responses[0].durationMs).toBe(3_000)
    expect(started.answerTiming?.elapsedMs).toBe(0)
  })
  it('accumulates editing after a stop without counting inactive intervals', () => {
    const stopped = snapshotPracticeAnswerTiming(beginPracticeAnswerTiming(running(), NOW + 1_000), NOW + 3_000)
    const resumed = beginPracticeAnswerTiming(stopped, NOW + 10_000)
    expect(recordPracticeResponse(resumed, answer, NOW + 12_000).responses[0].durationMs).toBe(4_000)
  })
  it('checkpoints are serializable and do not double-count', () => {
    let session = beginPracticeAnswerTiming(running(), NOW + 1_000)
    session = snapshotPracticeAnswerTiming(session, NOW + 2_000, true)
    session = snapshotPracticeAnswerTiming(JSON.parse(JSON.stringify(session)), NOW + 3_000, true)
    session = snapshotPracticeAnswerTiming(session, NOW + 3_000, true)
    expect(recordPracticeResponse(session, answer, NOW + 4_000).responses[0].durationMs).toBe(3_000)
  })
  it('restores only the saved checkpoint and never guesses offline time', () => {
    const checkpoint = snapshotPracticeAnswerTiming(beginPracticeAnswerTiming(running(), NOW + 1_000), NOW + 3_000, true)
    const restored = recoverPracticeAnswerTiming(JSON.parse(JSON.stringify(checkpoint)))
    expect(recoverPracticeAnswerTiming(restored)).toBe(restored)
    const response = recordPracticeResponse(beginPracticeAnswerTiming(restored, NOW + 60_000), answer, NOW + 61_000).responses[0]
    expect(response.durationMs).toBe(3_000)
    expect(response.timing?.recoveredFromCheckpoint).toBe(true)
  })
  it('does not invent timing for old records or start a clock after completion', () => {
    const legacy = recordPracticeResponse(running(), answer, NOW + 5_000)
    expect(legacy.responses[0].durationMs).toBeUndefined()
    expect(legacy.responses[0].timing).toBeUndefined()
    const cancelled = cancelPracticeSession(legacy, NOW + 6_000)
    expect(beginPracticeAnswerTiming(cancelled, NOW + 7_000)).toBe(cancelled)
  })
  it('clears the old clock on submit and cancellation', () => {
    const started = beginPracticeAnswerTiming(running(), NOW + 1_000)
    const next = recordPracticeResponse(started, answer, NOW + 2_000)
    expect(next.answerTiming).toBeUndefined()
    expect(beginPracticeAnswerTiming(next, NOW + 3_000).answerTiming?.questionId).toBe('q-2')
    expect(cancelPracticeSession(started, NOW + 2_000).answerTiming).toBeUndefined()
  })
  it('rejects mismatched, nonfinite and contradictory clocks', () => {
    const started = beginPracticeAnswerTiming(running(), NOW + 1_000)
    for (const change of [{ questionId: 'q-3' }, { elapsedMs: -1 }, { elapsedMs: NaN }, { runningSince: Infinity },
      { stoppedAt: NOW + 2_000 }, { recoveredFromCheckpoint: 'yes' }]) {
      const invalid = { ...started, answerTiming: { ...started.answerTiming!, ...change } } as typeof started
      expect(validatePracticeAnswerTiming(invalid).length).toBeGreaterThan(0)
      expect(() => recordPracticeResponse(invalid, answer, NOW + 3_000)).toThrow()
    }
  })
  it('rejects invalid legacy duration instead of persisting NaN as null', () => {
    for (const durationMs of [NaN, Infinity, -1]) expect(() => recordPracticeResponse(running(), { ...answer, durationMs })).toThrow()
    expect(recordPracticeResponse(running(), { ...answer, durationMs: 0 }).responses[0].durationMs).toBe(0)
  })
  it('validates immutable response timing without inventing a source for legacy records', () => {
    const response = recordPracticeResponse(beginPracticeAnswerTiming(running(), NOW + 1_000), answer, NOW + 3_000).responses[0]
    expect(validatePracticeResponseTiming(response)).toEqual([])
    expect(validatePracticeResponseTiming({ ...response, timing: undefined, durationMs: undefined })).toEqual([])
    for (const change of [{ source: 'guessed' }, { stoppedAt: NOW + 4_000 }, { stoppedAt: NaN }, { recoveredFromCheckpoint: undefined }]) {
      expect(validatePracticeResponseTiming({ ...response, timing: { ...response.timing!, ...change } } as typeof response).length).toBeGreaterThan(0)
    }
    expect(validatePracticeResponseTiming({ ...response, durationMs: undefined }).length).toBeGreaterThan(0)
  })
})
