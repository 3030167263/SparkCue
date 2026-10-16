import type { AppApi } from '../../../shared/types'
import type { QuestionGenerationInput, QuestionGenerationProgress, QuestionGenerationResult, QuestionGenerationTrace } from '../../../shared/questionGeneration'

export interface QuestionGenerationUiState {
  busy: boolean
  message: string
  trace?: QuestionGenerationTrace
  progress?: QuestionGenerationProgress
  error?: string
}

/** Shared lifecycle for both entries. Cancellation before persistence completes
 * must prevent starting IPC; late results never become a visible plan. */
export class QuestionGenerationTask {
  private active?: { input: QuestionGenerationInput; scope: string; started: boolean; unsubscribe?: () => void }
  constructor(private readonly deps: {
    api: AppApi['questions']; persist(): Promise<void>; scope(): string
    changed(state: QuestionGenerationUiState): void
  }) {}

  cancel(notify = true): void {
    const active = this.active
    this.active = undefined
    active?.unsubscribe?.()
    if (active?.started) void this.deps.api.cancel(active.input.requestId).catch(() => undefined)
    if (notify && active) this.deps.changed({ busy: false, message: '已取消本次出题；已有题目和练习不变。' })
  }

  async run(input: QuestionGenerationInput, previewOnly = false): Promise<QuestionGenerationResult | undefined> {
    if (this.active) return undefined
    const token = { input, scope: this.deps.scope(), started: false, unsubscribe: undefined as (() => void) | undefined }
    this.active = token
    const current = (): boolean => this.active === token && this.deps.scope() === token.scope
    this.deps.changed({ busy: true, message: '正在保存本场配置，尚未调用模型…' })
    try {
      await this.deps.persist()
      if (!current()) return undefined
      token.started = true
      token.unsubscribe = this.deps.api.onProgress((progress) => {
        if (current() && progress.requestId === input.requestId && progress.projectId === input.projectId) this.deps.changed({ busy: true, message: progress.message, progress })
      })
      this.deps.changed({ busy: true, message: previewOnly ? '正在组装出题内容，不调用模型…' : '正在生成题目；可取消，修改设置会取消本次请求…' })
      if (previewOnly) {
        const trace = await this.deps.api.preview(input)
        if (current()) this.deps.changed({ busy: false, message: '已准备预览，尚未发送给模型。', trace })
        return undefined
      }
      const result = await this.deps.api.generate(input)
      if (!current()) return undefined
      this.deps.changed({ busy: false, message: result.fromCache ? '已复用相同配置的题目，本次未调用模型。' : result.metadata.trace.status === 'local-explicit' || result.metadata.trace.requests?.length === 0 ? '已生成本地 / 演示题目，本次未调用云端模型。' : result.metadata.trace.sourceBankEntryIds?.length ? '旧题已按本场适配（非全新题），并收入本地题库。' : '新题已通过题干、模板与历史任务排重，并收入本地题库。', trace: result.metadata.trace })
      return result
    } catch (error) {
      if (current()) {
        const message = (error instanceof Error ? error.message : '出题失败。').replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, '')
        this.deps.changed({ busy: false, message: '出题未完成；原有计划保留，不会自动切换为本地题目。', error: message })
      }
      return undefined
    } finally {
      token.unsubscribe?.()
      if (this.active === token) {
        this.active = undefined
        // A synchronous scope change can precede React's cleanup effect.
        if (this.deps.scope() !== token.scope) this.deps.changed({ busy: false, message: '本场设置已变化，未采用旧结果，请重新生成。' })
      }
    }
  }
}
