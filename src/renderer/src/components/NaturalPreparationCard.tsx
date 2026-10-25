import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { NaturalPreparationInput, NaturalPreparationStatus } from '../../../shared/naturalPreparation'
import { AiTaskPanel } from './AiTaskPanel'
import { useAppStore } from '../store/appStore'
import { purposeModel } from '../../../shared/modelCatalog'
import { DEFAULT_ROLE_PREPARATION_INSTRUCTIONS, ROLE_BRIEF_SECTIONS } from '../../../shared/rolePreparation'
import { navigateRoute } from '../services/navigation'
import { useDismissOnRouteLeave } from '../services/navigationHistory'

export function NaturalPreparationCard({ input, onStatus, compact = false }: { input: NaturalPreparationInput; onStatus(status: NaturalPreparationStatus): void; compact?: boolean }): JSX.Element {
  const [status, setStatus] = useState<NaturalPreparationStatus>({ requestId: input.requestId, phase: 'idle', message: '准备状态检查中…' })
  const [detailOpen, setDetailOpen] = useState(false)
  useDismissOnRouteLeave('live', () => setDetailOpen(false))
  const [retry, setRetry] = useState<{ base: string; id: string } | null>(null)
  const requestId = retry?.base === input.requestId ? retry.id : input.requestId
  const settings = useAppStore((state) => state.settings), providers = useAppStore((state) => state.providers)
  const documents = useAppStore((state) => state.documents)
  const research = settings.rolePreparation ?? { enabled: true, instructions: DEFAULT_ROLE_PREPARATION_INSTRUCTIONS }
  const [instructions, setInstructions] = useState(research.instructions)
  const [configurationFeedback, setConfigurationFeedback] = useState('')
  useEffect(() => setInstructions(research.instructions), [research.instructions])
  const model = purposeModel({ settings, providers }, 'preparation')
  const callback = useRef(onStatus)
  callback.current = onStatus
  const busy = ['checking', 'generating', 'validating'].includes(status.phase)
  const currentId = useRef(requestId); currentId.current = requestId
  const previousInput = useRef(input.requestId)
  const previousRequest = useRef(requestId)
  useEffect(() => {
    if (previousInput.current !== input.requestId) void window.interviewApi.naturalPreparation.cancel(previousRequest.current).catch(() => undefined)
    previousInput.current = input.requestId
    previousRequest.current = requestId
  }, [input.requestId, requestId])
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
      if (mounted && currentId.current === requestId && signature !== previous) { previous = signature; setStatus(value); callback.current({ ...value, requestId: input.requestId }) }
    }
    const run = async (): Promise<void> => {
      try {
        const existing = await window.interviewApi.naturalPreparation.status(requestId)
        if (existing.phase === 'idle') {
          show({ requestId, phase: 'checking', message: '正在检查准备条件；尚未发送模型请求。' })
          await useAppStore.getState().persist(true)
          show(await window.interviewApi.naturalPreparation.start({ ...input, requestId, force: requestId !== input.requestId }))
        } else show(existing)
      } catch (error) { show({ requestId, phase: 'failed', message: error instanceof Error ? error.message : '准备失败；不影响实时回答。' }) }
    }
    void run()
    const timer = window.setInterval(() => { void window.interviewApi.naturalPreparation.status(requestId).then((value) => { if (value.phase !== 'idle') show(value) }).catch(() => undefined) }, 800)
    // Navigation only disconnects this view; the main-process task continues.
    return () => { mounted = false; window.clearInterval(timer) }
  }, [input.requestId, requestId])
  const restart = (): void => {
    if (busy) return
    const id = `${input.requestId.slice(0, 100)}-retry-${crypto.randomUUID()}`
    currentId.current = id
    const pending: NaturalPreparationStatus = { requestId: id, phase: 'checking', message: '重试已提交，正在检查当前资料；尚未发送模型请求。' }
    setStatus(pending); callback.current({ ...pending, requestId: input.requestId }); setRetry({ base: input.requestId, id })
  }
  const configureResearch = async (enabled: boolean, content = instructions): Promise<void> => {
    if (enabled && !content.trim()) { setConfigurationFeedback('规则不能为空；原有设置未改变，也可以关闭岗位画像分析。'); return }
    const previous = useAppStore.getState().settings.rolePreparation
    try {
      useAppStore.getState().setSettings({ rolePreparation: { enabled, instructions: content.trim() } })
      await useAppStore.getState().persist(true)
      setConfigurationFeedback('已保存；正在重新检查本场准备，当前答案不受影响。')
    } catch {
      useAppStore.getState().setSettings({ rolePreparation: previous })
      setConfigurationFeedback('保存失败，已保留原设置；编辑文字未清空，请重试。')
    }
  }
  const details = <div className="speech-support-items">
    <p>{status.message}</p><p>准备不阻塞开始面试；完成后仅用于下一次生成，不替换当前口述稿。资料更改后旧结果不生效。</p>
    {status.plan?.coverage && <div aria-label="本次资料覆盖"><strong>本次实际分析范围</strong>{status.plan.coverage.map((item) => <p key={item.documentId}>{item.name}：{item.sentCharacters}/{item.totalCharacters} 字符 · {item.sentCharacters < item.totalCharacters ? '仅前段，剩余未分析；可拆成较短补充材料后重新准备' : '本次全文已发送'}</p>)}</div>}
    {status.plan?.roleBrief && <div aria-label="公司与岗位准备结果"><p>以下是 AI 基于原文的分析，不是确定的招聘标准；“人才画像”不能覆盖面试官当下的明确要求。</p>{Object.entries(ROLE_BRIEF_SECTIONS).map(([key, label]) => <section key={key}><h3>{label}</h3>{status.plan!.roleBrief![key as keyof typeof ROLE_BRIEF_SECTIONS].length ? status.plan!.roleBrief![key as keyof typeof ROLE_BRIEF_SECTIONS].map((item, index) => <div key={index}><p><b>分析／待核实：</b>{item.text}</p>{item.sources.map((source, sourceIndex) => { const doc = documents.find((entry) => entry.id === source.documentId); return <blockquote key={sourceIndex}>{source.quote}<small>来源：{doc?.name ?? source.documentId}{doc?.metadata?.publicSource ? ` · ${doc.metadata.publicSource.url} · ${new Date(doc.metadata.publicSource.retrievedAt).toLocaleDateString()} 抓取，网页主张未独立核实` : ' · 本地资料'}</small></blockquote> })}</div>) : <p>没有足够依据，不作补写。</p>}</section>)}<h3>仍需确认</h3>{status.plan.roleBrief.unknowns.map((item, index) => <p key={index}>{item}</p>)}</div>}
    {status.plan?.facts.map((fact, index) => <p key={index}><b>原文 · {fact.documentId}</b><br />{fact.quote}</p>)}
    {status.plan?.directions.map((direction, index) => <p key={index}><b>通用方向（非个人事实）</b><br />{direction}</p>)}
    {status.plan && <details><summary>原始模型请求（已脱敏）</summary><pre>{JSON.stringify(status.plan.providerRequest, null, 2)}</pre></details>}
  </div>
  return <><section className={`speech-support-card natural-preparation-card ${compact ? 'compact' : ''}`} aria-label="强模型后台准备">
    <div className="speech-support-header"><strong>资料整理与答题方向 · {status.phase === 'ready' ? status.cacheHit ? '已复用缓存' : '已就绪' : busy ? '处理中' : status.phase === 'failed' ? '未采用' : status.phase === 'cancelled' ? '已取消' : '等待'}</strong>
      {busy ? <button className="secondary-button" onClick={() => void window.interviewApi.naturalPreparation.cancel(requestId).catch((error) => setStatus({ requestId, phase: 'failed', message: String(error) }))}>取消准备</button> : <button className="secondary-button" onClick={restart}>{status.phase === 'failed' || status.phase === 'cancelled' ? '重试准备' : '重新准备'}</button>}</div>
    {!compact && <><p className="model-purpose-description">根据本场简历、JD 和已应用补充材料，提前分析岗位能力、人才画像及可能深挖点，供后续回答参考。公司文化没有来源时会显示缺口，不自动编写。准备不是语音识别，未完成也可开始面试。</p>
      <label className="toggle-row role-research-toggle"><div><strong>分析公司与岗位画像</strong><span>只使用本场已绑定材料；网页资料请在“补充材料”中导入并应用，不会偷偷联网或套用其他公司的画像。</span></div><input aria-label="分析公司与岗位画像" type="checkbox" checked={research.enabled} onChange={(event) => void configureResearch(event.target.checked, research.instructions)} /></label>
      <details><summary>查看或修改岗位准备规则</summary><label className="field"><span>这段规则控制如何从资料整理公司与岗位画像</span><textarea aria-label="岗位准备规则" value={instructions} maxLength={16000} rows={9} onChange={(event) => setInstructions(event.target.value)} /><small>修改会影响后续准备，不改写简历、JD 和已生成的答案。保留结构格式与原文引用要求；规则会完整出现在实际请求中。</small></label><div className="button-row"><button className="secondary-button" onClick={() => void configureResearch(research.enabled)}>保存规则并重新准备</button><button className="text-button" onClick={() => setInstructions(DEFAULT_ROLE_PREPARATION_INSTRUCTIONS)}>填入默认规则</button></div></details>
      {configurationFeedback && <p role="status">{configurationFeedback}</p>}</>}
    <small>当前准备模型：{providers.find((item) => item.id === model.providerId)?.name ?? model.providerId} · {model.modelId}</small>
    <p role="status" title={status.message}>{status.message}</p>
    {status.failure && <div className="notice"><p>{status.failure.action} 失败不会清除简历、JD 或已有有效准备结果。</p>{status.failure.code === 'output-limit' && <button className="text-button" onClick={() => navigateRoute({ destination: 'settings', section: 'ai', fields: { promptSection: 'common' } })}>调整准备输出上限</button>}</div>}
    {busy && <progress aria-label="后台准备进行中，完成比例未知" />}
    {!compact && <AiTaskPanel purpose="preparation" compact requestId={requestId} />}
    {compact ? <button className="text-button" onClick={() => setDetailOpen(true)}>查看准备</button> : <><small>准备不阻塞开始面试；完成后仅用于下一次生成，不替换当前口述稿。资料更改后旧结果不生效。</small>
      {status.plan && <details><summary>查看准备内容与模型实际请求</summary>{details}</details>}</>}
  </section>
    {detailOpen && createPortal(<div className="document-preview-layer" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) setDetailOpen(false) }}><aside className="profile-revision-dialog natural-preparation-dialog" role="dialog" aria-modal="true" aria-label="后台准备详情">
      <header><div><span className="eyebrow">后台准备与请求透明化</span><h2>本场准备详情</h2></div><button className="text-button" autoFocus onClick={() => setDetailOpen(false)}>关闭准备详情</button></header>{details}
    </aside></div>, document.body)}
  </>
}
