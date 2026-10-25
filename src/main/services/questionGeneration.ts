import { createHash, randomUUID } from 'node:crypto'
import { validOutputTokens } from '../../shared/outputTokens'
import { createPracticePlan, validatePracticePlan } from '../../shared/practice'
import { createDefaultSimulationDirections, createSimulationPlan, createUserSimulationDirection, validateSimulationPlan } from '../../shared/simulationPlanner'
import { bankAdaptationSeed, cachedBankQuestions, questionBankKey, type QuestionBankEntry, type QuestionBankWorkspace, type QuestionGenerationBatch } from '../../shared/questionBank'
import { QUESTION_GENERATION_PROMPT_VERSION, QUESTION_GENERATION_RULES } from '../../shared/questionGenerationDefaults'
import type { GeneratedQuestionPlan, GeneratedQuestionRow, QuestionGenerationInput, QuestionGenerationProgress, QuestionGenerationResult, QuestionGenerationSlot, QuestionGenerationTrace } from '../../shared/questionGeneration'
import { containsCredentialText, sourceAnalysisText } from '../../shared/sourceQuality'
import { normalizeProviderProfile } from '../../shared/providerNormalization'
import type { CapabilityCard, PersistedState, ProviderProfile, SimulationPlanSettings, SimulationQuestionType } from '../../shared/types'
import { ModelRequestTimeoutError } from './modelRequestErrors'
import { prepareQuestionRequest, sendQuestionRequest, type PreparedQuestionRequest } from './questionGenerationRuntime'
import { sanitizeEndpoint } from './promptRuntime'
import type { QuestionBankRepository } from './questionBankRepository'
import { findQuestionDuplicates } from '../../shared/questionDiversity'

const types = new Set<SimulationQuestionType>(['motivation', 'behavioral', 'business-case', 'professional-depth', 'leadership', 'reflection'])
const nonempty = (value: unknown, max = 160): value is string => typeof value === 'string' && Boolean(value.trim()) && value.length <= max
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const exact = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every((key) => keys.includes(key))
const allFacts = (card: CapabilityCard) => [...card.confirmedRoles, ...card.pendingRoles, ...card.confirmedActions, ...card.confirmedResults, ...card.confirmedMetrics, ...card.toolsAndMethods, ...(card.timeInfo ? [card.timeInfo] : []), ...(card.teamInfo ? [card.teamInfo] : [])]
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (record(value)) return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  return JSON.stringify(value)
}

export class QuestionGenerationFormatError extends Error {
  constructor(message: string) { super(message); this.name = 'QuestionGenerationFormatError' }
}

/** Format problems may be repaired once. Unknown fact references/unsafe
 * personal premises are integrity failures and are not silently retried. */
export function parseGeneratedQuestions(text: string, slots: QuestionGenerationSlot[], facts: Array<{ id: string; text: string }>, jd: string): GeneratedQuestionRow[] {
  if (containsCredentialText(text)) throw new Error('出题结果含不应保存的凭据，未收录。')
  let raw: unknown
  try { raw = JSON.parse(text.trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '')) }
  catch { throw new QuestionGenerationFormatError('出题结果不是完整 JSON。') }
  if (record(raw) && exact(raw, ['questions'])) raw = raw.questions
  if (!Array.isArray(raw) || raw.length !== slots.length) throw new QuestionGenerationFormatError('题目数量与本场槽位不一致。')
  const ids = new Set<string>(), texts = new Set<string>()
  const rows = raw.map((value): GeneratedQuestionRow => {
    if (!record(value) || !exact(value, ['slotId', 'text', 'questionType', 'sourceFactIds']) || !nonempty(value.slotId) || !slots.some((slot) => slot.id === value.slotId) || ids.has(value.slotId) || !nonempty(value.text, 2000) || value.text.trim().length < 8 || !types.has(value.questionType as SimulationQuestionType) || !Array.isArray(value.sourceFactIds) || value.sourceFactIds.length > 30 || !value.sourceFactIds.every((id) => nonempty(id))) throw new QuestionGenerationFormatError('题目缺少有效槽位、正文、题型或事实引用。')
    ids.add(value.slotId)
    const key = value.text.normalize('NFKC').replace(/\s+/gu, '').replace(/[?？!！。]+$/u, '').toLowerCase()
    if (texts.has(key)) throw new QuestionGenerationFormatError('同批题目重复，请按槽位分别出题。')
    texts.add(key)
    const sourceFactIds = [...new Set(value.sourceFactIds as string[])]
    if (sourceFactIds.some((id) => !facts.some((fact) => fact.id === id) || !slots.find((slot) => slot.id === value.slotId)!.allowedFactIds.includes(id))) throw new Error('出题引用了未确认、其他项目或其他槽位的事实，未收录。')
    const evidence = [jd, ...facts.filter((fact) => sourceFactIds.includes(fact.id)).map((fact) => fact.text)].join('\n')
    const hypothetical = /假设|如果|若(?:有|在|要|需)/u.test(value.text)
    if (!hypothetical && [...value.text.matchAll(/\d+(?:\.\d+)?\s*(?:%|％|万|亿|元|年|月|人|倍)/gu)].some((match) => !evidence.includes(match[0]))) throw new Error('题目预设了资料未确认的数据或经历，未收录；请检查出题模型。')
    if (!sourceFactIds.length && /你曾(?:经)?(?:在|负责|主导|带领|完成)|你已经(?:完成|取得|实现)/u.test(value.text) && !hypothetical) throw new Error('题目预设了未经确认的个人经历，未收录。')
    return { slotId: value.slotId, text: value.text.trim(), questionType: value.questionType as SimulationQuestionType, sourceFactIds }
  })
  return slots.map((slot) => rows.find((row) => row.slotId === slot.id)!)
}

