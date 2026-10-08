import { recalculateJobCapabilityMatrix } from './jobCapabilityMatrix'
import { containsCredentialText } from './sourceQuality'
import { ANSWER_RUBRIC_VERSION } from './answerEvaluation'
import type {
  AnswerLength,
  CapabilityCard,
  CapabilityFact,
  CapabilityMetric,
  InterviewProject,
  JobCapability,
  PreparationTask,
  PreparationTaskArtifact,
  PreparationTaskOrigin,
  PreparationTaskOriginType,
  PreparationTaskType
} from './types'

const GENERATED_ORIGINS = new Set<PreparationTaskOriginType>(['job-capability', 'capability-card'])
const ALLOWED_ORIGINS = new Set<PreparationTaskOriginType>([
  'job-capability', 'capability-card', 'simulation-review', 'formal-review', 'user'
])

function stableHash(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function generatedId(dedupeKey: string): string {
  return `task-${stableHash(dedupeKey)}`
}

function priorityForCapability(capability: JobCapability): number {
  if (capability.importance === 'high' && capability.evidenceStrength === 'gap') return 600
  if (capability.importance === 'high' && ['pending', 'weak'].includes(capability.evidenceStrength)) return 500
  if (capability.importance === 'medium' && capability.evidenceStrength === 'gap') return 300
  if (capability.importance === 'medium' && ['pending', 'weak'].includes(capability.evidenceStrength)) return 250
  return 100
}

function allFacts(card: CapabilityCard): CapabilityFact[] {
  return [
    ...card.confirmedRoles, ...card.pendingRoles, ...card.confirmedActions, ...card.confirmedResults,
    ...card.confirmedMetrics, ...card.toolsAndMethods, ...(card.timeInfo ? [card.timeInfo] : []),
    ...(card.teamInfo ? [card.teamInfo] : [])
  ]
}

function candidateFactForMissingField(capability: JobCapability, cards: CapabilityCard[], field: string): { card?: CapabilityCard; fact?: CapabilityFact } {
  const byId = new Map(cards.map((card) => [card.id, card]))
  const linked = capability.links.map((link) => byId.get(link.cardId)).filter((card): card is CapabilityCard => Boolean(card))
  const pools = linked.flatMap((card) => {
    const preferred = /结果/u.test(field)
      ? card.confirmedResults
      : /行动/u.test(field)
        ? card.confirmedActions
        : /角色|经历|场景/u.test(field)
          ? [...card.pendingRoles, ...card.confirmedActions]
          : allFacts(card)
    return preferred.filter((fact) => fact.status === 'pending').map((fact) => ({ card, fact }))
  })
  return pools[0] ?? { card: linked[0] }
}

function jobCapabilityTasks(project: InterviewProject, matrix: JobCapability[], cards: CapabilityCard[], now: number): PreparationTask[] {
  return matrix
    .filter((capability) => capability.projectId === project.id && ['high', 'medium'].includes(capability.importance) && ['gap', 'pending', 'weak'].includes(capability.evidenceStrength))
    .flatMap((capability) => capability.missingFields.map((field) => {
      const target = candidateFactForMissingField(capability, cards, field)
      const dedupeKey = `${project.id}|${project.currentSnapshotId}|job-capability|${capability.id}|${field}`
      const reason = `${capability.sourceLabel}“${capability.name}”目前为${capability.evidenceStrength === 'gap' ? '证据缺口' : capability.evidenceStrength === 'pending' ? '待确认' : '弱依据'}，缺少“${field}”。`
      return {
        id: generatedId(dedupeKey),
        projectId: project.id,
        projectSnapshotId: project.currentSnapshotId,
        dedupeKey,
        title: `补齐 ${capability.name}：${field}`,
        type: 'fact-completion' as const,
        reason,
        jobCapabilityId: capability.id,
        ...(target.card ? { capabilityCardId: target.card.id } : {}),
        ...(target.fact ? { capabilityFactId: target.fact.id } : {}),
        unknownField: field,
        completionCriteria: '确认对应能力卡片事实，或明确记录“目前没有可用信息”；必须保存完成产物。',
        status: 'pending' as const,
        origin: {
          type: 'job-capability' as const,
          sourceId: capability.id,
          sourceLabel: `${capability.sourceLabel} · ${capability.name}`,
          reason,
          createdAt: now
        },
        occurrences: [],
        priority: priorityForCapability(capability),
        createdAt: now,
        updatedAt: now
      }
    }))
}

function cardTasks(project: InterviewProject, cards: CapabilityCard[], now: number): PreparationTask[] {
  return cards.filter((card) => card.projectId === project.id && card.projectSnapshotId === project.currentSnapshotId).flatMap((card) => {
    const pendingFacts = allFacts(card).filter((fact) => fact.status === 'pending')
    const representative = pendingFacts[0]
    const pending: PreparationTask[] = representative ? [(() => {
      const dedupeKey = `${project.id}|${project.currentSnapshotId}|capability-card|${card.id}|review`
      const reason = `能力卡片“${card.name}”还有 ${pendingFacts.length} 条候选事实尚未由用户确认；本任务先核对一条代表事实，后续可在卡片详情继续确认其余内容。`
      return {
        id: generatedId(dedupeKey), projectId: project.id, projectSnapshotId: project.currentSnapshotId, dedupeKey,
        title: `确认能力事实：${card.name}`, type: 'fact-completion' as const, reason,
        capabilityCardId: card.id, capabilityFactId: representative.id,
        completionCriteria: '核对来源原句后确认真实表述，或明确记录“目前没有可用信息”；必须保存完成产物。',
        status: 'pending' as const,
        origin: { type: 'capability-card' as const, sourceId: card.id, sourceLabel: `能力卡片 · ${card.name}`, reason, createdAt: now },
        occurrences: [],
        priority: 450, createdAt: now, updatedAt: now
      }
    })()] : []
    const unknown = card.unknowns.map((field) => {
      const dedupeKey = `${project.id}|${project.currentSnapshotId}|capability-card|${card.id}|unknown|${field}`
      const reason = `能力卡片“${card.name}”明确保留了未知项“${field}”。`
      return {
        id: generatedId(dedupeKey), projectId: project.id, projectSnapshotId: project.currentSnapshotId, dedupeKey,
        title: `处理未知项：${card.name}`, type: 'fact-completion' as const, reason,
        capabilityCardId: card.id, unknownField: field,
        completionCriteria: '补充可确认的真实信息，或明确记录“目前没有可用信息”；必须保存完成产物。',
        status: 'pending' as const,
        origin: { type: 'capability-card' as const, sourceId: card.id, sourceLabel: `能力卡片 · ${card.name}`, reason, createdAt: now },
        occurrences: [],
        priority: 500, createdAt: now, updatedAt: now
      }
    })
    return [...pending, ...unknown]
  })
}

export function sortPreparationTasks(tasks: PreparationTask[]): PreparationTask[] {
  const stateRank = { 'in-progress': 0, pending: 0, completed: 1, dismissed: 2 } as const
  const activeRank = { 'in-progress': 0, pending: 1, completed: 2, dismissed: 3 } as const
  return [...tasks].sort((left, right) =>
    stateRank[left.status] - stateRank[right.status] || right.priority - left.priority || activeRank[left.status] - activeRank[right.status] || left.createdAt - right.createdAt || left.id.localeCompare(right.id))
}

export function validatePreparationTask(task: PreparationTask): string[] {
  const errors: string[] = []
  if (!task.projectId || !task.projectSnapshotId) errors.push('任务必须绑定项目与资料快照。')
  if (!task.title.trim()) errors.push('任务标题不能为空。')
  if (!task.reason.trim() || !task.origin.reason.trim()) errors.push('任务必须说明生成原因。')
  if (!task.completionCriteria.trim()) errors.push('任务必须说明完成标准。')
  if (!ALLOWED_ORIGINS.has(task.origin.type) || !task.origin.sourceId || !task.origin.sourceLabel.trim()) errors.push('任务来源无效。')
  if (!task.dedupeKey.trim()) errors.push('任务缺少去重键。')
  if (!Array.isArray(task.occurrences)) errors.push('任务发生记录无效。')
  if (task.status === 'completed' && !task.artifact) errors.push('已完成任务必须保存完成产物。')
  if (task.answerCriterion !== undefined) {
    const target = task.answerCriterion
    if (!target || target.rubricVersion !== ANSWER_RUBRIC_VERSION
      || !['simulation-review', 'formal-review'].includes(task.origin.type)
      || !task.historicalQuestionId || !task.question?.trim()
      || typeof target.dimensionId !== 'string' || !target.dimensionId.trim()
      || typeof target.dimensionLabel !== 'string' || !target.dimensionLabel.trim()
      || typeof target.criterionId !== 'string' || !target.criterionId.startsWith(`${target.dimensionId}:`)
      || typeof target.description !== 'string' || !target.description.trim()) errors.push('回答改进任务的题目或锁定观察标准无效。')
  }
  return errors
}

/** Rebuilds deterministic source tasks while preserving user/review tasks and completed history. */
export function generatePreparationTasks(
  project: InterviewProject,
  matrix: JobCapability[],
  cards: CapabilityCard[],
  existing: PreparationTask[],
  now = Date.now()
): PreparationTask[] {
  const safeMatrix = matrix.filter((item) => !containsCredentialText(JSON.stringify(item)))
  const safeCards = cards.filter((item) => !containsCredentialText(JSON.stringify(item)))
  const generated = [...jobCapabilityTasks(project, safeMatrix, safeCards, now), ...cardTasks(project, safeCards, now)]
  const generatedKeys = new Set(generated.map((task) => task.dedupeKey))
  const existingProject = existing.filter((task) => task.projectId === project.id)
  const existingByKey = new Map(existingProject.map((task) => [task.dedupeKey, task]))
  const merged = generated.map((task) => existingByKey.get(task.dedupeKey) ?? task)
  for (const task of existingProject) {
    if (generatedKeys.has(task.dedupeKey)) continue
    if (GENERATED_ORIGINS.has(task.origin.type) && !['completed', 'dismissed'].includes(task.status)) {
      merged.push({ ...task, status: 'dismissed', updatedAt: now })
    } else {
      merged.push(task)
    }
  }
  const unique = new Map<string, PreparationTask>()
  // Review recurrences preserve completed history plus a later active occurrence.
  // Source-generated tasks still deduplicate by their deterministic source key.
  for (const task of merged) {
    const key = GENERATED_ORIGINS.has(task.origin.type) ? task.dedupeKey : `preserved|${task.id}`
    if (!unique.has(key)) unique.set(key, task)
  }
  return sortPreparationTasks([...unique.values()])
}

export function createUserPreparationTask(input: {
  project: InterviewProject
  title: string
  type: PreparationTaskType
  reason: string
  completionCriteria: string
  question?: string
  capabilityCardId?: string
  jobCapabilityId?: string
  targetAnswerLength?: AnswerLength
}, now = Date.now()): PreparationTask {
  const nonce = `${now}|${input.title}|${input.reason}`
  const id = `task-user-${stableHash(nonce)}`
  const task: PreparationTask = {
    id,
    projectId: input.project.id,
    projectSnapshotId: input.project.currentSnapshotId,
    dedupeKey: `${input.project.id}|${input.project.currentSnapshotId}|user|${id}`,
    title: input.title.trim(), type: input.type, reason: input.reason.trim(),
    completionCriteria: input.completionCriteria.trim(), status: 'pending',
    ...(input.question?.trim() ? { question: input.question.trim() } : {}),
    ...(input.capabilityCardId ? { capabilityCardId: input.capabilityCardId } : {}),
    ...(input.jobCapabilityId ? { jobCapabilityId: input.jobCapabilityId } : {}),
    ...(input.targetAnswerLength ? { targetAnswerLength: input.targetAnswerLength } : {}),
    origin: { type: 'user', sourceId: id, sourceLabel: '用户手动创建', reason: input.reason.trim(), createdAt: now },
    occurrences: [],
    priority: input.type === 'environment-check' ? 50 : 200, createdAt: now, updatedAt: now
  }
  const errors = validatePreparationTask(task)
  if (errors.length) throw new Error(errors.join(' '))
  return task
}

export function createReviewPreparationTask(input: {
  project: InterviewProject
  originType: 'simulation-review' | 'formal-review'
  sourceId: string
  sourceLabel: string
  questionId: string
  question: string
  reason: string
  type?: 'fact-completion' | 'answer-preparation' | 'expression-practice'
  capabilityCardId?: string
  jobCapabilityId?: string
  targetAnswerLength?: AnswerLength
  primaryDimensionUncovered?: boolean
  gapKey?: string
  projectSnapshotId?: string
  answerCriterion?: PreparationTask['answerCriterion']
  completionCriteria?: string
}, now = Date.now()): PreparationTask {
  const type = input.type ?? 'answer-preparation'
  const normalizedGap = input.gapKey?.trim() || input.jobCapabilityId || input.capabilityCardId || `${input.question}|${input.reason}`.replace(/\s+/gu, ' ').trim().toLowerCase()
  const projectSnapshotId = input.projectSnapshotId ?? input.project.currentSnapshotId
  const dedupeKey = `${input.project.id}|${projectSnapshotId}|review-gap|${type}|${stableHash(normalizedGap)}`
  const occurrence = {
    id: `occurrence-${stableHash(`${input.originType}|${input.sourceId}|${input.questionId}|${input.reason}`)}`,
    originType: input.originType,
    sourceId: input.sourceId,
    sourceLabel: input.sourceLabel,
    questionId: input.questionId,
    reason: input.reason,
    occurredAt: now
  } as const
  return {
    id: generatedId(dedupeKey), projectId: input.project.id, projectSnapshotId, dedupeKey,
    title: `${type === 'fact-completion' ? '核对事实' : type === 'answer-preparation' ? '准备回答' : '练习表达'}：${input.question.slice(0, 36)}`,
    type, reason: input.reason, historicalQuestionId: input.questionId, question: input.question,
    ...(input.capabilityCardId ? { capabilityCardId: input.capabilityCardId } : {}),
    ...(input.jobCapabilityId ? { jobCapabilityId: input.jobCapabilityId } : {}),
    targetAnswerLength: input.targetAnswerLength ?? 'standard',
    ...(input.answerCriterion ? { answerCriterion: structuredClone(input.answerCriterion) } : {}),
    completionCriteria: input.completionCriteria ?? (type === 'fact-completion'
      ? '核对原始资料与本人真实记忆，保存可确认事实或明确记录“目前没有可用信息”。'
      : type === 'answer-preparation'
        ? '保存与题目、能力依据及目标时长绑定的回答材料。'
        : '完成一次真实语音练习，并保存本题复盘。'),
    status: 'pending',
    origin: { type: input.originType, sourceId: input.sourceId, sourceLabel: input.sourceLabel, reason: input.reason, createdAt: now },
    occurrences: [occurrence],
    priority: input.primaryDimensionUncovered ? 400 : 350,
    createdAt: now, updatedAt: now
  }
}

export function upsertReviewPreparationTask(tasks: PreparationTask[], candidate: PreparationTask, now = Date.now()): PreparationTask[] {
  if (!['simulation-review', 'formal-review'].includes(candidate.origin.type)) throw new Error('只有模拟或正式复盘任务可以追加发生记录。')
  const knownEverywhere = new Set(tasks.filter((task) => task.dedupeKey === candidate.dedupeKey).flatMap((task) => task.occurrences.map((item) => item.id)))
  const newOccurrences = candidate.occurrences.filter((item) => !knownEverywhere.has(item.id))
  // Reopening the same review must not reopen a completed/dismissed task.
  if (!newOccurrences.length) return tasks
  const existing = tasks.find((task) => task.dedupeKey === candidate.dedupeKey && !['completed', 'dismissed'].includes(task.status))
  if (!existing) {
    let id = candidate.id
    if (tasks.some((task) => task.id === id)) id = `${candidate.id}-${stableHash(newOccurrences.map((item) => item.id).join('|'))}`
    let suffix = 1
    const base = id
    while (tasks.some((task) => task.id === id)) id = `${base}-${suffix++}`
    return sortPreparationTasks([...tasks, { ...candidate, id, occurrences: newOccurrences }])
  }
  return sortPreparationTasks(tasks.map((task) => task.id === existing.id
    ? { ...task, occurrences: [...task.occurrences, ...newOccurrences],
        ...(candidate.answerCriterion ? { reason: candidate.reason, completionCriteria: candidate.completionCriteria, answerCriterion: candidate.answerCriterion } : {}), updatedAt: now }
    : task))
}

/** A repeated gap can have completed history and a new active task; link the actual occurrence. */
export function findReviewPreparationTask(tasks: PreparationTask[], candidate: PreparationTask): PreparationTask | undefined {
  const ids = new Set(candidate.occurrences.map((item) => item.id))
  return tasks.find((task) => task.dedupeKey === candidate.dedupeKey && task.occurrences.some((item) => ids.has(item.id)))
}

export function transitionPreparationTask(task: PreparationTask, status: Exclude<PreparationTask['status'], 'completed'>, now = Date.now()): PreparationTask {
  if (task.status === 'completed') throw new Error('已完成任务不可回退；请基于完成产物创建新任务。')
  const allowed: Record<Exclude<PreparationTask['status'], 'completed'>, Array<Exclude<PreparationTask['status'], 'completed'>>> = {
    pending: ['pending', 'in-progress', 'dismissed'],
    'in-progress': ['in-progress', 'pending', 'dismissed'],
    dismissed: ['dismissed', 'pending']
  }
  if (!allowed[task.status].includes(status)) throw new Error(`不允许从“${task.status}”切换到“${status}”。`)
  return { ...task, status, updatedAt: now }
}

function updateFact(card: CapabilityCard, factId: string, content: string, now: number): CapabilityCard {
  let promotedRole: CapabilityFact | undefined
  const map = (fact: CapabilityFact): CapabilityFact => fact.id === factId
    ? { ...fact, confirmedText: content, status: fact.status === 'source-stale' ? 'source-stale' : 'confirmed' }
    : fact
  const pendingRoles = card.pendingRoles.filter((fact) => {
    if (fact.id !== factId) return true
    promotedRole = map(fact)
    return false
  })
  const confirmedRoles = [...card.confirmedRoles.map(map), ...(promotedRole ? [promotedRole] : [])]
  const updated: CapabilityCard = {
    ...card,
    confirmedRoles,
    pendingRoles,
    confirmedActions: card.confirmedActions.map(map),
    confirmedResults: card.confirmedResults.map(map),
    confirmedMetrics: card.confirmedMetrics.map((fact) => map(fact) as CapabilityMetric),
    toolsAndMethods: card.toolsAndMethods.map(map),
    timeInfo: card.timeInfo ? map(card.timeInfo) : undefined,
    teamInfo: card.teamInfo ? map(card.teamInfo) : undefined,
    updatedAt: now
  }
  return refreshCardStatus(updated)
}

function refreshCardStatus(card: CapabilityCard): CapabilityCard {
  const available = [
    card.confirmedRoles.some((fact) => fact.status === 'confirmed'),
    card.confirmedActions.some((fact) => fact.status === 'confirmed'),
    card.confirmedResults.some((fact) => fact.status === 'confirmed'),
    card.confirmedMetrics.some((fact) => fact.status === 'confirmed'),
    card.toolsAndMethods.some((fact) => fact.status === 'confirmed')
  ]
  const hasPending = allFacts(card).some((fact) => fact.status === 'pending') || card.unknowns.length > 0
  const anyConfirmed = allFacts(card).some((fact) => fact.status === 'confirmed')
  return {
    ...card,
    completeness: Math.round(available.filter(Boolean).length / available.length * 100),
    status: card.status === 'source-stale' || card.status === 'rejected'
      ? card.status
      : hasPending ? (anyConfirmed ? 'partial' : 'pending') : 'confirmed'
  }
}

function validateCompletion(task: PreparationTask, artifact: PreparationTaskArtifact): void {
  if (!artifact.content.trim()) throw new Error('请先填写并保存完成产物。')
  if (artifact.useAsPersonalFact && (task.type !== 'fact-completion' || artifact.type !== 'fact-confirmation')) throw new Error('只有本人明确确认的事实补充可以进入回答依据；说明、示例和暂无信息不可以。')
  if (task.type === 'fact-completion' && !['fact-confirmation', 'no-information'].includes(artifact.type)) {
    throw new Error('事实补全任务只能保存事实确认或“暂无信息”记录。')
  }
  if (task.type === 'answer-preparation') {
    if (artifact.type !== 'answer-material' || !(task.historicalQuestionId || task.question)
      || !(task.capabilityCardId || task.jobCapabilityId || task.answerCriterion && !validatePreparationTask(task).length) || !task.targetAnswerLength) {
      throw new Error('回答准备任务必须绑定题目、能力依据、目标时长并保存回答材料。')
    }
  }
  if (task.type === 'expression-practice' && (artifact.type !== 'practice-session' || !artifact.practiceSessionId || !artifact.questionReview?.trim())) {
    throw new Error('表达练习必须包含真实语音练习记录和本题复盘。')
  }
  if (task.type === 'environment-check') {
    const checks = artifact.environmentChecks
    if (artifact.type !== 'environment-check' || !checks || !Object.values(checks).every(Boolean)) {
      throw new Error('系统音频、麦克风、语音识别和回答模型全部检查成功后才能完成。')
    }
  }
}

export function completePreparationTask(input: {
  taskId: string
  artifact: PreparationTaskArtifact
  tasks: PreparationTask[]
  cards: CapabilityCard[]
  matrix: JobCapability[]
  now?: number
}): { tasks: PreparationTask[]; cards: CapabilityCard[]; matrix: JobCapability[] } {
  const now = input.now ?? Date.now()
  const task = input.tasks.find((item) => item.id === input.taskId)
  if (!task) throw new Error('准备任务不存在。')
  validateCompletion(task, input.artifact)
  let cards = input.cards
  if (task.type === 'fact-completion' && task.capabilityCardId) {
    cards = input.cards.map((card) => {
      if (card.id !== task.capabilityCardId) return card
      let updated = card
      if (input.artifact.type === 'fact-confirmation' && task.capabilityFactId) {
        updated = updateFact(updated, task.capabilityFactId, input.artifact.content.trim(), now)
      }
      if (task.unknownField) {
        updated = refreshCardStatus({
          ...updated,
          unknowns: updated.unknowns.filter((field) => field !== task.unknownField),
          extractionWarnings: [
            ...updated.extractionWarnings,
            input.artifact.type === 'no-information'
              ? `用户已明确确认暂无信息：${task.unknownField}`
              : `用户通过准备任务补充说明：${task.unknownField}；内容保存在任务产物中。`
          ],
          updatedAt: now
        })
      }
      return updated
    })
  }
  const tasks = sortPreparationTasks(input.tasks.map((item) => item.id === task.id
    ? { ...item, status: 'completed' as const, artifact: input.artifact, completedAt: now, updatedAt: now }
    : item))
  return { tasks, cards, matrix: recalculateJobCapabilityMatrix(input.matrix, cards, now) }
}

export function createPreparationArtifact(input: Omit<PreparationTaskArtifact, 'id' | 'createdAt'>, now = Date.now()): PreparationTaskArtifact {
  return { ...input, id: `artifact-${stableHash(`${now}|${input.type}|${input.title}|${input.content}`)}`, createdAt: now }
}

export function confirmedPreparationFacts(project: InterviewProject | undefined, tasks: PreparationTask[]): string[] {
  if (!project) return []
  return tasks.filter((task) => task.projectId === project.id && task.projectSnapshotId === project.currentSnapshotId && task.status === 'completed' && task.type === 'fact-completion' && task.artifact?.type === 'fact-confirmation' && task.artifact.useAsPersonalFact === true)
    .filter((task) => !containsCredentialText(`${task.title}\n${task.artifact!.content}`))
    .map((task) => `用户核实补充［准备任务：${task.title}；${task.id}］：${task.artifact!.content.trim()}`)
}
