import { Clock3, Code2, Eye, Layers3, X } from 'lucide-react'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { PromptExecutionTrace } from '../../../shared/types'
import { firstCharacterMetrics, latencyStageRows, validateRuntimeLatencyTrace } from '../../../shared/runtimeTelemetry'
import { useModalFocus } from '../services/useModalFocus'

export function PromptTraceViewer({ trace }: { trace: PromptExecutionTrace }): JSX.Element {
  const [view, setView] = useState<'modules' | 'timing' | 'raw'>('modules')
  const timing = trace.runtimeLatency
  const firstCharacter = timing ? firstCharacterMetrics(timing) : undefined
  const timingIssues = timing ? validateRuntimeLatencyTrace(timing, Boolean(timing.asrMode && timing.origin === 'live-answer')) : []
  return (
    <div className="prompt-trace-viewer">
      <div className="prompt-trace-summary">
        <div><span>方案</span><strong>{trace.schemeName} · V{trace.version}{trace.versionSource === 'draft' ? ' 草稿预览' : ''}</strong></div>
        <div><span>本次行为</span><strong>{trace.groundingLevel}/10 · {trace.interactionMode === 'chat' ? '聊天' : '提问'} · {trace.stage === 'outline' ? '骨架' : '完整回答'}</strong></div>
        <div><span>模型</span><strong>{trace.providerRequest.providerId} · {trace.providerRequest.model}</strong></div>
        <div><span>生成参数</span><strong>温度 {trace.model.temperature} · 配置上限 {trace.model.maxOutputTokens} Token</strong></div>
        <div><span>组装时间</span><strong>{new Date(trace.assembledAt).toLocaleString()}</strong></div>
        {trace.tokenUsage && <div><span>模型实际用量（供应商返回）</span><strong>输入 {trace.tokenUsage.inputTokens ?? '未报告'} · 输出 {trace.tokenUsage.outputTokens ?? '未报告'} · 缓存输入 {trace.tokenUsage.cachedInputTokens ?? '未报告'} Token</strong></div>}
        {trace.finishReason && <div><span>响应结束原因</span><strong>{trace.finishReason === 'length' ? '达到输出上限，回答或核实清单可能不完整' : trace.finishReason}{trace.responseModel ? ` · ${trace.responseModel}` : ''}</strong></div>}
      </div>
      {(trace.contextBudget || trace.conversationMemory) && <section className="prompt-context-notice" aria-label="上下文整理说明">
        {trace.contextBudget && <div><strong>输入保守估计 {trace.contextBudget.estimatedInput} / {trace.contextBudget.inputSoftLimit} · {trace.contextBudget.automaticallyCompacted ? '已自动整理旧对话' : '未触发整理'}</strong><p>{trace.contextBudget.note}</p></div>}
        {trace.conversationMemory && <div><strong>真实对话记忆</strong><p>近期 {trace.conversationMemory.recent.length} 条 · 较早回忆 {trace.conversationMemory.recalled.length} 条 · 本次未发送 {trace.conversationMemory.omittedTurns} 条。仅实际最终转写；AI 建议不算作你说过的话。节选有原文位置，完整转写仍保存在复盘。</p></div>}
      </section>}
      <div className="prompt-trace-tabs" role="tablist" aria-label="AI 请求查看方式">
        <button className={view === 'modules' ? 'active' : ''} onClick={() => setView('modules')}><Layers3 size={14} />结构化模块</button>
        <button className={view === 'timing' ? 'active' : ''} onClick={() => setView('timing')}><Clock3 size={14} />阶段时延</button>
        <button className={view === 'raw' ? 'active' : ''} onClick={() => setView('raw')}><Code2 size={14} />脱敏原始请求</button>
      </div>
      {view === 'modules' ? (
        <div className="prompt-trace-modules">
          {trace.modules.map((module) => (
            <article key={module.id} className={module.included ? 'included' : 'excluded'}>
              <header>
                <div><strong>{module.label}</strong><span>{module.description}</span></div>
                <i>{module.included ? '已发送' : '未发送'}</i>
              </header>
              <small>{module.inclusionReason} · 来源：{module.origin === 'runtime' ? '本次运行时' : module.origin === 'user-custom' ? '用户自定义' : '系统默认'}</small>
              {module.content ? <pre>{module.content}</pre> : <p>当前模块没有发送内容。</p>}
            </article>
          ))}
        </div>
      ) : view === 'timing' ? (
        <div className="runtime-latency-view" data-testid="runtime-latency-view">
          {!timing ? <div className="runtime-latency-empty"><Clock3 size={18} /><div><strong>本次没有运行时阶段记录</strong><span>旧记录或仅预览的请求不会伪造音频、ASR 和模型时延。</span></div></div> : <>
            <div className={`runtime-latency-status ${timing.status}`}>
              <div><strong>{timing.status === 'completed' ? '完整回答已返回' : timing.status === 'failed' ? '请求失败' : timing.status === 'cancelled' ? '请求已取消' : '请求进行中'}</strong><span>{timing.asrMode ? `语音方式：${timing.asrMode}` : '手动输入或 Prompt 测试'} · {timing.providerId} / {timing.model}</span></div>
              <i>{timing.contextPreparedBeforeQuestionFinalized ? '资料已提前准备' : '资料未提前完成'}</i>
            </div>
            <div className="runtime-latency-grid">
              <article><span>请求到解析后正文首字</span><strong>{firstCharacter?.requestToBodyMs === undefined ? '未记录' : `${firstCharacter.requestToBodyMs} ms`}</strong><small>不等于用户可见首字，也不证明内容切题</small></article>
              <article><span>语音结束到正文呈现</span><strong>{firstCharacter?.earlyOutput ? '提前输出，单独统计' : firstCharacter?.endToVisibleMs === undefined ? '证据不足，不判定达标' : `${firstCharacter.endToVisibleMs} ms`}</strong><small>1秒为目标；还需检查正文有效性</small></article>
              <article><span>正文流最大块间隔</span><strong>{timing.maxBodyChunkGapMs === undefined ? '样本不足' : `${timing.maxBodyChunkGapMs} ms`}</strong><small>不等于实际阅读等待时间</small></article>
              {firstCharacter?.estimatedEndToVisibleMs !== undefined && <article><span>采样帧结束到呈现（估计）</span><strong>{Math.round(firstCharacter.estimatedEndToVisibleMs)} ms</strong><small>含 VAD/采集缓冲误差，仅供诊断</small></article>}
              {latencyStageRows(timing).map((stage) => <article key={stage.key} className={stage.at ? 'recorded' : 'missing'}><span>{stage.label}</span><strong>{stage.elapsedMs === undefined ? '未记录' : `+${stage.elapsedMs} ms`}</strong><small>{stage.at ? new Date(stage.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, fractionalSecondDigits: 3 }) : '该链路没有提供这一阶段'}</small></article>)}
            </div>
            {firstCharacter && firstCharacter.issues.length > 0 && <p className="runtime-latency-note">首字验收：{firstCharacter.issues.join(' ')}</p>}
            {timing.contextPreparationIssue && <p className="runtime-latency-note">上下文说明：{timing.contextPreparationIssue}</p>}
            {timingIssues.length > 0 && <div className="runtime-latency-warnings"><strong>记录完整性提示</strong>{timingIssues.map((issue) => <span key={issue}>{issue}</span>)}</div>}
          </>}
        </div>
      ) : (
        <div className="prompt-trace-raw">
          <div><Eye size={14} /><span>以下 JSON 与实际供应商请求体使用同一构建结果；API Key、认证头和敏感查询参数不会保存。</span></div>
          <pre>{JSON.stringify(trace.providerRequest, null, 2)}</pre>
        </div>
      )}
    </div>
  )
}

export function PromptTraceDialog({
  trace,
  title,
  onClose
}: {
  trace: PromptExecutionTrace
  title: string
  onClose(): void
}): JSX.Element {
  const modal = useModalFocus(onClose)
  return createPortal(
    <div className="document-preview-layer prompt-trace-dialog-layer" role="dialog" aria-modal="true" aria-label={title}>
      <section className="prompt-trace-dialog" ref={modal}>
        <header><div><span className="eyebrow">AI 实际收到什么</span><h2>{title}</h2></div><button className="icon-button" aria-label="关闭 AI 请求详情" onClick={onClose}><X size={18} /></button></header>
        <PromptTraceViewer trace={trace} />
      </section>
    </div>,
    document.body
  )
}
