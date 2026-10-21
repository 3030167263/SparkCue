import type { AnswerLength, AnswerRecord, GroundingLevel, TranscriptSegment } from './types'
export interface TransparentPanelState {
  sessionId?: string
  generation?: { turnId: string; revisionId: string; question: string; stage: 'outline' | 'final'; phase: 'generating' | 'complete' | 'error' | 'cancelled' }
  readingSession?: import('./reading').ReadingSession
  transcripts: TranscriptSegment[]; records: AnswerRecord[]; question: string; answer: string; outline: string; status: string; error: string
  answerLength: AnswerLength; groundingLevel: GroundingLevel; transcriptionPaused: boolean; generationPaused: boolean
}
export type TransparentPanelCommand = { action: 'restore' | 'stop' | 'transcription' | 'generation' | 'rewrite' | 'model' } | { action: 'detail'; value: AnswerLength } | { action: 'level'; value: GroundingLevel }
