import { describe, expect, it } from 'vitest'
import {
  applySimulationEvaluation,
  beginSimulationAnswer,
  createSimulationSession,
  prepareSimulationSession,
  startSimulationSession,
  submitSimulationAnswer
} from '../src/shared/simulationRuntime'
import { buildStructuredSimulationReview, compareSimulationPractices } from '../src/shared/simulationReview'
import type { InterviewProject, SimulationDimensionEvaluation } from '../src/shared/types'
import { coverageCandidate, runtimePlan, RUNTIME_NOW } from './fixtures/simulationRuntime'

const project: InterviewProject = {
  id: 'project-runtime', name: '逐项真实记录比较规则验收', companyName: '合成验收公司', targetRole: '产品经理', round: '专业面',
  binding: { primaryResumeId: 'cv', supplementaryResumeIds: [], jobDescriptionId: 'jd', status: 'ready' },
  workMaterialIds: [], status: 'ready', issues: [], currentSnapshotId: 'snapshot-runtime', snapshots: [],
  links: { capabilityCardIds: [], jobMatrixIds: [], preparationTaskIds: [], practiceSessionIds: [], simulationPlanIds: [], simulationSessionIds: [], formalSessionIds: [] },
  createdAt: RUNTIME_NOW, updatedAt: RUNTIME_NOW
}

function completed(direction: string, startAt: number, roleCoverage: SimulationDimensionEvaluation['coverage'] = 'partial') {
  const plan = runtimePlan(0)
  const question = plan.questions[0]
  question.mainDirectionName = direction
  question.directionWeights[0].directionName = direction
  question.capabilityCardIds = []
  plan.settings.directions[0].name = direction
  plan.settings.directions[1].enabled = false
  plan.questions = [question]
  plan.preview.mainQuestionRange = { min: 1, max: 1 }
  plan.preview.followUpRange = { min: 0, max: 0 }
  let session = startSimulationSession(prepareSimulationSession(createSimulationSession(plan, {}, startAt), startAt + 1), startAt + 2)
  session = beginSimulationAnswer(session, startAt + 3)
  session = submitSimulationAnswer(session, {
    actualAnswer: '我担任项目负责人，我拆解需求并逐项验证，最终提升20%。',
    inputMode: 'manual', voiceRecorded: false, durationMs: 15_000
  }, startAt + 18_000)
  session = applySimulationEvaluation(session, coverageCandidate(session, {
    'role-clarity': roleCoverage, 'action-specificity': 'sufficient', 'result-evidence': 'sufficient'
  }, undefined, startAt + 19_000), startAt + 20_000)
  expect(session.state).toBe('COMPLETED')
  return buildStructuredSimulationReview({ session, project, cards: [], existingTasks: [], now: startAt + 20_000 }).session
}

describe('P9-015 same-direction granular comparison contract', () => {
  it('does not compare two unrelated directions as repeat practice', () => {
    expect(() => compareSimulationPractices(
      completed('项目推进', RUNTIME_NOW), completed('沟通协作', RUNTIME_NOW + 100_000), []
    )).toThrow(/同.*方向|没有.*共同.*方向/u)
  })

  it('requires the previous record to precede the current record', () => {
    const earlier = completed('项目推进', RUNTIME_NOW)
    const later = completed('项目推进', RUNTIME_NOW + 100_000)
    expect(() => compareSimulationPractices(later, earlier, [])).toThrow(/时间|先后|早于/u)
  })

  it('shows the exact prior weak dimension and its current coverage with answer references', () => {
    const previous = completed('项目推进', RUNTIME_NOW, 'partial')
    const current = completed('项目推进', RUNTIME_NOW + 100_000, 'sufficient')
    const comparison = compareSimulationPractices(previous, current, [])
    expect(comparison).toMatchObject({
      directionComparisons: [expect.objectContaining({
        directionName: '项目推进',
        dimensions: expect.arrayContaining([expect.objectContaining({
          dimensionId: 'role-clarity', previousCoverage: 'partial', currentCoverage: 'sufficient',
          previousQuestionId: previous.review!.questions[0].questionId,
          currentQuestionIds: [current.review!.questions[0].questionId]
        })])
      })]
    })
  })

  it('separates actual answer time from total session time and shows real follow-up counts', () => {
    const previous = completed('项目推进', RUNTIME_NOW)
    const current = completed('项目推进', RUNTIME_NOW + 100_000)
    expect(previous.elapsedMs).not.toBe(15_000)
    expect(compareSimulationPractices(previous, current, [])).toMatchObject({
      directionComparisons: [expect.objectContaining({
        previousAnswerDurationMs: 15_000, currentAnswerDurationMs: 15_000,
        previousFollowUpCount: 0, currentFollowUpCount: 0
      })]
    })
  })

  it('keeps input records unchanged when building a comparison', () => {
    const previous = completed('项目推进', RUNTIME_NOW)
    const current = completed('项目推进', RUNTIME_NOW + 100_000)
    const before = JSON.stringify([previous, current])
    compareSimulationPractices(previous, current, [])
    expect(JSON.stringify([previous, current])).toBe(before)
  })
})
