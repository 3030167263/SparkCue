import type { TriggerMode } from '../../../shared/types'
import { classifyInterviewerTurn, type DialogueClassification, type DialogueContext } from './dialogueState'

export type QuestionState =
  | 'idle'
  | 'listening'
  | 'possible-question'
  | 'preparing'
  | 'chatting'
  | 'candidate-pause'
  | 'finalizing'
  | 'awaiting-review'
  | 'generating'
  | 'updating'
  | 'transcription-paused'
  | 'generation-paused'

export interface QuestionMachineHandlers {
  onState(state: QuestionState): void
  onPrepare(question: string, classification: DialogueClassification): void
  onOutline(question: string, classification: DialogueClassification): void
  onFinal(question: string, classification: DialogueClassification, turn: QuestionTurn): void
  /** A decoder correction belongs to its original turn, even after another turn starts. */
  onRevision?(question: string, classification: DialogueClassification, turn: QuestionTurn, changed: boolean): void
  onConfidence?(question: string, confidence: number): void
  onDialogue?(classification: DialogueClassification): void
  onSpeechResumed?(): void
}

export interface QuestionTurn {
  id: string
  utteranceIds: string[]
  stable: boolean
}

interface FinalizedTurn {
  id: string
  fragments: Map<string, string>
  finals: Set<string>
  question: string
  context?: DialogueContext
  classification: DialogueClassification
}

export interface QuestionMachineOptions {
  turnPrefix?: string
  /** See AppSettings.turnMergeGapMs. Kept bounded to preserve a responsive UI. */
  mergeGapMs?: number
}
export interface SpeechEndpoint {
  utteranceId: string
  audioEndedAt: number
  phase: 'pause' | 'end' | 'resumed'
}

export const QUESTION_DUPLICATE_WINDOW_MS = 12_000

const TRIGGER_DELAYS: Record<TriggerMode, number> = {
  fast: 500,
  balanced: 800,
  stable: 1200
}

// This starts a cancellable evidence lookup / answer outline while the
// interviewer is still talking. It does not finalise an answer early.
const OUTLINE_DELAYS: Record<TriggerMode, number> = {
  fast: 120,
  balanced: 180,
  stable: 260
}

const QUESTION_PATTERNS = [
  /[？?]/,
  /^(请|能否|可以|麻烦).*(介绍|说明|分享|讲讲|谈谈)/,
  /(为什么|怎么样|怎么做|如何|是什么|有哪些|是否|多久|多少|哪一个|哪个)/,
  /(遇到过|负责过|做过|处理过|解决过).*(吗|呢)?$/,
  /(你认为|你觉得|你会|你是如何|你的优势|你的缺点)/,
  /\b(what|why|how|when|where|who|which|would|could|can|did|do|have)\b/i,
  /\b(tell me|describe|explain|walk me through|give me an example)\b/i
]

// Interviewers often give an instruction instead of phrasing it as a question,
// for example: “直接讲你最近两段实习经历”。 These must be eligible for the
// low-latency answer path even without a question mark.
const INTERVIEW_DIRECTIVE_PATTERNS = [
  /(?:先|重点|直接|主要|可以|麻烦).{0,16}(?:介绍|讲讲|讲一讲|说说|分享|谈谈|说明|聊聊|展开)/,
  /(?:请你|你).{0,22}(?:介绍|讲讲|讲一讲|说说|分享|谈谈|说明|聊聊|展开)/,
  /(?:先|重点|直接|主要).{0,12}(?:自我介绍|实习经历|项目经历|职业规划|优势|缺点)/,
  // Spoken interview instructions are often short and begin with a greeting
  // or filler, for example: “哎你好，请做自我介绍”。 The earlier rules only
  // matched “请介绍” / “请你介绍”, which left this very common instruction in
  // the listening state even after speaker classification was correct.
  /(?:请|麻烦|先|可以|你|咱们)?(?:做|来|先做|先来|简单做|简单来)?(?:一下|一[个段]|个)?(?:自我介绍|介绍(?:一下)?(?:自己|你自己))/,
  /\b(?:start by|focus on|walk me through|tell me about|talk about)\b/i
]

