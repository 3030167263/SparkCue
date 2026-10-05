import { describe, expect, it } from 'vitest'
import {
  beginSimulationAnswer, cancelSimulationSession, continueSimulationAnswerTiming, createSimulationSession, pauseSimulationSession, prepareSimulationSession,
  recoverSimulationSession, resumeSimulationSession, snapshotSimulationTiming, startSimulationSession,
  stopSimulationAnswerTiming, submitSimulationAnswer, skipSimulationQuestion, validateSimulationSession
} from '../src/shared/simulationRuntime'
import { runtimePlan, RUNTIME_NOW } from './fixtures/simulationRuntime'
import { createDefaultState } from '../src/shared/defaults'
import { createDataBackup, parseDataBackup, serializeDataBackup } from '../src/shared/dataBackup'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'

function answering() {
  return beginSimulationAnswer(startSimulationSession(prepareSimulationSession(
    createSimulationSession(runtimePlan(), {}, RUNTIME_NOW), RUNTIME_NOW + 10
  ), RUNTIME_NOW + 20), RUNTIME_NOW + 1_000)
}
const answer = { actualAnswer: '我负责需求拆解，并逐项核验上线结果。', inputMode: 'manual' as const, voiceRecorded: false }

describe('persisted simulation answer timing', () => {
  it('starts at the answer action rather than the question or submission', () => {
    const session = submitSimulationAnswer(answering(), answer, RUNTIME_NOW + 4_000)
    expect(session.questionRuns[0].answerTurns[0]).toMatchObject({ startedAt: RUNTIME_NOW + 1_000, durationMs: 3_000 })
  })

  it('excludes a pause and keeps timing serializable', () => {
    const paused = pauseSimulationSession(answering(), RUNTIME_NOW + 3_000)
    const restored = JSON.parse(JSON.stringify(paused)) as typeof paused
    const resumed = resumeSimulationSession(restored, RUNTIME_NOW + 13_000)
    const saved = submitSimulationAnswer(resumed, answer, RUNTIME_NOW + 17_000)
    expect(saved.questionRuns[0].answerTurns[0].durationMs).toBe(6_000)
  })

  it('does not double-count repeated timing checkpoints', () => {
    let session = snapshotSimulationTiming(answering(), RUNTIME_NOW + 2_000)
    session = snapshotSimulationTiming(session, RUNTIME_NOW + 3_000)
    session = snapshotSimulationTiming(session, RUNTIME_NOW + 3_000)
    expect(submitSimulationAnswer(session, answer, RUNTIME_NOW + 4_000).questionRuns[0].answerTurns[0].durationMs).toBe(3_000)
  })

  it('counts only saved timing before a restart rather than guessing offline time', () => {
    const checkpoint = snapshotSimulationTiming(answering(), RUNTIME_NOW + 2_000)
    const recovered = recoverSimulationSession(JSON.parse(JSON.stringify(checkpoint)), RUNTIME_NOW + 22_000)
    const resumed = resumeSimulationSession(recovered, RUNTIME_NOW + 23_000)
    const saved = submitSimulationAnswer(resumed, answer, RUNTIME_NOW + 24_000)
    expect(saved.questionRuns[0].answerTurns[0].durationMs).toBe(2_000)
    expect(saved.questionRuns[0].answerTurns[0].timing?.recoveredFromCheckpoint).toBe(true)
  })

  it('freezes before final transcription arrives and does not reset on repeated stop', () => {
    const source = answering()
    const before = JSON.stringify(source)
    const stopped = stopSimulationAnswerTiming(source, RUNTIME_NOW + 4_000)
    expect(stopSimulationAnswerTiming(stopped, RUNTIME_NOW + 6_000)).toBe(stopped)
    const saved = submitSimulationAnswer(stopped, { ...answer, inputMode: 'voice', voiceRecorded: true }, RUNTIME_NOW + 9_000)
    expect(saved.questionRuns[0].answerTurns[0]).toMatchObject({ durationMs: 3_000, completedAt: RUNTIME_NOW + 9_000,
      timing: { source: 'active-answer-clock', stoppedAt: RUNTIME_NOW + 4_000, recoveredFromCheckpoint: false } })
    expect(validateSimulationSession(saved)).toEqual([])
    expect(JSON.stringify(source)).toBe(before)
  })

  it('resumes editing without counting the idle finalization interval', () => {
    const stopped = stopSimulationAnswerTiming(answering(), RUNTIME_NOW + 4_000)
    const resumed = continueSimulationAnswerTiming(stopped, RUNTIME_NOW + 9_000)
    expect(continueSimulationAnswerTiming(resumed, RUNTIME_NOW + 10_000)).toBe(resumed)
    const saved = submitSimulationAnswer(resumed, answer, RUNTIME_NOW + 11_000)
    expect(saved.questionRuns[0].answerTurns[0].durationMs).toBe(5_000)
    expect(validateSimulationSession(saved)).toEqual([])
  })

  it('clears transient timing on skip and cancel without inventing an answer', () => {
    for (const next of [skipSimulationQuestion(answering(), RUNTIME_NOW + 3_000), cancelSimulationSession(answering(), RUNTIME_NOW + 3_000)]) {
      expect(next.answerTiming).toBeUndefined()
      expect(next.questionRuns.flatMap((run) => run.answerTurns)).toEqual([])
      expect(validateSimulationSession(next)).toEqual([])
    }
  })

  it('leaves legacy timing explicit and does not retrofit timing provenance', () => {
    const legacy = answering()
    delete legacy.answerTiming
    const saved = submitSimulationAnswer(legacy, { ...answer, startedAt: RUNTIME_NOW + 1_000, durationMs: 1_500 }, RUNTIME_NOW + 9_000)
    expect(saved.questionRuns[0].answerTurns[0].durationMs).toBe(1_500)
    expect(saved.questionRuns[0].answerTurns[0].timing).toBeUndefined()
    expect(validateSimulationSession(saved)).toEqual([])
  })

  it('round-trips active and completed timing in a full data backup', () => {
    const active = pauseSimulationSession(answering(), RUNTIME_NOW + 3_000)
    const completed = submitSimulationAnswer(stopSimulationAnswerTiming(answering(), RUNTIME_NOW + 4_000), answer, RUNTIME_NOW + 9_000)
    const state = createDefaultState()
    state.simulationPlans = [runtimePlan()]
    state.simulationSessions = [active, completed]
    const backup = createDataBackup(state, createPromptWorkspaceFromState(state), '0.5.5')
    const restored = parseDataBackup(JSON.parse(serializeDataBackup(backup))).state.simulationSessions
    expect(restored).toEqual(JSON.parse(JSON.stringify(state.simulationSessions)))
    expect(restored.map(validateSimulationSession)).toEqual([[], []])
  })

  it('rejects impossible persisted clock values and invalid completed timing', () => {
    for (const patch of [{ elapsedMs: -1 }, { elapsedMs: Infinity }, { elapsedMs: 100_000 },
      { questionId: 'unknown' }, { runningSince: RUNTIME_NOW + 99_000 }, { stoppedAt: NaN }]) {
      const session = answering()
      Object.assign(session.answerTiming!, patch)
      expect(validateSimulationSession(session).length).toBeGreaterThan(0)
    }
    const saved = submitSimulationAnswer(answering(), answer, RUNTIME_NOW + 4_000)
    saved.questionRuns[0].answerTurns[0].startedAt = NaN
    expect(validateSimulationSession(saved).length).toBeGreaterThan(0)
  })
})
