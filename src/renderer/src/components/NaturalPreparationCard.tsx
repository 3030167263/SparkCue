import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { NaturalPreparationInput, NaturalPreparationStatus } from '../../../shared/naturalPreparation'
import { AiTaskPanel } from './AiTaskPanel'

export function NaturalPreparationCard({ input, onStatus, compact = false }: { input: NaturalPreparationInput; onStatus(status: NaturalPreparationStatus): void; compact?: boolean }): JSX.Element {
  const [status, setStatus] = useState<NaturalPreparationStatus>({ requestId: input.requestId, phase: 'idle', message: '准备状态检查中…' })
  const [detailOpen, setDetailOpen] = useState(false)
  const callback = useRef(onStatus)
  callback.current = onStatus
  const busy = ['checking', 'generating', 'validating'].includes(status.phase)
  useEffect(() => {
    if (!detailOpen) return
    const previousFocus = document.activeElement as HTMLElement | null
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') setDetailOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); previousFocus?.focus() }
  }, [detailOpen])
  useEffect(() => {
    let mounted = true
    let previous = ''
    const show = (value: NaturalPreparationStatus): void => {
      const signature = JSON.stringify([value.requestId, value.phase, value.message, value.plan?.id, value.cacheHit])
      if (mounted && signature !== previous) { previous = signature; setStatus(value); callback.current(value) }
    }
    const run = async (): Promise<void> => {
      try {
        const existing = await window.interviewApi.naturalPreparation.status(input.requestId)
        show(existing)
        if (existing.phase !== 'cancelled') show(await window.interviewApi.naturalPreparation.start(input))
      } catch (error) { show({ requestId: input.requestId, phase: 'failed', message: error instanceof Error ? error.message : '准备失败；不影响实时回答。' }) }
    }
    void run()
    const timer = window.setInterval(() => { void window.interviewApi.naturalPreparation.status(input.requestId).then(show).catch(() => undefined) }, 800)
    // Navigation only disconnects this view; the main-process task continues.
    return () => { mounted = false; window.clearInterval(timer) }
  }, [input.requestId])
  const restart = (): void => { void window.interviewApi.naturalPreparation.start(input).then((value) => { setStatus(value); callback.current(value) }).catch((error) => setStatus({ requestId: input.requestId, phase: 'failed', message: String(error) })) }
  const details = <div className="speech-support-items">
    <p>{status.message}</p><p>准备不阻塞开始面试；完成后仅用于下一次生成，不替换当前口述稿。资料更改后旧结果不生效。</p>
    {status.plan?.facts.map((fact, index) => <p key={index}><b>原文 · {fact.documentId}</b><br />{fact.quote}</p>)}
    {status.plan?.directions.map((direction, index) => <p key={index}><b>通用方向（非个人事实）</b><br />{direction}</p>)}
    {status.plan && <pre>{JSON.stringify(status.plan.providerRequest, null, 2)}</pre>}
  </div>
  return <><section className={`speech-support-card natural-preparation-card ${compact ? 'compact' : ''}`} aria-label="强模型后台准备">
    {!compact && <AiTaskPanel purpose="preparation" />}
    <div className="speech-support-header"><strong>强模型后台准备 · {status.phase === 'ready' ? status.cacheHit ? '已复用' : '已就绪' : busy ? '处理中' : status.phase === 'failed' ? '未采用' : status.phase === 'cancelled' ? '已取消' : '等待'}</strong>
      {busy ? <button className="text-button" onClick={() => void window.interviewApi.naturalPreparation.cancel(input.requestId)}>取消准备</button> : ['failed', 'cancelled'].includes(status.phase) ? <button className="text-button" onClick={restart}>重新准备</button> : null}</div>
    <p role="status" title={status.message}>{status.message}</p>
    {compact ? <button className="text-button" onClick={() => setDetailOpen(true)}>查看准备</button> : <><small>准备不阻塞开始面试；完成后仅用于下一次生成，不替换当前口述稿。资料更改后旧结果不生效。</small>
      {status.plan && <details><summary>查看准备内容与模型实际请求</summary>{details}</details>}</>}
  </section>
    {detailOpen && createPortal(<div className="document-preview-layer" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) setDetailOpen(false) }}><aside className="profile-revision-dialog natural-preparation-dialog" role="dialog" aria-modal="true" aria-label="后台准备详情">
      <header><div><span className="eyebrow">后台准备与请求透明化</span><h2>本场准备详情</h2></div><button className="text-button" autoFocus onClick={() => setDetailOpen(false)}>关闭准备详情</button></header>{details}
    </aside></div>, document.body)}
  </>
}
