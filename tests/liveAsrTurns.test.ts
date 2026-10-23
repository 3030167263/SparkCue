import { describe, expect, it } from 'vitest'
import type { AnswerRecord, GenerateAnswerRequest } from '../src/shared/types'
import { beginRuntimeLatencyTrace, validateRuntimeLatencyTrace } from '../src/shared/runtimeTelemetry'
import { LiveAsrTurns } from '../src/renderer/src/services/liveAsrTurns'
import type { QuestionTurn } from '../src/renderer/src/services/questionMachine'

const question = '请介绍一下你最近负责的项目'
const turn = (stable = false): QuestionTurn => ({ id: 'turn-a', utteranceIds: ['asr-a'], stable })
const seed = { origin: 'live-answer' as const, asrMode: 'local-funasr' as const,
  audioStartedAt: 1_000, asrPartialAt: 1_100, contextReadyAt: 1_200, questionFinalizedAt: 1_900 }
function record(text = question): AnswerRecord {
  const request: GenerateAnswerRequest = {
    requestId: 'r-a', providerId: 'deepseek', stage: 'final', question: text, role: '产品经理',
    answerLength: 'standard', groundingLevel: 5, transcriptContext: '', evidence: [],
    customInstructions: '', language: 'zh', framework: 'direct', latencyContext: seed
  }
  return { id: 'answer-a', question: text, outline: '', answer: '基于真实资料的建议', answerLength: 'standard',
    evidence: [], evidenceScore: 0, confidenceScore: 0, basis: 'general', createdAt: 2_200,
    runtimeLatency: { ...beginRuntimeLatencyTrace(request, 'model-a', 1_910, 1_920),
      firstTokenAt: 2_000, fullResponseAt: 2_200, status: 'completed' } }
}
function setup(): LiveAsrTurns {
  const tracker = new LiveAsrTurns()
  tracker.observe({ speaker: 'interviewer', text: question, final: false, utteranceId: 'asr-a', audioStartedAt: 1_000 }, 1_100)
  tracker.register(turn(), question, seed)
  return tracker
}

