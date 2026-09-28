import { describe, expect, it } from 'vitest'
import { beginRuntimeLatencyTrace, latencyStageRows, percentile95, sanitizeLatencySeed, validateRuntimeLatencyTrace } from '../src/shared/runtimeTelemetry'
import type { GenerateAnswerRequest } from '../src/shared/types'

const request = (latencyContext?: GenerateAnswerRequest['latencyContext']): GenerateAnswerRequest => ({
  requestId: 'runtime-request', providerId: 'deepseek', stage: 'final', interactionMode: 'question',
  question: '请介绍一次项目推进经历', role: '产品经理', answerLength: 'standard', groundingLevel: 6,
  transcriptContext: '', evidence: [], customInstructions: '', language: 'zh', framework: 'star',
  promptScheme: { schemeId: 'scheme', versionId: 'version' }, latencyContext
})

describe('runtime latency telemetry', () => {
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

  it('sanitizes invalid renderer timestamps and calculates an exact nearest-rank P95', () => {
    expect(sanitizeLatencySeed({
      origin: 'prompt-test', audioStartedAt: Number.NaN, contextReadyAt: -1,
      contextPreparationIssue: `  ${'x'.repeat(400)}  `
    })).toEqual({ origin: 'prompt-test', contextPreparationIssue: 'x'.repeat(280) })
    expect(percentile95([100, 250, 400, 700, 900, 980, 990, 1_100, 1_200, 1_300, 1_400, 1_500, 1_600, 1_700, 1_800, 1_900, 2_000, 2_100, 2_200, 2_300])).toBe(2_200)
    expect(percentile95([])).toBeUndefined()
  })
})
