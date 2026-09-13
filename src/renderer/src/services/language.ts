import type { AnswerLanguage, LanguageMode } from '../../../shared/types'
export { realtimeLanguages } from '../../../shared/languageMode'

const ENGLISH_SIGNAL_WORDS = new Set([
  'a', 'about', 'are', 'can', 'could', 'describe', 'did', 'do', 'does', 'explain', 'for', 'how', 'i', 'in',
  'is', 'me', 'of', 'tell', 'that', 'the', 'this', 'to', 'was', 'were', 'what', 'when', 'where', 'which',
  'who', 'why', 'will', 'with', 'would', 'you', 'your'
])

const TECHNICAL_WORDS = new Set([
  'ai', 'api', 'backend', 'bug', 'cache', 'cloud', 'cpu', 'css', 'database', 'docker', 'electron', 'frontend',
  'gateway', 'gpu', 'http', 'https', 'java', 'javascript', 'kubernetes', 'linux', 'llm', 'model', 'node', 'python',
  'react', 'redis', 'sql', 'typescript', 'ui', 'ux', 'websocket', 'windows'
])

const normalizeHint = (hint?: string): AnswerLanguage | undefined => {
  if (!hint) return undefined
  const normalized = hint.trim().toLowerCase().replace('_', '-')
  if (normalized === 'zh' || normalized.startsWith('zh-') || normalized.includes('chinese')) return 'zh'
  if (normalized === 'en' || normalized.startsWith('en-') || normalized.includes('english')) return 'en'
  return undefined
}

export interface LanguageAnalysis {
  language: AnswerLanguage
  confidence: number
  zhScore: number
  enScore: number
  ambiguous: boolean
}

export interface LanguageObservation {
  hint?: string
  hintConfidence?: number
  final?: boolean
}

export interface LanguageDecision {
  language: AnswerLanguage
  confidence: number
  source: 'manual' | 'text' | 'history' | 'asr' | 'default'
}

