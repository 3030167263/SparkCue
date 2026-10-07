import { capturePracticeCards, validatePracticeCardSnapshot } from './practiceCardSnapshot'
import { createAnswerDimensionRubric, validateAnswerDimensionRubric } from './answerEvaluation'
import type {
  CapabilityCard,
  InterviewProject,
  JobCapability,
  PlannedSimulationQuestion,
  PracticeSession,
  SimulationAdvancedSettings,
  SimulationDifficulty,
  SimulationDirection,
  SimulationDirectionImportance,
  SimulationEvaluationDimension,
  SimulationGeneralDimension,
  SimulationPlan,
  SimulationPlanSettings,
  SimulationQuestionSource,
  SimulationRound
} from './types'

export const SIMULATION_ROUND_LABELS: Record<SimulationRound, string> = {
  hr: 'HR 面',
  business: '业务面',
  professional: '专业面',
  supervisor: '主管面'
}

export const SIMULATION_DIFFICULTY_LABELS: Record<SimulationDifficulty, string> = {
  beginner: '入门',
  standard: '标准',
  deep: '深入',
  stress: '压力'
}

export const SIMULATION_GENERAL_DIMENSIONS: Record<SimulationGeneralDimension, string> = {
  relevance: '相关性',
  'role-clarity': '角色清晰度',
  'action-specificity': '行动具体度',
  'decision-reasoning': '思考与决策',
  collaboration: '协作方式',
  'result-evidence': '结果与证据',
  reflection: '复盘能力',
  'fact-consistency': '事实一致性',
  'expression-quality': '表达质量'
}

export const DEFAULT_SIMULATION_ADVANCED_SETTINGS: SimulationAdvancedSettings = {
  prioritizeCapabilityGaps: true,
  includeResumeRiskQuestions: true,
  repeatHistoricalWeaknesses: true,
  enablePressureFollowUps: true,
  maxQuestionMinutes: 6,
  evaluateExpression: true,
  verifyCapabilityCardConsistency: true
}

export const SIMULATION_DIMENSION_GUIDANCE: Record<SimulationGeneralDimension, string> = {
  relevance: '直接回应本题重点，说明经历或观点与目标岗位的关系。',
  'role-clarity': '明确本人职责、权限和团队分工，区分“我做的”和“团队做的”。',
  'action-specificity': '说明本人采取了哪些具体步骤、用什么方法，而非只说参与或负责。',
  'decision-reasoning': '说明约束、备选方案、取舍依据及为何这样决策。',
  collaboration: '说明协作对象、分歧、沟通方式及如何推动共同结果。',
  'result-evidence': '给出真实结果，说明指标口径、前后基线和验证方式；没有数字时提供可核验的交付。',
  reflection: '说清不足、原因、改进及下次如何验证改进。',
  'fact-consistency': '本次说法与已确认资料一致；资料外的新事实仅待核实，不默认判为虚假。',
  'expression-quality': '结论清楚、层次连贯，避免重复和无关内容；不以口音或人格作判断。'
}

const IMPORTANCE_SCORE: Record<SimulationDirectionImportance, number> = { high: 3, medium: 2, low: 1 }
const DIFFICULTY_CONFIG: Record<SimulationDifficulty, {
  maxFollowUps: number
  auxiliaryCount: 0 | 1 | 2
  answerMs: number
  followUpMs: number
  mainQuestionMs: number
  dimensions: SimulationGeneralDimension[]
}> = {
  beginner: {
    maxFollowUps: 1,
    auxiliaryCount: 0,
    answerMs: 70_000,
    followUpMs: 25_000,
    mainQuestionMs: 10_000,
    dimensions: ['relevance', 'role-clarity', 'action-specificity']
  },
  standard: {
    maxFollowUps: 2,
    auxiliaryCount: 1,
    answerMs: 95_000,
    followUpMs: 70_000,
    mainQuestionMs: 12_000,
    dimensions: ['role-clarity', 'action-specificity', 'result-evidence']
  },
  deep: {
    maxFollowUps: 3,
    auxiliaryCount: 2,
    answerMs: 120_000,
    followUpMs: 160_000,
    mainQuestionMs: 15_000,
    dimensions: ['action-specificity', 'decision-reasoning', 'result-evidence', 'reflection']
  },
  stress: {
    maxFollowUps: 4,
    auxiliaryCount: 2,
    answerMs: 130_000,
    followUpMs: 220_000,
    mainQuestionMs: 15_000,
    dimensions: ['decision-reasoning', 'result-evidence', 'reflection', 'fact-consistency']
  }
}

