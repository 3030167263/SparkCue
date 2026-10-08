import { answerAssessmentSummary, assessAnswerDimension, validateAnswerAssessmentSnapshot, type RecordedAnswerEvidence } from './answerEvaluation'
import { answerEvaluationContextKey, practiceAnswerEvidence, validatePracticeAnswerEvaluation } from './answerEvaluationContext'
import { createReviewPreparationTask, findReviewPreparationTask, upsertReviewPreparationTask, validatePreparationTask } from './preparationTasks'
import type { AnswerDimensionAssessment, AnswerDimensionRubric, AnswerLength, InterviewProject, PracticeAiCoachResult, PracticeSession, PreparationTask } from './types'

/** Never present a main-only assessment as the assessment of a later, unevaluated follow-up. */
export function currentAnswerAssessments(input: {
  questionId: string; rubrics: AnswerDimensionRubric[]; turns: RecordedAnswerEvidence[]
  assessments?: AnswerDimensionAssessment[]; now: number
}): AnswerDimensionAssessment[] {
  if (!input.rubrics.length || !input.turns.length) return []
  const ids = input.turns.filter((turn) => turn.actualAnswer.trim() && (turn.inputMode === 'manual' || turn.inputMode === 'voice' && turn.voiceRecorded)).map((turn) => turn.id)
  const current = input.assessments
  if (current && (current.length !== input.rubrics.length || current.some((item, index) =>
    validateAnswerAssessmentSnapshot(item, input.questionId, input.rubrics[index], input.turns).length))) throw new Error('累计评价的标准或实际回答依据无效。')
  if (current?.every((item) => JSON.stringify(item.answerTurnIds) === JSON.stringify(ids))) return structuredClone(current)
  return input.rubrics.map((rubric) => assessAnswerDimension({ questionId: input.questionId, rubric, turns: input.turns, candidates: [], source: 'local-unassessed', now: input.now }))
}

export function appendAnswerQualityTasks(input: {
  project: InterviewProject; projectSnapshotId: string; sessionId: string; sourceLabel: string
  questionId: string; question: string; assessments: AnswerDimensionAssessment[]; existingTasks: PreparationTask[]
  capabilityCardId?: string; jobCapabilityId?: string; answerLength: AnswerLength; now: number
}): { tasks: PreparationTask[]; taskIds: string[] } {
  let tasks = input.existingTasks
  const taskIds: string[] = []
  for (const assessment of input.assessments.filter((item) => item.source === 'model')) {
    for (const observation of assessment.criteria.filter((item) => item.status !== 'fulfilled')) {
      const criterion = assessment.rubric.criteria.find((item) => item.id === observation.criterionId)!
      const evidence = observation.evidence.map((item) => `实际回答原句：“${item.quote}”`).join('；')
      const reason = `${assessment.rubric.label} · ${criterion.description}。${observation.reason}${evidence ? ` ${evidence}` : ' 本项没有可定位的支撑原句，不据此断言你没有相关能力。'} 下一步：${observation.improvement}`
      const type = observation.status === 'requires-review' ? 'fact-completion' : assessment.dimensionId === 'expression-quality' ? 'expression-practice' : 'answer-preparation'
      const candidate = createReviewPreparationTask({
        project: input.project, projectSnapshotId: input.projectSnapshotId, originType: 'simulation-review', sourceId: input.sessionId,
        sourceLabel: input.sourceLabel, questionId: input.questionId, question: input.question, reason, type,
        capabilityCardId: input.capabilityCardId, jobCapabilityId: input.jobCapabilityId, targetAnswerLength: input.answerLength,
        primaryDimensionUncovered: criterion.tier === 'core', gapKey: `answer-quality|${input.sessionId}|${input.questionId}|${criterion.id}`,
        answerCriterion: { rubricVersion: assessment.rubric.version, dimensionId: assessment.dimensionId,
          dimensionLabel: assessment.rubric.label, criterionId: criterion.id, description: criterion.description },
        completionCriteria: type === 'fact-completion'
          ? `核对“${criterion.description}”，保存准确事实或明确说明目前无法核实；不自动确认个人经历。`
          : type === 'expression-practice'
            ? `围绕“${criterion.description}”完成真实语音练习并保存本题复盘；重点改进：${observation.improvement}`
            : `保存本题改写材料，明确回应“${criterion.description}”；重点改进：${observation.improvement}。仅使用真实事实或明确标记的参考思路。`
      }, input.now)
      candidate.title = `改进 ${assessment.rubric.label}：${criterion.description}`
      const errors = validatePreparationTask(candidate)
      if (errors.length) throw new Error(errors.join(' '))
      tasks = upsertReviewPreparationTask(tasks, candidate, input.now)
      const linked = findReviewPreparationTask(tasks, candidate)
      if (linked) taskIds.push(linked.id)
    }
  }
  return { tasks, taskIds: [...new Set(taskIds)] }
}

