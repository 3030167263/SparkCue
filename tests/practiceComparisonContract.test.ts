import { describe, expect, it } from 'vitest'
import {
  applySimulationEvaluation,
  beginSimulationAnswer,
  createSimulationSession,
  prepareSimulationSession,
  startSimulationSession,
  stopSimulationAnswerTiming,
  submitSimulationAnswer
} from '../src/shared/simulationRuntime'
import { buildStructuredSimulationReview, compareSimulationPractices, selectPreviousSimulationComparison } from '../src/shared/simulationReview'
import { createReviewPreparationTask } from '../src/shared/preparationTasks'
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
  session = stopSimulationAnswerTiming(session, startAt + 15_003)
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

  it('normalizes surrounding spaces without guessing unrelated direction synonyms', () => {
    const previous = completed(' 项目推进 ', RUNTIME_NOW)
    const current = completed('项目推进', RUNTIME_NOW + 100_000)
    expect(compareSimulationPractices(previous, current, []).directionComparisons[0].directionName).toBe('项目推进')
    expect(() => compareSimulationPractices(previous, completed('项目管理', RUNTIME_NOW + 200_000), [])).toThrow(/共同主方向/u)
  })

  it('does not replace missing timing with total elapsed time or invent a zero', () => {
    const previous = completed('项目推进', RUNTIME_NOW)
    const current = completed('项目推进', RUNTIME_NOW + 100_000)
    delete (previous.questionRuns[0].answerTurns[0] as Partial<typeof previous.questionRuns[0]['answerTurns'][number]>).durationMs
    delete (previous.review!.questions[0].answerTurns[0] as Partial<typeof previous.questionRuns[0]['answerTurns'][number]>).durationMs
    expect(compareSimulationPractices(previous, current, []).directionComparisons[0].previousAnswerDurationMs).toBeUndefined()
    expect(compareSimulationPractices(previous, current, []).directionComparisons[0].currentAnswerDurationMs).toBe(15_000)
  })

  it('cannot turn an edited sufficient label without a matching evaluation into coverage', () => {
    const previous = completed('项目推进', RUNTIME_NOW)
    const current = completed('项目推进', RUNTIME_NOW + 100_000)
    current.review!.questions[0].dimensions[0].coverage = 'sufficient'
    const dimension = compareSimulationPractices(previous, current, []).directionComparisons[0].dimensions[0]
    expect(dimension.currentCoverage).toBe('unverifiable')
    expect(dimension.currentAnswers[0].evidenceQuote).toBe('')
  })

  it('does not mark an unasked dimension as missing or sufficient', () => {
    const previous = completed('项目推进', RUNTIME_NOW)
    const current = completed('项目推进', RUNTIME_NOW + 100_000, 'sufficient')
    current.planSnapshot.questions[0].evaluationDimensions = current.planSnapshot.questions[0].evaluationDimensions.filter((item) => item.id !== 'role-clarity')
    const dimension = compareSimulationPractices(previous, current, []).directionComparisons[0].dimensions[0]
    expect(dimension.currentCoverage).toBe('unassessed')
    expect(dimension.currentQuestionIds).toEqual([])
  })

  it('does not count suggested follow-ups or trust a stale follow-up counter', () => {
    const previous = completed('项目推进', RUNTIME_NOW)
    const current = completed('项目推进', RUNTIME_NOW + 100_000)
    current.review!.questions[0].followUpCount = 9
    current.questionRuns[0].followUpCount = 9
    expect(current.questionRuns[0].evaluations[0].followUpSuggestion).toBeTruthy()
    expect(compareSimulationPractices(previous, current, []).directionComparisons[0].currentFollowUpCount).toBe(0)
  })

  it('counts an actually asked follow-up even if it has no submitted answer', () => {
    const previous = completed('项目推进', RUNTIME_NOW)
    const current = completed('项目推进', RUNTIME_NOW + 100_000)
    current.questionRuns[0].followUpDecisions.push({
      id: 'actual-ask', questionId: current.questionRuns[0].questionId, round: 1, decision: 'ask',
      prompt: '请补充具体职责。', reason: '角色不明确', trigger: 'role-unclear', targetDimensionId: 'role-clarity', candidateId: 'actual-ask-candidate', createdAt: RUNTIME_NOW + 110_000
    })
    expect(compareSimulationPractices(previous, current, []).directionComparisons[0].currentFollowUpCount).toBe(1)
  })

  it('rejects duplicate questions, modified transcripts and unrecorded voice-only records', () => {
    const previous = completed('项目推进', RUNTIME_NOW)
    const current = completed('项目推进', RUNTIME_NOW + 100_000)
    const duplicate = structuredClone(current)
    duplicate.review!.questions.push(duplicate.review!.questions[0])
    expect(() => compareSimulationPractices(previous, duplicate, [])).toThrow(/来源/u)
    const edited = structuredClone(current)
    edited.review!.questions[0].actualAnswerTranscript += '未提交的补写内容'
    expect(() => compareSimulationPractices(previous, edited, [])).toThrow(/原始记录/u)
    const unrecorded = structuredClone(current)
    unrecorded.questionRuns[0].answerTurns[0].inputMode = 'voice'
    unrecorded.review!.questions[0].answerTurns[0].inputMode = 'voice'
    expect(() => compareSimulationPractices(previous, unrecorded, [])).toThrow(/实际录入/u)
  })

  it('selects the most recent valid same-direction record and leaves input order unchanged', () => {
    const previous = completed('项目推进', RUNTIME_NOW)
    const unrelated = completed('沟通协作', RUNTIME_NOW + 100_000)
    const corrupt = completed('项目推进', RUNTIME_NOW + 200_000)
    corrupt.review!.questions[0].mainQuestion = '没有计划来源的题目'
    const current = completed('项目推进', RUNTIME_NOW + 300_000)
    const candidates = [previous, current, unrelated, corrupt]
    const before = JSON.stringify(candidates)
    expect(selectPreviousSimulationComparison(current, candidates, [])?.previous.sessionId).toBe(previous.id)
    expect(JSON.stringify(candidates)).toBe(before)
    expect(selectPreviousSimulationComparison(previous, candidates, [])).toBeUndefined()
  })

  it('rejects duplicated runs, foreign snapshots and answers submitted after the declared end', () => {
    const previous = completed('项目推进', RUNTIME_NOW)
    const current = completed('项目推进', RUNTIME_NOW + 100_000)
    const duplicate = structuredClone(current)
    duplicate.questionRuns.push(duplicate.questionRuns[0])
    expect(() => compareSimulationPractices(previous, duplicate, [])).toThrow(/来源/u)
    const foreign = structuredClone(current)
    foreign.review!.projectSnapshotId = 'foreign-snapshot'
    expect(() => compareSimulationPractices(previous, foreign, [])).toThrow(/来源/u)
    const late = structuredClone(current)
    late.questionRuns[0].answerTurns[0].completedAt = current.endedAt! + 1
    late.review!.questions[0].answerTurns[0].completedAt = current.endedAt! + 1
    expect(() => compareSimulationPractices(previous, late, [])).toThrow(/结束时间/u)
  })

  it('accepts equivalent persisted turn fields regardless of JSON object key order', () => {
    const previous = completed('项目推进', RUNTIME_NOW)
    const current = completed('项目推进', RUNTIME_NOW + 100_000, 'sufficient')
    current.review!.questions[0].answerTurns = current.review!.questions[0].answerTurns.map((turn) => Object.fromEntries(Object.entries(turn).reverse()) as typeof turn)
    expect(compareSimulationPractices(previous, current, []).directionComparisons[0].dimensions[0].currentCoverage).toBe('sufficient')
  })

  it('still rejects changed persisted fields or reordered turns', () => {
    const previous = completed('项目推进', RUNTIME_NOW)
    const current = completed('项目推进', RUNTIME_NOW + 100_000)
    const edited = structuredClone(current)
    edited.review!.questions[0].answerTurns = structuredClone(edited.review!.questions[0].answerTurns)
    edited.review!.questions[0].answerTurns[0].durationMs += 1
    expect(() => compareSimulationPractices(previous, edited, [])).toThrow(/原始记录/u)
    const reordered = structuredClone(current)
    const extra = { ...reordered.questionRuns[0].answerTurns[0], id: 'follow-up-turn', kind: 'follow-up' as const, prompt: '请补充本人职责。', actualAnswer: '我负责验收。' }
    reordered.questionRuns[0].answerTurns.push(extra)
    reordered.review!.questions[0].answerTurns = [...reordered.questionRuns[0].answerTurns].reverse()
    reordered.review!.questions[0].actualAnswerTranscript = reordered.questionRuns[0].answerTurns.map((turn) => turn.actualAnswer).join('\n')
    expect(() => compareSimulationPractices(previous, reordered, [])).toThrow(/原始记录/u)
  })

  it('lists exact currently open linked tasks and never imports another project or pretends to know deleted tasks', () => {
    const previous = completed('项目推进', RUNTIME_NOW)
    const current = completed('项目推进', RUNTIME_NOW + 100_000)
    const task = createReviewPreparationTask({
      project, originType: 'simulation-review', sourceId: previous.id, sourceLabel: '原题复盘',
      questionId: previous.review!.questions[0].questionId, question: previous.review!.questions[0].mainQuestion,
      reason: '需要补充本人职责范围', type: 'fact-completion', primaryDimensionUncovered: true, gapKey: 'comparison-test'
    }, RUNTIME_NOW)
    previous.review!.questions[0].preparationTaskIds = [task.id, 'deleted-task', 'foreign-task']
    current.review!.questions[0].preparationTaskIds = [task.id]
    const foreign = { ...task, id: 'foreign-task', projectId: 'another-project' }
    const result = compareSimulationPractices(previous, current, [task, foreign])
    expect(result.openTasks).toEqual([expect.objectContaining({ id: task.id, reason: task.reason, questionIds: [previous.review!.questions[0].questionId] })])
    expect(result.unavailableTaskIds).toEqual(['deleted-task', 'foreign-task'])
    expect(compareSimulationPractices(previous, current, [{ ...task, status: 'completed' }]).openTasks).toEqual([])
  })
})