// A real interviewer's second and third questions are often calm declarative
// follow-ups rather than textbook interrogatives: “那这部分再展开一点” or
// “我想再了解你当时的具体角色”。 These rules deliberately require both a
// follow-up cue and interview-relevant content, so ordinary conversation does
// not wake the generation pipeline.
const FOLLOW_UP_PATTERNS = [
  /(?:我|我们)(?:还|想|再|更想|比较想).{0,12}(?:了解|知道|听听|确认|看看).{0,42}(?:你|当时|这个|这段|项目|经历|细节|角色|原因|过程|结果|贡献|职责)/,
  /(?:那|这|刚才|你刚才|刚刚).{0,34}(?:再|继续|具体|展开|细说|讲清|说明|补充).{0,18}(?:一下|一些|说|讲|聊|展开)?/,
  /(?:举个例子|具体一点|展开一点|细一点|详细一点|再说说|继续说|说具体点|聊具体点)/,
  /(?:你刚才|刚才你).{0,38}(?:提到|说到|讲到).{0,26}(?:怎么|如何|具体|为什么|角色|负责|结果|处理|推进)/,
  /(?:我想).{0,14}(?:听听|了解|知道).{0,40}(?:你|项目|经历|角色|过程|结果|贡献|职责)/,
  /^(?:那|然后|接下来|再).{0,18}(?:你|当时|这个项目).{0,42}(?:负责|承担|参与|推进|处理|解决|做了|贡献|结果|角色|细节|过程)/,
  /\b(?:go deeper|expand on that|tell me more|be more specific|walk me through that)\b/i
]

const INCOMPLETE_ENDINGS = /(然后|因为|所以说|以及|还有|比如|包括|主要是|一个是|另外|首先|其次|如果)$/

const INTERVIEW_TERMS = /(自我介绍|介绍自己|项目|经历|岗位|优势|缺点|挑战|冲突|团队|离职|应聘|薪资|project|experience|role|strength|weakness|challenge|conflict|team|apply|salary)/i

export function questionConfidence(text: string): number {
  const normalized = text.trim()
  if (normalized.length < 5) return 0
  let score = 0.1
  if (/[？?]/.test(normalized)) score += 0.24
  const patternHits = QUESTION_PATTERNS.filter((pattern) => pattern.test(normalized)).length
  score += Math.min(0.52, patternHits * 0.3)
  const directiveHits = INTERVIEW_DIRECTIVE_PATTERNS.filter((pattern) => pattern.test(normalized)).length
  score += Math.min(0.46, directiveHits * 0.34)
  const followUpHits = FOLLOW_UP_PATTERNS.filter((pattern) => pattern.test(normalized)).length
  score += Math.min(0.46, followUpHits * 0.36)
  if (INTERVIEW_TERMS.test(normalized)) score += 0.16
  if (normalized.length >= 10) score += 0.08
  if (INCOMPLETE_ENDINGS.test(normalized)) score -= 0.18
  return Math.round(Math.min(0.99, Math.max(0, score)) * 100) / 100
}

export function isLikelyQuestion(text: string): boolean {
  return questionConfidence(text) >= 0.48
}

export function isSemanticallyComplete(text: string): boolean {
  const normalized = text.trim()
  if (normalized.length < 6 || INCOMPLETE_ENDINGS.test(normalized)) return false
  return isLikelyQuestion(normalized) || /[。！？?]$/.test(normalized)
}

function compact(text: string): string {
  return text.replace(/\s+/gu, '').trim()
}

function longestSharedPrefix(left: string, right: string): number {
  const limit = Math.min(left.length, right.length)
  let index = 0
  while (index < limit && left[index] === right[index]) index += 1
  return index
}

function longestSuffixPrefix(left: string, right: string): number {
  const limit = Math.min(left.length, right.length)
  for (let length = limit; length >= 2; length -= 1) {
    if (left.slice(-length) === right.slice(0, length)) return length
  }
  return 0
}

/**
 * ASR partials are commonly cumulative, while separate final fragments can
 * overlap at a connector or be emitted as a corrected revision. Keep only
 * the newest complete wording where possible and append genuinely new speech.
 */
