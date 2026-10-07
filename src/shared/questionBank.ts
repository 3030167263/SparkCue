import { containsCredentialText } from './sourceQuality'
import type { SimulationQuestionType } from './types'

export interface QuestionBankOrigin {
  kind: 'model' | 'local-explicit' | 'history' | 'manual'
  company: string
  role: string
  projectId?: string
  snapshotId?: string
  sessionId?: string
  questionId?: string
  providerId?: string
  model?: string
}

/** Questions and provenance only. Personal answers, scores and facts belong to sessions. */
export interface QuestionBankEntry {
  id: string
  text: string
  questionType: SimulationQuestionType
  direction: string
  dimensionLabels: string[]
  scope: 'company-role' | 'role' | 'general'
  company: string
  role: string
  origins: QuestionBankOrigin[]
  favorite: boolean
  createdAt: number
  updatedAt: number
}

export interface QuestionGenerationBatch {
  id: string
  /** Hash of the exact bound snapshot, selected directions, settings and Prompt version. */
  contextKey: string
  projectId: string
  snapshotId: string
  kind: 'model' | 'local-explicit'
  providerId: string
  model: string
  promptVersion: string
  entryIds: string[]
  createdAt: number
}

export interface QuestionBankWorkspace {
  schemaVersion: 1
  entries: QuestionBankEntry[]
  batches: QuestionGenerationBatch[]
  updatedAt: number
}

const TYPES = new Set<SimulationQuestionType>(['motivation', 'behavioral', 'business-case', 'professional-depth', 'leadership', 'reflection'])
const string = (value: unknown, max = 160): value is string => typeof value === 'string' && Boolean(value.trim()) && value.length <= max
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const exactKeys = (value: Record<string, unknown>, keys: string[]): boolean => Object.keys(value).every((key) => keys.includes(key))
const strings = (value: unknown, maxCount: number, maxLength = 160): value is string[] => Array.isArray(value) && value.length <= maxCount && value.every((item) => string(item, maxLength)) && new Set(value).size === value.length
const time = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

function validOrigin(value: unknown): value is QuestionBankOrigin {
  if (!object(value) || !exactKeys(value, ['kind', 'company', 'role', 'projectId', 'snapshotId', 'sessionId', 'questionId', 'providerId', 'model'])) return false
  if (!['model', 'local-explicit', 'history', 'manual'].includes(String(value.kind)) || typeof value.company !== 'string' || value.company.length > 160 || typeof value.role !== 'string' || value.role.length > 160) return false
  if (['projectId', 'snapshotId', 'sessionId', 'questionId', 'providerId', 'model'].some((key) => value[key] !== undefined && !string(value[key]))) return false
  if (Boolean(value.projectId) !== Boolean(value.snapshotId)) return false
  if (value.kind === 'history' && (!string(value.projectId) || !string(value.sessionId) || !string(value.questionId))) return false
  return value.kind !== 'model' || (string(value.projectId) && string(value.providerId) && string(value.model))
}

function validEntry(value: unknown): value is QuestionBankEntry {
  return object(value) && exactKeys(value, ['id', 'text', 'questionType', 'direction', 'dimensionLabels', 'scope', 'company', 'role', 'origins', 'favorite', 'createdAt', 'updatedAt']) &&
    string(value.id) && string(value.text, 2_000) && TYPES.has(value.questionType as SimulationQuestionType) && string(value.direction) &&
    strings(value.dimensionLabels, 20) && value.dimensionLabels.length > 0 && ['company-role', 'role', 'general'].includes(String(value.scope)) &&
    typeof value.company === 'string' && value.company.length <= 160 && typeof value.role === 'string' && value.role.length <= 160 &&
    (value.scope !== 'company-role' || (string(value.company) && string(value.role))) && (value.scope !== 'role' || string(value.role)) &&
    Array.isArray(value.origins) && value.origins.length > 0 && value.origins.length <= 100 && value.origins.every(validOrigin) &&
    typeof value.favorite === 'boolean' && time(value.createdAt) && time(value.updatedAt) && value.updatedAt >= value.createdAt
}

export function createQuestionBank(now = Date.now()): QuestionBankWorkspace {
  if (!time(now)) throw new Error('题库创建时间无效。')
  return { schemaVersion: 1, entries: [], batches: [], updatedAt: now }
}

