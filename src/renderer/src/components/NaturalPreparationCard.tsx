import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { NaturalPreparationInput, NaturalPreparationStatus } from '../../../shared/naturalPreparation'
import { AiTaskPanel } from './AiTaskPanel'
import { useAppStore } from '../store/appStore'
import { purposeModel } from '../../../shared/modelCatalog'

export function NaturalPreparationCard({ input, onStatus, compact = false }: { input: NaturalPreparationInput; onStatus(status: NaturalPreparationStatus): void; compact?: boolean }): JSX.Element {
  const [status, setStatus] = useState<NaturalPreparationStatus>({ requestId: input.requestId, phase: 'idle', message: '准备状态检查中…' })
  const [detailOpen, setDetailOpen] = useState(false)
  const settings = useAppStore((state) => state.settings), providers = useAppStore((state) => state.providers)
  const model = purposeModel({ settings, providers }, 'preparation')
  const callback = useRef(onStatus)
  callback.current = onStatus
  const busy = ['checking', 'generating', 'validating'].includes(status.phase)
  const currentId = useRef(input.requestId); currentId.current = input.requestId
  const previousInput = useRef(input.requestId)
  useEffect(() => {
    if (previousInput.current !== input.requestId) void window.interviewApi.naturalPreparation.cancel(previousInput.current).catch(() => undefined)
    previousInput.current = input.requestId
  }, [input.requestId])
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
  const restart = (): void => {
    setStatus({ requestId: input.requestId, phase: 'checking', message: '重新准备已提交，正在检查当前资料；尚未发送模型请求。' })
    void window.interviewApi.naturalPreparation.start({ ...input, force: true }).then((value) => {
      if (currentId.current === value.requestId) { setStatus(value); callback.current(value) }
    }).catch((error) => { if (currentId.current === input.requestId) setStatus({ requestId: input.requestId, phase: 'failed', message: String(error) }) })
  }
  const details = <div className="speech-support-items">
    <p>{status.message}</p><p>准备不阻塞开始面试；完成后仅用于下一次生成，不替换当前口述稿。资料更改后旧结果不生效。</p>
    {status.plan?.facts.map((fact, index) => <p key={index}><b>原文 · {fact.documentId}</b><br />{fact.quote}</p>)}
    {status.plan?.directions.map((direction, index) => <p key={index}><b>通用方向（非个人事实）</b><br />{direction}</p>)}
    {status.plan && <pre>{JSON.stringify(status.plan.providerRequest, null, 2)}</pre>}
  </div>
  return <><section className={`speech-support-card natural-preparation-card ${compact ? 'compact' : ''}`} aria-label="强模型后台准备">
    <div className="speech-support-header"><strong>资料整理与答题方向 · {status.phase === 'ready' ? status.cacheHit ? '已复用缓存' : '已就绪' : busy ? '处理中' : status.phase === 'failed' ? '未采用' : status.phase === 'cancelled' ? '已取消' : '等待'}</strong>
      {busy ? <button className="text-button" onClick={() => void window.interviewApi.naturalPreparation.cancel(input.requestId)}>取消准备</button> : <button className="text-button" onClick={restart}>重新准备</button>}</div>
    {!compact && <p className="model-purpose-description">有效简历和 JD 绑定后自动整理已确认事实与答题方向，供后续实时回答参考。不是语音模型，不直接生成当前答案。准备未完成也可开始面试。</p>}
    <small>当前准备模型：{providers.find((item) => item.id === model.providerId)?.name ?? model.providerId} · {model.modelId}</small>
    <p role="status" title={status.message}>{status.message}</p>
    {busy && <progress aria-label="后台准备进行中，完成比例未知" />}
    {!compact && <AiTaskPanel purpose="preparation" compact requestId={input.requestId} />}
    {compact ? <button className="text-button" onClick={() => setDetailOpen(true)}>查看准备</button> : <><small>准备不阻塞开始面试；完成后仅用于下一次生成，不替换当前口述稿。资料更改后旧结果不生效。</small>
      {status.plan && <details><summary>查看准备内容与模型实际请求</summary>{details}</details>}</>}
  </section>
    {detailOpen && createPortal(<div className="document-preview-layer" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) setDetailOpen(false) }}><aside className="profile-revision-dialog natural-preparation-dialog" role="dialog" aria-modal="true" aria-label="后台准备详情">
      <header><div><span className="eyebrow">后台准备与请求透明化</span><h2>本场准备详情</h2></div><button className="text-button" autoFocus onClick={() => setDetailOpen(false)}>关闭准备详情</button></header>{details}
    </aside></div>, document.body)}
  </>
}
