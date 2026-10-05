import { describe, expect, it } from 'vitest'
import {
  cancelPracticeSession,
  completePracticeSession,
  createPracticePlan,
  createPracticeSession,
  recordPracticeResponse,
  startPracticeSession
} from '../src/shared/practice'
import type { InterviewProject, PracticeSession } from '../src/shared/types'

const NOW = 1_900_000_000_000
const project: InterviewProject = {
  id: 'direction-history-project', name: '同方向历史隔离', companyName: '合成验收公司', targetRole: '产品经理', round: '专业面',
  binding: { primaryResumeId: 'cv', supplementaryResumeIds: [], jobDescriptionId: 'jd', status: 'ready' },
  workMaterialIds: [], status: 'ready', issues: [], currentSnapshotId: 'direction-history-snapshot', snapshots: [],
  links: { capabilityCardIds: [], jobMatrixIds: [], preparationTaskIds: [], practiceSessionIds: [], simulationPlanIds: [], simulationSessionIds: [], formalSessionIds: [] },
  createdAt: NOW, updatedAt: NOW
}

function repeatPlan(direction: string, previousSessions: PracticeSession[], enabled = true) {
  return createPracticePlan({
    project, primaryDirection: direction, cards: [], capabilities: [], questionCount: 3,
    answerLength: 'standard', usePreviousWeakQuestions: enabled, previousSessions
  }, NOW + 100_000)
}

// Fixtures pass through the actual plan, response and completion rules. They do
// not stand in for the eventual real-model/desktop acceptance.
function completedPractice(direction: string, startAt: number, targetProject = project): PracticeSession {
  const plan = createPracticePlan({
    project: targetProject, primaryDirection: direction, cards: [], capabilities: [], questionCount: 3,
    answerLength: 'standard', usePreviousWeakQuestions: false, previousSessions: []
  }, startAt)
  let session = startPracticeSession(createPracticeSession(plan, startAt + 1), startAt + 2)
  for (let index = 0; index < 3; index += 1) {
    session = recordPracticeResponse(session, { actualAnswer: `第${index + 1}题：暂时没有更多信息。`, inputMode: 'manual' }, startAt + 10 + index)
  }
  return completePracticeSession({ session, project: targetProject, existingTasks: [] }, startAt + 30).session
}

