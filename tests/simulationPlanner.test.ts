import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractLocalCapabilityCards } from '../src/shared/capabilityCards'
import { fingerprintContent } from '../src/shared/documentIdentity'
import { parseDocumentStructure } from '../src/shared/documentStructure'
import { createInterviewProject } from '../src/shared/interviewProjects'
import { generateJobCapabilityMatrix } from '../src/shared/jobCapabilityMatrix'
import {
  DEFAULT_SIMULATION_ADVANCED_SETTINGS,
  SIMULATION_GENERAL_DIMENSIONS,
  confirmSimulationPlan,
  createDefaultSimulationDirections,
  createSimulationPlan,
  createUserSimulationDirection,
  reallocateSimulationPlanAfterOverrun,
  simulationEndDecision,
  validateSimulationPlan
} from '../src/shared/simulationPlanner'
import type { KnowledgeDocument, PracticeSession, SimulationDifficulty, SimulationPlanSettings, SimulationRound } from '../src/shared/types'

const NOW = 1_800_000_000_000
const FIXTURE_DIR = resolve(process.cwd(), 'docs/p0/fixtures')

function document(id: string, type: KnowledgeDocument['type'], name: string, content: string): KnowledgeDocument {
  return {
    id, rootId: id, shortId: `${type === 'resume' ? 'CV' : type === 'job-description' ? 'JD' : 'MAT'}-P7`, version: 1,
    name, type, content, contentHash: fingerprintContent(content), createdAt: NOW,
    metadata: {
      ...(type === 'job-description' ? { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: content } } : {}),
      structure: parseDocumentStructure(content, type, NOW)
    }
  }
}

function fixture() {
  const documents = [
    document('resume-p7', 'resume', '林晓验收简历', readFileSync(resolve(FIXTURE_DIR, 'resume.md'), 'utf8')),
    document('jd-p7', 'job-description', 'AI 产品经理 JD', readFileSync(resolve(FIXTURE_DIR, 'job-description.md'), 'utf8')),
    document('material-p7', 'project', '客户服务智能体项目资料', readFileSync(resolve(FIXTURE_DIR, 'project-material.md'), 'utf8'))
  ]
  const project = createInterviewProject(documents, {
    companyName: '星云智研', targetRole: 'AI 产品经理', round: '专业面', primaryResumeId: 'resume-p7', supplementaryResumeIds: [], jobDescriptionId: 'jd-p7', workMaterialIds: ['material-p7']
  }, NOW)
  const cards = extractLocalCapabilityCards(project, NOW + 1)
  if (cards[0]) cards[0] = { ...cards[0], unknowns: ['项目规模待确认'] }
  const capabilities = generateJobCapabilityMatrix(project, cards, NOW + 2)
  return { project, cards, capabilities }
}

function previousWeakSession(projectId: string): PracticeSession {
  return {
    id: 'practice-weak-p7', projectId, projectSnapshotId: 'snapshot', status: 'completed', currentQuestionIndex: 1,
    plan: { id: 'plan', projectId, projectSnapshotId: 'snapshot', primaryDirection: '沟通协作', recommendedCardIds: [], confirmedCardIds: [], questionCount: 3, answerLength: 'standard', usePreviousWeakQuestions: false, previousWeakDimensions: [], questions: [], createdAt: NOW },
    responses: [],
    reviews: [{ id: 'review', questionId: 'weak-question', question: '历史问题', actualAnswer: '历史回答', strengths: [], improvements: [], coveredDimensions: [], uncoveredDimensions: ['思考与决策'], preparationTaskIds: [], sourceIds: ['history'], createdAt: NOW }],
    createdAt: NOW, updatedAt: NOW + 1, endedAt: NOW + 1
  }
}

function settings(data = fixture(), difficulty: SimulationDifficulty = 'standard', round: SimulationRound = 'professional', minutes = 30): SimulationPlanSettings {
  const { project, capabilities } = data
  return {
    projectId: project.id,
    round,
    durationMinutes: minutes,
    durationPreset: [10, 20, 30, 45, 60].includes(minutes) ? minutes as 10 | 20 | 30 | 45 | 60 : 'custom',
    difficulty,
    directions: createDefaultSimulationDirections(project, capabilities, [previousWeakSession(project.id)]),
    advanced: { ...DEFAULT_SIMULATION_ADVANCED_SETTINGS }
  }
}

function plan(difficulty: SimulationDifficulty = 'standard', round: SimulationRound = 'professional', minutes = 30, customize?: (value: SimulationPlanSettings) => void) {
  const data = fixture()
  const value = settings(data, difficulty, round, minutes)
  customize?.(value)
  return { ...data, settings: value, plan: createSimulationPlan({ ...data, previousSessions: [previousWeakSession(data.project.id)], settings: value }, NOW + 100) }
}

