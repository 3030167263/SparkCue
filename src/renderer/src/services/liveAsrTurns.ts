import type { AnswerComparison, AnswerRecord, RuntimeLatencySeed } from '../../../shared/types'
import type { AsrMessage } from './audio'
import { sameQuestionWording, type QuestionTurn } from './questionMachine'

interface TurnEntry {
  turn: QuestionTurn
  question: string
  seed: RuntimeLatencySeed
  pending?: AnswerRecord
  persisted: boolean
  comparisons: AnswerComparison[]
}

/** Session-local coordination only. The store remains the sole persisted answer source. */
export class LiveAsrTurns {
  private observations = new Map<string, Pick<RuntimeLatencySeed, 'audioStartedAt' | 'audioEndedAt' | 'audioEndSource' | 'asrPartialAt' | 'asrStableAt'>>()
  private entries = new Map<string, TurnEntry>()

  observe(message: AsrMessage, now: number): void {
    if (!message.utteranceId) return
    const previous = this.observations.get(message.utteranceId)
    this.observations.set(message.utteranceId, {
      audioStartedAt: previous?.audioStartedAt ?? message.audioStartedAt
        ?? (message.processingLatencyMs !== undefined ? now - message.processingLatencyMs : now),
      asrPartialAt: previous?.asrPartialAt ?? now,
      ...(previous?.audioEndedAt ? { audioEndedAt: previous.audioEndedAt, audioEndSource: previous.audioEndSource }
        : message.final && Number.isFinite(message.audioEndedAt) && message.audioEndedAt! > 0 && message.audioEndedAt! <= now && message.audioEndSource
          ? { audioEndedAt: message.audioEndedAt, audioEndSource: message.audioEndSource } : {}),
      ...(previous?.asrStableAt ? { asrStableAt: previous.asrStableAt }
        : message.final ? { asrStableAt: now } : {})
    })
  }

  hasTurnForUtterance(id: string): boolean {
    return [...this.entries.values()].some((entry) => entry.turn.utteranceIds.includes(id))
  }

  register(turn: QuestionTurn, question: string, seed: RuntimeLatencySeed): void {
    this.entries.set(turn.id, { turn, question, seed: this.seedFor(turn, seed), persisted: false, comparisons: [] })
  }

  seedFor(turn: QuestionTurn, fallback?: RuntimeLatencySeed): RuntimeLatencySeed {
    const base = fallback ?? this.entries.get(turn.id)?.seed ?? { origin: 'live-answer' }
    const observations = turn.utteranceIds.map((id) => this.observations.get(id))
    const starts = observations.flatMap((item) => item?.audioStartedAt ? [item.audioStartedAt] : [])
    const partials = observations.flatMap((item) => item?.asrPartialAt ? [item.asrPartialAt] : [])
    const stable = observations.flatMap((item) => item?.asrStableAt ? [item.asrStableAt] : [])
    const seed = { ...base }
    const ends = observations.filter((item) => item?.audioEndedAt && item.audioEndSource)
    if (turn.stable && ends.length === turn.utteranceIds.length && ends.length) {
      seed.audioEndedAt = Math.max(...ends.map((item) => item!.audioEndedAt!))
      seed.audioEndSource = ends.some((item) => item!.audioEndSource === 'capture-estimate') ? 'capture-estimate' : ends[0]!.audioEndSource
    } else if (turn.utteranceIds.length) { delete seed.audioEndedAt; delete seed.audioEndSource }
    if (starts.length) seed.audioStartedAt = Math.min(...starts)
    if (partials.length) seed.asrPartialAt = Math.min(...partials)
    if (turn.stable && stable.length === turn.utteranceIds.length && stable.length) seed.asrStableAt = Math.max(...stable)
    else if (turn.utteranceIds.length) delete seed.asrStableAt
    return seed
  }

  revise(turn: QuestionTurn, question: string, changed: boolean): AnswerRecord | undefined {
    const entry = this.entries.get(turn.id)
    if (!entry) return undefined
    entry.turn = turn
    entry.question = question
    entry.seed = this.seedFor(turn, entry.seed)
    if (changed) {
      entry.pending = undefined
      entry.comparisons = []
    }
    if (!changed && turn.stable && entry.pending && !entry.persisted) {
      const record = this.confirm(entry.pending, entry)
      entry.pending = undefined
      entry.persisted = true
      return record
    }
    return undefined
  }

  complete(turn: QuestionTurn, record: AnswerRecord, allowAdditional = false): AnswerRecord | undefined {
    const entry = this.entries.get(turn.id)
    // A cancelled request may race its replacement; never persist obsolete wording.
    if (!entry || !sameQuestionWording(record.question, entry.question)) return undefined
    if (entry.persisted && !allowAdditional) return undefined
    if (!entry.turn.stable) {
      entry.pending = record
      return undefined
    }
    entry.persisted = true
    return this.confirm(record, entry)
  }

  current(id: string): QuestionTurn | undefined {
    const turn = this.entries.get(id)?.turn
    return turn && { ...turn, utteranceIds: [...turn.utteranceIds] }
  }

  question(id: string): string | undefined {
    return this.entries.get(id)?.question
  }

  addComparison(id: string, comparison: AnswerComparison): void {
    const entry = this.entries.get(id)
    if (!entry || entry.persisted) return
    entry.comparisons = [...entry.comparisons.filter((item) => item.providerId !== comparison.providerId || item.model !== comparison.model), comparison]
  }

  /** Do not silently lose a visible suggestion on pause/end. Keep it explicitly unconfirmed. */
  drainUnconfirmed(): AnswerRecord[] {
    const records: AnswerRecord[] = []
    for (const entry of this.entries.values()) {
      if (!entry.pending || entry.persisted) continue
      records.push({ ...entry.pending, asrConfirmation: 'unconfirmed', comparisons: entry.comparisons })
      entry.pending = undefined
      entry.persisted = true
    }
    return records
  }

  reset(): void {
    this.observations.clear()
    this.entries.clear()
  }

  private confirm(record: AnswerRecord, entry: TurnEntry): AnswerRecord {
    const seed = this.seedFor(entry.turn, entry.seed)
    const timing = record.runtimeLatency ?? record.promptTrace?.runtimeLatency
    const runtimeLatency = timing && {
      ...timing,
      ...(seed.audioStartedAt ? { audioStartedAt: seed.audioStartedAt } : {}),
      ...(seed.audioEndedAt ? { audioEndedAt: seed.audioEndedAt, audioEndSource: seed.audioEndSource } : {}),
      ...(seed.asrPartialAt ? { asrPartialAt: seed.asrPartialAt } : {}),
      ...(seed.asrStableAt ? { asrStableAt: seed.asrStableAt } : {})
    }
    return {
      ...record, question: entry.question, asrConfirmation: 'confirmed',
      ...(entry.comparisons.length ? { comparisons: entry.comparisons } : {}),
      ...(runtimeLatency ? { runtimeLatency } : {}),
      ...(record.promptTrace && runtimeLatency ? { promptTrace: { ...record.promptTrace, runtimeLatency } } : {})
    }
  }
}