describe('live ASR turn confirmation', () => {
  it('records captured speech end, not delayed final arrival, only after all fragments finish', () => {
    const tracker = setup()
    tracker.complete(turn(), record())
    tracker.observe({ speaker: 'interviewer', text: question, final: true, utteranceId: 'asr-a', audioEndedAt: 1800, audioEndSource: 'capture-estimate' }, 9000)
    const confirmed = tracker.revise(turn(true), question, false)!
    expect(confirmed.runtimeLatency?.audioEndedAt).toBe(1800)
    expect(confirmed.runtimeLatency?.audioEndSource).toBe('capture-estimate')
    expect(confirmed.runtimeLatency?.asrStableAt).toBe(9000)
    const joined = { id: 'joined', utteranceIds: ['asr-a', 'asr-b'], stable: true }
    expect(tracker.seedFor(joined).audioEndedAt).toBeUndefined()
    tracker.observe({ speaker: 'interviewer', text: '还有呢', final: true, utteranceId: 'asr-b', audioEndedAt: 3500, audioEndSource: 'capture-estimate' }, 10000)
    expect(tracker.seedFor(joined).audioEndedAt).toBe(3500)
    tracker.observe({ speaker: 'interviewer', text: '还有呢', final: true, utteranceId: 'asr-b', audioEndedAt: 12000, audioEndSource: 'capture-estimate' }, 13000)
    expect(tracker.seedFor(joined).audioEndedAt).toBe(3500)
  })
  it('shows an early answer without saving it as confirmed, then persists once on the late final', () => {
    const tracker = setup()
    const original = record()
    expect(tracker.complete(turn(), original)).toBeUndefined()
    tracker.observe({ speaker: 'interviewer', text: `${question}。`, final: true, utteranceId: 'asr-a', audioStartedAt: 8_900 }, 9_000)
    const confirmed = tracker.revise(turn(true), `${question}。`, false)!
    expect(confirmed.id).toBe(original.id)
    expect(confirmed.question).toBe(`${question}。`)
    expect(confirmed.asrConfirmation).toBe('confirmed')
    expect(confirmed.runtimeLatency?.audioStartedAt).toBe(1_000)
    expect(confirmed.runtimeLatency?.asrPartialAt).toBe(1_100)
    expect(confirmed.runtimeLatency?.asrStableAt).toBe(9_000)
    expect(confirmed.runtimeLatency?.fullResponseAt).toBe(2_200)
    expect(validateRuntimeLatencyTrace(confirmed.runtimeLatency!, true)).toEqual([])
    expect(tracker.revise(turn(true), `${question}。`, false)).toBeUndefined()
    expect(original.runtimeLatency?.asrStableAt).toBeUndefined()
  })

  it('discards obsolete provisional wording and saves only the corrected generation', () => {
    const tracker = setup()
    tracker.complete(turn(), record())
    const corrected = '请说明你个人解决了什么问题。'
    tracker.observe({ speaker: 'interviewer', text: corrected, final: true, utteranceId: 'asr-a' }, 9_000)
    expect(tracker.revise(turn(true), corrected, true)).toBeUndefined()
    expect(tracker.complete(turn(), record())).toBeUndefined()
    const confirmed = tracker.complete(turn(true), { ...record(corrected), id: 'corrected-answer' })!
    expect(confirmed.id).toBe('corrected-answer')
    expect(confirmed.runtimeLatency?.audioStartedAt).toBe(1_000)
    expect(confirmed.runtimeLatency?.asrStableAt).toBe(9_000)
    expect(tracker.drainUnconfirmed()).toEqual([])
  })

  it('confirms a still-streaming request after final delivery without changing provider timing', () => {
    const tracker = setup()
    tracker.observe({ speaker: 'interviewer', text: question, final: true, utteranceId: 'asr-a' }, 2_100)
    expect(tracker.revise(turn(true), question, false)).toBeUndefined()
    const confirmed = tracker.complete(turn(), record())!
    expect(confirmed.runtimeLatency?.asrStableAt).toBe(2_100)
    expect(confirmed.runtimeLatency?.llmRequestAt).toBe(1_920)
    expect(confirmed.runtimeLatency?.firstTokenAt).toBe(2_000)
  })

  it('keeps late older-turn confirmation separate from a newer turn', () => {
    const tracker = setup()
    tracker.complete(turn(), record())
    const second = { id: 'turn-b', utteranceIds: ['asr-b'], stable: true }
    tracker.observe({ speaker: 'interviewer', text: '为什么应聘这个岗位', final: true, utteranceId: 'asr-b', audioStartedAt: 3_000 }, 3_100)
    tracker.register(second, '为什么应聘这个岗位', { ...seed, audioStartedAt: 3_000, asrPartialAt: 3_100 })
    expect(tracker.complete(second, { ...record('为什么应聘这个岗位'), id: 'answer-b' })?.id).toBe('answer-b')
    tracker.observe({ speaker: 'interviewer', text: question, final: true, utteranceId: 'asr-a' }, 9_000)
    const confirmed = tracker.revise(turn(true), question, false)!
    expect(confirmed.id).toBe('answer-a')
    expect(confirmed.runtimeLatency?.audioStartedAt).toBe(1_000)
    expect(tracker.seedFor(second).audioStartedAt).toBe(3_000)
  })

  it('waits for all fragments and uses the first onset and last genuine final', () => {
    const tracker = setup()
    const joined = { id: 'joined', utteranceIds: ['asr-a', 'asr-b'], stable: false }
    tracker.observe({ speaker: 'interviewer', text: '以及结果', final: true, utteranceId: 'asr-b', audioStartedAt: 1_500 }, 2_000)
    tracker.register(joined, question, seed)
    expect(tracker.seedFor(joined).asrStableAt).toBeUndefined()
    tracker.complete(joined, record())
    tracker.observe({ speaker: 'interviewer', text: question, final: true, utteranceId: 'asr-a' }, 9_000)
    const confirmed = tracker.revise({ ...joined, stable: true }, question, false)!
    expect(confirmed.runtimeLatency?.asrStableAt).toBe(9_000)
    expect(confirmed.runtimeLatency?.audioStartedAt).toBe(1_000)
  })

  it('does not backdate or change an observed final on repeated delivery', () => {
    const tracker = setup()
    tracker.observe({ speaker: 'interviewer', text: question, final: true, utteranceId: 'asr-a' }, 9_000)
    tracker.observe({ speaker: 'interviewer', text: question, final: true, utteranceId: 'asr-a' }, 12_000)
    expect(tracker.seedFor(turn(true)).asrStableAt).toBe(9_000)
  })

  it('retains an unfinished visible suggestion with an explicit warning on pause/end', () => {
    const tracker = setup()
    tracker.complete(turn(), record())
    const saved = tracker.drainUnconfirmed()
    expect(saved).toHaveLength(1)
    expect(saved[0].asrConfirmation).toBe('unconfirmed')
    expect(saved[0].runtimeLatency?.asrStableAt).toBeUndefined()
    expect(tracker.drainUnconfirmed()).toEqual([])
  })

  it('allows explicit answer-format refreshes after confirmation but not duplicate automatic completions', () => {
    const tracker = setup()
    tracker.observe({ speaker: 'interviewer', text: question, final: true, utteranceId: 'asr-a' }, 2_100)
    tracker.revise(turn(true), question, false)
    expect(tracker.complete(turn(true), record())?.id).toBe('answer-a')
    expect(tracker.complete(turn(true), record())).toBeUndefined()
    expect(tracker.complete(turn(true), { ...record(), id: 'refresh' }, true)?.id).toBe('refresh')
  })

  it('clears session-scoped evidence and pending suggestions before a new session', () => {
    const tracker = setup()
    tracker.complete(turn(), record())
    tracker.reset()
    expect(tracker.hasTurnForUtterance('asr-a')).toBe(false)
    expect(tracker.complete(turn(), record())).toBeUndefined()
    expect(tracker.drainUnconfirmed()).toEqual([])
  })

  it('preserves comparison results while a displayed answer waits for ASR confirmation', () => {
    const tracker = setup()
    tracker.complete(turn(), record())
    tracker.addComparison('turn-a', { providerId: 'openai', providerName: 'OpenAI', model: 'test-model',
      answer: '对比建议', citations: [], latencyMs: 100 })
    tracker.observe({ speaker: 'interviewer', text: question, final: true, utteranceId: 'asr-a' }, 9_000)
    expect(tracker.revise(turn(true), question, false)?.comparisons).toHaveLength(1)
  })
})
