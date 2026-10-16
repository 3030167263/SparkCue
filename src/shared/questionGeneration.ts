import type { AnswerLength, PracticePlan, PracticeQuestionCount, PromptMessage, PromptProviderRequestSnapshot, SimulationPlan, SimulationPlanSettings, SimulationQuestionType } from './types'
import type { QuestionBankEntry } from './questionBank'

export type QuestionGenerationSelection = {
  kind: 'directed'
  primaryDirection: string
  primaryJobCapabilityId?: string
  confirmedCardIds: string[]
  questionCount: PracticeQuestionCount
  answerLength: AnswerLength
  usePreviousWeakQuestions: boolean
} | { kind: 'simulation'; settings: SimulationPlanSettings }

/** Only choices/identifiers cross IPC. Main resolves the actual bound sources. */
export interface QuestionGenerationInput {
  requestId: string
  projectId: string
  snapshotId: string
  method: 'model' | 'local-explicit'
  selection: QuestionGenerationSelection
  forceRegenerate?: boolean
  /** Explicit reuse action must never incur a new model request on a miss. */
  reuseOnly?: boolean
  /** Selected questions are untrusted adaptation seeds, never personal facts. */
  bankSelections?: Array<{ slotId: string; entryId: string }>
}

export interface QuestionGenerationProgress {
  requestId: string
  projectId: string
  completed: number
  total: 4
  message: string
}

export interface QuestionModelRequestTrace {
  purpose: 'generate' | 'format-repair' | 'diversity-repair'
  messages: PromptMessage[]
  providerRequest: PromptProviderRequestSnapshot
  preparedAt: number
}

/** The bank stores only questions/provenance, not this personal context. A plan
 * may retain its own trace; cached previews are never relabelled as a new call. */
export interface QuestionGenerationTrace {
  diversity?: { historyChecked: number; correctionUsed: boolean; findings: import('./questionDiversity').QuestionDuplicateFinding[] }
  promptVersion: string
  contextKey: string
  status: 'preview' | 'generated' | 'cache' | 'local-explicit'
  batchId?: string
  preview: QuestionModelRequestTrace
  requests: QuestionModelRequestTrace[]
  slots?: Array<{ id: string; direction: string }>
  sourceBankEntryIds?: string[]
}

export interface QuestionGenerationMetadata {
  method: QuestionGenerationInput['method']
  batchId: string
  entryIds: string[]
  trace: QuestionGenerationTrace
}

export type GeneratedQuestionPlan = { kind: 'directed'; plan: PracticePlan } | { kind: 'simulation'; plan: SimulationPlan }
export interface QuestionGenerationResult {
  generated: GeneratedQuestionPlan
  entries: QuestionBankEntry[]
  metadata: QuestionGenerationMetadata
  fromCache: boolean
}

export interface QuestionGenerationSlot {
  id: string
  direction: string
  dimensions: string[]
  localQuestion: string
  localQuestionType: SimulationQuestionType
  allowedFactIds: string[]
}

export interface GeneratedQuestionRow {
  slotId: string
  text: string
  questionType: SimulationQuestionType
  /** Only exact, main-resolved confirmed fact identifiers are allowed. */
  sourceFactIds: string[]
}
