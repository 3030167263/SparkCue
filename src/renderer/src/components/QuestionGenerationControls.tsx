import { Eye, Square, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { QuestionGenerationMetadata, QuestionGenerationTrace } from '../../../shared/questionGeneration'
import type { useQuestionGeneration } from '../hooks/useQuestionGeneration'
import { QuestionBankDialog } from './QuestionBankDialog'
import { AiTaskPanel } from './AiTaskPanel'

export function QuestionTraceButton({ trace }: { trace?: QuestionGenerationTrace }): JSX.Element {
  const [open, setOpen] = useState(false)
  return trace ? <><button className="secondary-button" onClick={() => setOpen(true)}><Eye size={14} />查看出题内容与来源</button>{open && <QuestionTraceDialog trace={trace} onClose={() => setOpen(false)} />}</> : <small>旧计划没有记录出题请求，不补写历史。</small>
}

export function QuestionGenerationSummary({ metadata }: { metadata?: QuestionGenerationMetadata }): JSX.Element {
  const trace = metadata?.trace
  return <section className="question-generation-summary" data-testid="question-generation-summary">
    <div><strong>{!trace ? '历史题目计划' : trace.status === 'cache' ? '已复用保存题目 · 本次未调用模型' : trace.status === 'local-explicit' || !trace.requests.length ? '本地 / 演示题目 · 未调用云端模型' : trace.sourceBankEntryIds?.length ? '旧题适配 · 不是全新题目' : '模型生成新题 · 已保存本地题库'}</strong><small>开始前请核对题目。题目来源通过核验不等于公司真实题库；新一场回答和评价独立保存。</small></div>
    <QuestionTraceButton trace={trace} />
  </section>
}

export function QuestionGenerationControls({ generation }: { generation: ReturnType<typeof useQuestionGeneration> }): JSX.Element {
  const [open, setOpen] = useState(false)
  const [bankOpen, setBankOpen] = useState(false)
  const bankButton = useRef<HTMLButtonElement>(null)
  const previewButton = useRef<HTMLButtonElement>(null)
  useEffect(() => { setOpen(false); setBankOpen(false) }, [generation.scope])
  const preview = async (): Promise<void> => {
    const scope = generation.scope
    await generation.preview()
    if (generation.isCurrent(scope)) setOpen(true)
  }
  return <section className="question-generation-controls" data-testid="question-generation-controls" aria-busy={generation.busy}>
    <AiTaskPanel purpose="questions" />
    <header><div><h3>题目生成方式</h3><p>使用本场 JD、已确认经历和考察方向。先预览，再开始；不生成或代填你的实际回答。</p></div><button ref={previewButton} className="secondary-button" disabled={generation.busy} onClick={() => void preview()}><Eye size={14} />查看将用于出题的内容</button></header>
    <div className="question-generation-options">
      <label>出题来源<select aria-label="出题来源" value={generation.method} onChange={(event) => generation.setMethod(event.target.value as typeof generation.method)} aria-describedby="question-method-help"><option value="model">当前模型{generation.provider?.kind === 'mock' ? '（演示，不调用云端）' : `（${generation.provider?.name ?? '未配置'}）`}</option><option value="local-explicit">本地题目（不调用模型）</option></select><small id="question-method-help">模型失败不会自动替换为本地题目；如需离线使用，请明确选择本地题目。</small></label>
      <div className="question-generation-action" role="group" aria-label="出题行为"><button className={`secondary-button ${!generation.forceRegenerate ? 'selected' : ''}`} onClick={() => generation.setForceRegenerate(false)}>使用已有题目</button><button className={`secondary-button ${generation.forceRegenerate ? 'selected' : ''}`} onClick={() => generation.setForceRegenerate(true)}>{generation.method === 'local-explicit' || generation.provider?.kind === 'mock' ? '重新安排本地/演示题目' : 'AI 重新出题'}</button><small>选择行为后点击底部执行。使用已有题目绝不新调用；重新出题绕过缓存，最多一次额外修正。{generation.bankSelections?.length ? '当前选择了旧题种子，结果属于旧题适配，不冒称全新题。' : ''}</small></div>
    </div>
    <div className="question-bank-entry"><button ref={bankButton} className="secondary-button" disabled={generation.busy} onClick={() => void (async () => { const scope = generation.scope; await generation.preview(); if (generation.isCurrent(scope)) setBankOpen(true) })()}>从共享题库选题 / 管理</button><small>已选 {generation.bankSelections?.length ?? 0} 道旧题。按本场资料重新适配；改变方向或题目数量会清除选题，避免错配。</small>{Boolean(generation.bankSelections?.length) && <button className="text-button" disabled={generation.busy} onClick={() => generation.setBankSelections([])}>清除选题</button>}</div>
    {(generation.message || generation.error) && <div className="question-generation-status" role="status" aria-live="polite"><div><strong>{generation.message}</strong>{generation.progress && <small>流程阶段 {generation.progress.completed}/{generation.progress.total} · 不代表模型完成百分比</small>}{generation.error && <p role="alert">{generation.error}</p>}</div>{generation.busy && <button className="secondary-button" onClick={generation.cancel}><Square size={14} />取消出题</button>}</div>}
    {open && generation.trace && <QuestionTraceDialog trace={generation.trace} returnFocus={previewButton.current ?? undefined} onClose={() => setOpen(false)} />}
    {bankOpen && generation.trace?.slots && <QuestionBankDialog returnFocus={bankButton.current ?? undefined} picker={{ slots: generation.trace.slots, choices: generation.bankSelections ?? [], onApply: generation.setBankSelections }} onClose={() => setBankOpen(false)} />}
  </section>
}

function QuestionTraceDialog({ trace, onClose, returnFocus }: { trace: QuestionGenerationTrace; onClose(): void; returnFocus?: HTMLElement }): JSX.Element {
  const close = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLElement>(null)
  const [raw, setRaw] = useState(false)
  const [selected, setSelected] = useState(0)
  const actual = trace.requests.length > 0
  const request = actual ? trace.requests[Math.min(selected, trace.requests.length - 1)] : trace.preview
  useEffect(() => {
    const previous = returnFocus ?? document.activeElement as HTMLElement | null
    close.current?.focus()
    return () => { if (previous?.isConnected) previous.focus() }
  }, [])
  return createPortal(<div className="document-preview-layer prompt-trace-dialog-layer" role="dialog" aria-modal="true" aria-label="出题请求详情" onKeyDown={(event) => {
    if (event.key === 'Escape') { event.preventDefault(); onClose() }
    if (event.key === 'Tab') {
      const elements = Array.from(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled),select,input,[tabindex="0"]') ?? [])
      const first = elements[0], last = elements.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
  }}><section ref={box} className="prompt-trace-dialog question-trace-dialog">
    <header><div><span className="eyebrow">出题内容透明查看</span><h2>{actual ? '本次实际发送的出题请求' : '出题内容预览 · 本次没有模型调用'}</h2></div><button ref={close} className="icon-button" aria-label="关闭出题请求详情" onClick={onClose}><X size={18} /></button></header>
    <div className="prompt-trace-viewer">
      <div className="question-trace-context"><strong>规则版本：{trace.promptVersion}</strong><p>{trace.status === 'cache' ? '本次复用了保存题目，以下仅是当前配置的上下文预览，不是新的实际请求。' : trace.status === 'local-explicit' || (trace.status === 'generated' && !actual) ? '本地或演示模式没有发送云端请求；以下用于说明本场可用资料与出题约束。生成的题目已保存到本地。' : !actual ? '这只是预览，不会发送给模型，也不产生题库条目。点击生成后会按当时的配置重新组装。' : '以下记录属于当时这次调用，包括格式修正（如有）；不是后来重新拼接的内容。'} API Key 和认证头不在这里保存。</p></div>
      <div className="prompt-trace-tabs"><button className={!raw ? 'active' : ''} onClick={() => setRaw(false)}>规则与本场资料</button><button className={raw ? 'active' : ''} onClick={() => setRaw(true)}>脱敏原始请求</button>{actual && trace.requests.length > 1 && <label>查看请求<select value={selected} onChange={(event) => setSelected(Number(event.target.value))}>{trace.requests.map((item, index) => <option key={index} value={index}>{item.purpose === 'format-repair' ? '一次格式修正' : item.purpose === 'diversity-repair' ? '一次排重核验与改写' : '首次出题'}</option>)}</select></label>}</div>
      {raw ? <div className="prompt-trace-raw"><pre>{JSON.stringify(request.providerRequest, null, 2)}</pre></div> : <div className="prompt-trace-modules">{request.messages.map((item, index) => <article key={index} className="included"><header><div><strong>{item.role === 'system' ? '出题规则' : '本场资料与题目安排'}</strong><span>{item.role === 'system' ? '控制问题形式、事实边界和返回格式，不是 AI 回答松紧度。' : '提供当前岗位、选中方向、已确认事实及每道题的观察目标。'}</span></div><i>{actual ? '已发送' : '仅预览'}</i></header><pre tabIndex={0}>{item.content}</pre></article>)}</div>}
    </div>
  </section></div>, document.body)
}
