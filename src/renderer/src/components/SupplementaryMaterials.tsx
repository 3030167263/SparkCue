import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { fingerprintContent } from '../../../shared/documentIdentity'
import { purposeModel } from '../../../shared/modelCatalog'
import type { KnowledgeDocument } from '../../../shared/types'
import type { MaterialPreparationInput, MaterialPreparationStatus } from '../../../shared/materialPreparation'
import { useAppStore } from '../store/appStore'
import { AiTaskPanel } from './AiTaskPanel'
const KIND_LABELS = { 'question-prediction': '预测问题', industry: '行业知识', 'third-party-example': '他人案例', 'unverified-personal': '待核实个人信息', other: '其他参考' }
const PHASES = { idle: '尚未分析', preparing: '准备中', ready: '已准备', failed: '分析失败', cancelled: '已取消', stale: '准备已过期' }

export function SupplementaryMaterials({ documents, appliedIds, jobDescriptionId, role, onApply, onStatus, compact = false }: {
  documents: KnowledgeDocument[]; appliedIds: string[]; jobDescriptionId: string; role: string; onApply(ids: string[]): void; onStatus(status: MaterialPreparationStatus): void; compact?: boolean
}): JSX.Element {
  const settings = useAppStore((state) => state.settings), providers = useAppStore((state) => state.providers)
  const model = purposeModel({ settings, providers }, 'materials'), provider = providers.find((item) => item.id === model.providerId)
  const available = documents.filter((item) => !['resume', 'job-description'].includes(item.type))
  const [selected, setSelected] = useState(appliedIds), [query, setQuery] = useState(''), [preview, setPreview] = useState<KnowledgeDocument>()
  const [status, setStatus] = useState<MaterialPreparationStatus>(), [saving, setSaving] = useState(false), [feedback, setFeedback] = useState('')
  const [operation, setOperation] = useState<{ key: string; input: MaterialPreparationInput }>()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [publicUrl, setPublicUrl] = useState(''), [importingPublic, setImportingPublic] = useState(false), [publicFeedback, setPublicFeedback] = useState('')
  const publicImportRef = useRef(false)
  const importPublic = async (): Promise<void> => {
    if (publicImportRef.current) return
    publicImportRef.current = true; setImportingPublic(true); setPublicFeedback('正在读取指定公开页面；不调用模型，也不发送简历或密钥。')
    let added = false
    try {
      const doc = await window.interviewApi.materials.importPublicSource(publicUrl)
      useAppStore.getState().addDocuments([doc]); added = true
      await useAppStore.getState().persist(true)
      setSelected((old) => [...old, doc.id]); setPreview(doc)
      const source = doc.metadata!.publicSource!
      setPublicFeedback(`已导入并勾选 ${source.importedCharacters}/${source.originalCharacters} 字符${source.importedCharacters < source.originalCharacters ? '（仅前段，未声称全文）' : ''}。请核对公司、日期与正文，再点击“应用材料并准备”；尚未发送给 AI。`)
    } catch (error) { setPublicFeedback(`${added ? '已加入当前资料库，但保存失败，请先保存资料；不要重复导入' : '网页未导入'}：${error instanceof Error ? error.message : String(error)}`) }
    finally { publicImportRef.current = false; setImportingPublic(false) }
  }
  const callback = useRef(onStatus); callback.current = onStatus
  const savingRef = useRef(false), results = useRef<HTMLDivElement>(null)
  const keyFor = (ids: string[]): string => `materials-${fingerprintContent(JSON.stringify([ids.slice().sort(), jobDescriptionId, documents.filter((item) => ids.includes(item.id) || item.id === jobDescriptionId).map((item) => [item.id, item.content]), role, model, provider?.endpoint, provider?.temperature, provider?.maxOutputTokens]))}`
  const signature = keyFor(appliedIds)
  const keyRef = useRef(keyFor); keyRef.current = keyFor
  const applySequence = useRef(0)
  const operationRef = useRef(operation); operationRef.current = operation
  const input = useMemo<MaterialPreparationInput>(() => operation?.key === signature ? operation.input : ({ requestId: signature, documentIds: appliedIds, jobDescriptionId, role }), [signature, operation])
  const currentId = useRef(input.requestId); currentId.current = input.requestId
  useEffect(() => setSelected(appliedIds), [appliedIds.join('|')])
  useEffect(() => {
    const old = operationRef.current
    if (old && old.key !== signature) {
      void window.interviewApi.materials.cancel(old.input.requestId).catch(() => undefined)
      setOperation(undefined); setFeedback('材料、岗位或模型已改变；旧分析不再采用，请应用当前选择。')
    }
  }, [signature])
  useEffect(() => {
    let active = true
    if (!input.documentIds.length || !input.jobDescriptionId) { setStatus(undefined); return }
    const show = (next: MaterialPreparationStatus): void => {
      if (!active || currentId.current !== next.requestId || savingRef.current) return
      setStatus((old) => old?.phase === 'preparing' && next.phase === 'idle' ? old : next)
      if (next.phase !== 'idle') callback.current(next)
    }
    setStatus({ requestId: input.requestId, phase: 'idle', completedChunks: 0, totalChunks: 0, message: '检查当前材料准备状态，旧结果不会误用到新资料。' })
    const poll = (): void => { void window.interviewApi.materials.status(input).then(show).catch((error) => show({ requestId: input.requestId, phase: 'failed', completedChunks: 0, totalChunks: 0, message: `${String(error)}；准备不阻止开始面试。` })) }
    poll(); const timer = window.setInterval(poll, 900)
    return () => { active = false; window.clearInterval(timer) }
  }, [input])
  const apply = async (force = false): Promise<void> => {
    if (savingRef.current) return
    if (!selected.length && !appliedIds.length) { setFeedback('尚未选择补充材料；可先勾选材料，也可以不使用补充材料直接开始面试。'); return }
    const ids = [...selected], key = keyFor(ids)
    const sequence = ++applySequence.current
    let applied = false
    const next: MaterialPreparationInput = { requestId: `${key}-${crypto.randomUUID().slice(0, 8)}`, documentIds: ids, jobDescriptionId, role, force }
    savingRef.current = true; setSaving(true); setFeedback('正在保存并应用材料选择，尚未发送分析请求…')
    try {
      await useAppStore.getState().persist(true)
      if (keyRef.current(ids) !== key) { setFeedback('岗位、材料或模型在保存期间改变；本次未应用旧配置，请重新应用。'); return }
      if (operationRef.current) void window.interviewApi.materials.cancel(operationRef.current.input.requestId).catch(() => undefined)
      onApply(ids); applied = true; setDetailsOpen(false)
      if (!ids.length) { setOperation(undefined); setStatus(undefined); setFeedback('已移除全部补充材料；本次未调用 AI。'); return }
      const op = { key, input: next }; operationRef.current = op; setOperation(op); currentId.current = next.requestId
      setStatus({ requestId: next.requestId, phase: 'preparing', completedChunks: 0, totalChunks: 0, message: '材料已应用，正在检查缓存或分析；原文可检索，可先开始面试。' })
      setFeedback(`已应用 ${ids.length} 份材料；${force ? '正在重新分析，不复用旧结果。' : '正在检查缓存或分析。'}`)
      savingRef.current = false; setSaving(false)
      const result = await window.interviewApi.materials.start(next)
      if (currentId.current === result.requestId) {
        setStatus(result); callback.current(result)
        setFeedback(result.phase === 'ready' ? `已应用 ${ids.length} 份材料；${result.cacheHit ? '复用有效准备结果，本次未新调用 AI。' : '准备完成，下一次回答可采用。'}` : `已应用 ${ids.length} 份材料；${result.message}`)
      }
    } catch (error) {
      if (sequence !== applySequence.current || (applied && currentId.current !== next.requestId)) return
      setFeedback(`${operationRef.current?.input.requestId === next.requestId ? '材料已应用，但分析未完成' : '应用失败，保留之前选择'}：${String(error)}。可重试，面试不受阻止。`)
      if (currentId.current === next.requestId) setStatus({ requestId: next.requestId, phase: 'failed', completedChunks: 0, totalChunks: 0, message: `分析失败：${String(error)}；材料原文仍可检索。` })
    } finally { if (sequence === applySequence.current) { savingRef.current = false; setSaving(false) } }
  }
  const changed = JSON.stringify(selected.slice().sort()) !== JSON.stringify(appliedIds.slice().sort()), busy = saving || status?.phase === 'preparing'
  if (compact) return <div className="materials-live-status" role="status"><strong>补充材料 {appliedIds.length} 份 · {status ? PHASES[status.phase] : '原文检索可用'}</strong><span>{status?.message ?? '准备不阻塞本场回答。'} {status?.completedChunks ?? 0}/{status?.totalChunks ?? 0} 块</span></div>
  return <section className="supplementary-materials" aria-label="补充材料">
    <h3>补充材料 <small>选填 · 非简历和 JD</small></h3><p>勾选材料后点击应用，分析岗位关联、可能考察方向和待核实信息；材料不会自动成为本人经历。</p>
    <div className="preparation-action-bar">
      <div className="prompt-flat-actions"><button className="primary-button" disabled={busy || (!jobDescriptionId && selected.length > 0)} onClick={() => void apply()}>{saving ? '正在应用…' : status?.phase === 'preparing' ? '正在准备…' : !selected.length && appliedIds.length ? '移除全部补充材料' : '应用材料并准备'}</button>{status?.phase === 'preparing' && <button className="secondary-button" onClick={() => void window.interviewApi.materials.cancel(input.requestId)}>取消本次准备</button>}{!busy && selected.length > 0 && !changed && status && ['ready', 'failed', 'cancelled', 'stale'].includes(status.phase) && <button className="secondary-button" onClick={() => void apply(true)}>重新分析材料</button>}{status?.plan && <button className="secondary-button" onClick={() => { setDetailsOpen(true); requestAnimationFrame(() => results.current?.scrollIntoView({ block: 'start', behavior: 'instant' })) }}>查看准备结果</button>}</div>
      <div className="preparation-feedback" role="status" aria-live="polite" aria-atomic="true"><strong>{feedback || (changed ? '选择已更改，尚未应用。' : appliedIds.length ? `当前已应用 ${appliedIds.length} 份材料。` : '尚未添加补充材料；不添加也可开始面试。')}</strong>{status && <><span>{PHASES[status.phase]} · {status.message}</span>{status.phase === 'preparing' && (status.totalChunks ? <progress aria-label="材料准备覆盖进度" max={status.totalChunks} value={status.completedChunks} /> : <progress aria-label="检查材料准备中，完成比例未知" />)}<small>已核验 {status.completedChunks}/{status.totalChunks} 块 · 未完成、失败或取消均可开始面试。</small></>}</div>
      {!jobDescriptionId && <p>先在“简历与 JD”选择本场 JD，再分析材料。</p>}
      <AiTaskPanel purpose="materials" compact requestId={input.requestId} />
    </div>
    <details className="public-company-source"><summary>添加公司官网、招聘页等公开资料</summary><p>优先使用目标公司官网或官方招聘页；软件不会仅凭域名认定内容权威。仅在点击后读取该链接，不携带简历、Cookie 或模型 Key；导入后请核对，应用时才用于本场准备。</p><label className="field"><span>公开页面 HTTPS 链接</span><input aria-label="公司公开资料网址" placeholder="https://公司官网/about" value={publicUrl} onChange={(event) => setPublicUrl(event.target.value)} /><small>不支持带查询参数、登录限制或纯脚本页面；这些页面可在资料库中导入有权使用的原文。无需重复填写已有材料。</small></label><button className="secondary-button" disabled={importingPublic} onClick={() => void importPublic()}>{importingPublic ? '读取公开网页…' : '读取网页并预览'}</button><p role="status">{publicFeedback}</p></details>
    <label className="field"><span>搜索补充材料</span><input aria-label="搜索补充材料" placeholder="搜索资料库中的材料名称或内容" value={query} onChange={(event) => setQuery(event.target.value)} /><small>只显示非简历、非 JD 的资料；勾选后仍须点击应用。</small></label>
    <div className="supplementary-material-list">{available.filter((item) => `${item.name} ${item.content}`.toLowerCase().includes(query.toLowerCase())).map((item) => <div className="supplementary-material-option" key={item.id}><label><input type="checkbox" disabled={saving} checked={selected.includes(item.id)} onChange={(event) => setSelected((old) => event.target.checked ? [...old, item.id] : old.filter((id) => id !== item.id))} /><span>{item.name} · {item.content.length} 字符</span></label><button className="text-button" onClick={() => setPreview(item)}>查看材料</button></div>)}{!available.length && <p>资料库暂无补充材料，请先导入项目、作品或其他资料。</p>}</div>
    <div ref={results}>{status?.plan && <details open={detailsOpen} onToggle={(event) => setDetailsOpen(event.currentTarget.open)}><summary>准备结果、需核实内容与实际请求</summary>{status.plan.analyses.map((item, index) => <article key={index}><strong>{documents.find((document) => document.id === item.documentId)?.name} · 字符 {item.start + 1}～{item.end} · {KIND_LABELS[item.kind]}</strong><p>{item.summary}</p><p>考察方向：{item.directions.join('；')}</p><p>需核实：{item.uncertainties.join('；')}</p><blockquote>{item.quote}</blockquote></article>)}<pre>{JSON.stringify(status.plan.requests, null, 2)}</pre></details>}</div>
    {preview && createPortal(<div className="document-preview-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreview(undefined) }}><aside className="profile-revision-dialog" role="dialog" aria-modal="true" aria-label="补充材料详情"><header><h2>{preview.name}</h2><button className="text-button" autoFocus onClick={() => setPreview(undefined)}>关闭</button></header>{preview.metadata?.publicSource && <p>来源：{preview.metadata.publicSource.url}<br />抓取时间：{new Date(preview.metadata.publicSource.retrievedAt).toLocaleString()} · 导入 {preview.metadata.publicSource.importedCharacters}/{preview.metadata.publicSource.originalCharacters} 字符。网页内容是来源主张，尚未独立核实；公司信息可能过时。</p>}<pre>{preview.content}</pre></aside></div>, document.body)}
  </section>
}
