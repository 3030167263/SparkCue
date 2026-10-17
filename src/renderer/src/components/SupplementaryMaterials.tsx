import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { fingerprintContent } from '../../../shared/documentIdentity'
import { purposeModel } from '../../../shared/modelCatalog'
import type { KnowledgeDocument } from '../../../shared/types'
import type { MaterialPreparationInput, MaterialPreparationStatus } from '../../../shared/materialPreparation'
import { useAppStore } from '../store/appStore'
import { AiTaskPanel } from './AiTaskPanel'
const KIND_LABELS = { 'question-prediction': '预测问题', industry: '行业知识', 'third-party-example': '他人案例', 'unverified-personal': '待核实个人信息', other: '其他参考' }

export function SupplementaryMaterials({ documents, appliedIds, jobDescriptionId, role, onApply, onStatus, compact = false }: {
  documents: KnowledgeDocument[]; appliedIds: string[]; jobDescriptionId: string; role: string; onApply(ids: string[]): void; onStatus(status: MaterialPreparationStatus): void; compact?: boolean
}): JSX.Element {
  const settings = useAppStore((state) => state.settings), providers = useAppStore((state) => state.providers)
  const model = purposeModel({ settings, providers }, 'materials')
  const available = documents.filter((item) => !['resume', 'job-description'].includes(item.type))
  const [selected, setSelected] = useState(appliedIds), [query, setQuery] = useState(''), [preview, setPreview] = useState<KnowledgeDocument>()
  const [status, setStatus] = useState<MaterialPreparationStatus>()
  const callback = useRef(onStatus); callback.current = onStatus
  const keyFor = (ids: string[]): string => `materials-${fingerprintContent(JSON.stringify([ids, documents.filter((item) => ids.includes(item.id) || item.id === jobDescriptionId).map((item) => [item.id, item.content]), role, model, providers.find((item) => item.id === model.providerId)?.endpoint]))}`
  const signature = keyFor(appliedIds)
  const input = useMemo<MaterialPreparationInput>(() => ({ requestId: signature, documentIds: appliedIds, jobDescriptionId, role }), [signature])
  const currentId = useRef(signature); currentId.current = signature
  useEffect(() => setSelected(appliedIds), [appliedIds.join('|')])
  useEffect(() => {
    let active = true
    if (!input.documentIds.length || !input.jobDescriptionId) { setStatus(undefined); return }
    const show = (next: MaterialPreparationStatus): void => { if (active && currentId.current === next.requestId) { setStatus(next); callback.current(next) } }
    setStatus({ requestId: input.requestId, phase: 'idle', completedChunks: 0, totalChunks: 0, message: '检查当前材料准备状态；模型、JD 或材料改变后旧结果不再使用。' })
    const poll = (): void => { void window.interviewApi.materials.status(input).then(show).catch((error) => show({ requestId: input.requestId, phase: 'failed', completedChunks: 0, totalChunks: 0, message: `${String(error)}；准备不阻止开始面试。` })) }
    poll(); const timer = window.setInterval(poll, 900)
    return () => { active = false; window.clearInterval(timer) }
  }, [input])
  const apply = async (): Promise<void> => {
    const next = { requestId: keyFor(selected), documentIds: selected, jobDescriptionId, role }
    currentId.current = next.requestId; onApply(selected)
    if (!selected.length) { setStatus(undefined); return }
    setStatus({ ...next, phase: 'preparing', completedChunks: 0, totalChunks: 0, message: '材料已应用，原文可检索。正在准备分析，可先开始面试。' })
    try {
      await useAppStore.getState().persist(true)
      const result = await window.interviewApi.materials.start(next)
      if (currentId.current === result.requestId) { setStatus(result); callback.current(result) }
    } catch (error) { if (currentId.current === next.requestId) setStatus({ requestId: next.requestId, phase: 'failed', completedChunks: 0, totalChunks: 0, message: `准备失败：${String(error)}；材料原文仍可用于面试检索。` }) }
  }
  const changed = JSON.stringify(selected) !== JSON.stringify(appliedIds)
  if (compact) return <div className="materials-live-status" role="status"><strong>补充材料 {appliedIds.length} 份 · {status?.phase === 'ready' ? '已准备' : status?.phase === 'preparing' ? '准备中' : '原文检索可用'}</strong><span>{status?.message ?? '准备状态检查中；不阻塞本场回答。'} {status?.completedChunks ?? 0}/{status?.totalChunks ?? 0} 块</span></div>
  return <section className="supplementary-materials" aria-label="补充材料">
    <h3>补充材料 <small>选填 · 非简历和 JD</small></h3><p>例如可能考察的方向、行业信息、参考案例。只有点击“应用材料并准备”才使用新选择并发起分析；导入不代表本人真实经历。</p>
    <label className="field"><span>搜索补充材料</span><input aria-label="搜索补充材料" placeholder="搜索资料库中的材料名称或内容" value={query} onChange={(event) => setQuery(event.target.value)} /><small>只显示非简历、非 JD 的资料；勾选后仍须点击应用。</small></label>
    <div className="supplementary-material-list">{available.filter((item) => `${item.name} ${item.content}`.toLowerCase().includes(query.toLowerCase())).map((item) => <div className="supplementary-material-option" key={item.id}><label><input type="checkbox" checked={selected.includes(item.id)} onChange={(event) => setSelected((old) => event.target.checked ? [...old, item.id] : old.filter((id) => id !== item.id))} /><span>{item.name} · {item.content.length} 字符</span></label><button className="text-button" onClick={() => setPreview(item)}>查看材料</button></div>)}{!available.length && <p>资料库暂无补充材料，请先导入并将类型设为项目、作品或其他。</p>}</div>
    <AiTaskPanel purpose="materials" />
    <div className="prompt-flat-actions"><button className="primary-button" disabled={!jobDescriptionId || status?.phase === 'preparing'} onClick={() => void apply()}>应用材料并准备</button>{status?.phase === 'preparing' && <button className="secondary-button" onClick={() => void window.interviewApi.materials.cancel(status.requestId)}>取消本次准备</button>}</div>
    {!jobDescriptionId && <p>先选择本场 JD；此限制只影响材料准备，不锁定其他配置。</p>}{changed && <p role="status">选择已更改但尚未应用，当前回答仍使用之前应用的材料。</p>}
    {status && <div role="status"><strong>{status.message}</strong>{status.phase === 'preparing' && <progress aria-label="材料准备覆盖进度" max={Math.max(1, status.totalChunks)} value={status.completedChunks} />}<p>已核验 {status.completedChunks}/{status.totalChunks} 块。准备未完成、失败或取消均可先开始面试。</p>{status.plan && <details><summary>查看准备结果、需核实内容与实际请求</summary>{status.plan.analyses.map((item, index) => <article key={index}><strong>{documents.find((document) => document.id === item.documentId)?.name} · 字符 {item.start + 1}～{item.end} · {KIND_LABELS[item.kind]}</strong><p>{item.summary}</p><p>考察方向：{item.directions.join('；')}</p><p>需核实：{item.uncertainties.join('；')}</p><blockquote>{item.quote}</blockquote></article>)}<pre>{JSON.stringify(status.plan.requests, null, 2)}</pre></details>}</div>}
    {preview && createPortal(<div className="document-preview-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreview(undefined) }}><aside className="profile-revision-dialog" role="dialog" aria-modal="true" aria-label="补充材料详情"><header><h2>{preview.name}</h2><button className="text-button" autoFocus onClick={() => setPreview(undefined)}>关闭</button></header><pre>{preview.content}</pre></aside></div>, document.body)}
  </section>
}
