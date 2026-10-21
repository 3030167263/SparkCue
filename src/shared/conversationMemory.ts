import type { InterviewSession, TranscriptSegment } from './types'
import { participantLabel } from './groupInterview'

/** Captured from transcript records, never from AnswerRecord or assistant output. */
export interface ActualDialogueTurn {
  id: string
  utteranceId?: string
  speaker: TranscriptSegment['speaker']
  label: string
  text: string
  timestamp: number
}
export interface ActualDialogueSnapshot { sessionId: string; capturedAt: number; turns: ActualDialogueTurn[] }
export interface ContextBudgetReport {
  estimator: 'utf8-byte-upper-estimate-v1'
  inputSoftLimit: number
  estimatedInput: number
  beforeCompaction: number
  automaticallyCompacted: boolean
  providerWindowKnown: false
  note: string
}
/** Conservative transport-size estimate, NOT provider tokenizer usage or a known model context window. */
export function estimateContextTokens(text: string): number { return new TextEncoder().encode(text).length }
export const CONTEXT_INPUT_SOFT_LIMIT = 24000
export interface DialogueExcerpt { turnId: string; label: string; timestamp: number; text: string; start: number; end: number; partial: boolean }
export interface ConversationMemory {
  sessionId: string
  capturedAt: number
  strategy: 'local-extractive-v1'
  totalTurns: number
  recent: DialogueExcerpt[]
  recalled: DialogueExcerpt[]
  omittedTurns: number
  truncatedTurns: number
  contentCharacters: number
}

export function captureActualDialogue(session: InterviewSession | undefined, now = Date.now()): ActualDialogueSnapshot | undefined {
  if (!session) return undefined
  return { sessionId: session.id, capturedAt: now, turns: session.transcripts.filter((item) => item.kind === 'final' && item.text.trim()).map((item) => ({
    id: item.id, utteranceId: item.utteranceId, speaker: item.speaker, label: participantLabel(session, item), text: item.text, timestamp: item.timestamp
  })) }
}

function validateSnapshot(snapshot: ActualDialogueSnapshot): void {
  if (!snapshot || typeof snapshot.sessionId !== 'string' || !snapshot.sessionId || snapshot.sessionId.length > 240 || !Number.isFinite(new Date(snapshot.capturedAt).getTime()) || !Array.isArray(snapshot.turns) || snapshot.turns.length > 10000) throw new Error('实际对话快照无效，请重新打开本场面试。')
  let characters = 0
  for (const turn of snapshot.turns) {
    if (!turn || typeof turn.id !== 'string' || !turn.id || turn.id.length > 240 || typeof turn.text !== 'string' || typeof turn.label !== 'string' || turn.label.length > 180 || !['candidate', 'interviewer', 'mixed'].includes(turn.speaker) || !Number.isFinite(new Date(turn.timestamp).getTime()) || (turn.utteranceId !== undefined && (typeof turn.utteranceId !== 'string' || turn.utteranceId.length > 240))) throw new Error('实际对话片段无效，未将 AI 回答替代为对话。')
    characters += turn.text.length
  }
  if (characters > 2_000_000) throw new Error('本场对话超过本地整理容量；原始记录仍保留，请新开一场面试。')
}

function terms(text: string): Set<string> {
  const output = new Set<string>()
  for (const match of text.toLowerCase().matchAll(/[a-z0-9]{2,}|[\p{Script=Han}]+/gu)) {
    const word = match[0]
    if (/^[a-z0-9]/u.test(word)) output.add(word)
    else for (let i = 0; i < word.length - 1; i++) output.add(word.slice(i, i + 2))
  }
  for (const common of ['这个', '那个', '你们', '我们', '就是', '一下', '什么', '怎么', '可以', '然后', '一个']) output.delete(common)
  return output
}

