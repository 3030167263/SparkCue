import type { PersistedState, SimulationQuestionType } from './types'
import type { QuestionGenerationMetadata } from './questionGeneration'
import type { QuestionBankEntry } from './questionBank'
import { containsCredentialText } from './sourceQuality'

export interface HistoryQuestionRef { kind: 'directed' | 'simulation' | 'formal'; sessionId: string; questionId: string }
export interface HistoryBankQuestion extends HistoryQuestionRef {
  text: string
  direction: string
  questionType: SimulationQuestionType
  dimensionLabels: string[]
  company: string
  role: string
  projectId: string
  snapshotId: string
  sessionTime: number
}
export const historyQuestionKey = (ref: HistoryQuestionRef): string => JSON.stringify([ref.kind, ref.sessionId, ref.questionId])

/** Questions only: neither actual answers nor model suggestions/reviews leave
 * their sessions through this index. Plans that were never started are excluded. */
export function historyBankQuestions(state: PersistedState): HistoryBankQuestion[] {
  const result: HistoryBankQuestion[] = []
  const context = (projectId: string, snapshotId: string, metadata?: QuestionGenerationMetadata) => {
    const project = state.projects.find((item) => item.id === projectId)
    if (!project?.snapshots.some((snapshot) => snapshot.id === snapshotId)) return undefined
    const snapshot = project.snapshots.find((item) => item.id === snapshotId)!
    let recorded: { company?: string; role?: string } = {}
    try {
      const message = metadata?.trace.preview.messages.find((item) => item.role === 'user')
      if (message) {
        const value = JSON.parse(message.content) as Record<string, unknown>
        if (typeof value.company === 'string' && value.company.length <= 160 && typeof value.role === 'string' && value.role.length <= 160) recorded = { company: value.company, role: value.role }
      }
    } catch { /* Older plans without a structured trace use their bound JD. */ }
    return { projectId, snapshotId, company: recorded.company || snapshot.jobDescription.metadata?.jobDescription?.companyName || project.companyName, role: recorded.role || snapshot.jobDescription.metadata?.jobDescription?.jobTitle || project.targetRole }
  }
  for (const session of state.practiceSessions) {
    if (!session.startedAt) continue
    const source = context(session.projectId, session.projectSnapshotId, session.plan.questionGeneration)
    if (!source) continue
    for (const question of session.plan.questions) {
      if (!session.responses.some((response) => response.questionId === question.id)) continue
      result.push({ ...source, kind: 'directed', sessionId: session.id, questionId: question.id, text: question.text, direction: question.mainDirection, dimensionLabels: question.evaluationDimensions, questionType: question.questionType ?? 'behavioral', sessionTime: session.startedAt })
      if (question.followUp && session.responses.some((response) => response.questionId === question.id && response.followUpAsked)) {
        result.push({ ...source, kind: 'directed', sessionId: session.id, questionId: `${question.id}:follow-up`, text: question.followUp, direction: question.mainDirection, dimensionLabels: question.evaluationDimensions, questionType: 'behavioral', sessionTime: session.startedAt })
      }
    }
  }
  for (const session of state.simulationSessions) {
    if (!session.startedAt) continue
    const source = context(session.projectId, session.projectSnapshotId, session.planSnapshot.questionGeneration)
    if (!source) continue
    for (const question of session.planSnapshot.questions) {
      if (!session.questionRuns.some((run) => run.questionId === question.id && run.startedAt)) continue
      result.push({ ...source, kind: 'simulation', sessionId: session.id, questionId: question.id, text: question.question, direction: question.mainDirectionName, dimensionLabels: question.evaluationDimensions.map((dimension) => dimension.label), questionType: question.questionType, sessionTime: session.startedAt })
      const run = session.questionRuns.find((item) => item.questionId === question.id)!
      for (const decision of run.followUpDecisions) {
        if (decision.decision !== 'ask' || !decision.prompt) continue
        result.push({ ...source, kind: 'simulation', sessionId: session.id, questionId: decision.id, text: decision.prompt, direction: question.mainDirectionName, dimensionLabels: question.evaluationDimensions.map((dimension) => dimension.label), questionType: 'behavioral', sessionTime: decision.createdAt })
      }
    }
  }
  for (const session of state.sessions) {
    const snapshot = session.projectSnapshot
    if (!snapshot) continue // Legacy unbound sessions have no trustworthy project provenance.
    for (const answer of session.answers) {
      if (answer.interactionMode === 'chat' || answer.asrConfirmation === 'unconfirmed') continue
      result.push({ kind: 'formal', sessionId: session.id, questionId: answer.id, text: answer.question, direction: '正式面试问题', dimensionLabels: [], questionType: 'behavioral', company: snapshot.companyName, role: snapshot.targetRole, projectId: snapshot.projectId, snapshotId: snapshot.documentSnapshot.id, sessionTime: session.startedAt })
    }
  }
  return result.filter((item) => item.text.trim().length >= 2 && /[\p{L}\p{N}]/u.test(item.text) && item.text.length <= 2000 && !containsCredentialText(JSON.stringify(item))).sort((a, b) => b.sessionTime - a.sessionTime)
}

export function historyBankEntry(item: HistoryBankQuestion, id: string, now: number): QuestionBankEntry {
  return { id, text: item.text, direction: item.direction, questionType: item.questionType, dimensionLabels: [...new Set(item.dimensionLabels)], company: item.company, role: item.role, scope: 'company-role', favorite: false, origins: [{ kind: 'history', company: item.company, role: item.role, projectId: item.projectId, snapshotId: item.snapshotId, sessionId: item.sessionId, questionId: item.questionId }], createdAt: now, updatedAt: now }
}
