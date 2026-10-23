import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AI_TASK_PHASE_LABELS, type AiTaskRecord } from '../../../shared/aiTasks'
import { MODEL_PURPOSE_LABELS, purposeModel, type ModelPurpose } from '../../../shared/modelCatalog'
import { PurposeModelPicker } from './ModelPicker'
import { useAppStore } from '../store/appStore'

export function AiTaskPanel({ purpose, selectModel = true, compact = false, requestId, scopeId }: { purpose: ModelPurpose; selectModel?: boolean; compact?: boolean; requestId?: string; scopeId?: string }): JSX.Element {
  const [rows, setRows] = useState<AiTaskRecord[]>([])
  const [now, setNow] = useState(Date.now())
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const closeButton = useRef<HTMLButtonElement>(null)
  const settings = useAppStore((state) => state.settings), providers = useAppStore((state) => state.providers)
  const model = purposeModel({ settings, providers }, purpose)
  useEffect(() => {
    if (!open) return
    const previous = document.activeElement as HTMLElement | null
    closeButton.current?.focus()
    const key = (event: KeyboardEvent): void => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('keydown', key); previous?.focus() }
  }, [open])
  useEffect(() => {
    let active = true
    const merge = (next: AiTaskRecord): void => setRows((current) => [next, ...current.filter((row) => row.id !== next.id)].sort((a, b) => b.startedAt - a.startedAt).slice(0, 100))
    const remove = window.interviewApi.aiTasks.onUpdate((row) => { if (active) merge(row) })
    void window.interviewApi.aiTasks.list().then((result) => { if (active) setRows((current) => {
      const merged = new Map(result.map((row) => [row.id, row]))
      current.forEach((row) => merged.set(row.id, row))
      return [...merged.values()].sort((a, b) => b.startedAt - a.startedAt)
    }) }, () => { if (active) setError('调用记录读取失败，请重试；没有清除业务结果。') })
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => { active = false; remove(); window.clearInterval(timer) }
  }, [])
  const latest = rows.find((row) => row.purpose === purpose && (!requestId || row.id === requestId) && (!scopeId || row.scopeId === scopeId))
  const body = <section className="ai-operation-controls" aria-label={`${MODEL_PURPOSE_LABELS[purpose]}与任务反馈`}>
    {selectModel && <PurposeModelPicker purpose={purpose} />}
    {error && <p role="alert">{error}</p>}
    {latest && <div className={`ai-task-status ${latest.phase}`} role="status">
      <small>{requestId ? '本次任务' : '本功能最近一次任务'}{latest.scopeId ? ` · 所属：${latest.scopeId}` : '（跨页面保留）'}</small><strong>{AI_TASK_PHASE_LABELS[latest.phase]} · {latest.providerId} / {latest.model}</strong>
      <span>{Math.max(0, (latest.finishedAt ?? now) - latest.startedAt) / 1000 >= 0 ? `${(Math.max(0, (latest.finishedAt ?? now) - latest.startedAt) / 1000).toFixed(1)} 秒` : ''} · 实际传输 {latest.actualCalls} 次{latest.cacheHit ? ' · 复用缓存' : ''}</span>
      {!latest.finishedAt && <progress aria-label="任务进行中，完成比例未知" />}
      {latest.totalChunks !== undefined && <small>实际分块覆盖 {latest.completedChunks ?? 0}/{latest.totalChunks}</small>}
      <p>{latest.message}</p><small>结果去向：{latest.destination}</small>
      <details><summary>查看脱敏调用记录</summary><pre>{JSON.stringify(latest, null, 2)}</pre></details>
    </div>}
  </section>
  if (!compact) return body
  return <><button className="secondary-button ai-task-compact-trigger" title={`${MODEL_PURPOSE_LABELS[purpose]}：${model.providerId} / ${model.modelId}。点击选择模型或查看调用记录。`} onClick={() => setOpen(true)}><strong>{MODEL_PURPOSE_LABELS[purpose]}</strong><span>{model.modelId}</span>{latest && <small>{AI_TASK_PHASE_LABELS[latest.phase]} · {((Math.max(0, (latest.finishedAt ?? now) - latest.startedAt)) / 1000).toFixed(1)}秒</small>}</button>{open && createPortal(<div className="document-preview-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false) }}><aside className="profile-revision-dialog" role="dialog" aria-modal="true" aria-label={`${MODEL_PURPOSE_LABELS[purpose]}与调用记录`} onKeyDown={(event) => {
    if (event.key !== 'Tab') return
    const nodes = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),summary,[tabindex="0"]')]
    const first = nodes[0], last = nodes.at(-1)
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }}><header><h2>{MODEL_PURPOSE_LABELS[purpose]}</h2><button ref={closeButton} className="text-button" onClick={() => setOpen(false)}>关闭</button></header><p>模型变更用于下一次请求，不打断当前任务。调用记录跨页面保留。</p>{body}</aside></div>, document.body)}</>
}