export function mergeTranscriptFragments(previous: string, incoming: string): string {
  const left = previous.replace(/\s+/gu, ' ').trim()
  const right = incoming.replace(/\s+/gu, ' ').trim()
  if (!left) return right
  if (!right) return left
  const compactLeft = compact(left)
  const compactRight = compact(right)
  if (!compactLeft) return right
  if (!compactRight) return left
  if (compactRight.includes(compactLeft)) return right
  if (compactLeft.includes(compactRight)) return left

  // A long common beginning usually means the recognizer revised its prior
  // partial instead of the interviewer starting a new sentence.
  const commonPrefix = longestSharedPrefix(compactLeft, compactRight)
  if (commonPrefix >= 4 && commonPrefix / Math.min(compactLeft.length, compactRight.length) >= .45) return right

  const overlap = longestSuffixPrefix(compactLeft, compactRight)
  if (overlap) {
    const spacedOverlap = longestSuffixPrefix(left, right)
    return spacedOverlap ? `${left}${right.slice(spacedOverlap)}` : `${left}${compactRight.slice(overlap)}`
  }
  const separator = /[a-z0-9]$/iu.test(left) && /^[a-z0-9]/iu.test(right) ? ' ' : ''
  return `${left}${separator}${right}`
}

function normalizeQuestion(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/gu, '')
}

export function areDuplicateQuestions(left: string, right: string): boolean {
  const first = normalizeQuestion(left)
  const second = normalizeQuestion(right)
  if (!first || !second) return false
  if (first === second) return true
  const shorter = first.length <= second.length ? first : second
  const longer = first.length > second.length ? first : second
  return longer.includes(shorter) && shorter.length / longer.length >= 0.88
}

/** Ignore punctuation only; changed numbers, negations and corrected words are not equivalent. */
export function sameQuestionWording(left: string, right: string): boolean {
  return normalizeQuestion(left) === normalizeQuestion(right)
}

export class QuestionMachine {
  private mode: TriggerMode
  private handlers: QuestionMachineHandlers
  private mergeGapMs: number
  private current = ''
  private fragments = new Map<string, string>()
  private fragmentTurnFinalized = false
  private outlineTimer?: ReturnType<typeof setTimeout>
  private finalTimer?: ReturnType<typeof setTimeout>
  private preparedQuestion = ''
  private active = false
  private lastTriggeredQuestion = ''
  private lastTriggeredAt = 0
  private lastInputAt = 0
  private lastWordingAt = 0
  private endpoint?: SpeechEndpoint
  private currentClassification?: DialogueClassification
  private generationInFlight = false
  private fragmentFinals = new Set<string>()
  private currentTurnId = ''
  private visibleTurnId = ''
  private turnSequence = 0
  private currentContext?: DialogueContext
  // Session-scoped identity, not a text-similarity or time-window heuristic.
  private finalizedUtterances = new Map<string, FinalizedTurn>()
  private turnPrefix: string
  private revisionTimers = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(mode: TriggerMode, handlers: QuestionMachineHandlers, options: QuestionMachineOptions = {}) {
    this.mode = mode
    this.handlers = handlers
    this.mergeGapMs = normalizeMergeGap(options.mergeGapMs)
    this.turnPrefix = options.turnPrefix ?? 'question-turn'
  }

  setMode(mode: TriggerMode): void {
    this.mode = mode
  }

  setMergeGapMs(value: number): void {
    this.mergeGapMs = normalizeMergeGap(value)
  }

  start(): void {
    this.active = true
    this.handlers.onState('listening')
  }

  beginNewTurn(): void {
    if (!this.active) return
    if (this.outlineTimer || this.finalTimer || this.generationInFlight) this.handlers.onSpeechResumed?.()
    this.generationInFlight = false
    this.clearTimers()
    this.current = ''
    this.resetFragments()
    this.preparedQuestion = ''
    // An explicit new turn (manual submission or a new speaker turn) is not
    // a repeat packet of the previous decoder. Even identical wording is valid.
    this.lastTriggeredQuestion = ''
    this.lastInputAt = 0
    this.currentClassification = undefined
    this.endpoint = undefined
  }

  stop(): void {
    this.active = false
    this.generationInFlight = false
    this.clearTimers()
    this.current = ''
    this.resetFragments()
    this.preparedQuestion = ''
    this.lastInputAt = 0
    this.currentClassification = undefined
    for (const timer of this.revisionTimers.values()) clearTimeout(timer)
    this.revisionTimers.clear()
    this.finalizedUtterances.clear()
    this.visibleTurnId = ''
    this.endpoint = undefined
    this.handlers.onState('idle')
  }

