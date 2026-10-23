import { describe, expect, it } from 'vitest'
import { beginRuntimeLatencyTrace, firstCharacterMetrics, recordBodyChunk, latencyStageRows, percentile95, sanitizeLatencySeed, validateRuntimeLatencyTrace } from '../src/shared/runtimeTelemetry'
import type { GenerateAnswerRequest } from '../src/shared/types'

const request = (latencyContext?: GenerateAnswerRequest['latencyContext']): GenerateAnswerRequest => ({
  requestId: 'runtime-request', providerId: 'deepseek', stage: 'final', interactionMode: 'question',
  question: '请介绍一次项目推进经历', role: '产品经理', answerLength: 'standard', groundingLevel: 6,
  transcriptContext: '', evidence: [], customInstructions: '', language: 'zh', framework: 'star',
  promptScheme: { schemeId: 'scheme', versionId: 'version' }, latencyContext
})

describe('runtime latency telemetry', () => {
  it('keeps capture estimates useful for diagnosis without passing the strict first-character gate', () => {
    const trace = beginRuntimeLatencyTrace(request({ origin: 'live-answer', audioEndedAt: 900, audioEndSource: 'capture-estimate' }), 'model', 1000, 1100)
    trace.firstBodyCharacterAt = 1300; trace.firstBodyVisibleAt = 1350
    expect(firstCharacterMetrics(trace).estimatedEndToVisibleMs).toBe(450)
    expect(firstCharacterMetrics(trace).endToVisibleMs).toBeUndefined()
    expect(firstCharacterMetrics(trace).issues.join('')).toContain('未校准设备采集缓冲')
  })
  it('separates parsed body, raw tokens and visible text without substituting missing audio-end evidence', () => {
    const trace = beginRuntimeLatencyTrace(request({ origin: 'live-answer', questionFinalizedAt: 1000 }), 'model', 1100, 1200)
    trace.firstTokenAt = 1210
    recordBodyChunk(trace, ' \n', 1220)
    expect(trace.firstBodyCharacterAt).toBeUndefined()
    recordBodyChunk(trace, '我会先核实需求', 1350)
    recordBodyChunk(trace, '，再确定方案。', 1550)
    expect(trace.firstBodyCharacterAt).toBe(1350)
    expect(trace.maxBodyChunkGapMs).toBe(200)
    expect(firstCharacterMetrics(trace).endToVisibleMs).toBeUndefined()
    expect(firstCharacterMetrics(trace).requestToBodyMs).toBe(150)
    trace.audioEndedAt = 900; trace.audioEndSource = 'fixture'; trace.firstBodyVisibleAt = 1380
    expect(firstCharacterMetrics(trace)).toEqual({ requestToBodyMs: 150, endToVisibleMs: 480, earlyOutput: false, issues: [] })
    trace.audioEndedAt = 1600
    expect(firstCharacterMetrics(trace).earlyOutput).toBe(true)
    expect(firstCharacterMetrics(trace).endToVisibleMs).toBeUndefined()
    trace.firstBodyVisibleAt = 1200
    expect(firstCharacterMetrics(trace).issues).toContain('呈现时间早于正文到达，记录无效。')
  })
  it('does not accept an audio end without an explicit measurement source', () => {
    expect(sanitizeLatencySeed({ origin: 'live-answer', audioEndedAt: 1000 })).toEqual({ origin: 'live-answer' })
    expect(sanitizeLatencySeed({ origin: 'live-answer', audioEndedAt: 1000, audioEndSource: 'fixture' })).toEqual({ origin: 'live-answer', audioEndedAt: 1000, audioEndSource: 'fixture' })
  })
  it('keeps the complete audio-to-answer timeline and accepts early context preparation', () => {
    const trace = beginRuntimeLatencyTrace(request({
      origin: 'live-answer', asrMode: 'local-funasr', audioStartedAt: 1_000, asrPartialAt: 1_180,
      contextReadyAt: 1_360, asrStableAt: 1_520, questionFinalizedAt: 1_800
    }), 'deepseek-chat', 1_810, 1_820)
    trace.firstTokenAt = 2_020
    trace.fullResponseAt = 2_600
    trace.status = 'completed'

    expect(trace.contextPreparedBeforeQuestionFinalized).toBe(true)
    expect(validateRuntimeLatencyTrace(trace, true)).toEqual([])
    expect(latencyStageRows(trace).find((item) => item.key === 'firstTokenAt')?.elapsedMs).toBe(1_020)
  })

  it('reports missing stages and a late context without inventing evidence', () => {
    const trace = beginRuntimeLatencyTrace(request({
      origin: 'live-answer', asrMode: 'cloud-realtime', audioStartedAt: 10, asrPartialAt: 20,
      asrStableAt: 30, questionFinalizedAt: 40, contextReadyAt: 50
    }), 'qwen', 60, 70)
    expect(validateRuntimeLatencyTrace(trace, true)).toEqual(expect.arrayContaining([
      '首 Token未记录', '完整回答未记录', '上下文未在问题确认前完成，且没有记录原因'
    ]))
  })

  it('accepts a genuine late ASR final without moving it before model output', () => {
    const trace = beginRuntimeLatencyTrace(request({
      origin: 'live-answer', asrMode: 'local-funasr', audioStartedAt: 1_000,
      asrPartialAt: 1_100, contextReadyAt: 1_200, questionFinalizedAt: 1_900
    }), 'deepseek-chat', 1_910, 1_920)
    trace.firstTokenAt = 2_000
    trace.fullResponseAt = 2_200
    trace.status = 'completed'

    expect(validateRuntimeLatencyTrace(trace, true)).toContain('ASR 稳定文本未记录')
    // Stable-text correction can finish after an answer based on a partial.
    // Its actual arrival time must remain visible, not be backdated to pass QA.
    trace.asrStableAt = 2_300
    expect(validateRuntimeLatencyTrace(trace, true)).toEqual([])
    expect(trace.asrStableAt).toBeGreaterThan(trace.fullResponseAt!)
    expect(latencyStageRows(trace).find((item) => item.key === 'asrStableAt')?.elapsedMs).toBe(1_300)
  })

  it('does not silently fill an already assembled trace from a later seed mutation', () => {
    const seed: NonNullable<GenerateAnswerRequest['latencyContext']> = {
      origin: 'live-answer', asrMode: 'local-funasr', audioStartedAt: 1_000,
      asrPartialAt: 1_100, contextReadyAt: 1_200, questionFinalizedAt: 1_900
    }
    const trace = beginRuntimeLatencyTrace(request(seed), 'deepseek-chat', 1_910, 1_920)
    seed.asrStableAt = 2_300
    trace.firstTokenAt = 2_000
    trace.fullResponseAt = 2_200
    trace.status = 'completed'

    expect(trace.asrStableAt).toBeUndefined()
    expect(validateRuntimeLatencyTrace(trace, true)).toContain('ASR 稳定文本未记录')
  })

  it('sanitizes invalid renderer timestamps and calculates an exact nearest-rank P95', () => {
    expect(sanitizeLatencySeed({
      origin: 'prompt-test', audioStartedAt: Number.NaN, contextReadyAt: -1,
      contextPreparationIssue: `  ${'x'.repeat(400)}  `
    })).toEqual({ origin: 'prompt-test', contextPreparationIssue: 'x'.repeat(280) })
    expect(percentile95([100, 250, 400, 700, 900, 980, 990, 1_100, 1_200, 1_300, 1_400, 1_500, 1_600, 1_700, 1_800, 1_900, 2_000, 2_100, 2_200, 2_300])).toBe(2_200)
    expect(percentile95([])).toBeUndefined()
  })
})
