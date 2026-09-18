import { Code2, Eye, Layers3, X } from 'lucide-react'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { PromptExecutionTrace } from '../../../shared/types'

export function PromptTraceViewer({ trace }: { trace: PromptExecutionTrace }): JSX.Element {
  const [view, setView] = useState<'modules' | 'raw'>('modules')
  return (
    <div className="prompt-trace-viewer">
      <div className="prompt-trace-summary">
        <div><span>方案</span><strong>{trace.schemeName} · V{trace.version}{trace.versionSource === 'draft' ? ' 草稿预览' : ''}</strong></div>
        <div><span>本次行为</span><strong>{trace.groundingLevel}/10 · {trace.interactionMode === 'chat' ? '聊天' : '提问'} · {trace.stage === 'outline' ? '骨架' : '完整回答'}</strong></div>
        <div><span>模型</span><strong>{trace.providerRequest.providerId} · {trace.providerRequest.model}</strong></div>
        <div><span>生成参数</span><strong>温度 {trace.model.temperature} · 配置上限 {trace.model.maxOutputTokens} Token</strong></div>
        <div><span>组装时间</span><strong>{new Date(trace.assembledAt).toLocaleString()}</strong></div>
      </div>
      <div className="prompt-trace-tabs" role="tablist" aria-label="AI 请求查看方式">
        <button className={view === 'modules' ? 'active' : ''} onClick={() => setView('modules')}><Layers3 size={14} />结构化模块</button>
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
  return createPortal(
    <div className="document-preview-layer prompt-trace-dialog-layer" role="dialog" aria-modal="true" aria-label={title}>
      <section className="prompt-trace-dialog">
        <header><div><span className="eyebrow">AI 实际收到什么</span><h2>{title}</h2></div><button className="icon-button" aria-label="关闭 AI 请求详情" onClick={onClose}><X size={18} /></button></header>
        <PromptTraceViewer trace={trace} />
      </section>
    </div>,
    document.body
  )
}
