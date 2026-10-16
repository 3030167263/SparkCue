import type { ModelPurpose } from './modelCatalog'
export type AiTaskPhase = 'preparing' | 'sent' | 'receiving' | 'validating' | 'complete' | 'failed' | 'cancelled'
export const AI_TASK_PHASE_LABELS: Record<AiTaskPhase, string> = {
  preparing: '准备资料', sent: '已提交网络传输', receiving: '已收到响应，接收内容', validating: '核验结果', complete: '完成', failed: '失败', cancelled: '已取消'
}
export interface AiTaskRecord {
  id: string
  purpose: ModelPurpose
  scopeId?: string
  result?: unknown
  providerId?: string
  model?: string
  phase: AiTaskPhase
  startedAt: number
  updatedAt: number
  finishedAt?: number
  sentAt?: number
  respondedAt?: number
  cacheHit: boolean
  actualCalls: number
  completedChunks?: number
  totalChunks?: number
  destination: string
  message: string
  requests: Array<{ at: number; respondedAt?: number; status?: number; endpoint: string; body: unknown }>
}
