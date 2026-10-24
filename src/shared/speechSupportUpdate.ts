import type { AnswerRecord, StreamChunk } from './types'
import { fingerprintContent } from './documentIdentity'
import { speechCitations } from './speechAnswer'

/** Auxiliary results can update only their frozen answer and configuration. */
export function applySpeechSupportUpdate(answer: AnswerRecord, chunk: StreamChunk): AnswerRecord {
  if (!chunk.supportUpdate || !chunk.speechSupport) return answer
  const matches = (target: { answer: string; promptTrace?: AnswerRecord['promptTrace']; runtimeLatency?: AnswerRecord['runtimeLatency']; readingRevisionId?: string }) =>
    (target.readingRevisionId === chunk.requestId || target.runtimeLatency?.requestId === chunk.requestId || target.promptTrace?.runtimeLatency?.requestId === chunk.requestId)
    && target.promptTrace?.versionId === chunk.supportUpdate!.configurationRevision
    && fingerprintContent(target.answer.trim()) === chunk.supportUpdate!.answerHash
  if (matches(answer)) return { ...answer, speechSupport: chunk.speechSupport, citations: speechCitations(chunk.speechSupport, answer.evidence) }
  let changed = false
  const comparisons = answer.comparisons?.map((comparison) => {
    if (!matches(comparison)) return comparison
    changed = true
    return { ...comparison, speechSupport: chunk.speechSupport, citations: speechCitations(chunk.speechSupport, answer.evidence) }
  })
  return changed ? { ...answer, comparisons } : answer
}
