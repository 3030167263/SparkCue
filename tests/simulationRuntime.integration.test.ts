import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import {
  applySimulationEvaluation,
  beginSimulationAnswer,
  createSimulationSession,
  prepareSimulationSession,
  startSimulationSession,
  submitSimulationAnswer,
  validateSimulationSession
} from '../src/shared/simulationRuntime'
import { coverageCandidate, runtimePlan, RUNTIME_NOW } from './fixtures/simulationRuntime'

describe('structured simulation persistence aggregate', () => {
  it('keeps sessions separate from formal interviews and never writes model facts into cards', () => {
    const state = createDefaultState()
    const plan = runtimePlan()
    let session = startSimulationSession(prepareSimulationSession(createSimulationSession(plan, {}, RUNTIME_NOW), RUNTIME_NOW + 1), RUNTIME_NOW + 2)
    session = beginSimulationAnswer(session, RUNTIME_NOW + 3)
    session = submitSimulationAnswer(session, { actualAnswer: '我负责推进，具体拆解任务，最后完成上线并提升 20%。', inputMode: 'manual', voiceRecorded: false }, RUNTIME_NOW + 100)
    const candidate = coverageCandidate(session, { 'role-clarity': 'sufficient', 'action-specificity': 'sufficient', 'result-evidence': 'sufficient' })
    candidate.newFacts = [{ statement: '提升 20%', evidenceQuote: '提升 20%' }]
    session = applySimulationEvaluation(session, candidate, RUNTIME_NOW + 200)
    state.simulationPlans = [plan]
    state.simulationSessions = [session]
    expect(validateSimulationSession(session)).toEqual([])
    expect(state.sessions).toHaveLength(0)
    expect(state.capabilityCards).toHaveLength(0)
    expect(state.simulationSessions[0].pendingFacts).toMatchObject([{ statement: '提升 20%', status: 'pending-confirmation' }])
    expect(state.simulationSessions[0].questionRuns[0].modelCandidates[0].id).toBe(candidate.id)
  })
})
