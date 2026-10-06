import type { PracticeResponse, PracticeSession } from './types'

/** Start on actual typing/recording, not when the question is displayed. */
export function beginPracticeAnswerTiming(session: PracticeSession, now = Date.now()): PracticeSession {
  const question = session.plan.questions[session.currentQuestionIndex]
  if (session.status !== 'running' || !question) return session
  const timing = session.answerTiming
  if (timing?.questionId === question.id && timing.runningSince !== undefined) return session
  return { ...session, updatedAt: now, answerTiming: timing?.questionId === question.id
    ? { ...timing, runningSince: now, stoppedAt: undefined }
    : { version: 1, questionId: question.id, startedAt: now, elapsedMs: 0, runningSince: now } }
}

/** Freeze before waiting for ASR finalization; repeated stop is a no-op. */
export function snapshotPracticeAnswerTiming(session: PracticeSession, now = Date.now(), keepRunning = false): PracticeSession {
  const timing = session.answerTiming
  if (session.status !== 'running' || !timing || timing.runningSince === undefined) return session
  return { ...session, updatedAt: now, answerTiming: {
    ...timing,
    elapsedMs: timing.elapsedMs + Math.max(0, now - timing.runningSince),
    runningSince: keepRunning ? now : undefined,
    stoppedAt: keepRunning ? undefined : now
  } }
}

/** An application restart cannot reveal how long the user actually kept answering. */
export function recoverPracticeAnswerTiming(session: PracticeSession): PracticeSession {
  if (session.status !== 'running' || session.answerTiming?.runningSince === undefined) return session
  return { ...session, answerTiming: { ...session.answerTiming,
    runningSince: undefined, stoppedAt: session.updatedAt, recoveredFromCheckpoint: true } }
}

export function validatePracticeAnswerTiming(session: PracticeSession): string[] {
  const timing = session.answerTiming
  if (timing === undefined) return []
  const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
  if (!timing || typeof timing !== 'object' || timing.version !== 1 || session.status !== 'running' ||
    timing.questionId !== session.plan.questions[session.currentQuestionIndex]?.id ||
    !finite(timing.startedAt) || !finite(timing.elapsedMs) ||
    (timing.runningSince !== undefined && (!finite(timing.runningSince) || timing.runningSince < timing.startedAt)) ||
    (timing.stoppedAt !== undefined && (!finite(timing.stoppedAt) || timing.stoppedAt < timing.startedAt)) ||
    (timing.runningSince !== undefined && timing.stoppedAt !== undefined) ||
    (timing.recoveredFromCheckpoint !== undefined && typeof timing.recoveredFromCheckpoint !== 'boolean')) {
    return ['当前回答计时无效或与当前题目不一致。']
  }
  return []
}

export function validatePracticeResponseTiming(response: PracticeResponse): string[] {
  const timing = response.timing
  if (timing === undefined) return [] // Legacy values retain their original, possibly unknown, provenance.
  if (!timing || timing.version !== 1 || timing.source !== 'active-answer-clock' ||
    typeof timing.recoveredFromCheckpoint !== 'boolean' || !Number.isFinite(timing.stoppedAt) || timing.stoppedAt < 0 ||
    !Number.isFinite(response.completedAt) || timing.stoppedAt > response.completedAt ||
    !Number.isFinite(response.durationMs) || response.durationMs! < 0) return ['实际回答计时来源无效。']
  return []
}
