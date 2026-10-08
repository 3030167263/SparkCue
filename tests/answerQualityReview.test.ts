import { describe, expect, it } from 'vitest'
import { answerAssessmentSummary, assessAnswerDimension, createAnswerDimensionRubric } from '../src/shared/answerEvaluation'
import { answerEvaluationContextKey, practiceAnswerEvidence, validatePracticeAnswerEvaluation } from '../src/shared/answerEvaluationContext'
import { applyPracticeQualityReview, appendAnswerQualityTasks, currentAnswerAssessments } from '../src/shared/answerEvaluationReview'
import { completePracticeSession, createPracticePlan, createPracticeSession, recordPracticeResponse, startPracticeSession } from '../src/shared/practice'
import { compareDirectedPractices } from '../src/shared/practiceComparison'
import { completePreparationTask, createPreparationArtifact, createReviewPreparationTask, findReviewPreparationTask, generatePreparationTasks, upsertReviewPreparationTask, validatePreparationTask } from '../src/shared/preparationTasks'
import { buildStructuredSimulationReview, compareSimulationPractices, validateStructuredSimulationReview } from '../src/shared/simulationReview'
import { applySimulationEvaluation, beginSimulationAnswer, createSimulationSession, prepareSimulationSession, startSimulationSession, submitSimulationAnswer } from '../src/shared/simulationRuntime'
import type { AnswerCriterionStatus, AnswerDimensionRubric, InterviewProject, PracticeAiCoachResult, PracticeSession, SimulationSession } from '../src/shared/types'
import { coverageCandidate, runtimePlan, RUNTIME_NOW as NOW } from './fixtures/simulationRuntime'

const project: InterviewProject = {
  id: 'project-runtime', name: '质量闭环测试', companyName: '合成公司', targetRole: '产品经理', round: '专业面',
  binding: { primaryResumeId: 'cv', supplementaryResumeIds: [], jobDescriptionId: 'jd', status: 'ready' }, workMaterialIds: [],
  status: 'ready', issues: [], currentSnapshotId: 'snapshot-runtime', snapshots: [],
  links: { capabilityCardIds: [], jobMatrixIds: [], preparationTaskIds: [], practiceSessionIds: [], simulationPlanIds: [], simulationSessionIds: [], formalSessionIds: [] },
  createdAt: NOW, updatedAt: NOW
}
function observations(rubric: AnswerDimensionRubric, turnId: string, quote: string, status: AnswerCriterionStatus) {
  return rubric.criteria.map((criterion) => ({ criterionId: criterion.id, status: criterion.tier === 'advanced' && status === 'fulfilled' ? 'partial' as const : status,
    evidence: status === 'not-observed' ? [] : [{ answerTurnId: turnId, quote }], reason: status === 'requires-review' ? '追答修正了前文，需要澄清本人归因。' : '已按本题锁定标准观察具体说明。', improvement: '说明本人的职责边界及验证方法。' }))
}
function directed(start = NOW): PracticeSession {
  const plan = createPracticePlan({ project, primaryDirection: '跨团队推进', cards: [], capabilities: [], confirmedCardIds: [],
    questionCount: 3, answerLength: 'standard', usePreviousWeakQuestions: false, previousSessions: [] }, start)
  for (const question of plan.questions) question.followUp = '具体哪些工作是你本人完成的？'
  let session = startPracticeSession(createPracticeSession(plan, start + 1), start + 2)
  for (let index = 0; index < 3; index++) session = recordPracticeResponse(session, { actualAnswer: '我负责方案拆解与需求确认。',
    followUpAnswer: '我亲自核对验收条件，并由研发验证功能。', inputMode: 'manual' }, start + 1_000 * (index + 1))
  return completePracticeSession({ session, project, existingTasks: [] }, start + 4_000).session
}
function coach(session: PracticeSession, status: AnswerCriterionStatus = 'fulfilled'): PracticeAiCoachResult {
  const question = session.plan.questions[0], turns = practiceAnswerEvidence(question, session.responses[0]), rubrics = question.evaluationRubrics!
  return { providerId: 'synthetic', model: 'test-only', strengths: [], improvements: [], sourceCardIds: [], createdAt: NOW + 5_000,
    answerContextKey: answerEvaluationContextKey(question.text, turns, rubrics), qualityAssessments: rubrics.map((rubric) =>
      assessAnswerDimension({ questionId: question.id, rubric, turns, candidates: observations(rubric, turns[1].id, turns[1].actualAnswer, status), source: 'model', now: NOW + 5_000 })) }
}
function gradedSimulation(start = NOW, status: AnswerCriterionStatus = 'fulfilled'): SimulationSession {
  const plan = runtimePlan(1)
  plan.questions = [plan.questions[0]]
  plan.preview.mainQuestionRange = { min: 1, max: 1 }
  plan.preview.followUpRange = { min: 0, max: 1 }
  plan.questions[0].evaluationDimensions = plan.questions[0].evaluationDimensions.map((item) => ({ ...item, evaluationRubric: createAnswerDimensionRubric({ dimensionId: item.id, label: item.label }) }))
  let session = startSimulationSession(prepareSimulationSession(createSimulationSession(plan, {}, start), start + 1), start + 2)
  session = submitSimulationAnswer(beginSimulationAnswer(session, start + 3), { actualAnswer: '我负责项目方案与功能验收。', inputMode: 'manual', voiceRecorded: false, durationMs: 1000 }, start + 1_003)
  for (let round = 0; round < 2; round++) {
    const question = session.planSnapshot.questions[0], turns = session.questionRuns[0].answerTurns, last = turns.at(-1)!
    const candidate = coverageCandidate(session, { 'role-clarity': 'sufficient', 'action-specificity': 'sufficient', 'result-evidence': 'sufficient' }, undefined, start + 2_000 + round * 3_000)
    candidate.source = 'model'
    const rubrics = question.evaluationDimensions.map((item) => item.evaluationRubric!)
    candidate.qualityObservations = rubrics.map((rubric) => ({ dimensionId: rubric.dimensionId, criteria: observations(rubric, last.id, last.actualAnswer, round ? status : 'partial') }))
    candidate.answerContextKey = answerEvaluationContextKey(question.question, turns, rubrics)
    session = applySimulationEvaluation(session, candidate, start + 2_001 + round * 3_000)
    if (!round) {
      expect(session.state).toBe('FOLLOW_UP')
      session = submitSimulationAnswer(beginSimulationAnswer(session, start + 2_002), { actualAnswer: '更正一下，最终验收由团队负责，我亲自核对了需求条件。', inputMode: 'manual', voiceRecorded: false, durationMs: 1000 }, start + 3_002)
    }
  }
  expect(session.state).toBe('COMPLETED')
  return session
}

