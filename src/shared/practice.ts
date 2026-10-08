import { createReviewPreparationTask, findReviewPreparationTask, upsertReviewPreparationTask } from './preparationTasks'
import { capturePracticeCards, validatePracticeCardSnapshot } from './practiceCardSnapshot'
import { snapshotPracticeAnswerTiming, validatePracticeAnswerTiming } from './practiceTiming'
import { validateAnswerDraft } from './answerDraft'
import { createAnswerDimensionRubric, validateAnswerDimensionRubric } from './answerEvaluation'
import type {
  AnswerLength,
  CapabilityCard,
  InterviewProject,
  JobCapability,
  PracticeInputMode,
  PracticePlan,
  PracticeQuestion,
  PracticeQuestionCount,
  PracticeQuestionReview,
  PracticeQuestionSource,
  PracticeResponse,
  PracticeSession,
  PreparationTask
} from './types'

const ALLOWED_COUNTS = new Set<PracticeQuestionCount>([3, 4, 5])
const GENERAL_INTENTS = [
  { id: 'motivation', direction: '求职动机与岗位匹配', text: '结合当前岗位，说明你为什么选择这个方向，以及你能带来的独特价值。' },
  { id: 'problem-solving', direction: '问题分析与解决', text: '请选一个真实问题，说明你如何定位原因、做出取舍并验证结果。' },
  { id: 'collaboration', direction: '沟通协作', text: '请用一个真实场景说明你如何与不同角色协作并推动共识。' },
  { id: 'learning', direction: '学习与适应', text: '请说明一次你快速学习新领域并把它转化为实际成果的经历。' },
  { id: 'reflection', direction: '复盘与改进', text: '请复盘一次结果不理想的真实经历，并说明之后做了哪些改进。' }
] as const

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

function directionKey(value: string): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function capabilityMatchesDirection(capability: JobCapability, direction: string): boolean {
  const key = directionKey(direction)
  return Boolean(key && [capability.name, ...capability.questionDirections].some((value) => directionKey(value) === key))
}

export interface PreviousPracticeRecord {
  session: PracticeSession
  reviews: PracticeQuestionReview[]
  completedAt: number
}

function hasUniqueHistoryIds<T>(rows: T[], id: (row: T) => unknown): boolean {
  const seen = new Set<string>()
  for (const row of rows) {
    if (!row || typeof row !== 'object') return false
    const value = id(row)
    if (typeof value !== 'string' || !value.trim() || seen.has(value)) return false
    seen.add(value)
  }
  return true
}

/** Read only recorded answers; a terminal label or a later coach edit is not evidence. */
export function selectPreviousPractice(
  projectId: string,
  primaryDirection: string,
  sessions: PracticeSession[]
): PreviousPracticeRecord | undefined {
  const direction = directionKey(primaryDirection)
  if (!direction || !Array.isArray(sessions)) return undefined
  const candidates: PreviousPracticeRecord[] = []
  for (const session of sessions) {
    if (!session || typeof session.id !== 'string' || !session.id.trim() || !session.plan || !Array.isArray(session.responses) || !Array.isArray(session.reviews) || !Array.isArray(session.plan.questions) ||
      session.projectId !== projectId || session.plan.projectId !== projectId ||
      !['completed', 'cancelled'].includes(session.status) || directionKey(session.plan.primaryDirection) !== direction) continue
    if (!hasUniqueHistoryIds(session.responses, (response) => response.questionId) ||
      !hasUniqueHistoryIds(session.plan.questions, (question) => question.id) ||
      !hasUniqueHistoryIds(session.reviews, (review) => review.questionId)) continue
    const responses = new Map(session.responses.map((response) => [response.questionId, response]))
    const questions = new Map(session.plan.questions.map((question) => [question.id, question]))
    const reviews = session.reviews.filter((review) => {
      const question = questions.get(review.questionId)
      const response = responses.get(review.questionId)
      return Boolean(question && response && directionKey(question.mainDirection) === direction &&
        typeof response.actualAnswer === 'string' && typeof review.actualAnswer === 'string' &&
        typeof question.text === 'string' && typeof review.question === 'string' &&
        Array.isArray(question.evaluationDimensions) && question.evaluationDimensions.every((item) => typeof item === 'string') &&
        Array.isArray(review.uncoveredDimensions) && review.uncoveredDimensions.every((item) => typeof item === 'string') &&
        response.actualAnswer.trim() && response.actualAnswer.trim() === review.actualAnswer.trim() &&
        question.text.trim() === review.question.trim() &&
        Number.isFinite(response.completedAt) && response.completedAt > 0 &&
        (response.inputMode === 'manual' || (response.inputMode === 'voice' && response.voiceRecorded === true)))
    })
    if (!reviews.length) continue
    const responseCompletedAt = Math.max(...reviews.map((review) => responses.get(review.questionId)!.completedAt))
    // Legacy records may lack endedAt. Never use updatedAt: generating coaching
    // after an interview must not change which interview happened last.
    const completedAt = session.endedAt === undefined ? responseCompletedAt : session.endedAt
    if (!Number.isFinite(completedAt) || completedAt < responseCompletedAt) continue
    candidates.push({ session, reviews, completedAt })
  }
  return candidates.sort((left, right) => right.completedAt - left.completedAt || left.session.id.localeCompare(right.session.id))[0]
}