describe('structured simulation planning', () => {
  it('locks grading standards per dimension, while leaving old plans ungraded', () => {
    const result = plan()
    expect(result.plan.questions.flatMap((question) => question.evaluationDimensions).every((dimension) => dimension.evaluationRubric?.dimensionId === dimension.id && dimension.evaluationRubric?.label === dimension.label)).toBe(true)
    const restored = JSON.parse(JSON.stringify(result.plan)) as typeof result.plan
    expect(restored.questions[0].evaluationDimensions[0].evaluationRubric).toEqual(result.plan.questions[0].evaluationDimensions[0].evaluationRubric)
    restored.questions.forEach((question) => question.evaluationDimensions.forEach((dimension) => { delete dimension.evaluationRubric }))
    expect(validateSimulationPlan(restored)).toEqual([])
    expect(restored.questions[0].evaluationDimensions[0].evaluationRubric).toBeUndefined()
  })
  it('rejects a grading standard belonging to a different dimension', () => {
    const result = plan()
    result.plan.questions[0].evaluationDimensions[0].evaluationRubric!.dimensionId = 'foreign'
    expect(validateSimulationPlan(result.plan).some((error) => error.includes('等级标准与维度不一致'))).toBe(true)
  })
  it('derives enabled directions, importance and historical weakness from the project matrix', () => {
    const { project, capabilities } = fixture()
    const directions = createDefaultSimulationDirections(project, capabilities, [previousWeakSession(project.id)])
    expect(directions).toHaveLength(capabilities.length)
    expect(directions.every((item) => item.enabled && item.jobCapabilityId && item.sourceId)).toBe(true)
    expect(directions.some((item) => item.importance === 'high')).toBe(true)
    expect(directions.flatMap((item) => item.historicalWeaknesses).some((item) => item.dimension === '思考与决策')).toBe(true)
  })

  it.each(['hr', 'business', 'professional', 'supervisor'] as const)('uses the %s round only as a traceable question mix', (round) => {
    const result = plan('standard', round)
    expect(result.plan.questions.every((question) => question.questionType && !question.question.includes('贵公司一贯'))).toBe(true)
    expect(result.plan.preview.warnings.join('')).toContain('不代表目标公司的真实面试风格')
  })

  it.each([
    ['beginner', 1], ['standard', 2], ['deep', 3], ['stress', 4]
  ] as const)('locks %s to at most %i follow-ups and valid dimensions', (difficulty, maxRounds) => {
    const result = plan(difficulty)
    expect(validateSimulationPlan(result.plan, result.capabilities)).toEqual([])
    expect(result.plan.questions.every((question) => question.followUpRule.maxRounds === maxRounds)).toBe(true)
    expect(result.plan.questions.every((question) => question.evaluationDimensions.length >= 3 && question.evaluationDimensions.length <= 5)).toBe(true)
    expect(result.plan.questions.flatMap((question) => question.evaluationDimensions).filter((item) => item.type === 'general').every((item) => item.id in SIMULATION_GENERAL_DIMENSIONS)).toBe(true)
  })

  it('keeps one main direction, at most two auxiliaries and exact 100% weights', () => {
    const result = plan('deep')
    for (const question of result.plan.questions) {
      expect(question.mainDirectionId).toBeTruthy()
      expect(question.auxiliaryDirectionIds.length).toBeLessThanOrEqual(2)
      expect(question.directionWeights.reduce((sum, item) => sum + item.weight, 0)).toBe(100)
      expect(question.evaluationDimensions.reduce((sum, item) => sum + item.weight, 0)).toBe(100)
      expect(question.sources.length).toBeGreaterThan(0)
    }
  })

  it('gives 30-minute beginner mode more breadth and deep mode more follow-up time', () => {
    const beginner = plan('beginner').plan
    const deep = plan('deep').plan
    expect(beginner.questions.length).toBeGreaterThan(deep.questions.length)
    expect(deep.questions[0].timeBudget.followUpMs).toBeGreaterThan(beginner.questions[0].timeBudget.followUpMs)
  })

  it('removes disabled directions from main and auxiliary coverage', () => {
    let removedId = ''
    const result = plan('deep', 'professional', 30, (value) => {
      removedId = value.directions[0].id
      value.directions[0] = { ...value.directions[0], enabled: false }
    })
    expect(result.plan.questions.every((question) => question.mainDirectionId !== removedId && !question.auxiliaryDirectionIds.includes(removedId))).toBe(true)
  })

  it('blocks confirmation when the time budget cannot schedule every high-priority direction', () => {
    const result = plan('stress', 'professional', 10, (value) => {
      value.directions = value.directions.slice(0, 4).map((item) => ({ ...item, importance: 'high' }))
      value.advanced.maxQuestionMinutes = 6
    })
    expect(result.plan.preview.blockingIssues.length).toBeGreaterThan(0)
    expect(() => confirmSimulationPlan(result.plan, NOW + 200)).toThrow(/高重要方向/u)
  })

  it('keeps targets and sources stable for identical inputs', () => {
    const data = fixture()
    const value = settings(data, 'standard')
    const first = createSimulationPlan({ ...data, previousSessions: [], settings: value }, NOW + 100)
    const second = createSimulationPlan({ ...data, previousSessions: [], settings: value }, NOW + 500)
    expect(second.questions.map((item) => ({ main: item.mainDirectionId, aux: item.auxiliaryDirectionIds, sources: item.sources.map((source) => source.sourceId) })))
      .toEqual(first.questions.map((item) => ({ main: item.mainDirectionId, aux: item.auxiliaryDirectionIds, sources: item.sources.map((source) => source.sourceId) })))
  })

  it('uses professional dimensions only when backed by explicit or inferred JD capabilities', () => {
    const result = plan('deep')
    const capabilityById = new Map(result.capabilities.map((item) => [item.id, item]))
    for (const dimension of result.plan.questions.flatMap((question) => question.evaluationDimensions).filter((item) => item.type === 'professional')) {
      expect(['jd-explicit', 'jd-inferred']).toContain(capabilityById.get(dimension.sourceId ?? '')?.sourceLevel)
    }
  })

  it('applies all advanced controls and never exposes an untraceable question', () => {
    const result = plan('stress')
    expect(result.plan.settings.advanced).toEqual(DEFAULT_SIMULATION_ADVANCED_SETTINGS)
    expect(result.plan.questions.every((question) => question.sources.every((source) => source.sourceId && source.detail))).toBe(true)
    expect(result.plan.questions.some((question) => question.sources.some((source) => source.type === 'resume-risk'))).toBe(true)
    expect(result.plan.questions.some((question) => question.evaluationDimensions.some((dimension) => dimension.id === 'expression-quality'))).toBe(true)
    expect(result.plan.questions.some((question) => question.evaluationDimensions.some((dimension) => dimension.id === 'reflection'))).toBe(true)
    expect(result.plan.questions.every((question) => ['role-clarity', 'action-specificity', 'result-evidence'].every((id) => question.evaluationDimensions.some((dimension) => dimension.id === id)))).toBe(true)
  })

  it('supports a user-added direction with an explicit user source', () => {
    const result = plan('standard', 'business', 20, (value) => {
      value.directions = [createUserSimulationDirection('商业敏感度', 'high'), ...value.directions.map((item) => ({ ...item, enabled: false }))]
    })
    expect(result.plan.questions.every((question) => question.mainDirectionName === '商业敏感度')).toBe(true)
    expect(result.plan.questions.every((question) => question.sources.some((source) => source.type === 'user-direction'))).toBe(true)
  })

  it('reallocates only unstarted low-priority questions and never truncates the current answer', () => {
    const result = plan('beginner', 'business', 10, (value) => {
      value.directions = value.directions.slice(0, 4).map((item, index) => ({ ...item, importance: index === 0 ? 'high' : 'low' }))
    })
    const current = result.plan.questions[0]
    const adjusted = reallocateSimulationPlanAfterOverrun(result.plan, { currentQuestionId: current.id, elapsedMs: 9 * 60_000 })
    expect(adjusted.questions.find((question) => question.id === current.id)?.status).toBe('planned')
    expect(adjusted.questions.some((question) => question.status === 'cancelled' && question.cancellationReason === 'low-priority')).toBe(true)
  })

  it('ends on user request, time, or completed high-priority coverage without cutting an answer', () => {
    expect(simulationEndDecision({ userEnded: true, elapsedMs: 0, durationMinutes: 30, isAnswering: false, allHighImportanceDirectionsComplete: false, canStartCompleteNextQuestion: true })).toBe('user-ended')
    expect(simulationEndDecision({ userEnded: false, elapsedMs: 30 * 60_000, durationMinutes: 30, isAnswering: true, allHighImportanceDirectionsComplete: false, canStartCompleteNextQuestion: false })).toBe('finish-current-answer')
    expect(simulationEndDecision({ userEnded: false, elapsedMs: 1_000, durationMinutes: 30, isAnswering: false, allHighImportanceDirectionsComplete: true, canStartCompleteNextQuestion: false })).toBe('high-priority-complete')
  })
})
