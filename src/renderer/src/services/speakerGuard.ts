import type { Speaker } from '../../../shared/types'

export interface FinalSpeechSource {
  speaker: Speaker
  text: string
  timestamp: number
}

const ECHO_WINDOW_MS = 5_000

export function normalizeSpeechForComparison(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

function bigramOverlap(left: string, right: string): number {
  if (left.length < 2 || right.length < 2) return 0
  const grams = new Set<string>()
  for (let index = 0; index < left.length - 1; index += 1) grams.add(left.slice(index, index + 2))
  let overlap = 0
  for (let index = 0; index < right.length - 1; index += 1) {
    if (grams.has(right.slice(index, index + 2))) overlap += 1
  }
  return overlap / Math.max(left.length - 1, right.length - 1)
}

/**
 * Keeps the first of two near-identical final transcripts seen on opposite
 * capture channels. This is deliberate echo suppression, not voiceprint-based
 * speaker diarization: system audio stays "interviewer" and microphone stays
 * "candidate".
 */
export function isLikelyCrossChannelEcho(
  input: FinalSpeechSource,
  recent: FinalSpeechSource[],
  now = input.timestamp
): boolean {
  // Phone mode deliberately keeps both parties as a single "mixed" stream.
  // It has no opposite source channel, so treating it as echo would discard
  // legitimate phone-call speech.
  if (input.speaker === 'mixed') return false
  const normalized = normalizeSpeechForComparison(input.text)
  if (normalized.length < 8) return false
  return recent.some((previous) => {
    if (previous.speaker === 'mixed') return false
    if (previous.speaker === input.speaker || now - previous.timestamp < 0 || now - previous.timestamp > ECHO_WINDOW_MS) return false
    const earlier = normalizeSpeechForComparison(previous.text)
    if (earlier.length < 8) return false
    if (earlier === normalized) return true
    const shorter = Math.min(earlier.length, normalized.length)
    const longer = Math.max(earlier.length, normalized.length)
    if ((earlier.includes(normalized) || normalized.includes(earlier)) && shorter / longer >= .64) return true
    return bigramOverlap(earlier, normalized) >= .72
  })
}

export function retainRecentSpeech(items: FinalSpeechSource[], now: number): FinalSpeechSource[] {
  return items.filter((item) => now - item.timestamp >= 0 && now - item.timestamp <= ECHO_WINDOW_MS)
}