function latestPreviousWeak(projectId: string, primaryDirection: string, sessions: PracticeSession[]): PracticePlan['previousWeakDimensions'] {
  const previous = selectPreviousPractice(projectId, primaryDirection, sessions)
  if (!previous) return []
  const seen = new Set<string>()
  return previous.reviews.flatMap((review) => review.uncoveredDimensions
    .filter((dimension) => previous.session.plan.questions.find((question) => question.id === review.questionId)?.evaluationDimensions.includes(dimension))
    .map((dimension) => ({
      dimension,
      sourceSessionId: previous.session.id,
      sourceQuestionId: review.questionId
    }))).filter((item) => {
    const key = item.dimension.trim().toLowerCase()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function recommendPracticeCards(
  primaryDirection: string,
  primaryJobCapabilityId: string | undefined,
  cards: CapabilityCard[],
  capabilities: JobCapability[]
): string[] {
  const primary = capabilities.find((item) => item.id === primaryJobCapabilityId && capabilityMatchesDirection(item, primaryDirection))
  const linked = primary?.links.map((link) => link.cardId) ?? []
  const needle = primaryDirection.toLowerCase()
  const semantic = cards
    .filter((card) => card.status !== 'rejected' && card.status !== 'source-stale')
    .filter((card) => [card.name, ...card.capabilityDirections, ...card.questionTypes].join(' ').toLowerCase().includes(needle) ||
      card.capabilityDirections.some((direction) => needle.includes(direction.toLowerCase())))
    .map((card) => card.id)
  return unique([...linked, ...semantic]).filter((id) => cards.some((card) => card.id === id)).slice(0, 4)
}

function questionPool(input: {
  project: InterviewProject
  primaryDirection: string
  primaryJobCapability?: JobCapability
  capabilities: JobCapability[]
  cards: CapabilityCard[]
  confirmedCardIds: string[]
  previousWeakDimensions: PracticePlan['previousWeakDimensions']
  usePreviousWeakQuestions: boolean
}): Array<{ text: string; auxiliaryDirection?: string; source: PracticeQuestionSource; capabilityCardIds: string[]; dimensions: string[]; followUp?: string }> {
  const pool: Array<{ text: string; auxiliaryDirection?: string; source: PracticeQuestionSource; capabilityCardIds: string[]; dimensions: string[]; followUp?: string }> = []
  if (input.usePreviousWeakQuestions) {
    for (const weak of input.previousWeakDimensions) {
      pool.push({
        text: `上次练习中“${weak.dimension}”仍未充分覆盖。请重新回答，并用本人真实经历把这一点说明清楚。`,
        auxiliaryDirection: weak.dimension,
        source: { type: 'historical-gap', label: '上次薄弱问题', sourceId: weak.sourceSessionId, detail: `来自上次练习题 ${weak.sourceQuestionId} 的未覆盖维度：${weak.dimension}` },
        capabilityCardIds: input.confirmedCardIds,
        dimensions: unique([weak.dimension, '本人行动', '可验证结果']),
        followUp: `如果只追问“${weak.dimension}”，你还能补充哪条具体事实？`
      })
    }
  }

  const relatedCapabilities = input.capabilities.filter((item) => capabilityMatchesDirection(item, input.primaryDirection))
  const explicit = input.primaryJobCapability?.sourceLevel === 'jd-explicit' && input.primaryJobCapability.sourceAnchor
    ? input.primaryJobCapability
    : relatedCapabilities.find((item) => item.sourceLevel === 'jd-explicit' && item.sourceAnchor)
  if (explicit?.sourceAnchor) {
    pool.push({
      text: `JD 明确提到“${explicit.sourceAnchor.quote}”。请结合本人真实经历说明你如何满足这项要求。`,
      auxiliaryDirection: explicit.questionDirections[0],
      source: { type: 'jd-explicit', label: 'JD 原句', sourceId: explicit.id, detail: explicit.sourceLabel, quote: explicit.sourceAnchor.quote },
      capabilityCardIds: unique([...input.confirmedCardIds, ...explicit.links.map((link) => link.cardId)]),
      dimensions: ['岗位关联', '本人行动', '可验证结果'],
      followUp: '其中最能证明你胜任这项要求的事实是什么？'
    })
  }

  const gap = input.primaryJobCapability?.evidenceStrength === 'gap' || input.primaryJobCapability?.missingFields.length
    ? input.primaryJobCapability
    : relatedCapabilities.find((item) => ['gap', 'weak', 'pending'].includes(item.evidenceStrength))
  if (gap) {
    pool.push({
      text: `针对“${gap.name}”，当前证据还缺少${gap.missingFields.join('、') || '完整支撑'}。请说明一段可以核验的真实经历；没有相关经历时请直接说明。`,
      auxiliaryDirection: gap.questionDirections[0],
      source: { type: 'evidence-gap', label: '证据缺口', sourceId: gap.id, detail: `${gap.evidenceStrength} · 缺少：${gap.missingFields.join('、') || '完整事实'}` },
      capabilityCardIds: unique([...input.confirmedCardIds, ...gap.links.map((link) => link.cardId)]),
      dimensions: unique(['事实边界', ...gap.missingFields.slice(0, 2), '本人行动']),
      followUp: '这段回答中，哪一项还需要补充原始资料才能确认？'
    })
  }

  for (const card of input.confirmedCardIds.map((id) => input.cards.find((item) => item.id === id)).filter((item): item is CapabilityCard => Boolean(item))) {
    pool.push({
      text: `请围绕“${card.name}”讲一段真实经历，重点说明你本人做了什么，以及结果如何。`,
      auxiliaryDirection: card.capabilityDirections.find((direction) => direction !== input.primaryDirection),
      source: { type: 'capability-card', label: '已确认能力卡片', sourceId: card.id, detail: `${card.name} · 完整度 ${card.completeness}%` },
      capabilityCardIds: [card.id],
      dimensions: ['角色与情境', '本人行动', '结果与反思'],
      followUp: '如果只能保留一个最有说服力的细节，你会保留什么？'
    })
  }

  for (const intent of GENERAL_INTENTS) {
    pool.push({
      text: intent.text,
      auxiliaryDirection: intent.direction === input.primaryDirection ? undefined : intent.direction,
      source: { type: 'general-intent', label: '限定通用意图', sourceId: `general-${intent.id}`, detail: '仅用于补齐练习覆盖，不代表公司偏好或用户事实。' },
      capabilityCardIds: input.confirmedCardIds,
      dimensions: ['回答结构', '本人行动', '结果与反思'],
      followUp: '请再补充一个能被资料或具体细节支撑的关键点。'
    })
  }
  return pool
}

export function createPracticePlan(input: {
  project: InterviewProject
  primaryDirection: string
  primaryJobCapabilityId?: string
  cards: CapabilityCard[]
  capabilities: JobCapability[]
  confirmedCardIds?: string[]
  questionCount: PracticeQuestionCount
  answerLength: AnswerLength
  usePreviousWeakQuestions: boolean
  previousSessions: PracticeSession[]
}, now = Date.now()): PracticePlan {
  if (!ALLOWED_COUNTS.has(input.questionCount)) throw new Error('定向练习题目数量只能是 3、4 或 5。')
  if (!input.primaryDirection.trim()) throw new Error('请选择一个主练习方向。')
  const projectCards = input.cards.filter((card) => card.projectId === input.project.id)
  const capabilities = input.capabilities.filter((item) => item.projectId === input.project.id)
  const primary = capabilities.find((item) => item.id === input.primaryJobCapabilityId && capabilityMatchesDirection(item, input.primaryDirection))
  const recommendedCardIds = recommendPracticeCards(input.primaryDirection, input.primaryJobCapabilityId, projectCards, capabilities)
  const confirmedCardIds = unique(input.confirmedCardIds ?? recommendedCardIds).filter((id) => projectCards.some((card) => card.id === id))
  const previousWeakDimensions = latestPreviousWeak(input.project.id, input.primaryDirection, input.previousSessions)
  const candidates = questionPool({
    project: input.project,
    primaryDirection: input.primaryDirection.trim(),
    primaryJobCapability: primary,
    capabilities,
    cards: projectCards,
    confirmedCardIds,
    previousWeakDimensions,
    usePreviousWeakQuestions: input.usePreviousWeakQuestions
  })
  const seen = new Set<string>()
  const selected = candidates.filter((candidate) => {
    const key = `${candidate.source.type}|${candidate.source.sourceId}|${candidate.text}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, input.questionCount)
  if (selected.length !== input.questionCount) throw new Error('当前项目无法生成足量且可追溯的练习题。')
  const planId = `practice-plan-${stableHash(`${input.project.id}|${input.project.currentSnapshotId}|${now}|${input.primaryDirection}`)}`
  const questions: PracticeQuestion[] = selected.map((candidate, index) => ({
    id: `practice-question-${stableHash(`${planId}|${index}|${candidate.text}`)}`,
    order: index + 1,
    text: candidate.text,
    mainDirection: input.primaryDirection.trim(),
    ...(candidate.auxiliaryDirection && candidate.auxiliaryDirection !== input.primaryDirection.trim() ? { auxiliaryDirection: candidate.auxiliaryDirection } : {}),
    sources: [candidate.source],
    capabilityCardIds: candidate.capabilityCardIds,
    evaluationDimensions: unique(candidate.dimensions).slice(0, 4),
    evaluationRubrics: unique(candidate.dimensions).slice(0, 4).map((label) => createAnswerDimensionRubric({ dimensionId: label, label })),
    ...(candidate.followUp ? { followUp: candidate.followUp } : {})
  }))
  const plan: PracticePlan = {
    id: planId,
    projectId: input.project.id,
    projectSnapshotId: input.project.currentSnapshotId,
    primaryDirection: input.primaryDirection.trim(),
    ...(primary ? { primaryJobCapabilityId: primary.id } : {}),
    recommendedCardIds,
    confirmedCardIds,
    questionCount: input.questionCount,
    answerLength: input.answerLength,
    usePreviousWeakQuestions: input.usePreviousWeakQuestions,
    previousWeakDimensions,
    questions,
    cardSnapshot: capturePracticeCards(input.project.id, input.project.currentSnapshotId,
      unique([...confirmedCardIds, ...questions.flatMap((question) => question.capabilityCardIds)]), projectCards, now),
    createdAt: now
  }
  const errors = validatePracticePlan(plan)
  if (errors.length) throw new Error(errors.join(' '))
  return plan
}

export function validatePracticePlan(plan: PracticePlan): string[] {
  const errors: string[] = []
  errors.push(...validatePracticeCardSnapshot(plan.cardSnapshot, plan.projectId, plan.projectSnapshotId,
    unique([...plan.confirmedCardIds, ...plan.questions.flatMap((question) => question.capabilityCardIds)])))
  if (!ALLOWED_COUNTS.has(plan.questionCount)) errors.push('题目数量必须为 3、4 或 5。')
  if (plan.questions.length !== plan.questionCount) errors.push('结构化题目计划与选择的题目数量不一致。')
  if (!plan.primaryDirection.trim()) errors.push('缺少主练习方向。')
  if (plan.questions.some((question) => !question.mainDirection.trim() || question.mainDirection !== plan.primaryDirection)) errors.push('每题必须且只能有一个统一主方向。')
  if (plan.questions.some((question) => question.sources.length === 0 || !question.sources.every((source) => source.sourceId && source.detail))) errors.push('每题必须保留可解释来源。')
  if (plan.questions.some((question) => question.evaluationDimensions.length === 0)) errors.push('每题必须定义评价维度。')
  for (const question of plan.questions) {
    if (question.evaluationRubrics === undefined) continue // No retroactive defaults for older plans.
    if (!Array.isArray(question.evaluationRubrics) || question.evaluationRubrics.length !== question.evaluationDimensions.length
      || question.evaluationRubrics.some((rubric, index) => rubric?.dimensionId !== question.evaluationDimensions[index] || rubric?.label !== question.evaluationDimensions[index])) {
      errors.push('逐维度等级标准与本题计划不一致。')
      continue
    }
    errors.push(...question.evaluationRubrics.flatMap(validateAnswerDimensionRubric))
  }
  if (new Set(plan.questions.map((question) => question.id)).size !== plan.questions.length) errors.push('题目 ID 不唯一。')
  return errors
}

export function createPracticeSession(plan: PracticePlan, now = Date.now()): PracticeSession {
  const errors = validatePracticePlan(plan)
  if (errors.length) throw new Error(errors.join(' '))
  return {
    id: `practice-session-${stableHash(`${plan.id}|${now}`)}`,
    projectId: plan.projectId,
    projectSnapshotId: plan.projectSnapshotId,
    plan: JSON.parse(JSON.stringify(plan)) as PracticePlan,
    status: 'planned',
    currentQuestionIndex: 0,
    responses: [],
    reviews: [],
    createdAt: now,
    updatedAt: now
  }
}

export function startPracticeSession(session: PracticeSession, now = Date.now()): PracticeSession {
  if (session.status !== 'planned') throw new Error('只有已规划的练习可以开始。')
  return { ...session, status: 'running', startedAt: now, updatedAt: now }
}

export function recordPracticeResponse(session: PracticeSession, input: {
  actualAnswer: string
  inputMode: PracticeInputMode
  voiceRecorded?: boolean
  durationMs?: number
  followUpAnswer?: string
}, now = Date.now()): PracticeSession {
  if (session.status !== 'running') throw new Error('练习尚未开始或已经结束。')
  const question = session.plan.questions[session.currentQuestionIndex]
  if (!question) throw new Error('当前没有可回答的练习题。')
  if (!input.actualAnswer.trim()) throw new Error('请通过真实语音转写或手动输入完成回答。')
  if (input.inputMode === 'voice' && !input.voiceRecorded) throw new Error('语音回答必须来自本次真实录音。')
  if (validateAnswerDraft(session).length || session.answerDraft?.requiresReview) throw new Error('请先核对恢复的回答草稿，再提交。')
  const timingErrors = validatePracticeAnswerTiming(session)
  if (timingErrors.length) throw new Error(timingErrors.join(' '))
  if (input.durationMs !== undefined && (!Number.isFinite(input.durationMs) || input.durationMs < 0)) throw new Error('回答用时必须为有效的非负数。')
  const timing = snapshotPracticeAnswerTiming(session, now).answerTiming
  const response: PracticeResponse = {
    questionId: question.id,
    actualAnswer: input.actualAnswer.trim(),
    inputMode: input.inputMode,
    voiceRecorded: input.inputMode === 'voice',
    followUpAsked: Boolean(input.followUpAnswer?.trim()),
    ...(timing ? { durationMs: timing.elapsedMs, timing: { version: 1, source: 'active-answer-clock',
      stoppedAt: timing.stoppedAt ?? now, recoveredFromCheckpoint: Boolean(timing.recoveredFromCheckpoint) } }
      : input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
    ...(input.followUpAnswer?.trim() ? { followUpAnswer: input.followUpAnswer.trim() } : {}),
    completedAt: now
  }
  return {
    ...session,
    answerTiming: undefined,
    answerDraft: undefined,
    responses: [...session.responses.filter((item) => item.questionId !== question.id), response],
    currentQuestionIndex: Math.min(session.plan.questions.length, session.currentQuestionIndex + 1),
    updatedAt: now
  }
}

export function reviewPracticeResponse(question: PracticeQuestion, response: PracticeResponse, now: number): PracticeQuestionReview {
  const answer = `${response.actualAnswer} ${response.followUpAnswer ?? ''}`.trim()
  const hasAction = /我(?:负责|推动|设计|分析|协调|完成|建立|解决|选择|验证)|本人/u.test(answer)
  const hasResult = /(?:\d+(?:\.\d+)?%?|结果|提升|降低|完成|上线|交付|验证)/u.test(answer)
  const hasContext = answer.length >= 40
  const coveredDimensions = question.evaluationDimensions.filter((dimension) => {
    if (/行动|决策|角色/u.test(dimension)) return hasAction
    if (/结果|指标|验证|反思/u.test(dimension)) return hasResult
    if (/情境|岗位|结构|事实/u.test(dimension)) return hasContext
    return answer.length >= 70
  })
  const uncoveredDimensions = question.evaluationDimensions.filter((dimension) => !coveredDimensions.includes(dimension))
  return {
    id: `practice-review-${stableHash(`${question.id}|${response.completedAt}`)}`,
    questionId: question.id,
    question: question.text,
    actualAnswer: response.actualAnswer,
    strengths: [
      ...(hasContext ? ['回答已形成可理解的完整表达。'] : []),
      ...(hasAction ? ['回答包含本人行动。'] : []),
      ...(hasResult ? ['回答包含结果或可验证信息。'] : [])
    ],
    improvements: uncoveredDimensions.map((dimension) => `补充“${dimension}”的真实事实或明确说明暂无依据。`),
    coveredDimensions,
    uncoveredDimensions,
    preparationTaskIds: [],
    sourceIds: question.sources.map((source) => source.sourceId),
    createdAt: now
  }
}

export function cancelPracticeSession(session: PracticeSession, now = Date.now()): PracticeSession {
  if (!['planned', 'running'].includes(session.status)) throw new Error('当前练习不能取消。')
  const completedIds = new Set(session.responses.map((response) => response.questionId))
  const reviewsByQuestion = new Map(session.reviews.map((review) => [review.questionId, review]))
  const reviews = session.plan.questions
    .filter((question) => completedIds.has(question.id))
    .map((question) => reviewsByQuestion.get(question.id) ?? reviewPracticeResponse(question, session.responses.find((item) => item.questionId === question.id)!, now))
  return { ...session, answerTiming: undefined, answerDraft: undefined, status: 'cancelled', reviews, endedAt: now, updatedAt: now }
}

export function completePracticeSession(input: {
  session: PracticeSession
  project: InterviewProject
  existingTasks: PreparationTask[]
}, now = Date.now()): { session: PracticeSession; tasks: PreparationTask[] } {
  if (input.session.status !== 'running') throw new Error('只有进行中的练习可以完成。')
  if (input.session.responses.length !== input.session.plan.questionCount) throw new Error('所有计划题目均完成回答后才能结束练习。')
  let tasks = input.existingTasks
  const reviews = input.session.plan.questions.map((question) => {
    const response = input.session.responses.find((item) => item.questionId === question.id)
    if (!response) throw new Error(`题目 ${question.order} 缺少实际回答。`)
    const review = reviewPracticeResponse(question, response, now)
    const preparationTaskIds: string[] = []
    for (const dimension of review.uncoveredDimensions) {
      const candidate = createReviewPreparationTask({
        project: input.project,
        projectSnapshotId: input.session.projectSnapshotId,
        originType: 'simulation-review',
        sourceId: input.session.id,
        sourceLabel: '定向练习复盘',
        questionId: question.id,
        question: question.text,
        reason: `本地初步提示（非质量等级）：本题未定位到“${dimension}”的充分表述，请核对实际回答后再决定是否补充。`,
        capabilityCardId: question.capabilityCardIds[0],
        jobCapabilityId: input.session.plan.primaryJobCapabilityId,
        targetAnswerLength: input.session.plan.answerLength,
        primaryDimensionUncovered: dimension === question.evaluationDimensions[0],
        gapKey: `practice|${input.session.plan.primaryDirection}|${dimension}`
      }, now)
      tasks = upsertReviewPreparationTask(tasks, candidate, now)
      const linked = findReviewPreparationTask(tasks, candidate)
      if (linked) preparationTaskIds.push(linked.id)
    }
    return { ...review, preparationTaskIds: unique(preparationTaskIds) }
  })
  return {
    session: { ...input.session, status: 'completed', currentQuestionIndex: input.session.plan.questionCount, reviews, endedAt: now, updatedAt: now },
    tasks
  }
}

export function previousPracticeSummary(projectId: string, sessions: PracticeSession[], primaryDirection: string): {
  dimensions: string[]
  sources: string[]
  sessionId?: string
  questionIds?: string[]
  completedAt?: number
} {
  const previous = selectPreviousPractice(projectId, primaryDirection, sessions)
  if (!previous) return { dimensions: [], sources: [] }
  const weak = latestPreviousWeak(projectId, primaryDirection, [previous.session])
  return {
    dimensions: unique(weak.map((item) => item.dimension)),
    sources: unique(previous.reviews.flatMap((review) => review.sourceIds)),
    sessionId: previous.session.id,
    questionIds: unique(weak.map((item) => item.sourceQuestionId)),
    completedAt: previous.completedAt
  }
}