  push(text: string, isFinal: boolean, context?: DialogueContext, utteranceId?: string, audioEndedAt?: number): void {
    if (!this.active || !text.trim()) return
    const now = Date.now()
    const priorTurn = utteranceId ? this.finalizedUtterances.get(utteranceId) : undefined
    if (priorTurn && utteranceId) {
      this.revise(priorTurn, utteranceId, text, isFinal)
      return
    }
    // A later, unrelated utterance must never be appended to a held partial.
    if (this.lastInputAt && now - this.lastInputAt > Math.max(2_000, this.mergeGapMs * 3)) {
      this.current = ''
      this.resetFragments()
      this.preparedQuestion = ''
    }
    this.lastInputAt = now
    const next = this.mergeInput(text, utteranceId, now)
    if (!this.currentTurnId) this.currentTurnId = `${this.turnPrefix}-${++this.turnSequence}`
    this.visibleTurnId = this.currentTurnId
    this.currentContext = context
    if (utteranceId && isFinal) this.fragmentFinals.add(utteranceId)
    const changed = !sameQuestionWording(next, this.current)
    if (changed) this.lastWordingAt = now
    if (!changed && !isFinal) return
    const repeatsTriggeredTurn = !utteranceId && this.generationInFlight
      && Date.now() - this.lastTriggeredAt < QUESTION_DUPLICATE_WINDOW_MS
      && areDuplicateQuestions(next, this.lastTriggeredQuestion)
    if (repeatsTriggeredTurn) return
    if (this.outlineTimer || this.finalTimer || this.generationInFlight) this.handlers.onSpeechResumed?.()
    this.generationInFlight = false
    this.clearTimers()
    this.current = next

    const classification = classifyInterviewerTurn(next, context)
    this.currentClassification = classification
    this.handlers.onDialogue?.(classification)
    if (classification.mode === 'chat') {
      this.handleChatTurn(isFinal, classification, audioEndedAt)
      if (!isFinal && this.endpoint && this.endpoint.utteranceId === utteranceId) this.observeEndpoint(this.endpoint)
      return
    }

    const confidence = questionConfidence(next)
    this.handlers.onConfidence?.(next, confidence)
    const sinceLastTrigger = Date.now() - this.lastTriggeredAt
    if (!utteranceId && sinceLastTrigger < QUESTION_DUPLICATE_WINDOW_MS && areDuplicateQuestions(next, this.lastTriggeredQuestion)) {
      this.handlers.onState('listening')
      return
    }
    this.handlers.onState('possible-question')
    if (this.preparedQuestion !== next) {
      this.preparedQuestion = next
      this.handlers.onState('preparing')
      this.handlers.onPrepare(next, classification)
    }

    // A final event only closes this ASR fragment. Keep a short configurable
    // merge window so calm, segmented follow-ups are treated as one turn.
    // This preserves early outline generation while avoiding an avoidable
    // second answer for connector-ending or corrected fragments.
    const finalDelay = isFinal ? Math.max(0, this.mergeGapMs - (audioEndedAt ? Math.max(0, now - audioEndedAt) : 0)) : TRIGGER_DELAYS[this.mode]
    const outlineDelay = OUTLINE_DELAYS[this.mode]
    this.outlineTimer = setTimeout(() => {
      this.outlineTimer = undefined
      this.handlers.onState('candidate-pause')
      this.handlers.onOutline(this.current, this.currentClassification ?? classification)
    }, outlineDelay)
    this.finalTimer = setTimeout(() => {
      this.finalTimer = undefined
      const incompletePartial = this.current.trim().length < 6 || INCOMPLETE_ENDINGS.test(this.current.trim().replace(/[，。！？?]+$/u, ''))
      if (incompletePartial) {
        this.handlers.onState('listening')
        return
      }
      this.handlers.onState('finalizing')
      this.lastTriggeredQuestion = this.current
      this.lastTriggeredAt = Date.now()
      this.generationInFlight = true
      this.fragmentTurnFinalized = true
      this.emitFinal(this.current, this.currentClassification ?? classification, isFinal)
      this.handlers.onState('generating')
      this.current = ''
      this.preparedQuestion = ''
      this.lastInputAt = 0
      this.currentClassification = undefined
    }, finalDelay)
    if (!isFinal && this.endpoint && this.endpoint.utteranceId === utteranceId) this.observeEndpoint(this.endpoint)
  }

