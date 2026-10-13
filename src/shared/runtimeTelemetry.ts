import type { GenerateAnswerRequest, RuntimeLatencySeed, RuntimeLatencyTrace } from './types'
import { redactCredentialText } from './sourceQuality'

export const RUNTIME_LATENCY_STAGE_LABELS = {
  audioStartedAt: '音频开始',
  asrPartialAt: 'ASR 首个可用文本',
  asrStableAt: 'ASR 稳定文本',
  questionFinalizedAt: '问题确认结束',
  contextReadyAt: '资料上下文就绪',
  promptAssembledAt: 'Prompt 组装完成',
  llmRequestAt: '模型请求发出',
  firstTokenAt: '首 Token',
  firstMeaningfulSentenceAt: '首个有效完整句（候选检测）',
  fullResponseAt: '完整回答'
} as const

export type RuntimeLatencyStageKey = keyof typeof RUNTIME_LATENCY_STAGE_LABELS

function validTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function sanitizeLatencySeed(seed: RuntimeLatencySeed | undefined): RuntimeLatencySeed {
  const safe: RuntimeLatencySeed = { origin: seed?.origin ?? 'live-answer' }
  if (seed?.asrMode) safe.asrMode = seed.asrMode
  for (const key of ['audioStartedAt', 'asrPartialAt', 'asrStableAt', 'questionFinalizedAt', 'contextReadyAt'] as const) {
    if (validTimestamp(seed?.[key])) safe[key] = seed[key]
  }
  if (seed?.contextPreparationIssue?.trim()) safe.contextPreparationIssue = redactCredentialText(seed.contextPreparationIssue.trim()).slice(0, 280)
  return safe
}

export function beginRuntimeLatencyTrace(
  request: GenerateAnswerRequest,
  model: string,
  promptAssembledAt: number,
  llmRequestAt: number
): RuntimeLatencyTrace {
  const seed = sanitizeLatencySeed(request.latencyContext)
  const finalizedAt = seed.questionFinalizedAt
  const contextReadyAt = seed.contextReadyAt
  return {
    ...seed,
    requestId: request.requestId,
    providerId: request.providerId,
    model,
    status: 'running',
    promptAssembledAt,
    llmRequestAt,
    contextPreparedBeforeQuestionFinalized: Boolean(contextReadyAt && finalizedAt && contextReadyAt <= finalizedAt)
  }
}

export function latencyStageRows(trace: RuntimeLatencyTrace): Array<{
  key: RuntimeLatencyStageKey
  label: string
  at?: number
  elapsedMs?: number
}> {
  const baseline = trace.audioStartedAt ?? trace.questionFinalizedAt ?? trace.promptAssembledAt
  return (Object.entries(RUNTIME_LATENCY_STAGE_LABELS) as Array<[RuntimeLatencyStageKey, string]>).map(([key, label]) => {
    const at = trace[key]
    return { key, label, ...(validTimestamp(at) ? { at, elapsedMs: Math.max(0, at - baseline) } : {}) }
  })
}

export function validateRuntimeLatencyTrace(trace: RuntimeLatencyTrace, requireAudio = false): string[] {
  const issues: string[] = []
  const required: RuntimeLatencyStageKey[] = requireAudio
    ? ['audioStartedAt', 'asrPartialAt', 'asrStableAt', 'questionFinalizedAt', 'contextReadyAt', 'promptAssembledAt', 'llmRequestAt', 'firstTokenAt', 'fullResponseAt']
    : ['questionFinalizedAt', 'contextReadyAt', 'promptAssembledAt', 'llmRequestAt', 'firstTokenAt', 'fullResponseAt']
  for (const key of required) if (!validTimestamp(trace[key])) issues.push(`${RUNTIME_LATENCY_STAGE_LABELS[key]}未记录`)
  const orderedPairs: Array<[RuntimeLatencyStageKey, RuntimeLatencyStageKey]> = [
    ['audioStartedAt', 'asrPartialAt'],
    ['asrPartialAt', 'asrStableAt'],
    ['asrPartialAt', 'questionFinalizedAt'],
    ['audioStartedAt', 'contextReadyAt'],
    ['questionFinalizedAt', 'promptAssembledAt'],
    ['contextReadyAt', 'promptAssembledAt'],
    ['promptAssembledAt', 'llmRequestAt'],
    ['llmRequestAt', 'firstTokenAt'],
    ['firstTokenAt', 'fullResponseAt']
  ]
  for (const [earlier, later] of orderedPairs) {
    if (validTimestamp(trace[earlier]) && validTimestamp(trace[later]) && trace[later]! < trace[earlier]!) {
      issues.push(`${RUNTIME_LATENCY_STAGE_LABELS[later]}早于${RUNTIME_LATENCY_STAGE_LABELS[earlier]}`)
    }
  }
  if (trace.contextReadyAt && trace.questionFinalizedAt && trace.contextReadyAt > trace.questionFinalizedAt && !trace.contextPreparationIssue) {
    issues.push('上下文未在问题确认前完成，且没有记录原因')
  }
  return issues
}

export function percentile95(values: number[]): number | undefined {
  const sorted = values.filter((value) => Number.isFinite(value) && value >= 0).sort((left, right) => left - right)
  if (!sorted.length) return undefined
  return sorted[Math.max(0, Math.ceil(sorted.length * .95) - 1)]
}