/** Apply validated semantics to the review and its tasks together, without confirming model-generated facts. */
export function applyPracticeQualityReview(input: {
  session: PracticeSession; project: InterviewProject; questionId: string
  result: PracticeAiCoachResult; existingTasks: PreparationTask[]; now?: number
}): { session: PracticeSession; tasks: PreparationTask[] } {
  const now = input.now ?? Date.now(), session = input.session
  if (!['completed', 'cancelled'].includes(session.status) || session.projectId !== input.project.id) throw new Error('只能评价本项目已结束且有实际回答的练习。')
  const question = session.plan.questions.find((item) => item.id === input.questionId)
  const response = session.responses.find((item) => item.questionId === input.questionId)
  const review = session.reviews.find((item) => item.questionId === input.questionId)
  if (!question || !response || !review || review.question !== question.text || review.actualAnswer !== response.actualAnswer) throw new Error('评价缺少可核对的原题或实际回答。')
  const turns = practiceAnswerEvidence(question, response), rubrics = question.evaluationRubrics ?? []
  if (input.result.answerContextKey !== answerEvaluationContextKey(question.text, turns, rubrics)) throw new Error('评价期间回答或标准已变化，未采用过期结果。')
  const updated = { ...session, reviews: session.reviews.map((item) => item.questionId === question.id ? { ...item, qualityApplied: undefined, aiCoach: structuredClone(input.result) } : item), updatedAt: now }
  const errors = validatePracticeAnswerEvaluation(updated)
  if (errors.length) throw new Error(errors.join(' '))
  const assessments = currentAnswerAssessments({ questionId: question.id, rubrics, turns, assessments: input.result.qualityAssessments, now })
  if (input.result.qualityAssessments?.some((item) => item.source === 'model')
    && JSON.stringify(assessments) !== JSON.stringify(input.result.qualityAssessments)) throw new Error('评价未覆盖全部已提交主答与追答，未更新复盘。')
  if (!assessments.some((item) => item.source === 'model')) return { session: updated, tasks: input.existingTasks }
  const result = appendAnswerQualityTasks({ project: input.project, projectSnapshotId: session.projectSnapshotId, sessionId: session.id,
    sourceLabel: `定向练习质量复盘 · 第 ${question.order} 题`, questionId: question.id, question: question.text,
    assessments, existingTasks: input.existingTasks, capabilityCardId: question.capabilityCardIds[0], jobCapabilityId: session.plan.primaryJobCapabilityId,
    answerLength: session.plan.answerLength, now })
  if (assessments.some((item) => item.source !== 'model') || JSON.stringify(assessments) !== JSON.stringify(input.result.qualityAssessments)) throw new Error('评价未覆盖全部已提交主答与追答，未更新复盘。')
  updated.reviews = updated.reviews.map((item) => item.questionId !== question.id ? item : { ...item,
    ...answerAssessmentSummary(assessments), qualityApplied: true as const, preparationTaskIds: result.taskIds })
  return { session: updated, tasks: result.tasks }
}
