import { describe, expect, it } from 'vitest'
import {
  advanceSimulationQuestion,
  applySimulationEvaluation,
  beginSimulationAnswer,
  cancelSimulationSession,
  createSimulationSession,
  failSimulationEvaluation,
  pauseSimulationSession,
  prepareSimulationSession,
  recoverSimulationSession,
  resumeSimulationSession,
  retrySimulationEvaluation,
  skipSimulationQuestion,
  startSimulationSession,
  submitSimulationAnswer,
  validateSimulationCoverageCandidate
} from '../src/shared/simulationRuntime'
import { coverageCandidate, runtimePlan, RUNTIME_NOW } from './fixtures/simulationRuntime'

function answering(answer = '我负责项目推进，我先拆解任务并协调团队，最终交付结果提升了 20%。') {
  let session = createSimulationSession(runtimePlan(), { 'card-one': ['fact-role', 'fact-result'] }, RUNTIME_NOW)
  session = prepareSimulationSession(session, RUNTIME_NOW + 10)
  session = startSimulationSession(session, RUNTIME_NOW + 20)
  session = beginSimulationAnswer(session, RUNTIME_NOW + 30)
  return submitSimulationAnswer(session, { actualAnswer: answer, inputMode: 'manual', voiceRecorded: false }, RUNTIME_NOW + 1_000)
}

describe('structured simulation runtime state machine', () => {
  it('moves through explicit serializable states and preserves real answers', () => {
    const evaluating = answering()
    expect(evaluating.state).toBe('EVALUATING')
    const completedQuestion = applySimulationEvaluation(evaluating, coverageCandidate(evaluating, {
      'role-clarity': 'sufficient', 'action-specificity': 'sufficient', 'result-evidence': 'sufficient'
    }), RUNTIME_NOW + 2_000)
    expect(completedQuestion.state).toBe('NEXT_QUESTION')
    expect(completedQuestion.questionRuns[0].answerTurns[0].actualAnswer).toContain('提升了 20%')
    const next = advanceSimulationQuestion(completedQuestion, RUNTIME_NOW + 2_100)
    expect(next.state).toBe('ASKING')
    expect(next.currentQuestionIndex).toBe(1)
  })

  it('rejects a sufficient verdict when its quote is not in the transcript', () => {
    const evaluating = answering('我只做了简单协助。')
    const checked = validateSimulationCoverageCandidate(coverageCandidate(evaluating, {
      'role-clarity': 'sufficient', 'action-specificity': 'sufficient', 'result-evidence': 'sufficient'
    }, '这句话并不存在'), '我只做了简单协助。', evaluating.planSnapshot.questions[0].evaluationDimensions)
    expect(checked.evaluations.every((item) => item.coverage === 'missing' && !item.quoteValid)).toBe(true)
  })

  it('pauses, resumes, skips and cancels without creating false completions', () => {
    let session = startSimulationSession(prepareSimulationSession(createSimulationSession(runtimePlan(), {}, RUNTIME_NOW), RUNTIME_NOW + 1), RUNTIME_NOW + 2)
    session = pauseSimulationSession(session, RUNTIME_NOW + 500)
    expect(session.state).toBe('PAUSED')
    session = resumeSimulationSession(session, RUNTIME_NOW + 700)
    expect(session.state).toBe('ASKING')
    session = skipSimulationQuestion(session, RUNTIME_NOW + 800)
    expect(session.questionRuns[0].cancellationReason).toBe('user-skipped')
    session = advanceSimulationQuestion(session, RUNTIME_NOW + 900)
    session = cancelSimulationSession(session, RUNTIME_NOW + 1_000)
    expect(session.state).toBe('CANCELLED')
    expect(session.questionRuns[1].status).toBe('cancelled')
  })

  it('recovers an interrupted evaluation as retryable error', () => {
    const evaluating = answering()
    const recovered = recoverSimulationSession(evaluating, RUNTIME_NOW + 5_000)
    expect(recovered.state).toBe('ERROR')
    expect(recovered.error?.retryState).toBe('EVALUATING')
    expect(retrySimulationEvaluation(recovered, RUNTIME_NOW + 5_100).state).toBe('EVALUATING')
    expect(failSimulationEvaluation(evaluating, '网络错误', 'model-failed', RUNTIME_NOW + 3_000).questionRuns[0].status).toBe('active')
  })
})
