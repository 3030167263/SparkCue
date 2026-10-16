import { useEffect, useState } from 'react'
import { AI_TASK_PHASE_LABELS, type AiTaskRecord } from '../../../shared/aiTasks'
import { MODEL_PURPOSE_LABELS, type ModelPurpose } from '../../../shared/modelCatalog'
import { PurposeModelPicker } from './ModelPicker'

export function AiTaskPanel({ purpose, selectModel = true }: { purpose: ModelPurpose; selectModel?: boolean }): JSX.Element {
  const [rows, setRows] = useState<AiTaskRecord[]>([])
  const [now, setNow] = useState(Date.now())
  const [error, setError] = useState('')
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
  const latest = rows.find((row) => row.purpose === purpose)
  return <section className="ai-operation-controls" aria-label={`${MODEL_PURPOSE_LABELS[purpose]}与任务反馈`}>
    {selectModel && <PurposeModelPicker purpose={purpose} />}
    {error && <p role="alert">{error}</p>}
    {latest && <div className={`ai-task-status ${latest.phase}`} role="status">
      <strong>{AI_TASK_PHASE_LABELS[latest.phase]} · {latest.providerId} / {latest.model}</strong>
      <span>{Math.max(0, (latest.finishedAt ?? now) - latest.startedAt) / 1000 >= 0 ? `${(Math.max(0, (latest.finishedAt ?? now) - latest.startedAt) / 1000).toFixed(1)} 秒` : ''} · 实际传输 {latest.actualCalls} 次{latest.cacheHit ? ' · 复用缓存' : ''}</span>
      {!latest.finishedAt && <progress aria-label="任务进行中，完成比例未知" />}
      {latest.totalChunks !== undefined && <small>实际分块覆盖 {latest.completedChunks ?? 0}/{latest.totalChunks}</small>}
      <p>{latest.message}</p><small>结果去向：{latest.destination}</small>
      <details><summary>查看脱敏调用记录</summary><pre>{JSON.stringify(latest, null, 2)}</pre></details>
    </div>}
  </section>
}
