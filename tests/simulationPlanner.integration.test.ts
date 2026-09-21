import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { confirmSimulationPlan, createSimulationPlan, createUserSimulationDirection } from '../src/shared/simulationPlanner'
import type { InterviewProject, SimulationPlanSettings } from '../src/shared/types'

const NOW = 1_800_000_000_000
const project: InterviewProject = {
  id: 'project-simulation-int', name: '结构化模拟集成', companyName: '星河', targetRole: '产品经理', round: '专业面',
  binding: { primaryResumeId: 'cv', supplementaryResumeIds: [], jobDescriptionId: 'jd', status: 'ready' },
  workMaterialIds: [], status: 'ready', issues: [], currentSnapshotId: 'snapshot-simulation-int', snapshots: [],
  links: { capabilityCardIds: [], jobMatrixIds: [], preparationTaskIds: [], practiceSessionIds: [], simulationPlanIds: [], simulationSessionIds: [], formalSessionIds: [] },
  createdAt: NOW, updatedAt: NOW
}

describe('structured simulation persistence payload', () => {
  it('persists only a confirmed project-scoped plan and keeps formal sessions separate', () => {
    const direction = createUserSimulationDirection('岗位匹配', 'high')
    const settings: SimulationPlanSettings = {
      projectId: project.id, round: 'hr', durationMinutes: 20, durationPreset: 20, difficulty: 'standard', directions: [direction],
      advanced: { prioritizeCapabilityGaps: true, includeResumeRiskQuestions: false, repeatHistoricalWeaknesses: false, enablePressureFollowUps: false, maxQuestionMinutes: 5, evaluateExpression: true, verifyCapabilityCardConsistency: true }
    }
    const plan = confirmSimulationPlan(createSimulationPlan({ project, capabilities: [], cards: [], previousSessions: [], settings }, NOW), NOW + 1)
    const state = createDefaultState()
    state.projects = [{ ...project, links: { ...project.links, simulationPlanIds: [plan.id] } }]
    state.simulationPlans = [plan]
    expect(state.simulationPlans[0].confirmedAt).toBe(NOW + 1)
    expect(state.simulationPlans[0].questions.length).toBeGreaterThan(0)
    expect(state.sessions).toHaveLength(0)
    expect(state.projects[0].links.simulationSessionIds).toHaveLength(0)
  })
})
