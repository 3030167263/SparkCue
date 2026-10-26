import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { NaturalPreparationInput, NaturalPreparationStatus } from '../../../shared/naturalPreparation'
import { AiTaskPanel } from './AiTaskPanel'
import { useAppStore } from '../store/appStore'
import { purposeModel } from '../../../shared/modelCatalog'
import { DEFAULT_ROLE_PREPARATION_INSTRUCTIONS, ROLE_BRIEF_SECTIONS } from '../../../shared/rolePreparation'
import { PreparationFailureGuide } from './PreparationFailureGuide'
import { useDismissOnRouteLeave } from '../services/navigationHistory'
import { preparationFailureGuide, preparationIssueGuide } from '../../../shared/preparationFailure'

// Main process polling must not reopen the same failure dialog every 800ms.
const notifiedFailures = new Set<string>()

export function NaturalPreparationCard({ input, onStatus, compact = false }: { input: NaturalPreparationInput; onStatus(status: NaturalPreparationStatus): void; compact?: boolean }): JSX.Element {
  const [status, setStatus] = useState<NaturalPreparationStatus>({ requestId: input.requestId, phase: 'idle', message: '准备状态检查中…' })
  const [detailOpen, setDetailOpen] = useState(false)
  const [failureOpen, setFailureOpen] = useState(false)
  useDismissOnRouteLeave('live', () => { setDetailOpen(false); setFailureOpen(false) })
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
    if (status.phase !== 'failed') { setFailureOpen(false); return }
    if (notifiedFailures.has(status.requestId)) return
    notifiedFailures.add(status.requestId)
    if (notifiedFailures.size > 100) notifiedFailures.delete(notifiedFailures.values().next().value!)
    setDetailOpen(false); setFailureOpen(true)
  }, [status.phase, status.requestId])
  useEffect(() => {
    if (previousInput.current !== input.requestId) void window.interviewApi.naturalPreparation.cancel(previousRequest.current).catch(() => undefined)
    previousInput.current = input.requestId
    previousRequest.current = requestId
  }, [input.requestId, requestId])
  useEffect(() => {
    if (!detailOpen && !failureOpen) return
    const previousFocus = document.activeElement as HTMLElement | null
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') { setDetailOpen(false); setFailureOpen(false) } }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); previousFocus?.focus() }
  }, [detailOpen, failureOpen])
  useEffect(() => {
    let mounted = true
    let previous = ''
    const show = (value: NaturalPreparationStatus): void => {
      const signature = JSON.stringify([value.requestId, value.phase, value.message, value.plan?.id, value.cacheHit, value.failure])
      if (mounted && currentId.current === requestId && signature !== previous) { previous = signature; setStatus(value); callback.current({ ...value, requestId: input.requestId }) }
    }
    const run = async (): Promise<void> => {
      try {
        const existing = await window.interviewApi.naturalPreparation.status(requestId)
        if (!mounted || currentId.current !== requestId) return
        if (existing.phase === 'idle') {
          // Recover only this exact input signature. Do not silently submit
          // another paid request when returning to a previously failed task.
          const latest = (await window.interviewApi.aiTasks.list()).find((row) => row.purpose === 'preparation' && (row.id === requestId || (requestId === input.requestId && row.id.startsWith(`${input.requestId.slice(0, 100)}-retry-`))))
          const archived = latest?.phase === 'failed' ? latest : undefined
          if (!mounted || currentId.current !== requestId) return
          if (archived) {
            const saved = archived.result as NaturalPreparationStatus | undefined
            const legacyCode = /上限|截断/u.test(archived.message) ? 'output-limit' : /逐字|原文|引用/u.test(archived.message) ? 'invalid-source' : 'request-failed'
            show(saved?.phase === 'failed' && saved.requestId === archived.id && typeof saved.message === 'string' ? { ...saved, restored: true } : { requestId: archived.id, phase: 'failed', restored: true, message: archived.message, failure: { code: legacyCode, action: '请先查看指引，再手动重试。', legacy: true } })
            return
          }
          show({ requestId, phase: 'checking', message: '正在检查准备条件；尚未发送模型请求。' })
          await useAppStore.getState().persist(true)
          if (!mounted || currentId.current !== requestId) return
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
    setFailureOpen(false); setDetailOpen(false)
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
    {status.phase === 'failed' && <PreparationFailureGuide status={status} onRetry={restart} />}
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
    <div className="preparation-purpose" aria-label="准备功能用途">
      <p><strong>有什么用：</strong>先把本场资料整理成回答要点，供面试回答模型参考。</p>
      {!compact && <><ul><li><b>读什么：</b>已绑定的简历、JD 和已应用的补充材料。长资料的实际读取范围可在结果中查看。</li><li><b>得到什么：</b>可引用的经历原文、答题方向；开启岗位画像后，还会整理岗位能力、经历匹配、可能追问和资料缺口。</li><li><b>怎么用：</b>准备成功后，后续回答会参考这些要点。例如，把你的访谈经历与 JD 的用户调研要求联系起来，帮助回答“为什么适合这个岗位”。</li></ul><p>这不是提前生成整场答案，也不代表记住了全部资料。公司文化没有来源时会列为待确认。</p></>}
      <p>未完成或失败也能开始面试。准备成功后用于后续回答，不改动正在显示的答案。</p>
    </div>
    {!compact && <>
      <label className="toggle-row role-research-toggle"><div><strong>分析公司与岗位画像</strong><span>只使用本场已绑定材料；网页资料请在“补充材料”中导入并应用，不会偷偷联网或套用其他公司的画像。</span></div><input aria-label="分析公司与岗位画像" type="checkbox" checked={research.enabled} onChange={(event) => void configureResearch(event.target.checked, research.instructions)} /></label>
      <details><summary>查看或修改岗位准备规则</summary><label className="field"><span>这段规则控制如何从资料整理公司与岗位画像</span><textarea aria-label="岗位准备规则" value={instructions} maxLength={16000} rows={9} onChange={(event) => setInstructions(event.target.value)} /><small>修改会影响后续准备，不改写简历、JD 和已生成的答案。保留结构格式与原文引用要求；规则会完整出现在实际请求中。</small></label><div className="button-row"><button className="secondary-button" onClick={() => void configureResearch(research.enabled)}>保存规则并重新准备</button><button className="text-button" onClick={() => setInstructions(DEFAULT_ROLE_PREPARATION_INSTRUCTIONS)}>填入默认规则</button></div></details>
      {configurationFeedback && <p role="status">{configurationFeedback}</p>}</>}
    <small>当前准备模型：{providers.find((item) => item.id === model.providerId)?.name ?? model.providerId} · {model.modelId}</small>
    <p role="status" title={status.message}>{status.message}</p>
    {status.phase === 'ready' && status.plan && <p role="status">本次已整理：{status.plan.facts.length} 条经历原文、{status.plan.directions.length} 条答题方向{status.plan.roleBrief ? `、${status.plan.roleBrief.competencies.length} 条岗位能力、${status.plan.roleBrief.probes.length} 条可能追问` : ''}。{compact ? '点击“查看准备”查看内容。' : '展开下方“查看准备内容与模型实际请求”查看内容和引用来源。'}</p>}
    {status.phase === 'failed' && <div className="preparation-failure-summary"><span>本次原因：{status.failure?.issue ? preparationIssueGuide(status.failure.issue).title : preparationFailureGuide(status.failure?.code ?? 'request-failed').title}</span><button className="text-button" onClick={() => setFailureOpen(true)}>查看本次失败</button></div>}
    {busy && <progress aria-label="后台准备进行中，完成比例未知" />}
    {!compact && <AiTaskPanel purpose="preparation" compact requestId={status.requestId} />}
    {compact ? <button className="text-button" onClick={() => setDetailOpen(true)}>查看准备</button> : <><small>准备不阻塞开始面试；完成后仅用于下一次生成，不替换当前口述稿。资料更改后旧结果不生效。</small>
      {status.plan && <details><summary>查看准备内容与模型实际请求</summary>{details}</details>}</>}
  </section>
    {failureOpen && createPortal(<div className="document-preview-layer" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) setFailureOpen(false) }}><aside className="profile-revision-dialog natural-preparation-dialog" role="dialog" aria-modal="true" aria-label="本次准备失败" onKeyDown={(event) => {
      if (event.key !== 'Tab') return
      const nodes = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex="0"]')]
      if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes.at(-1)?.focus() }
      else if (!event.shiftKey && document.activeElement === nodes.at(-1)) { event.preventDefault(); nodes[0]?.focus() }
    }}><header><h2>本次准备失败</h2><button autoFocus className="text-button" onClick={() => setFailureOpen(false)}>关闭失败提示</button></header><PreparationFailureGuide status={status} onRetry={restart} /></aside></div>, document.body)}
    {detailOpen && createPortal(<div className="document-preview-layer" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) setDetailOpen(false) }}><aside className="profile-revision-dialog natural-preparation-dialog" role="dialog" aria-modal="true" aria-label="后台准备详情">
      <header><div><span className="eyebrow">后台准备与请求透明化</span><h2>本场准备详情</h2></div><button className="text-button" autoFocus onClick={() => setDetailOpen(false)}>关闭准备详情</button></header>{details}
    </aside></div>, document.body)}
  </>
}
