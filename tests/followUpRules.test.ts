import { describe, expect, it } from 'vitest'
import {
  applySimulationEvaluation,
  beginSimulationAnswer,
  createSimulationSession,
  prepareSimulationSession,
  startSimulationSession,
  submitSimulationAnswer
} from '../src/shared/simulationRuntime'
import { coverageCandidate, runtimePlan, RUNTIME_NOW } from './fixtures/simulationRuntime'

function firstEvaluation(maxRounds = 2) {
  let session = startSimulationSession(prepareSimulationSession(createSimulationSession(runtimePlan(maxRounds), {}, RUNTIME_NOW), RUNTIME_NOW + 1), RUNTIME_NOW + 2)
  session = beginSimulationAnswer(session, RUNTIME_NOW + 3)
  return submitSimulationAnswer(session, { actualAnswer: '我们做了一个项目，整体还不错。', inputMode: 'manual', voiceRecorded: false }, RUNTIME_NOW + 100)
}

describe('dynamic follow-up rules', () => {
  it('chooses exactly one highest-priority reason and stores its evidence trail', () => {
    const evaluating = firstEvaluation()
    const next = applySimulationEvaluation(evaluating, coverageCandidate(evaluating, {
      'role-clarity': 'missing', 'action-specificity': 'missing', 'result-evidence': 'missing'
    }), RUNTIME_NOW + 200)
    expect(next.state).toBe('FOLLOW_UP')
    expect(next.questionRuns[0].followUpCount).toBe(1)
    expect(next.questionRuns[0].followUpDecisions.at(-1)).toMatchObject({ decision: 'ask', trigger: 'role-unclear', targetDimensionId: 'role-clarity' })
    expect(next.questionRuns[0].followUpDecisions.at(-1)?.candidateId).toBeTruthy()
  })

  it('never follows up when all required dimensions are sufficient', () => {
    const evaluating = firstEvaluation()
    const next = applySimulationEvaluation(evaluating, coverageCandidate(evaluating, {
      'role-clarity': 'sufficient', 'action-specificity': 'sufficient', 'result-evidence': 'sufficient'
    }), RUNTIME_NOW + 200)
    expect(next.state).toBe('NEXT_QUESTION')
    expect(next.questionRuns[0].followUpCount).toBe(0)
    expect(next.questionRuns[0].followUpDecisions.at(-1)?.reason).toContain('充分覆盖')
  })

  it('enforces the configured follow-up ceiling', () => {
    let session = firstEvaluation(1)
    session = applySimulationEvaluation(session, coverageCandidate(session, { 'role-clarity': 'missing' }), RUNTIME_NOW + 200)
    expect(session.state).toBe('FOLLOW_UP')
    session = beginSimulationAnswer(session, RUNTIME_NOW + 300)
    session = submitSimulationAnswer(session, { actualAnswer: '我补充说明，但仍然没有给出明确角色。', inputMode: 'manual', voiceRecorded: false }, RUNTIME_NOW + 400)
    session = applySimulationEvaluation(session, coverageCandidate(session, { 'role-clarity': 'missing' }, undefined, RUNTIME_NOW + 500), RUNTIME_NOW + 500)
    expect(session.state).toBe('NEXT_QUESTION')
    expect(session.questionRuns[0].followUpCount).toBe(1)
    expect(session.questionRuns[0].followUpDecisions.at(-1)?.reason).toContain('追问上限')
  })
})
