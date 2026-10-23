import type { AnswerRecord, GenerateAnswerRequest, RuntimeLatencySeed, RuntimeLatencyTrace } from './types'
import { redactCredentialText } from './sourceQuality'

export const RUNTIME_LATENCY_STAGE_LABELS = {
  audioStartedAt: '音频开始',
  audioEndedAt: '语音结束观测（非 ASR 返回）',
  asrPartialAt: 'ASR 首个可用文本',
  asrStableAt: 'ASR 稳定文本',
  questionFinalizedAt: '问题确认结束',
  contextReadyAt: '资料上下文就绪',
  promptAssembledAt: 'Prompt 组装完成',
  llmRequestAt: '模型请求发出',
  firstTokenAt: '首 Token',
  firstBodyCharacterAt: '解析后正文首字（未验证切题性）',
  firstBodyVisibleAt: '正文首次呈现（渲染端观测）',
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
  if (validTimestamp(seed?.audioEndedAt) && ['capture', 'fixture', 'capture-estimate'].includes(seed?.audioEndSource ?? '')) {
    safe.audioEndedAt = seed!.audioEndedAt
    safe.audioEndSource = seed!.audioEndSource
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

/** Called after the speech decoder, never on raw provider SSE/JSON chunks. */
export function recordBodyChunk(trace: RuntimeLatencyTrace, text: string, at: number): void {
  if (!text || !validTimestamp(at)) return
  if (!trace.firstBodyCharacterAt && /[\p{L}\p{N}]/u.test(text)) trace.firstBodyCharacterAt = at
  if (!trace.firstBodyCharacterAt) return
  if (trace.lastBodyChunkAt) trace.maxBodyChunkGapMs = Math.max(trace.maxBodyChunkGapMs ?? 0, Math.max(0, at - trace.lastBodyChunkAt))
  trace.lastBodyChunkAt = at
  trace.bodyChunkCount = (trace.bodyChunkCount ?? 0) + 1
}

export function firstCharacterMetrics(trace: RuntimeLatencyTrace): {
  requestToBodyMs?: number; endToVisibleMs?: number; estimatedEndToVisibleMs?: number; earlyOutput: boolean; issues: string[]
} {
  const issues: string[] = []
  if (!validTimestamp(trace.audioEndedAt) || !trace.audioEndSource) issues.push('缺少实际语音结束时间，不能用问题确认或 ASR 返回时间替代端到端起点。')
  if (trace.audioEndSource === 'capture-estimate') issues.push('语音结束来自浏览器采样帧与 VAD 的估计，未校准设备采集缓冲；仅供诊断，不作为严格1秒验收证据。')
  if (!validTimestamp(trace.firstBodyVisibleAt)) issues.push('缺少可见正文呈现记录，不能用首 Token 或 IPC 到达代替。')
  if (!validTimestamp(trace.firstBodyCharacterAt)) issues.push('缺少解析后正文首字。')
  if (trace.firstBodyVisibleAt && trace.firstBodyCharacterAt && trace.firstBodyVisibleAt < trace.firstBodyCharacterAt) issues.push('呈现时间早于正文到达，记录无效。')
  const earlyOutput = Boolean(trace.audioEndedAt && trace.firstBodyVisibleAt && trace.firstBodyVisibleAt < trace.audioEndedAt)
  return {
    ...(trace.firstBodyCharacterAt && trace.firstBodyCharacterAt >= trace.llmRequestAt ? { requestToBodyMs: trace.firstBodyCharacterAt - trace.llmRequestAt } : {}),
    ...(!issues.length && !earlyOutput ? { endToVisibleMs: trace.firstBodyVisibleAt! - trace.audioEndedAt! } : {}),
    ...(trace.audioEndSource === 'capture-estimate' && trace.firstBodyVisibleAt && trace.audioEndedAt && !earlyOutput ? { estimatedEndToVisibleMs: trace.firstBodyVisibleAt - trace.audioEndedAt } : {}),
    earlyOutput, issues
  }
}

export interface AnswerPresentation { at: number; surface: 'main' | 'panel' }
export function applyAnswerPresentation(answer: AnswerRecord, requestId: string, presentation: AnswerPresentation): AnswerRecord {
  const timing = answer.runtimeLatency ?? answer.promptTrace?.runtimeLatency
  if (!timing || timing.requestId !== requestId || timing.firstBodyVisibleAt || !timing.firstBodyCharacterAt || !Number.isFinite(presentation.at) || presentation.at < timing.firstBodyCharacterAt) return answer
  const runtimeLatency = { ...timing, firstBodyVisibleAt: presentation.at, presentationSurface: presentation.surface }
  return { ...answer, runtimeLatency, ...(answer.promptTrace ? { promptTrace: { ...answer.promptTrace, runtimeLatency } } : {}) }
}
