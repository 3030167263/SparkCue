import { providerErrorMessage } from './providerPrivacy'
import type { AnswerEvaluationFailure, AnswerEvaluationReply, AnswerEvaluationTrace, PracticeSession } from './types'
import { answerEvaluationContextKey, appendAnswerEvaluationFailure, practiceAnswerEvidence, validateAnswerEvaluationFailures } from './answerEvaluationContext'

/** Electron invoke strips custom Error fields. Serialize an explicit envelope instead. */
export class AnswerEvaluationRequestError extends Error {
  readonly evaluationFailure: AnswerEvaluationFailure
  constructor(error: unknown, trace: AnswerEvaluationTrace, privacy: { apiKey?: string; endpoint?: string }) {
    super(providerErrorMessage(error, privacy, '评价失败；实际回答与已有评价保留。'))
    this.evaluationFailure = { message: this.message, createdAt: Date.now(), trace: { ...trace, status: 'failed' } }
  }
}

export async function answerEvaluationReply<T>(run: () => Promise<T>): Promise<AnswerEvaluationReply<T>> {
  try { return { ok: true, result: await run() } } catch (error) {
    return { ok: false, failure: error instanceof AnswerEvaluationRequestError ? error.evaluationFailure
      : { message: providerErrorMessage(error, {}, '评价未完成；实际回答保留。'), createdAt: Date.now() } }
  }
}

export function unwrapAnswerEvaluationReply<T>(reply: AnswerEvaluationReply<T>): T {
  if (reply.ok) return reply.result
  throw Object.assign(new Error(reply.failure.message), { evaluationFailure: reply.failure })
}

/** Only accepts our structured IPC failure, never reconstructs a request from an error string. */
export function answerEvaluationFailureFromError(error: unknown): AnswerEvaluationFailure | undefined {
  return error && typeof error === 'object' && 'evaluationFailure' in error
    ? (error as { evaluationFailure: AnswerEvaluationFailure }).evaluationFailure : undefined
}

export function recordPracticeEvaluationFailure(session: PracticeSession, questionId: string, failure: AnswerEvaluationFailure): PracticeSession {
  const question = session.plan.questions.find((item) => item.id === questionId)
  const response = session.responses.find((item) => item.questionId === questionId)
  if (!question || !response || !session.reviews.some((item) => item.questionId === questionId)) throw new Error('失败评价没有本题实际回答来源。')
  const turns = practiceAnswerEvidence(question, response), rubrics = question.evaluationRubrics ?? []
  if (validateAnswerEvaluationFailures([failure], 'directed', questionId, question.text, turns, rubrics).length
    || failure.trace && failure.trace.answerContextKey !== answerEvaluationContextKey(question.text, turns, rubrics)) throw new Error('回答或标准已变化，未写入过期失败请求。')
  return { ...session, reviews: session.reviews.map((review) => review.questionId === questionId
    ? { ...review, evaluationFailures: appendAnswerEvaluationFailure(review.evaluationFailures, failure) } : review), updatedAt: Date.now() }
}
