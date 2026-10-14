import { fingerprintContent } from './documentIdentity'
import { containsCredentialText } from './sourceQuality'
import { copiedAiExpression, learnSpeechStyle, speechSampleIssue, type SpeechStyleWorkspace } from './speechStyle'
import type { InterviewSession, Speaker } from './types'

export interface SpeechHistoryItem {
  sessionId: string
  sessionTitle: string
  transcriptId: string
  contentHash: string
  text: string
  originalSpeaker: Speaker
  decision: 'eligible' | 'confirm-self' | 'excluded'
  reason: string
  mode: 'natural' | 'read-aloud'
}
export interface SpeechHistorySelection {
  sessionId: string
  transcriptId: string
  contentHash: string
  confirmSelf: boolean
}
export interface SpeechHistoryImportInput {
  selections: SpeechHistorySelection[]
  confirmedOwnExpression: boolean
}
const normalized = (text: string): string => text.replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase()

export function previewSpeechHistory(sessions: InterviewSession[], workspace: SpeechStyleWorkspace, sessionIds: string[]): SpeechHistoryItem[] {
  if (!Array.isArray(sessionIds) || sessionIds.length > 100 || sessionIds.some((id) => typeof id !== 'string')) throw new Error('请选择至多 100 场历史面试。')
  const selected = sessions.filter((session) => sessionIds.includes(session.id))
  return selected.flatMap((session) => {
    const aiTexts = [...(session.styleExcludedAiDrafts ?? []), ...session.answers.flatMap((answer) => [answer.answer, answer.outline, ...(answer.comparisons ?? []).map((item) => item.answer)])]
    return session.transcripts.filter((segment) => segment.kind === 'final').map((segment): SpeechHistoryItem => {
      const text = segment.text.trim()
      const contentHash = fingerprintContent(normalized(text))
      let decision: SpeechHistoryItem['decision'] = 'eligible'
      let reason = '已确认本人发言；可选择纳入。'
      const issue = speechSampleIssue(text)
      const copied = copiedAiExpression(text, aiTexts)
      const readAloud = copied || (segment.speechDeliveryMode ?? session.speechDeliveryMode) === 'read-aloud'
      if (!session.endedAt || session.asrMode === 'demo') { decision = 'excluded'; reason = '未结束的会话或演示内容，不用于学习。' }
      else if (issue || segment.asrCorrectionFailed) { decision = 'excluded'; reason = issue ?? '语音校正失败，不用于学习。' }
      else if (workspace.samples.some((sample) => sample.contentHash === contentHash && normalized(sample.text) === normalized(text))) { decision = 'excluded'; reason = '已存在相同样本，不重复导入。' }
      else if (readAloud) { decision = 'excluded'; reason = '朗读或与 AI 原稿高度相近，不学习为本人原创表达。' }
      else if (segment.speaker !== 'candidate' || !['separate-channel', 'voiceprint', 'user-confirmed'].includes(segment.speakerVerification ?? '') || segment.speakerVerification === 'voiceprint' && (segment.speakerConfidence ?? 0) < .7) {
        decision = 'confirm-self'; reason = segment.speaker === 'interviewer' ? '原记录标为面试官；默认排除，只有确认原身份误标且确实是本人发言时才可纳入。' : '旧记录缺少可靠本人身份，需要逐段确认。'
      }
      return { sessionId: session.id, sessionTitle: session.title, transcriptId: segment.id, contentHash, text: containsCredentialText(text) ? '含疑似凭据的片段已隐藏。' : text, originalSpeaker: segment.speaker, decision, reason, mode: readAloud ? 'read-aloud' : 'natural' }
    })
  })
}

/** Re-resolves source records in the trusted process. No renderer supplied text is imported. */
export function importSpeechHistory(workspace: SpeechStyleWorkspace, sessions: InterviewSession[], input: SpeechHistoryImportInput, now = Date.now()): SpeechStyleWorkspace {
  if (!input?.confirmedOwnExpression || !Array.isArray(input.selections) || !input.selections.length || input.selections.length > 1000) throw new Error('请先选择样本并确认它们是本人自然表达。')
  if (input.selections.some((item) => !item || typeof item.sessionId !== 'string' || typeof item.transcriptId !== 'string' || typeof item.contentHash !== 'string' || typeof item.confirmSelf !== 'boolean')) throw new Error('历史样本选择格式无效。')
  const ids = input.selections.map((item) => `${item.sessionId}:${item.transcriptId}`)
  if (new Set(ids).size !== ids.length) throw new Error('同一发言不能重复选择。')
  const preview = previewSpeechHistory(sessions, workspace, [...new Set(input.selections.map((item) => item.sessionId))])
  const next = structuredClone(workspace)
  for (const selection of input.selections) {
    const item = preview.find((row) => row.sessionId === selection.sessionId && row.transcriptId === selection.transcriptId)
    if (!item || item.contentHash !== selection.contentHash) throw new Error('历史发言已改变或不存在，请重新预览。')
    if (item.decision === 'excluded') {
      // Repeated imports are idempotent, but other excluded content must not pass.
      if (workspace.samples.some((sample) => sample.contentHash === item.contentHash && normalized(sample.text) === normalized(item.text))) continue
      throw new Error(`该样本不能纳入：${item.reason}`)
    }
    if (item.decision === 'confirm-self' && selection.confirmSelf !== true) throw new Error('未确认本人身份的发言不能用于学习。')
    if (next.samples.some((sample) => sample.contentHash === item.contentHash && normalized(sample.text) === normalized(item.text))) continue
    if (next.samples.length >= 1000) throw new Error('样本已达到 1000 条，请排除或清理后再导入。')
    const segment = sessions.find((session) => session.id === item.sessionId)!.transcripts.find((segment) => segment.id === item.transcriptId)!
    const duration = segment.audioDurationMs
    const measured = duration !== undefined && Number.isFinite(duration) && duration >= 1000 && duration <= 300000
    next.samples.push({ id: `history-sample-${crypto.randomUUID()}`, createdAt: now, source: 'session', sessionId: item.sessionId, transcriptId: item.transcriptId, mode: 'natural', text: item.text, contentHash: item.contentHash, included: true, identityConfirmedByUser: item.decision === 'confirm-self',
      ...(measured ? { audioDurationMs: duration, ...(segment.voicedDurationMs && segment.voicedDurationMs <= duration ? { voicedDurationMs: segment.voicedDurationMs } : {}) } : {}) })
  }
  if (next.samples.length === workspace.samples.length) return workspace
  next.updatedAt = now
  return learnSpeechStyle(next, '主动从历史面试学习本人表达', now)
}