  /** VAD and text stability share the capture-time origin. They do not add two waits. */
  observeEndpoint(event: SpeechEndpoint): void {
    if (!this.active || !Number.isFinite(event.audioEndedAt) || event.audioEndedAt > Date.now() + 100 || !event.utteranceId) return
    if (event.phase === 'resumed') {
      if (this.endpoint?.utteranceId === event.utteranceId) {
        this.endpoint = undefined
        if (this.finalTimer) clearTimeout(this.finalTimer)
        this.finalTimer = undefined
      }
      return
    }
    this.endpoint = event
    if (!this.current || !this.fragments.has(event.utteranceId)) return
    const wording = this.current.trim().replace(/[，。！？?]+$/u, '')
    if (wording.length < 6 || INCOMPLETE_ENDINGS.test(wording)) return
    const classification = this.currentClassification ?? classifyInterviewerTurn(this.current, this.currentContext)
    if (!classification.shouldGenerate) return
    const elapsed = Math.max(0, Date.now() - event.audioEndedAt)
    // Calm directives and chat need not contain question particles or ASR punctuation.
    // Eligibility and unfinished connectors were checked above.
    const confirmed = event.phase === 'end'
    const wait = Math.max(0, (confirmed ? this.mergeGapMs : Math.max(1000, this.mergeGapMs)) - elapsed, 150 - (Date.now() - this.lastWordingAt))
    if (this.finalTimer) clearTimeout(this.finalTimer)
    this.finalTimer = setTimeout(() => { this.finalTimer = undefined; this.answerNow() }, wait)
  }

  /** Explicit fallback, including calm statements. Never creates text from audio. */
  answerNow(): boolean {
    if (!this.active || !this.current.trim()) return false
    this.clearTimers()
    const question = this.current
    const classification = this.currentClassification ?? classifyInterviewerTurn(question, this.currentContext)
    this.lastTriggeredQuestion = question
    this.lastTriggeredAt = Date.now()
    this.generationInFlight = true
    this.fragmentTurnFinalized = true
    this.emitFinal(question, classification, false)
    this.handlers.onState('generating')
    this.current = ''; this.preparedQuestion = ''; this.lastInputAt = 0; this.currentClassification = undefined; this.endpoint = undefined
    return true
  }

  private clearTimers(): void {
    if (this.outlineTimer) clearTimeout(this.outlineTimer)
    if (this.finalTimer) clearTimeout(this.finalTimer)
    this.outlineTimer = undefined
    this.finalTimer = undefined
  }

  private resetFragments(): void {
    this.fragments.clear()
    this.fragmentFinals.clear()
    this.currentTurnId = ''
    this.fragmentTurnFinalized = false
  }

  isCurrentTurn(id: string): boolean {
    return this.visibleTurnId === id
  }

  private emitFinal(question: string, classification: DialogueClassification, isFinal: boolean): void {
    const ids = [...this.fragments.keys()].filter((id) => id !== 'unidentified-prefix')
    const turn: QuestionTurn = {
      id: this.currentTurnId,
      utteranceIds: ids,
      stable: ids.length ? ids.every((id) => this.fragmentFinals.has(id)) : isFinal
    }
    if (ids.length) {
      const record: FinalizedTurn = {
        id: turn.id, fragments: new Map(this.fragments), finals: new Set(this.fragmentFinals),
        question, context: this.currentContext, classification
      }
      for (const id of ids) this.finalizedUtterances.set(id, record)
    }
    this.handlers.onFinal(question, classification, turn)
  }