function validateInput(input: QuestionGenerationInput): void {
  if (!record(input) || !exact(input, ['requestId', 'projectId', 'snapshotId', 'method', 'selection', 'forceRegenerate', 'reuseOnly', 'bankSelections']) || !['requestId', 'projectId', 'snapshotId'].every((key) => nonempty(input[key])) || !['model', 'local-explicit'].includes(input.method) || (input.forceRegenerate !== undefined && typeof input.forceRegenerate !== 'boolean') || (input.reuseOnly !== undefined && typeof input.reuseOnly !== 'boolean') || (input.reuseOnly === true && input.forceRegenerate === true) || !record(input.selection) || containsCredentialText(JSON.stringify(input))) throw new Error('出题参数无效，请重新选择本场项目与方向。')
  if (input.bankSelections !== undefined && (!Array.isArray(input.bankSelections) || input.bankSelections.length > 60 || input.bankSelections.some((choice) => !record(choice) || !exact(choice, ['slotId', 'entryId']) || !nonempty(choice.slotId) || !nonempty(choice.entryId)) || new Set(input.bankSelections.map((choice) => choice.slotId)).size !== input.bankSelections.length || new Set(input.bankSelections.map((choice) => choice.entryId)).size !== input.bankSelections.length)) throw new Error('题库选择无效，同一道旧题不能填入多个槽位。')
  const selection = input.selection
  if (selection.kind === 'directed') {
    if (!exact(selection, ['kind', 'primaryDirection', 'primaryJobCapabilityId', 'confirmedCardIds', 'questionCount', 'answerLength', 'usePreviousWeakQuestions']) || !nonempty(selection.primaryDirection) || (selection.primaryJobCapabilityId !== undefined && !nonempty(selection.primaryJobCapabilityId)) || !Array.isArray(selection.confirmedCardIds) || selection.confirmedCardIds.length > 20 || !selection.confirmedCardIds.every((id) => nonempty(id)) || new Set(selection.confirmedCardIds).size !== selection.confirmedCardIds.length || ![3, 4, 5].includes(selection.questionCount) || !['one-line', 'brief', 'standard', 'detailed', 'deep', 'adaptive'].includes(selection.answerLength) || typeof selection.usePreviousWeakQuestions !== 'boolean') throw new Error('定向练习设置无效。')
  } else if (selection.kind === 'simulation') {
    const settings = selection.settings
    if (!exact(selection, ['kind', 'settings']) || !record(settings) || !exact(settings, ['projectId', 'round', 'durationMinutes', 'durationPreset', 'difficulty', 'directions', 'advanced']) || settings.projectId !== input.projectId || !['hr', 'business', 'professional', 'supervisor'].includes(settings.round) || !['beginner', 'standard', 'deep', 'stress'].includes(settings.difficulty) || !Number.isFinite(settings.durationMinutes) || settings.durationMinutes < 5 || settings.durationMinutes > 180 || ![10, 20, 30, 45, 60, 'custom'].includes(settings.durationPreset) || !Array.isArray(settings.directions) || !settings.directions.length || settings.directions.length > 40 || !record(settings.advanced)) throw new Error('模拟面试设置无效。')
    const advanced = settings.advanced
    const flags = ['prioritizeCapabilityGaps', 'includeResumeRiskQuestions', 'repeatHistoricalWeaknesses', 'enablePressureFollowUps', 'evaluateExpression', 'verifyCapabilityCardConsistency']
    if (!exact(advanced, [...flags, 'maxQuestionMinutes']) || !flags.every((flag) => typeof advanced[flag] === 'boolean') || !Number.isFinite(advanced.maxQuestionMinutes) || advanced.maxQuestionMinutes < 1 || advanced.maxQuestionMinutes > 30) throw new Error('模拟高级设置无效。')
    if (settings.directions.some((direction) => !record(direction) || !exact(direction, ['id', 'name', 'enabled', 'importance', 'sourceType', 'sourceId', 'sourceLabel', 'sourceQuote', 'jobCapabilityId', 'historicalWeaknesses']) || !nonempty(direction.id) || !nonempty(direction.name) || typeof direction.enabled !== 'boolean' || !['high', 'medium', 'low'].includes(direction.importance)) || new Set(settings.directions.map((direction) => direction.id)).size !== settings.directions.length) throw new Error('考察方向设置无效。')
  } else throw new Error('请选择定向练习或模拟面试。')
}

