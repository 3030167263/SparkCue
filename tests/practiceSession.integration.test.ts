import { describe, expect, it } from 'vitest'
import { completePracticeSession, createPracticePlan, createPracticeSession, recordPracticeResponse, startPracticeSession } from '../src/shared/practice'
import type { CapabilityCard, InterviewProject, JobCapability } from '../src/shared/types'

const NOW = 1_800_000_000_000
const project: InterviewProject = {
  id: 'project-int', name: '集成练习', companyName: '星河', targetRole: '产品经理', round: '一面',
  binding: { primaryResumeId: 'cv', supplementaryResumeIds: [], jobDescriptionId: 'jd', status: 'ready' },
  workMaterialIds: [], status: 'ready', issues: [], currentSnapshotId: 'snapshot-int', snapshots: [],
  links: { capabilityCardIds: ['card-int'], jobMatrixIds: ['job-int'], preparationTaskIds: [], practiceSessionIds: [], simulationPlanIds: [], simulationSessionIds: [], formalSessionIds: [] },
  createdAt: NOW, updatedAt: NOW
}
const card = { id: 'card-int', projectId: project.id, projectSnapshotId: project.currentSnapshotId, name: '需求推进', status: 'confirmed', confirmedRoles: [], pendingRoles: [], confirmedActions: [], confirmedResults: [], confirmedMetrics: [], toolsAndMethods: [], unknowns: [], capabilityDirections: ['跨团队推进'], questionTypes: [], sourceAnchors: [], completeness: 60, extractionSource: 'local-rules', extractionWarnings: [], createdAt: NOW, updatedAt: NOW } satisfies CapabilityCard
const capability = { id: 'job-int', projectId: project.id, projectSnapshotId: project.currentSnapshotId, name: '跨团队推进', sourceLevel: 'jd-explicit', sourceLabel: 'JD 明确要求', importance: 'high', links: [{ cardId: card.id, reason: '相关', factIds: [] }], evidenceStrength: 'weak', missingFields: ['可验证结果'], questionDirections: ['沟通协作'], createdAt: NOW, updatedAt: NOW } satisfies JobCapability

describe('directed practice integrated persistence payload', () => {
  it('keeps practice separate from formal sessions and returns an atomic task set', () => {
    const plan = createPracticePlan({ project, primaryDirection: capability.name, primaryJobCapabilityId: capability.id, cards: [card], capabilities: [capability], confirmedCardIds: [card.id], questionCount: 3, answerLength: 'brief', usePreviousWeakQuestions: false, previousSessions: [] }, NOW)
    let session = startPracticeSession(createPracticeSession(plan, NOW + 1), NOW + 2)
    for (let index = 0; index < 3; index += 1) session = recordPracticeResponse(session, { actualAnswer: `第 ${index + 1} 题真实回答`, inputMode: 'manual' }, NOW + 10 + index)
    const completed = completePracticeSession({ session, project, existingTasks: [] }, NOW + 20)
    expect(completed.session.projectId).toBe(project.id)
    expect(completed.session.plan.questions).toHaveLength(3)
    expect(completed.session.responses).toHaveLength(3)
    expect(completed.session.reviews).toHaveLength(3)
    expect(completed.tasks.every((task) => task.projectId === project.id && task.origin.sourceLabel === '定向练习复盘')).toBe(true)
  })
})
