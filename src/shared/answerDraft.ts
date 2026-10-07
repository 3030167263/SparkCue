import type { AnswerDraft, AnswerDraftContent, PracticeSession, SimulationSession } from './types'

type DraftSession = PracticeSession | SimulationSession

export function answerDraftIdentity(session: DraftSession): { questionId: string; turnIndex: number } | undefined {
  if ('plan' in session) {
    const question = session.plan.questions[session.currentQuestionIndex]
    return session.status === 'running' && question ? { questionId: question.id, turnIndex: 0 } : undefined
  }
  const question = session.planSnapshot.questions[session.currentQuestionIndex]
  const run = session.questionRuns.find((item) => item.questionId === question?.id)
  return question && run && (session.state === 'ANSWERING' || (session.state === 'PAUSED' && session.resumeState === 'ANSWERING'))
    ? { questionId: question.id, turnIndex: run.answerTurns.length } : undefined
}

export function answerDraftScope(session: DraftSession | undefined): string | undefined {
  const identity = session && answerDraftIdentity(session)
  return identity && session ? JSON.stringify([session.id, identity.questionId, identity.turnIndex]) : undefined
}

export function validateAnswerDraft(session: DraftSession): string[] {
  const draft = session.answerDraft
  if (draft === undefined) return []
  const identity = answerDraftIdentity(session)
  if (!draft || draft.version !== 1 || !identity || draft.questionId !== identity.questionId || draft.turnIndex !== identity.turnIndex ||
    typeof draft.text !== 'string' || typeof draft.partialText !== 'string' || !['manual', 'voice'].includes(draft.inputMode) ||
    typeof draft.voiceRecorded !== 'boolean' || typeof draft.requiresReview !== 'boolean' ||
    !Number.isFinite(draft.savedAt) || draft.savedAt < 0 || !Number.isFinite(session.updatedAt) || draft.savedAt > session.updatedAt) {
    return ['未提交草稿无效或与当前题目、追问轮次不一致。']
  }
  return []
}

/** Resolve the current aggregate at save time; stale scopes must never resurrect old input. */
export function saveAnswerDraft<T extends DraftSession>(session: T, scope: string, content: AnswerDraftContent, now = Date.now()): T {
  const identity = answerDraftIdentity(session)
  if (!identity || answerDraftScope(session) !== scope) return session
  const next = { ...session, updatedAt: now, answerDraft: { ...content, ...identity, version: 1 as const, savedAt: now } }
  const errors = validateAnswerDraft(next)
  if (errors.length) throw new Error(errors.join(' '))
  return next
}

export function restoreAnswerDraft(draft: AnswerDraft | undefined): AnswerDraftContent {
  if (!draft) return { text: '', partialText: '', inputMode: 'manual', voiceRecorded: false, requiresReview: false }
  // Audio was not resumed. Neither a provisional transcript nor a recovered voice draft is a new recording.
  return { text: `${draft.text}${draft.partialText ? `${draft.text ? ' ' : ''}${draft.partialText}` : ''}`,
    partialText: '', inputMode: 'manual', voiceRecorded: false,
    requiresReview: draft.requiresReview || (Boolean(draft.text.trim() || draft.partialText.trim()) && (draft.inputMode === 'voice' || Boolean(draft.partialText))) }
}