interface ResolvedGeneration {
  generated: GeneratedQuestionPlan
  slots: QuestionGenerationSlot[]
  facts: Array<{ id: string; text: string; cardId: string }>
  jd: string
  company: string
  role: string
  provider: ProviderProfile
  contextKey: string
  prepared: PreparedQuestionRequest
  history: string[]
  focusTerms: string[]
}

function projectQuestionHistory(state: PersistedState, projectId: string, bank?: QuestionBankWorkspace, seeds: string[] = []): string[] {
  const selected = new Set(seeds.map((id) => bank?.entries.find((item) => item.id === id)?.text).filter(Boolean))
  const texts = [
    ...(bank?.entries.filter((entry) => entry.origins.some((origin) => origin.projectId === projectId)).map((entry) => entry.text) ?? []),
    ...(state.simulationPlans ?? []).filter((plan) => plan.settings.projectId === projectId).flatMap((plan) => plan.questions.map((question) => question.question)),
    ...(state.practiceSessions ?? []).filter((session) => session.plan.projectId === projectId).flatMap((session) => session.plan.questions.map((question) => question.text)),
    ...(state.simulationSessions ?? []).filter((session) => session.projectId === projectId).flatMap((session) => session.planSnapshot.questions.map((question) => question.question)),
    ...(state.sessions ?? []).filter((session) => session.projectId === projectId).flatMap((session) => session.answers.map((answer) => answer.question))
  ]
  return [...new Set(texts)].filter((text) => text && !selected.has(text))
}

/** Distinct, explicitly local questions for long simulations. The old planner
 * cycles two wordings; do not put duplicate variants in the shared bank. */
function localRows(slots: QuestionGenerationSlot[]): GeneratedQuestionRow[] {
  const templates = [
    '请结合一段真实经历说明你在“{方向}”上的本人角色、行动与结果；没有相关经历时请直接说明。',
    '如果面对与“{方向}”相关的新业务目标，你会怎样拆解问题并验证方案？',
    '围绕“{方向}”，请说明一次真实的选择与取舍，以及决定依据。',
    '如果“{方向}”的方案无法达到预期，你会怎样定位原因并安排下一步？',
    '请复盘一次与“{方向}”相关的协作，重点说明你与其他人的分工；没有经历可讨论假设场景。',
    '如果“{方向}”的资源有限，你会如何排序目标、控制风险并说明边界？',
    '请说明你会用哪些可核验的证据判断“{方向}”的工作是否有效，而不是只描述团队成果。',
    '围绕“{方向}”，如果相关方意见不同，你会如何沟通、推进共识并保留决策依据？',
    '请用真实经验或明确的假设场景解释“{方向}”中的一个关键方法及适用条件。',
    '如果需要学习“{方向}”中的新领域，你会如何验证理解并安排实践？',
    '请反思“{方向}”中一种可能失败的做法，并说明如何改进；案例必须说明真实或假设来源。',
    '如果向非专业同事解释“{方向}”的价值，你会如何组织重点、证据和后续行动？'
  ]
  const counts = new Map<string, number>()
  return slots.map((slot) => {
    const index = counts.get(slot.direction) ?? 0; counts.set(slot.direction, index + 1)
    return { slotId: slot.id, text: templates[index % templates.length].replace('{方向}', slot.direction), questionType: slot.localQuestionType, sourceFactIds: [] }
  })
}