export function analyzeLanguage(text: string): LanguageAnalysis {
  const chineseCharacters = text.match(/[\u3400-\u9fff]/gu)?.length ?? 0
  const englishTokens = text.match(/[a-z]+(?:['-][a-z]+)*/giu) ?? []
  const chineseQuestionSignals = text.match(/请|你|您|怎么|如何|为什么|什么|哪[个些]|介绍|讲讲|说说|是否/gu)?.length ?? 0

  let enScore = 0
  let nonTechnicalEnglish = 0
  for (const token of englishTokens) {
    const normalized = token.toLowerCase()
    if (TECHNICAL_WORDS.has(normalized) || /^[A-Z]{2,}$/u.test(token)) {
      enScore += 0.35
    } else if (ENGLISH_SIGNAL_WORDS.has(normalized)) {
      enScore += 1.65
      nonTechnicalEnglish += 1
    } else {
      enScore += 1
      nonTechnicalEnglish += 1
    }
  }
  enScore *= 1.35
  const zhScore = chineseCharacters + chineseQuestionSignals * 1.35
  const total = zhScore + enScore
  if (total === 0) return { language: 'zh', confidence: 0.08, zhScore: 0, enScore: 0, ambiguous: true }

  const language: AnswerLanguage = enScore > zhScore ? 'en' : 'zh'
  let confidence = Math.abs(zhScore - enScore) / total
  const onlyTechnicalEnglish = chineseCharacters === 0 && englishTokens.length > 0 && nonTechnicalEnglish === 0
  if (onlyTechnicalEnglish) confidence = Math.min(confidence, 0.22)
  if (total < 4) confidence *= 0.72
  confidence = Math.min(0.99, Math.max(0.08, confidence))
  return { language, confidence, zhScore, enScore, ambiguous: confidence < 0.34 }
}

export class LanguageTracker {
  private mode: LanguageMode
  private currentLanguage: AnswerLanguage
  private history: Array<{ language: AnswerLanguage; confidence: number }> = []

  constructor(mode: LanguageMode = 'auto', initialLanguage: AnswerLanguage = 'zh') {
    this.mode = mode
    this.currentLanguage = mode === 'auto' ? initialLanguage : mode
  }

  setMode(mode: LanguageMode): void {
    this.mode = mode
    if (mode !== 'auto') this.currentLanguage = mode
  }

  reset(): void {
    this.history = []
    this.currentLanguage = this.mode === 'auto' ? 'zh' : this.mode
  }

  observe(text: string, observation: LanguageObservation = {}): LanguageDecision {
    const decision = this.decide(text, observation, true)
    if (this.mode === 'auto' && observation.final) {
      const analysis = analyzeLanguage(text)
      if (!analysis.ambiguous) {
        this.history.push({ language: analysis.language, confidence: analysis.confidence })
        this.history = this.history.slice(-4)
      }
    }
    return decision
  }

  decideQuestion(text: string, observation: Omit<LanguageObservation, 'final'> = {}): LanguageDecision {
    return this.decide(text, { ...observation, final: true }, false)
  }

  private decide(text: string, observation: LanguageObservation, updateCurrent: boolean): LanguageDecision {
    if (this.mode !== 'auto') return { language: this.mode, confidence: 1, source: 'manual' }

    const analysis = analyzeLanguage(text)
    const hint = normalizeHint(observation.hint)
    const hintConfidence = Math.min(1, Math.max(0, observation.hintConfidence ?? (hint ? 0.72 : 0)))
    const textSign = analysis.language === 'zh' ? 1 : -1
    let weightedVote = textSign * analysis.confidence * (observation.final ? 1 : 0.72)
    let totalWeight = observation.final ? 1 : 0.72

    if (hint) {
      weightedVote += (hint === 'zh' ? 1 : -1) * hintConfidence * 0.55
      totalWeight += 0.55
    }

    this.history.forEach((entry, index) => {
      const recency = (index + 1) / this.history.length
      const weight = 0.12 + recency * 0.13
      weightedVote += (entry.language === 'zh' ? 1 : -1) * entry.confidence * weight
      totalWeight += weight
    })

    const strongText = analysis.confidence >= 0.58 && !analysis.ambiguous
    const strongHint = Boolean(hint && hintConfidence >= 0.82)
    let candidate: AnswerLanguage = weightedVote < 0 ? 'en' : 'zh'
    let confidence = Math.min(0.99, Math.max(0.08, Math.abs(weightedVote) / Math.max(totalWeight, 0.01)))
    if (observation.final && strongText && (!strongHint || hint === analysis.language || analysis.confidence >= hintConfidence * 0.85)) {
      candidate = analysis.language
      confidence = Math.max(confidence, analysis.confidence)
    } else if (observation.final && hint && strongHint) {
      candidate = hint
      confidence = Math.max(confidence, hintConfidence * 0.9)
    }
    const canSwitch = candidate === this.currentLanguage
      || (observation.final
        ? (strongText && confidence >= 0.45) || (strongHint && confidence >= 0.35)
        : strongText && strongHint && confidence >= 0.78)

    const language = canSwitch ? candidate : this.currentLanguage
    if (updateCurrent && canSwitch) this.currentLanguage = language

    let source: LanguageDecision['source'] = 'default'
    if (hint && strongHint && candidate === hint && (!strongText || analysis.language !== candidate)) source = 'asr'
    else if (strongText && candidate === analysis.language) source = 'text'
    else if (this.history.length) source = 'history'
    return { language, confidence: language === candidate ? confidence : Math.max(0.35, 1 - confidence), source }
  }
}

export function detectQuestionLanguage(text: string): AnswerLanguage {
  return analyzeLanguage(text).language
}

export function languageLabel(language: AnswerLanguage): string {
  return language === 'en' ? 'English' : '中文'
}

export function languageDecisionLabel(decision: LanguageDecision, mode: LanguageMode): string {
  if (mode !== 'auto') return `锁定 · ${languageLabel(decision.language)}`
  return `自动 · ${languageLabel(decision.language)} ${Math.round(decision.confidence * 100)}%`
}