function stableHash(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)]
}

function defaultImportance(capability: JobCapability): SimulationDirectionImportance {
  if (capability.importance === 'high' || (capability.sourceLevel === 'jd-explicit' && capability.importance !== 'low')) return 'high'
  if (capability.importance === 'medium' || capability.sourceLevel === 'jd-explicit' || capability.sourceLevel === 'jd-inferred') return 'medium'
  return 'low'
}

function historicalWeaknesses(projectId: string, sessions: PracticeSession[]): Array<{ dimension: string; sourceSessionId: string; sourceQuestionId: string }> {
  const sorted = sessions
    .filter((session) => session.projectId === projectId && session.reviews.length > 0)
    .sort((left, right) => right.updatedAt - left.updatedAt)
  const seen = new Set<string>()
  return sorted.flatMap((session) => session.reviews.flatMap((review) => review.uncoveredDimensions.map((dimension) => ({
    dimension,
    sourceSessionId: session.id,
    sourceQuestionId: review.questionId
  })))).filter((item) => {
    const key = item.dimension.trim().toLowerCase()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function createDefaultSimulationDirections(
  project: InterviewProject,
  capabilities: JobCapability[],
  previousSessions: PracticeSession[]
): SimulationDirection[] {
  const weak = historicalWeaknesses(project.id, previousSessions)
  const directions = capabilities
    .filter((capability) => capability.projectId === project.id)
    .sort((left, right) => IMPORTANCE_SCORE[defaultImportance(right)] - IMPORTANCE_SCORE[defaultImportance(left)] || left.name.localeCompare(right.name, 'zh-CN'))
    .map((capability) => ({
      id: `simulation-direction-${capability.id}`,
      name: capability.name,
      enabled: true,
      importance: defaultImportance(capability),
      sourceType: capability.sourceLevel,
      sourceId: capability.id,
      sourceLabel: capability.sourceLabel,
      ...(capability.sourceAnchor?.quote ? { sourceQuote: capability.sourceAnchor.quote } : {}),
      jobCapabilityId: capability.id,
      historicalWeaknesses: weak.filter((item) => capability.questionDirections.some((direction) => direction.includes(item.dimension) || item.dimension.includes(direction)) || capability.name.includes(item.dimension))
    }))
  if (weak.length && !directions.some((direction) => direction.historicalWeaknesses.length) && directions[0]) {
    directions[0] = { ...directions[0], historicalWeaknesses: weak }
  }
  return directions
}

export function createUserSimulationDirection(name: string, importance: SimulationDirectionImportance = 'medium'): SimulationDirection {
  const normalized = name.trim()
  if (!normalized) throw new Error('自定义考察方向不能为空。')
  return {
    id: `simulation-direction-user-${stableHash(normalized.toLowerCase())}`,
    name: normalized,
    enabled: true,
    importance,
    sourceType: 'user-added',
    sourceId: `user-direction-${stableHash(normalized.toLowerCase())}`,
    sourceLabel: '用户为本场模拟添加的方向',
    historicalWeaknesses: []
  }
}

function questionBudget(settings: SimulationPlanSettings): { mainQuestionMs: number; answerMs: number; followUpMs: number; totalMs: number } {
  const config = DIFFICULTY_CONFIG[settings.difficulty]
  const maxTotal = Math.max(60_000, settings.advanced.maxQuestionMinutes * 60_000)
  const requested = config.mainQuestionMs + config.answerMs + config.followUpMs
  if (requested <= maxTotal) return { mainQuestionMs: config.mainQuestionMs, answerMs: config.answerMs, followUpMs: config.followUpMs, totalMs: requested }
  const available = Math.max(30_000, maxTotal - config.mainQuestionMs)
  const answerRatio = config.answerMs / (config.answerMs + config.followUpMs)
  const answerMs = Math.round(available * answerRatio)
  const followUpMs = available - answerMs
  return { mainQuestionMs: config.mainQuestionMs, answerMs, followUpMs, totalMs: config.mainQuestionMs + answerMs + followUpMs }
}

function reserveTime(totalMs: number): { openingReserveMs: number; closingReserveMs: number; usableMs: number } {
  const each = Math.round(Math.min(150_000, Math.max(45_000, totalMs * .08)))
  return { openingReserveMs: each, closingReserveMs: each, usableMs: Math.max(0, totalMs - each * 2) }
}

function directionSequence(directions: SimulationDirection[], count: number, prioritizeGaps: boolean, capabilities: JobCapability[]): SimulationDirection[] {
  const capabilityById = new Map(capabilities.map((item) => [item.id, item]))
  const sorted = [...directions].sort((left, right) => {
    const importance = IMPORTANCE_SCORE[right.importance] - IMPORTANCE_SCORE[left.importance]
    if (importance) return importance
    if (prioritizeGaps) {
      const leftGap = ['gap', 'weak', 'pending'].includes(capabilityById.get(left.jobCapabilityId ?? '')?.evidenceStrength ?? '') ? 1 : 0
      const rightGap = ['gap', 'weak', 'pending'].includes(capabilityById.get(right.jobCapabilityId ?? '')?.evidenceStrength ?? '') ? 1 : 0
      if (leftGap !== rightGap) return rightGap - leftGap
    }
    return left.id.localeCompare(right.id)
  })
  return Array.from({ length: count }, (_, index) => sorted[index % sorted.length])
}

function directionWeights(main: SimulationDirection, auxiliaries: SimulationDirection[]) {
  if (!auxiliaries.length) return [{ directionId: main.id, directionName: main.name, role: 'main' as const, weight: 100 }]
  if (auxiliaries.length === 1) return [
    { directionId: main.id, directionName: main.name, role: 'main' as const, weight: 60 },
    { directionId: auxiliaries[0].id, directionName: auxiliaries[0].name, role: 'auxiliary' as const, weight: 40 }
  ]
  return [
    { directionId: main.id, directionName: main.name, role: 'main' as const, weight: 50 },
    ...auxiliaries.slice(0, 2).map((item) => ({ directionId: item.id, directionName: item.name, role: 'auxiliary' as const, weight: 25 }))
  ]
}

function weightedDimensions(items: Omit<SimulationEvaluationDimension, 'weight'>[]): SimulationEvaluationDimension[] {
  const base = Math.floor(100 / items.length)
  return items.map((item, index) => ({ ...item, weight: index === 0 ? 100 - base * (items.length - 1) : base }))
}

function evaluationDimensions(
  main: SimulationDirection,
  capability: JobCapability | undefined,
  settings: SimulationPlanSettings,
  questionIndex = 0
): SimulationEvaluationDimension[] {
  const core: SimulationGeneralDimension[] = settings.difficulty === 'beginner'
    ? ['relevance', 'role-clarity', 'action-specificity']
    : ['role-clarity', 'action-specificity', 'result-evidence']
  const difficultyRequired: SimulationGeneralDimension[] = settings.difficulty === 'deep' || settings.difficulty === 'stress' ? ['decision-reasoning'] : []
  const rotatingFocus: SimulationGeneralDimension[] = [
    ...(settings.difficulty === 'deep' || settings.difficulty === 'stress' ? ['reflection' as const] : []),
    ...(settings.advanced.verifyCapabilityCardConsistency ? ['fact-consistency' as const] : []),
    ...(settings.advanced.evaluateExpression ? ['expression-quality' as const] : [])
  ]
  // Role/action/result are protected for standard and above. Deep/stress also
  // reserve decision and reflection, so the 3–5 dimension contract never
  // silently drops a required follow-up target.
  const selectedIds = unique([
    ...core,
    ...difficultyRequired,
    ...(rotatingFocus.length ? [rotatingFocus[questionIndex % rotatingFocus.length]] : []),
    ...rotatingFocus,
    ...DIFFICULTY_CONFIG[settings.difficulty].dimensions
  ]).slice(0, 5)
  const general: Array<Omit<SimulationEvaluationDimension, 'weight'>> = unique(selectedIds).map((id) => ({
    id,
    label: SIMULATION_GENERAL_DIMENSIONS[id],
    definition: SIMULATION_DIMENSION_GUIDANCE[id],
    observationCriteria: [SIMULATION_DIMENSION_GUIDANCE[id]],
    type: 'general' as const,
    required: id !== 'expression-quality'
  }))
  if (capability && ['jd-explicit', 'jd-inferred'].includes(capability.sourceLevel) && general.length < 5) {
    general.push({
      id: `professional-${capability.id}`,
      label: `岗位专业：${capability.name}`,
      definition: capability.definition ?? `说明如何满足岗位要求：${capability.name}`,
      observationCriteria: capability.observationCriteria ?? ['说明与岗位要求相关的具体实践与验证结果'],
      type: 'professional',
      required: true,
      sourceId: capability.id,
      sourceLabel: main.sourceLabel
    })
  }
  while (general.length < 3) {
    const fallback: SimulationGeneralDimension = general.some((item) => item.id === 'relevance') ? 'role-clarity' : 'relevance'
    general.push({ id: fallback, label: SIMULATION_GENERAL_DIMENSIONS[fallback], definition: SIMULATION_DIMENSION_GUIDANCE[fallback], observationCriteria: [SIMULATION_DIMENSION_GUIDANCE[fallback]], type: 'general', required: true })
  }
  return weightedDimensions(general.slice(0, 5)).map((dimension) => ({
    ...dimension,
    evaluationRubric: createAnswerDimensionRubric({ dimensionId: dimension.id, label: dimension.label,
      definition: dimension.definition, observationCriteria: dimension.observationCriteria })
  }))
}

function questionSources(
  direction: SimulationDirection,
  capability: JobCapability | undefined,
  cards: CapabilityCard[],
  settings: SimulationPlanSettings
): { sources: SimulationQuestionSource[]; capabilityCardIds: string[] } {
  const sources: SimulationQuestionSource[] = []
  if (capability) {
    sources.push({
      type: 'jd-requirement',
      sourceId: capability.id,
      label: capability.sourceLevel === 'jd-explicit' ? 'JD 明确要求' : capability.sourceLevel === 'jd-inferred' ? 'JD 职责推断' : '岗位通用框架',
      detail: capability.sourceLabel,
      ...(capability.sourceAnchor?.quote ? { quote: capability.sourceAnchor.quote } : {})
    })
  } else {
    sources.push({ type: 'user-direction', sourceId: direction.sourceId, label: '本场自定义方向', detail: direction.sourceLabel })
  }
  const cardIds = unique(capability?.links.map((link) => link.cardId) ?? []).filter((id) => cards.some((card) => card.id === id && card.status !== 'rejected' && card.status !== 'source-stale'))
  for (const cardId of cardIds.slice(0, 4)) {
    const card = cards.find((item) => item.id === cardId)!
    sources.push({ type: 'capability-card', sourceId: card.id, label: '能力卡片', detail: `${card.name} · 完整度 ${card.completeness}%` })
  }
  if (settings.advanced.includeResumeRiskQuestions) {
    const riskCard = cardIds.map((id) => cards.find((card) => card.id === id)).find((card) => card?.unknowns.length)
    if (riskCard) {
      sources.push({
        type: 'resume-risk',
        sourceId: riskCard.id,
        label: '简历待确认风险',
        detail: `${riskCard.name} 尚有待确认字段：${riskCard.unknowns.slice(0, 2).join('、')}`
      })
    }
  }
  if (settings.advanced.repeatHistoricalWeaknesses) {
    for (const weakness of direction.historicalWeaknesses.slice(0, 2)) {
      sources.push({
        type: 'historical-weakness',
        sourceId: weakness.sourceSessionId,
        label: '历史薄弱项',
        detail: `${weakness.dimension} · 来自题目 ${weakness.sourceQuestionId}`
      })
    }
  }
  return { sources, capabilityCardIds: cardIds }
}

function questionText(round: SimulationRound, direction: SimulationDirection, capability: JobCapability | undefined, index: number): string {
  const subject = capability?.sourceLevel === 'jd-explicit'
    ? `岗位明确要求的“${direction.name}”`
    : `“${direction.name}”`
  const variants: Record<SimulationRound, string[]> = {
    hr: [`请结合一段真实经历，说明${subject}与你求职动机和个人优势的关系。`, `围绕${subject}，请说明你的真实角色、行动和结果。`],
    business: [`请从业务目标与结果出发，讲述一次你实际运用${subject}的经历。`, `面对与${subject}相关的业务问题时，你如何分析、推进并验证结果？`],
    professional: [`请结合本人真实经历，具体说明你如何满足${subject}，并解释关键方法与取舍。`, `请用可核验的事实说明你在${subject}上的做法、难点和结果。`],
    supervisor: [`站在负责人视角，请复盘一次与${subject}相关的关键决策、协作和结果。`, `如果由你负责与${subject}相关的目标，你会如何基于已有真实经验推进？`]
  }
  return variants[round][index % variants[round].length]
}

function questionType(round: SimulationRound, index: number): PlannedSimulationQuestion['questionType'] {
  const mix: Record<SimulationRound, PlannedSimulationQuestion['questionType'][]> = {
    hr: ['motivation', 'behavioral', 'motivation', 'reflection', 'behavioral'],
    business: ['business-case', 'behavioral', 'business-case', 'reflection'],
    professional: ['professional-depth', 'professional-depth', 'behavioral', 'reflection'],
    supervisor: ['leadership', 'leadership', 'business-case', 'reflection']
  }
  return mix[round][index % mix[round].length]
}

function followUpRule(settings: SimulationPlanSettings) {
  const config = DIFFICULTY_CONFIG[settings.difficulty]
  const maxRounds = settings.difficulty === 'stress' && !settings.advanced.enablePressureFollowUps ? 3 : config.maxFollowUps
  return {
    maxRounds,
    triggers: [
      '角色不清',
      '行动抽象',
      '结果缺失',
      ...(settings.difficulty === 'deep' || settings.difficulty === 'stress' ? ['决策与取舍缺失'] : []),
      ...(settings.advanced.verifyCapabilityCardConsistency ? ['能力卡片一致性需澄清'] : []),
      ...(settings.difficulty === 'stress' && settings.advanced.enablePressureFollowUps ? ['风险、失败或反事实未说明'] : [])
    ],
    stopConditions: ['必考维度已充分覆盖', '达到追问上限', '达到单题最长时间', '剩余时间不足', '用户主动跳过或结束']
  }
}

export function createSimulationPlan(input: {
  project: InterviewProject
  capabilities: JobCapability[]
  cards: CapabilityCard[]
  previousSessions: PracticeSession[]
  settings: SimulationPlanSettings
}, now = Date.now()): SimulationPlan {
  const projectCapabilities = input.capabilities.filter((item) => item.projectId === input.project.id)
  const capabilityById = new Map(projectCapabilities.map((item) => [item.id, item]))
  const enabledDirections = input.settings.directions.filter((item) => item.enabled)
  if (input.settings.projectId !== input.project.id) throw new Error('模拟设置与当前面试项目不一致。')
  if (!enabledDirections.length) throw new Error('请至少选择一个考察方向。')
  if (input.settings.durationMinutes < 5 || input.settings.durationMinutes > 180) throw new Error('模拟时长必须在 5～180 分钟之间。')
  if (input.settings.advanced.maxQuestionMinutes < 1 || input.settings.advanced.maxQuestionMinutes > 30) throw new Error('单题最长时间必须在 1～30 分钟之间。')

  const totalMs = input.settings.durationMinutes * 60_000
  const reserve = reserveTime(totalMs)
  const budget = questionBudget(input.settings)
  const questionCount = Math.max(1, Math.min(12, Math.floor(reserve.usableMs / budget.totalMs)))
  const sequence = directionSequence(enabledDirections, questionCount, input.settings.advanced.prioritizeCapabilityGaps, projectCapabilities)
  const difficulty = DIFFICULTY_CONFIG[input.settings.difficulty]
  const questions: PlannedSimulationQuestion[] = sequence.map((main, index) => {
    const mainPosition = enabledDirections.findIndex((item) => item.id === main.id)
    const auxiliaries = Array.from({ length: difficulty.auxiliaryCount }, (_, offset) => enabledDirections[(mainPosition + offset + 1) % enabledDirections.length])
      .filter((item): item is SimulationDirection => Boolean(item) && item.id !== main.id)
      .filter((item, auxIndex, items) => items.findIndex((candidate) => candidate.id === item.id) === auxIndex)
      .slice(0, difficulty.auxiliaryCount)
    const capability = capabilityById.get(main.jobCapabilityId ?? '')
    const source = questionSources(main, capability, input.cards.filter((card) => card.projectId === input.project.id), input.settings)
    const dimensions = evaluationDimensions(main, capability, input.settings, index)
    const questionKey = `${input.project.id}|${input.project.currentSnapshotId}|${input.settings.round}|${input.settings.difficulty}|${main.id}|${index}`
    return {
      id: `simulation-question-${stableHash(questionKey)}`,
      order: index + 1,
      question: questionText(input.settings.round, main, capability, index),
      questionType: questionType(input.settings.round, index),
      mainDirectionId: main.id,
      mainDirectionName: main.name,
      auxiliaryDirectionIds: auxiliaries.map((item) => item.id),
      directionWeights: directionWeights(main, auxiliaries),
      evaluationDimensions: dimensions,
      sources: source.sources,
      capabilityCardIds: source.capabilityCardIds,
      difficulty: input.settings.difficulty,
      timeBudget: budget,
      followUpRule: followUpRule(input.settings),
      coveredDimensionIds: [],
      uncoveredDimensionIds: dimensions.map((item) => item.id),
      status: 'planned'
    }
  })

  const scheduledDirectionIds = new Set(questions.map((question) => question.mainDirectionId))
  const missingHigh = enabledDirections.filter((direction) => direction.importance === 'high' && !scheduledDirectionIds.has(direction.id))
  const sourceIdsByType = (type: SimulationQuestionSource['type']) => unique(questions.flatMap((question) => question.sources.filter((source) => source.type === type).map((source) => source.sourceId)))
  const warnings = [
    '轮次只控制题型比例，不代表目标公司的真实面试风格。',
    `“${SIMULATION_DIFFICULTY_LABELS[input.settings.difficulty]}”是 SparkCue 的模拟参数，不是公司事实。`,
    ...(enabledDirections.some((direction) => direction.sourceType === 'user-added') ? ['本场包含用户自定义方向，来源将明确标记为“本场自定义”。'] : [])
  ]
  const blockingIssues = missingHigh.map((direction) => `高重要方向“${direction.name}”尚未安排主问题；请增加时长、降低重要程度或减少其他方向。`)
  const directionPreview = enabledDirections.map((direction) => ({
    id: direction.id,
    name: direction.name,
    importance: direction.importance,
    questionCount: questions.filter((question) => question.mainDirectionId === direction.id).length
  }))
  const plan: SimulationPlan = {
    id: `simulation-plan-${stableHash(`${input.project.id}|${now}|${JSON.stringify(input.settings)}`)}`,
    projectId: input.project.id,
    projectSnapshotId: input.project.currentSnapshotId,
    settings: input.settings,
    questions,
    cardSnapshot: capturePracticeCards(input.project.id, input.project.currentSnapshotId,
      unique(questions.flatMap((question) => question.capabilityCardIds)), input.cards, now),
    preview: {
      durationMinutes: input.settings.durationMinutes,
      openingReserveMs: reserve.openingReserveMs,
      closingReserveMs: reserve.closingReserveMs,
      difficulty: input.settings.difficulty,
      round: input.settings.round,
      directions: directionPreview,
      mainQuestionRange: { min: questions.length, max: questions.length },
      followUpRange: { min: 0, max: questions.reduce((sum, question) => sum + question.followUpRule.maxRounds, 0) },
      sourceCounts: {
        jdRequirements: sourceIdsByType('jd-requirement').length,
        capabilityCards: sourceIdsByType('capability-card').length,
        historicalWeaknesses: sourceIdsByType('historical-weakness').length
      },
      warnings,
      blockingIssues
    },
    createdAt: now,
    updatedAt: now
  }
  const errors = validateSimulationPlan(plan, projectCapabilities)
  if (errors.length) throw new Error(errors.join(' '))
  return plan
}

export function validateSimulationPlan(plan: SimulationPlan, capabilities: JobCapability[] = []): string[] {
  const errors: string[] = []
  errors.push(...validatePracticeCardSnapshot(plan.cardSnapshot, plan.projectId, plan.projectSnapshotId,
    unique(plan.questions.flatMap((question) => question.capabilityCardIds))))
  const enabledIds = new Set(plan.settings.directions.filter((item) => item.enabled).map((item) => item.id))
  const capabilityById = new Map(capabilities.map((item) => [item.id, item]))
  const expectedMaxFollowUps = followUpRule(plan.settings).maxRounds
  for (const question of plan.questions) {
    if (!enabledIds.has(question.mainDirectionId)) errors.push(`题目 ${question.order} 使用了已移除的主方向。`)
    if (question.auxiliaryDirectionIds.length > 2 || question.auxiliaryDirectionIds.some((id) => !enabledIds.has(id))) errors.push(`题目 ${question.order} 的辅助方向无效。`)
    if (question.directionWeights.reduce((sum, item) => sum + item.weight, 0) !== 100) errors.push(`题目 ${question.order} 的方向权重不等于 100%。`)
    if (question.evaluationDimensions.length < 3 || question.evaluationDimensions.length > 5) errors.push(`题目 ${question.order} 的评价维度必须为 3～5 个。`)
    if (question.evaluationDimensions.reduce((sum, item) => sum + item.weight, 0) !== 100) errors.push(`题目 ${question.order} 的评价维度权重不等于 100%。`)
    if (!question.sources.length || question.sources.some((source) => !source.sourceId || !source.detail)) errors.push(`题目 ${question.order} 缺少可查看来源。`)
    if (question.followUpRule.maxRounds !== expectedMaxFollowUps) errors.push(`题目 ${question.order} 的追问上限与难度不一致。`)
    if (question.timeBudget.totalMs !== question.timeBudget.mainQuestionMs + question.timeBudget.answerMs + question.timeBudget.followUpMs) errors.push(`题目 ${question.order} 的时间预算不闭合。`)
    for (const dimension of question.evaluationDimensions) {
      if (dimension.evaluationRubric !== undefined) {
        if (dimension.evaluationRubric?.dimensionId !== dimension.id || dimension.evaluationRubric?.label !== dimension.label) errors.push(`题目 ${question.order} 的等级标准与维度不一致。`)
        errors.push(...validateAnswerDimensionRubric(dimension.evaluationRubric))
      }
      if (dimension.type === 'general' && !(dimension.id in SIMULATION_GENERAL_DIMENSIONS)) errors.push(`题目 ${question.order} 使用了未允许的通用评价维度。`)
      if (dimension.type === 'professional') {
        const capability = capabilityById.get(dimension.sourceId ?? '')
        if (capabilities.length > 0 && (!capability || !['jd-explicit', 'jd-inferred'].includes(capability.sourceLevel))) errors.push(`题目 ${question.order} 的专业维度没有 JD 来源。`)
      }
    }
  }
  if (new Set(plan.questions.map((item) => item.id)).size !== plan.questions.length) errors.push('计划题目 ID 不唯一。')
  return unique(errors)
}

export function confirmSimulationPlan(plan: SimulationPlan, now = Date.now()): SimulationPlan {
  const errors = validateSimulationPlan(plan)
  if (errors.length) throw new Error(errors.join(' '))
  if (plan.preview.blockingIssues.length) throw new Error(plan.preview.blockingIssues.join(' '))
  return { ...plan, confirmedAt: now, updatedAt: now }
}

export function reallocateSimulationPlanAfterOverrun(plan: SimulationPlan, input: {
  currentQuestionId: string
  elapsedMs: number
}): SimulationPlan {
  const remainingMs = Math.max(0, plan.settings.durationMinutes * 60_000 - input.elapsedMs - plan.preview.closingReserveMs)
  const directionById = new Map(plan.settings.directions.map((item) => [item.id, item]))
  const completedOrCurrent = plan.questions.filter((question) => question.id === input.currentQuestionId || question.coveredDimensionIds.length > 0)
  let available = remainingMs
  const pending = plan.questions.filter((question) => !completedOrCurrent.includes(question)).sort((left, right) => {
    const importance = IMPORTANCE_SCORE[directionById.get(right.mainDirectionId)?.importance ?? 'low'] - IMPORTANCE_SCORE[directionById.get(left.mainDirectionId)?.importance ?? 'low']
    return importance || left.order - right.order
  })
  const keep = new Set<string>()
  for (const question of pending) {
    const importance = directionById.get(question.mainDirectionId)?.importance ?? 'low'
    if (question.timeBudget.totalMs <= available || importance === 'high') {
      keep.add(question.id)
      available = Math.max(0, available - question.timeBudget.totalMs)
    }
  }
  const questions = plan.questions.map((question) => {
    if (question.id === input.currentQuestionId || completedOrCurrent.includes(question) || keep.has(question.id)) return question
    return { ...question, status: 'cancelled' as const, cancellationReason: (directionById.get(question.mainDirectionId)?.importance === 'low' ? 'low-priority' : 'time-insufficient') as 'low-priority' | 'time-insufficient' }
  })
  return { ...plan, questions, updatedAt: Date.now() }
}

export function simulationEndDecision(input: {
  userEnded: boolean
  elapsedMs: number
  durationMinutes: number
  isAnswering: boolean
  allHighImportanceDirectionsComplete: boolean
  canStartCompleteNextQuestion: boolean
}): 'continue' | 'finish-current-answer' | 'user-ended' | 'time-ended' | 'high-priority-complete' {
  if (input.userEnded) return 'user-ended'
  if (input.elapsedMs >= input.durationMinutes * 60_000) return input.isAnswering ? 'finish-current-answer' : 'time-ended'
  if (input.allHighImportanceDirectionsComplete && !input.canStartCompleteNextQuestion) return input.isAnswering ? 'finish-current-answer' : 'high-priority-complete'
  return 'continue'
}
