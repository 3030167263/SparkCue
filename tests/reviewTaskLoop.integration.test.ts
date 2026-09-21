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
import type { CapabilityCard, InterviewProject, SimulationSession } from '../src/shared/types'
import { coverageCandidate, runtimePlan, RUNTIME_NOW } from './fixtures/simulationRuntime'

const project: InterviewProject = {
  id: 'project-runtime', name: '重复模拟闭环', companyName: '星河科技', targetRole: '产品经理', round: '专业面',
  binding: { primaryResumeId: 'cv', supplementaryResumeIds: [], jobDescriptionId: 'jd', status: 'ready' },
  workMaterialIds: [], status: 'ready', issues: [], currentSnapshotId: 'snapshot-runtime', snapshots: [],
  links: { capabilityCardIds: ['card-one'], jobMatrixIds: [], preparationTaskIds: [], practiceSessionIds: [], simulationPlanIds: ['plan-runtime'], simulationSessionIds: [], formalSessionIds: [] },
  createdAt: RUNTIME_NOW, updatedAt: RUNTIME_NOW
}
const card: CapabilityCard = {
  id: 'card-one', projectId: project.id, projectSnapshotId: project.currentSnapshotId, name: '项目推进', status: 'confirmed',
  confirmedRoles: [], pendingRoles: [], confirmedActions: [], confirmedResults: [], confirmedMetrics: [], toolsAndMethods: [], unknowns: [],
  capabilityDirections: ['项目推进'], questionTypes: [], sourceAnchors: [], completeness: 40, extractionSource: 'local-rules', extractionWarnings: [],
  createdAt: RUNTIME_NOW, updatedAt: RUNTIME_NOW
}

function completeOneQuestionSession(startAt: number): SimulationSession {
  const plan = runtimePlan(0)
  plan.questions = [plan.questions[0]]
  plan.preview.mainQuestionRange = { min: 1, max: 1 }
  plan.preview.followUpRange = { min: 0, max: 0 }
  let session = startSimulationSession(prepareSimulationSession(createSimulationSession(plan, {}, startAt), startAt + 1), startAt + 2)
  session = beginSimulationAnswer(session, startAt + 3)
  session = submitSimulationAnswer(session, {
    actualAnswer: '我参与项目推进，具体步骤还没有讲清楚，最终提升 20%。',
    inputMode: 'voice', voiceRecorded: true, durationMs: 15_000
  }, startAt + 18_000)
  const candidate = coverageCandidate(session, { 'role-clarity': 'partial', 'action-specificity': 'missing', 'result-evidence': 'partial' }, undefined, startAt + 19_000)
  candidate.newFacts = [{ statement: '最终提升 20%', evidenceQuote: '最终提升 20%' }]
  session = applySimulationEvaluation(session, candidate, startAt + 20_000)
  expect(session.state).toBe('COMPLETED')
  return session
}

describe('simulation review to preparation task loop', () => {
  it('appends repeated occurrences instead of creating duplicate unfinished tasks', () => {
    const originalCard = JSON.stringify(card)
    const firstSource = completeOneQuestionSession(RUNTIME_NOW)
    const first = buildStructuredSimulationReview({ session: firstSource, project, cards: [card], existingTasks: [], now: firstSource.endedAt })
    const secondSource = completeOneQuestionSession(RUNTIME_NOW + 100_000)
    const second = buildStructuredSimulationReview({ session: secondSource, project, cards: [card], existingTasks: first.tasks, now: secondSource.endedAt })

    expect(second.tasks).toHaveLength(first.tasks.length)
    expect(second.tasks.every((task) => task.occurrences.length === 2)).toBe(true)
    expect(second.tasks.every((task) => new Set(task.occurrences.map((item) => item.sourceId)).size === 2)).toBe(true)
    expect(second.review.questions[0].preparationTaskIds.sort()).toEqual(first.review.questions[0].preparationTaskIds.sort())
    expect(secondSource.pendingFacts[0].status).toBe('pending-confirmation')
    expect(JSON.stringify(card)).toBe(originalCard)

    const comparison = compareSimulationPractices(first.session, second.session, second.tasks)
    expect(comparison.previous.answeredQuestionCount).toBe(1)
    expect(comparison.current.answeredQuestionCount).toBe(1)
    expect(comparison.previous.unfinishedTaskIds.length).toBe(first.tasks.length)
    expect(comparison.current.unfinishedTaskIds.length).toBe(second.tasks.length)
  })
})