function resolveGeneration(state: PersistedState, input: QuestionGenerationInput, now: number, bank?: QuestionBankWorkspace): ResolvedGeneration {
  const project = state.projects.find((item) => item.id === input.projectId)
  const snapshot = project?.snapshots.find((item) => item.id === input.snapshotId)
  if (!project || project.status !== 'ready' || project.currentSnapshotId !== input.snapshotId || !snapshot) throw new Error('本场资料已改变或未就绪，请重新绑定并生成题目。')
  if (containsCredentialText(`${project.companyName}\n${project.targetRole}`)) throw new Error('岗位名称含疑似凭据，请先核对项目资料。')
  const cards = state.capabilityCards.filter((card) => card.projectId === project.id && card.projectSnapshotId === snapshot.id && !['rejected', 'source-stale'].includes(card.status) && !containsCredentialText(JSON.stringify(card)))
  const capabilities = state.jobCapabilities.filter((capability) => capability.projectId === project.id && capability.projectSnapshotId === snapshot.id && !containsCredentialText(JSON.stringify(capability)))
  let generated: GeneratedQuestionPlan
  if (input.selection.kind === 'directed') {
    const selection = input.selection
    if (selection.confirmedCardIds.some((id) => !cards.some((card) => card.id === id))) throw new Error('选中的素材不属于本场有效快照，请重新选择。')
    if (selection.primaryJobCapabilityId && !capabilities.some((capability) => capability.id === selection.primaryJobCapabilityId && [capability.name, ...capability.questionDirections].includes(selection.primaryDirection))) throw new Error('选择的岗位方向已改变，请重新选择。')
    generated = { kind: 'directed', plan: createPracticePlan({ project, ...selection, cards, capabilities, previousSessions: state.practiceSessions }, now) }
  } else {
    const defaults = createDefaultSimulationDirections(project, capabilities, state.practiceSessions)
    const settings: SimulationPlanSettings = structuredClone(input.selection.settings)
    settings.directions = settings.directions.map((direction) => {
      const current = defaults.find((item) => item.id === direction.id)
      if (current && current.name === direction.name) return { ...current, enabled: direction.enabled, importance: direction.importance }
      if (direction.sourceType === 'user-added') {
        const custom = createUserSimulationDirection(direction.name, direction.importance)
        if (custom.id === direction.id) return { ...custom, enabled: direction.enabled }
      }
      throw new Error('考察方向来源已改变或不属于本场，请重新选择；未使用前端提交的来源正文。')
    })
    generated = { kind: 'simulation', plan: createSimulationPlan({ project, cards, capabilities, previousSessions: state.practiceSessions, settings }, now) }
    if (generated.plan.preview.blockingIssues.length) throw new Error(generated.plan.preview.blockingIssues.join(' '))
  }
  const slots: QuestionGenerationSlot[] = generated.kind === 'directed' ? generated.plan.questions.map((question, index) => ({ id: `slot-${index + 1}`, direction: question.mainDirection, dimensions: question.evaluationDimensions, localQuestion: question.text, localQuestionType: 'behavioral', allowedFactIds: [] })) : generated.plan.questions.map((question, index) => ({ id: `slot-${index + 1}`, direction: question.mainDirectionName, dimensions: question.evaluationDimensions.map((dimension) => dimension.label), localQuestion: question.question, localQuestionType: question.questionType, allowedFactIds: [] }))
  const selectedCards = new Set(generated.kind === 'directed' ? generated.plan.confirmedCardIds : generated.plan.questions.flatMap((question) => question.capabilityCardIds))
  const facts = cards.filter((card) => selectedCards.has(card.id)).flatMap((card) => allFacts(card).filter((fact) => fact.status === 'confirmed').map((fact) => ({ id: fact.id, text: fact.confirmedText || fact.originalText, cardId: card.id }))).sort((a, b) => a.id.localeCompare(b.id))
  if (new Set(facts.map((fact) => fact.id)).size !== facts.length) throw new Error('本场已确认事实编号重复，请核对素材。')
  slots.forEach((slot, index) => { slot.allowedFactIds = facts.filter((fact) => generated.plan.questions[index].capabilityCardIds.includes(fact.cardId)).map((fact) => fact.id) })
  const jd = sourceAnalysisText(snapshot.jobDescription.content)
  const configured = providerForModel(state, 'questions')
  if (input.method === 'model' && (!configured || !configured.enabled)) throw new Error('当前模型不可用，请在模型连接选择已启用模型，或主动选择本地题目。')
  const provider = input.method === 'local-explicit' ? { id: 'local', name: '本地模板', kind: 'mock' as const, endpoint: '', model: 'local-question-template-v1', enabled: true, temperature: 0, maxOutputTokens: 900 } : normalizeProviderProfile(configured!).provider
  if (!nonempty(provider.id) || !nonempty(provider.model) || !Number.isFinite(provider.temperature) || provider.temperature < 0 || provider.temperature > 2 || !validOutputTokens(provider.maxOutputTokens, { providerId: provider.id, model: provider.model })) throw new Error('出题模型参数无效，请检查温度和输出上限。')
  // Grading rubrics belong to answer evaluation, not question generation. Keep
  // the existing observation context without repeating five level definitions
  // per slot (a 60-minute plan would otherwise exceed the bounded input size).
  const slotObservationStandards = generated.kind === 'simulation' ? generated.plan.questions.map((question, index) => ({
    slotId: slots[index].id,
    dimensions: question.evaluationDimensions.map(({ evaluationRubric: _rubric, ...dimension }) => dimension)
  })) : undefined
  const context = { company: project.companyName, role: project.targetRole, kind: generated.kind, selection: generated.kind === 'simulation' ? generated.plan.settings : input.selection, jd, confirmedFacts: facts, slots: slots.map(({ localQuestion, localQuestionType, ...slot }) => slot), requirements: capabilities.filter((capability) => slots.some((slot) => [capability.name, ...capability.questionDirections].includes(slot.direction))).map((capability) => ({ name: capability.name, source: capability.sourceLabel, definition: capability.definition, observationCriteria: capability.observationCriteria })), ...(slotObservationStandards ? { slotObservationStandards } : {}), ...(generated.kind === 'directed' && generated.plan.usePreviousWeakQuestions ? { previousWeakDimensions: generated.plan.previousWeakDimensions } : {}) }
  const bankSeeds = (input.bankSelections ?? []).map((choice) => {
    const entry = bank?.entries.find((item) => item.id === choice.entryId)
    if (!entry || !slots.some((slot) => slot.id === choice.slotId)) throw new Error('所选题目已移除或题目安排已改变，请重新从题库选择。')
    slots.find((slot) => slot.id === choice.slotId)!.localQuestionType = entry.questionType
    return { slotId: choice.slotId, ...bankAdaptationSeed(entry) }
  }).sort((a, b) => a.slotId.localeCompare(b.slotId))
  const promptContext = { ...context, ...(bankSeeds.length ? { bankSeeds } : {}) }
  const serialized = canonical(promptContext)
  if (serialized.length > 60_000 || jd.length > 24_000) throw new Error('本场出题资料过长，请缩小选中的素材或 JD 范围；未静默截断。')
  const boundDocuments = { primaryResume: snapshot.primaryResume, supplementaryResumes: snapshot.supplementaryResumes, workMaterials: snapshot.workMaterials }
  const contextKey = createHash('sha256').update(canonical({ projectId: project.id, snapshotId: snapshot.id, documentFingerprint: createHash('sha256').update(canonical(boundDocuments)).digest('hex'), context: promptContext, provider: { id: provider.id, kind: provider.kind, endpoint: sanitizeEndpoint(provider.endpoint), model: provider.model, temperature: provider.temperature, maxOutputTokens: provider.maxOutputTokens }, promptVersion: QUESTION_GENERATION_PROMPT_VERSION, method: input.method, ...(input.method === 'local-explicit' ? { localQuestions: slots.map((slot) => slot.localQuestion) } : {}) })).digest('hex')
  const history = projectQuestionHistory(state, project.id, bank, input.bankSelections?.map((item) => item.entryId))
  const recent: string[] = []
  let remaining = 8000
  for (const question of [...history].reverse()) { if (question.length > remaining) continue; recent.push(question); remaining -= question.length; if (recent.length >= 50) break }
  const focusTerms = [...slots.flatMap((slot) => [slot.direction, ...slot.dimensions]), ...(bank?.entries.filter((entry) => entry.origins.some((origin) => origin.projectId === project.id)).flatMap((entry) => [entry.direction, ...entry.dimensionLabels]) ?? [])]
  const prepared = prepareQuestionRequest(provider, [{ role: 'system', content: QUESTION_GENERATION_RULES }, { role: 'user', content: canonical({ ...promptContext, previousProjectQuestions: recent, historicalCoverage: { checkedLocally: history.length, sentToModel: recent.length } }) }], 'generate', now)
  return { generated, slots, facts, jd, company: project.companyName, role: project.targetRole, provider, contextKey, prepared, history, focusTerms }
}