/** Reject unsafe/unknown data without printing it or silently destroying saved records. */
export function validateQuestionBank(raw: unknown): asserts raw is QuestionBankWorkspace {
  if (!object(raw) || !exactKeys(raw, ['schemaVersion', 'entries', 'batches', 'updatedAt']) || raw.schemaVersion !== 1 || !time(raw.updatedAt) ||
    !Array.isArray(raw.entries) || raw.entries.length > 10_000 || !raw.entries.every(validEntry) ||
    !Array.isArray(raw.batches) || raw.batches.length > 2_000 || containsCredentialText(JSON.stringify(raw))) throw new Error('题库结构无效或包含不应保存的凭据；原文件未覆盖。')
  const ids = new Set(raw.entries.map((entry) => entry.id))
  const updatedAt = raw.updatedAt
  const entries = raw.entries as QuestionBankEntry[]
  if (ids.size !== raw.entries.length) throw new Error('题库编号重复；原文件未覆盖。')
  if (entries.some((entry) => entry.updatedAt > updatedAt)) throw new Error('题库时间记录无效；原文件未覆盖。')
  const batchIds = new Set<string>()
  for (const batch of raw.batches) {
    if (!object(batch) || !exactKeys(batch, ['id', 'contextKey', 'projectId', 'snapshotId', 'kind', 'providerId', 'model', 'promptVersion', 'entryIds', 'createdAt']) ||
      !['id', 'contextKey', 'projectId', 'snapshotId', 'providerId', 'model', 'promptVersion'].every((key) => string(batch[key], key === 'contextKey' ? 256 : 160)) ||
      !['model', 'local-explicit'].includes(String(batch.kind)) || !time(batch.createdAt) || batch.createdAt > raw.updatedAt || !strings(batch.entryIds, 60) || batch.entryIds.length === 0 ||
      !batch.entryIds.every((id) => ids.has(id)) || batchIds.has(batch.id as string) || ids.has(batch.id as string)) throw new Error('题库生成记录无效；原文件未覆盖。')
    batchIds.add(batch.id as string)
    // A cache hit must never bypass cross-project adaptation or relabel local
    // fallback/history as a fresh model generation.
    if (!batch.entryIds.every((id) => entries.find((entry) => entry.id === id)!.origins.some((origin: QuestionBankOrigin) =>
      origin.projectId === batch.projectId && origin.snapshotId === batch.snapshotId && origin.kind === batch.kind &&
      (batch.kind !== 'model' || (origin.providerId === batch.providerId && origin.model === batch.model))))) throw new Error('生成记录与题目来源不一致；原文件未覆盖。')
  }
}

/** Conservative formatting deduplication, not a claim of semantic equivalence. */
export function questionBankKey(entry: QuestionBankEntry): string {
  const text = entry.text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim().replace(/[?？!！。．.]+$/gu, '')
  return JSON.stringify([text, entry.questionType, entry.direction.trim().toLowerCase(), entry.scope, entry.scope === 'company-role' ? entry.company.trim().toLowerCase() : '', entry.scope !== 'general' ? entry.role.trim().toLowerCase() : ''])
}

export function addBankQuestions(bank: QuestionBankWorkspace, candidates: QuestionBankEntry[], now = Date.now()): { bank: QuestionBankWorkspace; entryIds: string[] } {
  validateQuestionBank(bank)
  if (!time(now) || now < bank.updatedAt || !Array.isArray(candidates) || candidates.length === 0 || candidates.length > 60 || !candidates.every(validEntry) || candidates.some((entry) => entry.updatedAt > now) || containsCredentialText(JSON.stringify(candidates))) throw new Error('待收录题目无效，未修改题库。')
  const next = structuredClone(bank)
  const entryIds: string[] = []
  for (const candidate of candidates) {
    if (next.batches.some((batch) => batch.id === candidate.id) || next.entries.some((entry) => entry.id === candidate.id && questionBankKey(entry) !== questionBankKey(candidate))) throw new Error('题目编号冲突，未修改题库。')
    const existing = next.entries.find((entry) => questionBankKey(entry) === questionBankKey(candidate))
    if (existing) {
      for (const origin of candidate.origins) if (!existing.origins.some((saved) => JSON.stringify(saved) === JSON.stringify(origin))) existing.origins.push(structuredClone(origin))
      existing.dimensionLabels = [...new Set([...existing.dimensionLabels, ...candidate.dimensionLabels])]
      existing.favorite ||= candidate.favorite
      existing.updatedAt = Math.max(existing.updatedAt, now)
      entryIds.push(existing.id)
    } else {
      next.entries.push(structuredClone(candidate)); entryIds.push(candidate.id)
    }
  }
  next.updatedAt = now
  validateQuestionBank(next)
  return { bank: next, entryIds: [...new Set(entryIds)] }
}