describe('cumulative quality review and actionable task loop', () => {
  it('derives directed summaries from all actual main/follow-up answers and links the exact observation', () => {
    const session = directed(), original = JSON.stringify(session), result = coach(session)
    const applied = applyPracticeQualityReview({ session, project: { ...project, currentSnapshotId: 'changed-after-interview' },
      questionId: session.plan.questions[0].id, result, existingTasks: [], now: NOW + 6_000 })
    const review = applied.session.reviews[0]
    expect(review.qualityApplied).toBe(true)
    expect(review.coveredDimensions).toEqual(answerAssessmentSummary(result.qualityAssessments!).coveredDimensions)
    expect(review.aiCoach?.qualityAssessments?.every((item) => item.answerTurnIds.length === 2)).toBe(true)
    expect(review.preparationTaskIds).toHaveLength(result.qualityAssessments!.length)
    expect(applied.tasks.every((task) => task.projectSnapshotId === session.projectSnapshotId && task.historicalQuestionId === review.questionId
      && task.answerCriterion?.criterionId.endsWith(':advanced') && task.reason.includes(session.responses[0].followUpAnswer!) && task.completionCriteria.includes('本人'))).toBe(true)
    expect(validatePracticeAnswerEvaluation(applied.session)).toEqual([])
    expect(JSON.stringify(session)).toBe(original)
    expect(review.actualAnswer).toBe(session.responses[0].actualAnswer)
  })
  it('rejects outdated, forged or main-only quality results without changing the original', () => {
    const session = directed(), result = coach(session), original = JSON.stringify(session)
    expect(() => applyPracticeQualityReview({ session, project, questionId: session.plan.questions[0].id, result: { ...result, answerContextKey: 'outdated' }, existingTasks: [] })).toThrow(/过期/u)
    const forged = structuredClone(result)
    forged.qualityAssessments![0].level = 'strong'
    expect(() => applyPracticeQualityReview({ session, project, questionId: session.plan.questions[0].id, result: forged, existingTasks: [] })).toThrow(/等级/u)
    const question = session.plan.questions[0], main = practiceAnswerEvidence(question, session.responses[0]).slice(0, 1)
    const partial = structuredClone(result)
    partial.qualityAssessments = question.evaluationRubrics!.map((rubric) => assessAnswerDimension({ questionId: question.id, rubric, turns: main,
      candidates: observations(rubric, main[0].id, main[0].actualAnswer, 'fulfilled'), source: 'model', now: NOW + 5_000 }))
    expect(() => applyPracticeQualityReview({ session, project, questionId: question.id, result: partial, existingTasks: [] })).toThrow(/全部/u)
    expect(JSON.stringify(session)).toBe(original)
  })
  it('validates quality-derived summaries on save and supports semantic comparisons instead of keyword coverage', () => {
    const before = directed(), after = directed(NOW + 60_000)
    const a = applyPracticeQualityReview({ session: before, project, questionId: before.plan.questions[0].id, result: coach(before, 'partial'), existingTasks: [] })
    const b = applyPracticeQualityReview({ session: after, project, questionId: after.plan.questions[0].id, result: coach(after), existingTasks: a.tasks })
    const comparison = compareDirectedPractices(a.session, b.session, b.tasks)
    expect(comparison.directionComparisons[0].dimensions[0].previousCoverage).toBe('partial')
    expect(comparison.directionComparisons[0].dimensions[0].currentAnswers[0]).toMatchObject({ coverage: 'sufficient', evidenceQuote: after.responses[0].followUpAnswer })
    const forged = structuredClone(b.session)
    forged.reviews[0].coveredDimensions = []
    expect(validatePracticeAnswerEvaluation(forged).join()).toContain('摘要')
    expect(() => compareDirectedPractices(a.session, forged, [])).toThrow(/可核验/u)
  })
  it('allows legacy advice without inventing new standards or changing old local task conclusions', () => {
    const session = directed(), question = session.plan.questions[0]
    delete question.evaluationRubrics
    const turns = practiceAnswerEvidence(question, session.responses[0])
    const applied = applyPracticeQualityReview({ session, project, questionId: question.id, result: { providerId: 'synthetic', model: 'test-only',
      strengths: [], improvements: [], sourceCardIds: [], createdAt: NOW, answerContextKey: answerEvaluationContextKey(question.text, turns, []) }, existingTasks: [] })
    expect(applied.session.reviews[0].qualityApplied).toBeUndefined()
    expect(applied.session.reviews[0].coveredDimensions).toEqual(session.reviews[0].coveredDimensions)
    expect(applied.tasks).toEqual([])
  })
  it('does not grade an unevaluated follow-up with an earlier main-answer result', () => {
    const session = directed(), q = session.plan.questions[0], turns = practiceAnswerEvidence(q, session.responses[0]), rubric = q.evaluationRubrics![0]
    const mainOnly = assessAnswerDimension({ questionId: q.id, rubric, turns: turns.slice(0, 1), candidates: observations(rubric, turns[0].id, turns[0].actualAnswer, 'fulfilled'), source: 'model', now: NOW })
    const current = currentAnswerAssessments({ questionId: q.id, rubrics: [rubric], turns, assessments: [mainOnly], now: NOW + 1 })
    expect(current[0]).toMatchObject({ source: 'local-unassessed', level: 'insufficient', answerTurnIds: turns.map((turn) => turn.id) })
    expect(appendAnswerQualityTasks({ project, projectSnapshotId: session.projectSnapshotId, sessionId: session.id, sourceLabel: '未评价回答', questionId: q.id, question: q.text,
      assessments: current, existingTasks: [], answerLength: 'standard', now: NOW }).tasks).toEqual([])
  })
  it('uses latest disputed cumulative evidence rather than historical best coverage or expression-length heuristics', () => {
    const session = gradedSimulation(NOW, 'requires-review')
    session.questionRuns[0].elapsedMs = 180_000
    const result = buildStructuredSimulationReview({ session, project, cards: [], existingTasks: [], now: session.endedAt })
    const question = result.review.questions[0]
    expect(question.qualityAssessments?.every((item) => item.level === 'insufficient')).toBe(true)
    expect(question.dimensions.every((item) => item.coverage === 'missing' && item.answerTurnId === session.questionRuns[0].answerTurns[1].id)).toBe(true)
    expect(question.dimensions.some((item) => item.dimensionId === 'expression-quality')).toBe(false)
    expect(result.tasks.every((task) => task.type === 'fact-completion' && task.answerCriterion && task.reason.includes('追答修正'))).toBe(true)
    expect(question.preparationTaskIds).toHaveLength(result.tasks.length)
    expect(validateStructuredSimulationReview(result.review, result.session)).toEqual([])
    const tampered = structuredClone(result.review)
    tampered.questions[0].dimensions[0].coverage = 'sufficient'
    expect(validateStructuredSimulationReview(tampered, result.session).join()).toContain('累计质量')
  })
  it('keeps quality provenance verifiable in simulation comparisons and does not count Mock as a grade', () => {
    const first = gradedSimulation(NOW, 'partial'), second = gradedSimulation(NOW + 60_000)
    const before = buildStructuredSimulationReview({ session: first, project, cards: [], existingTasks: [], now: first.endedAt })
    const after = buildStructuredSimulationReview({ session: second, project, cards: [], existingTasks: before.tasks, now: second.endedAt })
    const comparison = compareSimulationPractices(before.session, after.session, after.tasks)
    expect(comparison.current.sufficientDimensionCount).toBe(3)
    expect(comparison.directionComparisons[0].dimensions[0].currentAnswers[0].coverage).toBe('sufficient')
    const unassessed = structuredClone(second)
    delete unassessed.questionRuns[0].qualityAssessments
    const local = buildStructuredSimulationReview({ session: unassessed, project, cards: [], existingTasks: [], now: unassessed.endedAt })
    expect(local.tasks).toEqual([])
    expect(local.review.questions[0].qualityAssessments?.every((item) => item.source === 'local-unassessed')).toBe(true)
    expect(compareSimulationPractices(before.session, local.session, []).current.missingDimensionCount).toBe(0)
    expect(compareSimulationPractices(before.session, local.session, []).directionComparisons[0].dimensions[0].currentCoverage).toBe('unassessed')
  })
  it('keeps a saved historical review immutable rather than regrading it with current data', () => {
    const session = gradedSimulation()
    const built = buildStructuredSimulationReview({ session, project, cards: [], existingTasks: [], now: session.endedAt })
    const original = JSON.stringify(built.review)
    const reread = buildStructuredSimulationReview({ session: built.session, project, cards: [], existingTasks: built.tasks, now: NOW + 99_000 })
    expect(JSON.stringify(reread.review)).toBe(original)
    expect(reread.tasks).toBe(built.tasks)
  })
  it('does not reopen completed/dismissed occurrences, and gives a new recurrence a unique task ID', () => {
    const base = { project, originType: 'simulation-review' as const, sourceLabel: '复盘', questionId: 'q', question: '问题', reason: '补充说明', gapKey: 'same-gap' }
    const first = createReviewPreparationTask({ ...base, sourceId: 's1' }, NOW)
    const completed = { ...first, status: 'completed' as const, artifact: createPreparationArtifact({ type: 'answer-material', title: '旧成果', content: '保留用户内容' }, NOW + 1) }
    const existing = [completed]
    expect(upsertReviewPreparationTask(existing, first)).toBe(existing)
    const recurrence = createReviewPreparationTask({ ...base, sourceId: 's2' }, NOW + 2)
    const tasks = upsertReviewPreparationTask(existing, recurrence)
    expect(tasks).toHaveLength(2)
    expect(new Set(tasks.map((task) => task.id)).size).toBe(2)
    expect(findReviewPreparationTask(tasks, recurrence)?.status).toBe('pending')
    expect(tasks.find((task) => task.id === completed.id)).toEqual(completed)
    const refreshed = generatePreparationTasks(project, [], [], tasks, NOW + 3)
    expect(refreshed).toEqual(tasks)
    expect(refreshed.find((task) => task.id === completed.id)?.artifact?.content).toBe('保留用户内容')
    const ignored = [{ ...first, status: 'dismissed' as const }]
    expect(upsertReviewPreparationTask(ignored, first)).toBe(ignored)
  })
  it('can complete a question/criterion-bound task without inventing a capability card or personal fact', () => {
    const session = directed(), applied = applyPracticeQualityReview({ session, project, questionId: session.plan.questions[0].id, result: coach(session), existingTasks: [] })
    const task = applied.tasks.find((item) => item.type === 'answer-preparation')!
    expect(task.capabilityCardId).toBeUndefined()
    expect(task.jobCapabilityId).toBeUndefined()
    const artifact = createPreparationArtifact({ type: 'answer-material', title: '我的改写', content: '说明真实工作权限与需要他人验证的边界。' }, NOW)
    const completed = completePreparationTask({ taskId: task.id, artifact, tasks: applied.tasks, cards: [], matrix: [] })
    expect(completed.tasks.find((item) => item.id === task.id)?.status).toBe('completed')
    expect(completed.cards).toEqual([])
    expect(() => completePreparationTask({ taskId: task.id, artifact: { ...artifact, useAsPersonalFact: true }, tasks: applied.tasks, cards: [], matrix: [] })).toThrow(/本人明确/u)
    expect(validatePreparationTask({ ...task, answerCriterion: { ...task.answerCriterion!, criterionId: 'forged' } }).join()).toContain('观察标准')
  })
})