  private revise(record: FinalizedTurn, id: string, text: string, isFinal: boolean): void {
    // Final messages are immutable decoder endpoints. Repeated delivery is idempotent.
    if (record.finals.has(id)) return
    record.fragments.set(id, text.trim())
    if (isFinal) record.finals.add(id)
    const timer = this.revisionTimers.get(record.id)
    if (timer) clearTimeout(timer)
    this.revisionTimers.delete(record.id)
    const dispatch = (): void => {
      this.revisionTimers.delete(record.id)
      const question = [...record.fragments.values()].reduce((joined, fragment) => {
        const separator = /[a-z0-9]$/iu.test(joined) && /^[a-z0-9]/iu.test(fragment) ? ' ' : ''
        return `${joined}${separator}${fragment}`
      }, '')
      const changed = !sameQuestionWording(question, record.question)
      record.question = question
      record.classification = classifyInterviewerTurn(question, record.context)
      const ids = [...record.fragments.keys()].filter((key) => key !== 'unidentified-prefix')
      this.handlers.onRevision?.(question, record.classification, {
        id: record.id, utteranceIds: ids, stable: ids.every((key) => record.finals.has(key))
      }, changed)
      // The handler cancels the obsolete stream first. A replacement stream
      // must still be interruptible by a genuinely new interviewer utterance.
      if (changed && this.isCurrentTurn(record.id) && record.classification.shouldGenerate) this.generationInFlight = true
    }
    if (isFinal) dispatch()
    else this.revisionTimers.set(record.id, setTimeout(dispatch, TRIGGER_DELAYS[this.mode]))
  }

  private mergeInput(text: string, utteranceId: string | undefined, now: number): string {
    if (!utteranceId) {
      // Engines without fragment identity retain their existing overlap handling.
      this.resetFragments()
      return mergeTranscriptFragments(this.current, text)
    }
    if (this.fragmentTurnFinalized && (!this.fragments.has(utteranceId)
      || now - this.lastTriggeredAt >= QUESTION_DUPLICATE_WINDOW_MS)) {
      this.resetFragments()
    }
    if (!this.fragments.size && this.current && !this.fragmentTurnFinalized) {
      // Preserve an earlier fragment from another decoder without inventing its ID.
      this.fragments.set('unidentified-prefix', this.current)
    }
    // Decoder finals replace their own partial, including corrections at the
    // start of a sentence. Separate adjacent utterances remain ordered fragments.
    this.fragments.set(utteranceId, text.trim())
    return [...this.fragments.values()].reduce((joined, fragment) => {
      // Different decoder utterances are actual separate speech, not guesses
      // based on string similarity. Preserve repeated words and changed numbers.
      const separator = /[a-z0-9]$/iu.test(joined) && /^[a-z0-9]/iu.test(fragment) ? ' ' : ''
      return `${joined}${separator}${fragment}`
    }, '')
  }

  private handleChatTurn(isFinal: boolean, classification: DialogueClassification, audioEndedAt?: number): void {
    if (!classification.shouldGenerate) {
      this.handlers.onState('listening')
      if (isFinal) {
        this.current = ''
        this.resetFragments()
        this.preparedQuestion = ''
        this.lastInputAt = 0
        this.currentClassification = undefined
      }
      return
    }
    this.handlers.onState('chatting')
    if (this.preparedQuestion !== this.current) {
      this.preparedQuestion = this.current
      this.handlers.onPrepare(this.current, classification)
      this.handlers.onState('chatting')
    }
    const finalDelay = isFinal ? Math.max(0, this.mergeGapMs - (audioEndedAt ? Math.max(0, Date.now() - audioEndedAt) : 0)) : TRIGGER_DELAYS[this.mode]
    this.finalTimer = setTimeout(() => {
      this.finalTimer = undefined
      const current = this.current
      const currentClassification = this.currentClassification ?? classification
      if (!current || currentClassification.mode !== 'chat') return
      this.lastTriggeredQuestion = current
      this.lastTriggeredAt = Date.now()
      this.generationInFlight = true
      this.fragmentTurnFinalized = true
      this.emitFinal(current, currentClassification, isFinal)
      this.handlers.onState('generating')
      this.current = ''
      this.preparedQuestion = ''
      this.lastInputAt = 0
      this.currentClassification = undefined
    }, finalDelay)
  }

  markGenerationSettled(): void {
    this.generationInFlight = false
  }
}

export function normalizeMergeGap(value: number | undefined): number {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return 600
  return Math.round(Math.min(1_500, Math.max(250, numeric)) / 50) * 50
}

export function triggerDelay(mode: TriggerMode): number {
  return TRIGGER_DELAYS[mode]
}

export function outlineTriggerDelay(mode: TriggerMode): number {
  return OUTLINE_DELAYS[mode]
}