export function searchBankQuestions(bank: QuestionBankWorkspace, query: { text?: string; favoriteOnly?: boolean; questionType?: SimulationQuestionType; company?: string; role?: string }): QuestionBankEntry[] {
  validateQuestionBank(bank)
  const terms = (query.text ?? '').trim().toLowerCase().split(/\s+/u).filter(Boolean)
  return bank.entries.filter((entry) => {
    const haystack = [entry.text, entry.direction, entry.company, entry.role, ...entry.dimensionLabels, ...entry.origins.flatMap((origin) => [origin.company, origin.role])].join(' ').toLowerCase()
    return (!query.favoriteOnly || entry.favorite) && (!query.questionType || entry.questionType === query.questionType) &&
      (!query.company || entry.company === query.company || entry.origins.some((origin) => origin.company === query.company)) &&
      (!query.role || entry.role === query.role || entry.origins.some((origin) => origin.role === query.role)) && terms.every((term) => haystack.includes(term))
  }).sort((left, right) => Number(right.favorite) - Number(left.favorite) || right.updatedAt - left.updatedAt || left.id.localeCompare(right.id)).map((entry) => structuredClone(entry))
}

export function setBankFavorite(bank: QuestionBankWorkspace, id: string, favorite: boolean, now = Date.now()): QuestionBankWorkspace {
  validateQuestionBank(bank)
  if (typeof favorite !== 'boolean' || !time(now) || now < bank.updatedAt || !bank.entries.some((entry) => entry.id === id)) throw new Error('题目不存在或收藏操作无效。')
  const next = structuredClone(bank), entry = next.entries.find((item) => item.id === id)!
  entry.favorite = favorite; entry.updatedAt = Math.max(entry.updatedAt, now); next.updatedAt = now
  return next
}

export function removeBankQuestion(bank: QuestionBankWorkspace, id: string, now = Date.now()): QuestionBankWorkspace {
  validateQuestionBank(bank)
  if (!time(now) || now < bank.updatedAt || !bank.entries.some((entry) => entry.id === id)) throw new Error('题目不存在或移除操作无效。')
  return { ...structuredClone(bank), entries: bank.entries.filter((entry) => entry.id !== id).map((entry) => structuredClone(entry)),
    // Removing an item invalidates its cached batch; existing interview snapshots are elsewhere and unchanged.
    batches: bank.batches.filter((batch) => !batch.entryIds.includes(id)).map((batch) => structuredClone(batch)), updatedAt: now }
}

export function saveBankBatch(bank: QuestionBankWorkspace, batch: QuestionGenerationBatch, now = Date.now()): QuestionBankWorkspace {
  validateQuestionBank(bank)
  if (!time(now) || now < bank.updatedAt || bank.batches.some((item) => item.id === batch.id)) throw new Error('生成记录时间或编号无效；未覆盖旧记录。')
  const next = { ...structuredClone(bank), batches: [...structuredClone(bank.batches), structuredClone(batch)], updatedAt: now }
  validateQuestionBank(next)
  return next
}

export function cachedBankQuestions(bank: QuestionBankWorkspace, context: Pick<QuestionGenerationBatch, 'contextKey' | 'projectId' | 'snapshotId' | 'kind' | 'providerId' | 'model' | 'promptVersion'>): QuestionBankEntry[] | undefined {
  validateQuestionBank(bank)
  const batch = bank.batches.filter((item) => item.contextKey === context.contextKey && item.projectId === context.projectId && item.snapshotId === context.snapshotId &&
    item.kind === context.kind && item.providerId === context.providerId && item.model === context.model && item.promptVersion === context.promptVersion).sort((a, b) => b.createdAt - a.createdAt)[0]
  return batch?.entryIds.map((id) => structuredClone(bank.entries.find((entry) => entry.id === id)!))
}

/** A shared bank does not imply safe automatic reuse of old personalized wording. */
export function requiresQuestionAdaptation(entry: QuestionBankEntry, target: { projectId: string; snapshotId: string }): boolean {
  if (!validEntry(entry) || !string(target.projectId) || !string(target.snapshotId)) throw new Error('题目或目标项目无效。')
  return !entry.origins.some((origin) => origin.projectId === target.projectId && origin.snapshotId === target.snapshotId)
}

/** Adaptation receives only question wording and labels, never old answers, grades or personal facts. */
export function bankAdaptationSeed(entry: QuestionBankEntry): { bankEntryId: string; question: string; questionType: SimulationQuestionType; direction: string } {
  if (!validEntry(entry) || containsCredentialText(JSON.stringify(entry))) throw new Error('题目无效，不能用于适配。')
  return { bankEntryId: entry.id, question: entry.text, questionType: entry.questionType, direction: entry.direction }
}