function planWithQuestions(resolved: ResolvedGeneration, entries: QuestionBankEntry[], metadata: QuestionGenerationResult['metadata']): GeneratedQuestionPlan {
  const generated = structuredClone(resolved.generated)
  if (entries.length !== generated.plan.questions.length) throw new Error('缓存题目数量已改变，请重新生成。')
  generated.plan.questionGeneration = metadata
  if (generated.kind === 'directed') {
    generated.plan.questions = generated.plan.questions.map((question, index) => ({ ...question, text: entries[index].text, questionType: entries[index].questionType, bankEntryId: entries[index].id }))
    const errors = validatePracticePlan(generated.plan); if (errors.length) throw new Error(errors.join(' '))
  } else {
    generated.plan.questions = generated.plan.questions.map((question, index) => ({ ...question, question: entries[index].text, questionType: entries[index].questionType, bankEntryId: entries[index].id }))
    const errors = validateSimulationPlan(generated.plan); if (errors.length) throw new Error(errors.join(' '))
  }
  return generated
}

/** Lazy process-wide service shared by both practice entries and data
 * maintenance. Importing the module alone does not mutate the local bank. */
export class QuestionGenerationService {
  private readonly controllers = new Map<string, AbortController>()
  private readonly contexts = new Set<string>()
  private maintenance = false
  constructor(private readonly deps: { loadState(): Promise<PersistedState>; getSecret(providerId: string): Promise<string | null | undefined>; repository: QuestionBankRepository; now?: () => number; timeoutMs?: number }) {}
  cancel(requestId: string): void { this.controllers.get(requestId)?.abort() }
  assertAvailable(): void { if (this.maintenance) throw new Error('本地数据正在备份、恢复或删除，请完成后再操作题库。') }
  /** Full-data operations prevent late model results from recreating deleted or
   * imported data. Queued bank writes finish before replacement begins. */
  async withMaintenance<T>(operation: () => Promise<T>): Promise<T> {
    this.assertAvailable(); this.maintenance = true
    for (const controller of this.controllers.values()) controller.abort()
    try { await this.deps.repository.waitForIdle(); return await operation() }
    finally { this.maintenance = false }
  }
  async preview(input: QuestionGenerationInput): Promise<QuestionGenerationTrace> {
    this.assertAvailable()
    validateInput(input)
    const detached = structuredClone(input)
    const bank = await this.deps.repository.load()
    const resolved = resolveGeneration(await this.deps.loadState(), detached, this.deps.now?.() ?? Date.now(), bank)
    return { promptVersion: QUESTION_GENERATION_PROMPT_VERSION, contextKey: resolved.contextKey, status: 'preview', preview: resolved.prepared.trace, requests: [], slots: resolved.slots.map(({ id, direction }) => ({ id, direction })), sourceBankEntryIds: detached.bankSelections?.map((choice) => choice.entryId) }
  }
  async generate(input: QuestionGenerationInput, progress?: (value: QuestionGenerationProgress) => void): Promise<QuestionGenerationResult> {
    this.assertAvailable()
    validateInput(input)
    // Detach choices before the first await; caller mutations cannot alter a run.
    input = structuredClone(input)
    if (this.controllers.has(input.requestId)) throw new Error('该出题请求正在进行，请勿重复启动。')
    const controller = new AbortController(); this.controllers.set(input.requestId, controller)
    const deadline = AbortSignal.timeout(Math.min(90_000, Math.max(1, this.deps.timeoutMs ?? 90_000)))
    const signal = AbortSignal.any([controller.signal, deadline])
    const now = () => this.deps.now?.() ?? Date.now()
    let contextKey: string | undefined
    const notify = (completed: number, message: string) => {
      // Renderer/page disposal can invalidate a progress listener. It is not a
      // provider failure and must not turn a committed save into an error.
      try { progress?.({ requestId: input.requestId, projectId: input.projectId, completed, total: 4, message }) } catch { /* Observation is best effort. */ }
    }
    const emit = (completed: number, message: string) => { signal.throwIfAborted(); notify(completed, message) }
    try {
      emit(0, '正在核对本场资料、方向、已确认事实与题库缓存。')
      const bank = await this.deps.repository.load(); signal.throwIfAborted()
      const resolved = resolveGeneration(await this.deps.loadState(), input, now(), bank); signal.throwIfAborted()
      if (this.contexts.has(resolved.contextKey)) throw new Error('相同资料与设置的出题正在进行，请等待；未重复调用模型。')
      contextKey = resolved.contextKey; this.contexts.add(contextKey)
      const batchContext = { contextKey, projectId: input.projectId, snapshotId: input.snapshotId, kind: input.method, providerId: resolved.provider.id, model: resolved.provider.model, promptVersion: QUESTION_GENERATION_PROMPT_VERSION }
      const trace: QuestionGenerationTrace = { promptVersion: QUESTION_GENERATION_PROMPT_VERSION, contextKey, status: 'preview', preview: resolved.prepared.trace, requests: [], slots: resolved.slots.map(({ id, direction }) => ({ id, direction })), sourceBankEntryIds: input.bankSelections?.map((choice) => choice.entryId) }
      const cached = !input.forceRegenerate ? cachedBankQuestions(bank, batchContext) : undefined
      const checkCurrent = async (transactionBank?: QuestionBankWorkspace) => {
        signal.throwIfAborted()
        // Within a write, use its current bank, never wait for our own queue.
        const latestBank = transactionBank ?? (input.bankSelections?.length ? await this.deps.repository.load() : bank)
        const current = resolveGeneration(await this.deps.loadState(), input, now(), latestBank); signal.throwIfAborted()
        if (current.contextKey !== contextKey) throw new Error('出题期间资料、事实、方向或模型设置已改变，结果未收录；请重新生成。')
      }
      if (cached) {
        await checkCurrent()
        const batch = bank.batches.filter((item) => item.contextKey === contextKey && item.kind === input.method && item.projectId === input.projectId && item.snapshotId === input.snapshotId && item.providerId === resolved.provider.id && item.model === resolved.provider.model && item.promptVersion === QUESTION_GENERATION_PROMPT_VERSION).sort((a, b) => b.createdAt - a.createdAt)[0]
        const metadata = { method: input.method, batchId: batch.id, entryIds: cached.map((entry) => entry.id), trace: { ...trace, status: 'cache' as const, batchId: batch.id } }
        emit(4, '已使用相同资料与设置的已保存题目；本次未调用模型。')
        return { generated: planWithQuestions(resolved, cached, metadata), entries: cached, metadata, fromCache: true }
      }
      if (input.reuseOnly) throw new Error('当前资料与设置没有可复用的已保存题目；本次没有模型调用。请选择“AI 重新出题”或明确使用本地题目。')
      let rows: GeneratedQuestionRow[]
      if (input.method === 'local-explicit' || resolved.provider.kind === 'mock') {
        emit(1, input.method === 'local-explicit' ? '已按你的选择使用本地题目，不调用云端模型。' : '正在用演示模型验证出题流程，不调用云端模型。')
        rows = localRows(resolved.slots)
      } else {
        const key = await this.deps.getSecret(resolved.provider.id); signal.throwIfAborted()
        if (!key) throw new Error('当前模型没有可用密钥，未使用本地替代；请检查模型连接或主动选择本地题目。')
        emit(1, '正在请求当前模型一次生成整批题目，可取消；现有题库不变。')
        trace.requests.push(resolved.prepared.trace)
        const text = await sendQuestionRequest(resolved.prepared, resolved.provider, key, signal)
        emit(2, '已收到题目，正在核对槽位、去重与已确认事实引用。')
        try { rows = parseGeneratedQuestions(text, resolved.slots, resolved.facts, resolved.jd) }
        catch (error) {
          if (!(error instanceof QuestionGenerationFormatError)) throw error
          emit(2, '格式不符合约定，进行唯一一次格式修正；网络失败不会自动重试。')
          const repair = prepareQuestionRequest(resolved.provider, [...resolved.prepared.trace.messages, { role: 'user', content: `格式修正：${error.message} 请重新返回完整 questions JSON。原始资料与事实边界保持不变。` }], 'format-repair', now())
          trace.requests.push(repair.trace)
          const repaired = await sendQuestionRequest(repair, resolved.provider, key, signal)
          try { rows = parseGeneratedQuestions(repaired, resolved.slots, resolved.facts, resolved.jd) }
          catch (second) { if (second instanceof QuestionGenerationFormatError) throw new Error('一次格式修正后仍无效，已停止重试；题库未改变，可主动选择本地题目。'); throw second }
        }
        let duplicates = findQuestionDuplicates(rows.map((row) => row.text), resolved.history, resolved.focusTerms)
        trace.diversity = { historyChecked: resolved.history.length, correctionUsed: false, findings: duplicates }
        if (duplicates.length) {
          if (trace.requests.length >= 2) throw new Error('题目仍重复，唯一一次修正额度已用于格式修正；旧计划和题库保留，未报告重新生成成功。')
          emit(2, '检测到题干/模板/任务重复，进行唯一一次模型核验与针对性改写；不额外再做格式修正。')
          const repair = prepareQuestionRequest(resolved.provider, [...resolved.prepared.trace.messages, { role: 'user', content: `请核验并改写疑似重复题。必须改变具体场景、任务或所需回答信息，不只替换考察点或同义词。保留原槽位、方向、难度和题数；事实边界不变。返回完整 questions JSON，不附分析。\n本批题目：${JSON.stringify(rows)}\n疑似重复：${JSON.stringify(duplicates)}` }], 'diversity-repair', now())
          trace.requests.push(repair.trace); trace.diversity.correctionUsed = true
          const repaired = await sendQuestionRequest(repair, resolved.provider, key, signal)
          try { rows = parseGeneratedQuestions(repaired, resolved.slots, resolved.facts, resolved.jd) }
          catch (error) { throw new Error('排重修正后结果仍无效，已用完一次修正额度；未保存新题，旧计划保留。', { cause: error }) }
          duplicates = findQuestionDuplicates(rows.map((row) => row.text), resolved.history, resolved.focusTerms)
          if (duplicates.length) throw new Error(`排重修正后仍有 ${duplicates.length} 道疑似重复题，已停止；旧计划和题库保留，未报告重新生成成功。`)
        }
      }
      signal.throwIfAborted()
      const timestamp = now()
      const entries: QuestionBankEntry[] = rows.map((row, index) => ({ id: `bank-question-${randomUUID()}`, text: row.text, questionType: row.questionType, direction: resolved.slots[index].direction, dimensionLabels: resolved.slots[index].dimensions, scope: 'company-role', company: resolved.company, role: resolved.role, origins: [{ kind: input.method, company: resolved.company, role: resolved.role, projectId: input.projectId, snapshotId: input.snapshotId, providerId: resolved.provider.id, model: resolved.provider.model }], favorite: false, createdAt: timestamp, updatedAt: timestamp }))
      if (new Set(entries.map(questionBankKey)).size !== entries.length) throw new Error('本地计划产生重复题目，未保存；请调整方向或重新生成。')
      const batch: Omit<QuestionGenerationBatch, 'entryIds'> = { id: `bank-batch-${randomUUID()}`, ...batchContext, createdAt: timestamp }
      trace.status = input.method === 'local-explicit' ? 'local-explicit' : 'generated'; trace.batchId = batch.id
      // Validate plan before mutating the bank. IDs/metadata are refreshed after
      // conservative bank deduplication resolves any existing entries.
      const temporaryMetadata = { method: input.method, batchId: batch.id, entryIds: entries.map((entry) => entry.id), trace }
      planWithQuestions(resolved, entries, temporaryMetadata)
      emit(3, '题目核验完成，正在复核当前资料并原子保存题目与缓存。')
      const savedEntries = await this.deps.repository.recordGenerationEntries(entries, batch, checkCurrent)
      const entryIds = savedEntries.map((entry) => entry.id)
      const metadata = { ...temporaryMetadata, entryIds }
      // Save has crossed the commit boundary: report completion even if a late
      // cancel arrives during the atomic write, rather than claiming no save.
      notify(4, '题目与缓存已保存；请预览后开始练习。')
      return { generated: planWithQuestions(resolved, savedEntries, metadata), entries: savedEntries, metadata, fromCache: false }
    } catch (error) {
      if (controller.signal.aborted) throw new Error('出题已取消，未改用本地题目；已保存的题库保留。')
      if (deadline.aborted) throw new ModelRequestTimeoutError('出题（含格式修正）超过等待时限，已停止；请检查模型或主动选择本地题目。')
      throw error
    } finally {
      this.controllers.delete(input.requestId)
      if (contextKey) this.contexts.delete(contextKey)
    }
  }
}
import { providerForModel } from '../../shared/modelCatalog'