describe('P6-016 same-direction practice history', () => {
  it('selects the previous same-direction record instead of a newer different direction', () => {
    const matching = completedPractice('项目推进', NOW)
    const unrelated = completedPractice('沟通协作', NOW + 1_000)
    const plan = repeatPlan('项目推进', [matching, unrelated])
    expect(plan.previousWeakDimensions.length).toBeGreaterThan(0)
    expect(new Set(plan.previousWeakDimensions.map((item) => item.sourceSessionId))).toEqual(new Set([matching.id]))
    expect(plan.questions.flatMap((question) => question.sources).filter((source) => source.type === 'historical-gap').every((source) => source.sourceId === matching.id)).toBe(true)
  })

  it('does not invent history for a direction the user has never practised', () => {
    const plan = repeatPlan('项目推进', [completedPractice('沟通协作', NOW)])
    expect(plan.previousWeakDimensions).toEqual([])
    expect(plan.questions.flatMap((question) => question.sources).some((source) => source.type === 'historical-gap')).toBe(false)
  })

  it('orders actual practice completion rather than a later coach edit of an older record', () => {
    const older = completedPractice('项目推进', NOW)
    const newer = completedPractice('项目推进', NOW + 1_000)
    const laterEditedOlder = { ...older, updatedAt: NOW + 50_000 }
    const plan = repeatPlan('项目推进', [newer, laterEditedOlder])
    expect(new Set(plan.previousWeakDimensions.map((item) => item.sourceSessionId))).toEqual(new Set([newer.id]))
  })

  it('uses a trimmed direction without falling through to another direction', () => {
    const matching = completedPractice('项目推进', NOW)
    const unrelated = completedPractice('沟通协作', NOW + 1_000)
    const plan = repeatPlan('  项目推进  ', [matching, unrelated])
    expect(plan.primaryDirection).toBe('项目推进')
    expect(new Set(plan.previousWeakDimensions.map((item) => item.sourceSessionId))).toEqual(new Set([matching.id]))
  })

  it('never uses another project even when its direction matches', () => {
    const own = completedPractice('项目推进', NOW)
    const foreign = completedPractice('项目推进', NOW + 1_000, { ...project, id: 'other-project' })
    const plan = repeatPlan('项目推进', [foreign, own])
    expect(new Set(plan.previousWeakDimensions.map((item) => item.sourceSessionId))).toEqual(new Set([own.id]))
  })

  it('does not turn a planned record with stray reviews into completed practice history', () => {
    const completed = completedPractice('项目推进', NOW)
    const invalidPlanned = { ...completedPractice('项目推进', NOW + 1_000), status: 'planned' as const }
    const plan = repeatPlan('项目推进', [completed, invalidPlanned])
    expect(new Set(plan.previousWeakDimensions.map((item) => item.sourceSessionId))).toEqual(new Set([completed.id]))
  })

  it('respects the user disabling historical questions', () => {
    const plan = repeatPlan('项目推进', [completedPractice('项目推进', NOW)], false)
    expect(plan.questions.flatMap((question) => question.sources).some((source) => source.type === 'historical-gap')).toBe(false)
  })

  it('retains the answered part of a cancelled same-direction practice', () => {
    const plan = repeatPlan('项目推进', [])
    let session = startPracticeSession(createPracticeSession(plan, NOW + 200_000), NOW + 200_001)
    session = recordPracticeResponse(session, { actualAnswer: '暂时没有更多信息。', inputMode: 'manual' }, NOW + 200_002)
    session = cancelPracticeSession(session, NOW + 200_003)
    const next = createPracticePlan({
      project, primaryDirection: '项目推进', cards: [], capabilities: [], questionCount: 3,
      answerLength: 'standard', usePreviousWeakQuestions: true, previousSessions: [session]
    }, NOW + 300_000)
    expect(next.previousWeakDimensions.length).toBeGreaterThan(0)
    expect(next.previousWeakDimensions.every((item) => item.sourceQuestionId === session.responses[0].questionId)).toBe(true)
  })

  it('does not use a review without an actual response', () => {
    const real = completedPractice('项目推进', NOW)
    const noResponse = { ...completedPractice('项目推进', NOW + 1_000), responses: [] }
    const plan = repeatPlan('项目推进', [real, noResponse])
    expect(new Set(plan.previousWeakDimensions.map((item) => item.sourceSessionId))).toEqual(new Set([real.id]))
  })

  it('does not use a review whose question is absent from the original plan', () => {
    const real = completedPractice('项目推进', NOW)
    const unrelated = completedPractice('项目推进', NOW + 1_000)
    const invalid = { ...unrelated, reviews: unrelated.reviews.map((review) => ({ ...review, questionId: 'not-in-plan' })) }
    const plan = repeatPlan('项目推进', [real, invalid])
    expect(new Set(plan.previousWeakDimensions.map((item) => item.sourceSessionId))).toEqual(new Set([real.id]))
  })

  it('does not use an altered review answer as evidence of the original response', () => {
    const real = completedPractice('项目推进', NOW)
    const unrelated = completedPractice('项目推进', NOW + 1_000)
    const invalid = { ...unrelated, reviews: unrelated.reviews.map((review) => ({ ...review, actualAnswer: '未在本次回答中出现的文字' })) }
    const plan = repeatPlan('项目推进', [real, invalid])
    expect(new Set(plan.previousWeakDimensions.map((item) => item.sourceSessionId))).toEqual(new Set([real.id]))
  })

  it('orders legacy endedAt-free records by actual response completion, not later edits', () => {
    const older = { ...completedPractice('项目推进', NOW), endedAt: undefined, updatedAt: NOW + 90_000 }
    const newer = { ...completedPractice('项目推进', NOW + 1_000), endedAt: undefined }
    const plan = repeatPlan('项目推进', [newer, older])
    expect(new Set(plan.previousWeakDimensions.map((item) => item.sourceSessionId))).toEqual(new Set([newer.id]))
  })
})