function excerpt(turn: ActualDialogueTurn, allowance: number, query: Set<string>, preferTail = false): DialogueExcerpt {
  let start = 0
  if (turn.text.length > allowance) {
    if (preferTail) start = turn.text.length - allowance
    else {
      // Select a contiguous source window; do not join fragments into invented speech.
      let best = -1
      for (let offset = 0; offset < turn.text.length; offset += Math.max(1, Math.floor(allowance / 2))) {
        const part = turn.text.slice(offset, offset + allowance).toLowerCase()
        let score = 0
        for (const word of query) if (part.includes(word)) score++
        if (score > best) { best = score; start = offset }
      }
    }
  }
  const end = Math.min(turn.text.length, start + allowance)
  return { turnId: turn.id, label: turn.label, timestamp: turn.timestamp, text: turn.text.slice(start, end), start, end, partial: start > 0 || end < turn.text.length }
}

/** Rebuilt from original final turns on every request; no lossy summary-of-summary or cloud call. */
export function buildConversationMemory(snapshot: ActualDialogueSnapshot, question: string, recentCharacters = 10000, recalledCharacters = 3500): ConversationMemory {
  validateSnapshot(snapshot)
  const unique = new Map<string, ActualDialogueTurn>()
  for (const turn of snapshot.turns) if (turn.text.trim()) unique.set(turn.utteranceId || turn.id, turn)
  const turns = [...unique.values()].sort((a, b) => a.timestamp - b.timestamp)
  const query = new Set([...terms(question.slice(0, 4000))].slice(0, 128))
  const recent: DialogueExcerpt[] = []
  let remaining = Math.max(0, recentCharacters)
  for (let i = turns.length - 1; i >= Math.max(0, turns.length - 12) && remaining > 0; i--) {
    const part = excerpt(turns[i], remaining, query, true)
    recent.unshift(part)
    remaining -= part.text.length
    if (part.partial) break
  }
  const recentIds = new Set(recent.map((item) => item.turnId))
  const older = turns.filter((item) => !recentIds.has(item.id))
  const latestBySpeaker = new Map<string, string>()
  for (const turn of turns) latestBySpeaker.set(turn.label, turn.id)
  const scores = older.map((turn, index) => {
    const text = turn.text.toLowerCase()
    let score = 0
    for (const word of query) if (text.includes(word)) score += 2
    if (latestBySpeaker.size > 2 && latestBySpeaker.get(turn.label) === turn.id) score += 4
    // Corrections, explicit limits and commitments are useful even in short elliptical follow-ups.
    if (/不是.{0,30}而是|纠正|更正|准确地说|其实是|记错|没做过|没有参与|不负责|不方便|稍后|等会|回头再|先不谈|只谈|只说/u.test(text)) score += 3
    return { turn, index, score }
  })
  const recalled: DialogueExcerpt[] = []
  const selected = new Set<number>()
  remaining = Math.max(0, recalledCharacters)
  for (const item of [...scores].filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score || b.index - a.index)) {
    // Keep a question/response neighbour when space permits, without assigning speaker identity.
    for (const index of [item.index, item.index - 1, item.index + 1]) {
      if (remaining < 80 || index < 0 || index >= older.length || selected.has(index)) continue
      const part = excerpt(older[index], Math.min(1000, remaining), query)
      recalled.push(part); selected.add(index); remaining -= part.text.length
    }
  }
  recalled.sort((a, b) => a.timestamp - b.timestamp)
  const all = [...recent, ...recalled]
  return { sessionId: snapshot.sessionId, capturedAt: snapshot.capturedAt, strategy: 'local-extractive-v1', totalTurns: turns.length, recent, recalled,
    omittedTurns: turns.length - all.length, truncatedTurns: all.filter((item) => item.partial).length, contentCharacters: all.reduce((sum, item) => sum + item.text.length, 0) }
}

export function dialogueExcerptText(items: DialogueExcerpt[]): string {
  return items.map((item) => `[转写 ${item.turnId} · ${new Date(item.timestamp).toISOString()} · 字符${item.start + 1}–${item.end}${item.partial ? '，节选' : ''}] ${item.label}：${item.text}`).join('\n\n')
}
