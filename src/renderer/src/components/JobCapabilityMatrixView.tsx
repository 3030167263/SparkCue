import {
  ArrowUpRight,
  BadgeCheck,
  ChevronRight,
  CircleDashed,
  FileSearch,
  Filter,
  ListChecks,
  Quote,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Target
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRetainedState } from '../services/useRetainedState'
import { explainJobEvidence, generateJobCapabilityMatrix, GENERAL_JOB_CAPABILITIES } from '../../../shared/jobCapabilityMatrix'
import { providerErrorMessage } from '../../../shared/providerPrivacy'
import type {
  CapabilityCard,
  EvidenceStrength,
  InterviewProject,
  JobCapability,
  JobCapabilitySourceLevel
} from '../../../shared/types'
import { useAppStore } from '../store/appStore'
import { SourceQualityReview } from './SourceQualityReview'

const SOURCE_OPTIONS: Array<{ id: 'all' | JobCapabilitySourceLevel; label: string }> = [
  { id: 'all', label: '全部来源' },
  { id: 'jd-explicit', label: 'JD 明确要求' },
  { id: 'jd-inferred', label: '根据职责推断' },
  { id: 'general-framework', label: '通用岗位能力框架' }
]

const EVIDENCE_LABELS: Record<EvidenceStrength, string> = {
  strong: '强依据', medium: '中等依据', weak: '弱依据', gap: '证据缺口', pending: '待确认'
}

const IMPORTANCE_LABELS: Record<JobCapability['importance'], string> = {
  high: '高重要度', medium: '中重要度', low: '低重要度'
}

function openSource(capability: JobCapability): void {
  if (!capability.sourceAnchor) return
  window.dispatchEvent(new CustomEvent('open-document-preview', {
    detail: { documentId: capability.sourceAnchor.documentId, quote: capability.sourceAnchor.quote }
  }))
}

function linkedFacts(card: CapabilityCard, factIds: string[]): string[] {
  const all = [
    ...card.confirmedRoles, ...card.pendingRoles, ...card.confirmedActions, ...card.confirmedResults,
    ...card.confirmedMetrics, ...card.toolsAndMethods, ...(card.timeInfo ? [card.timeInfo] : []),
    ...(card.teamInfo ? [card.teamInfo] : [])
  ]
  return factIds.map((id) => all.find((fact) => fact.id === id)).filter(Boolean)
    .map((fact) => `${fact!.status === 'confirmed' ? '已确认' : fact!.status === 'rejected' ? '已拒绝' : fact!.status === 'source-stale' ? '来源变更' : '待确认'}：${fact!.confirmedText || fact!.originalText}`)
}

export function JobCapabilityMatrixView({
  project,
  onOpenCard,
  onCreateTask
}: {
  project: InterviewProject
  onOpenCard(cardId: string): void
  onCreateTask(capability: JobCapability): void
}): JSX.Element {
  const allCards = useAppStore((state) => state.capabilityCards)
  const allCapabilities = useAppStore((state) => state.jobCapabilities)
  const upsert = useAppStore((state) => state.upsertJobCapabilities)
  const cards = useMemo(() => allCards.filter((card) => card.projectId === project.id), [allCards, project.id])
  const capabilities = useMemo(() => allCapabilities.filter((item) => item.projectId === project.id), [allCapabilities, project.id])
  const [source, setSource] = useRetainedState<'all' | JobCapabilitySourceLevel>(`${project.id}:matrix:source`, 'all')
  const [evidence, setEvidence] = useRetainedState<'all' | EvidenceStrength>(`${project.id}:matrix:evidence`, 'all')
  const [selectedId, setSelectedId] = useState(capabilities[0]?.id ?? '')
  const [focusedMissing, setFocusedMissing] = useState('')
  const [message, setMessage] = useState('')
  const [showGeneral, setShowGeneral] = useState(false)
  const [proposal, setProposal] = useState<JobCapability[]>([])
  const [busy, setBusy] = useState(false)
  const [analysisProgress, setAnalysisProgress] = useState({ completed: 0, total: 4 })
  const requestRef = useRef('')
  const cancelRequestedRef = useRef(false)
  useEffect(() => {
    setProposal([]); setBusy(false); setMessage('')
    return () => { requestRef.current = '' }
  }, [project.id, project.currentSnapshotId])
  useEffect(() => {
    let active = true
    void window.interviewApi.aiTasks.list().then((rows) => {
      const last = rows.find((row) => row.purpose === 'job-analysis' && row.scopeId === project.id && row.phase === 'complete')
      const candidates = (last?.result as { capabilities?: JobCapability[] } | undefined)?.capabilities
      if (active && candidates?.length && candidates.every((item) => item.projectId === project.id && item.projectSnapshotId === project.currentSnapshotId)) { setProposal(candidates); setMessage(`已恢复上次分析的 ${candidates.length} 项候选，可查看并审核采用。`) }
    }).catch(() => undefined)
    return () => { active = false }
  }, [project.id, project.currentSnapshotId])
  useEffect(() => window.interviewApi.capabilities.onProgress((progress) => {
    if (!cancelRequestedRef.current && progress.requestId === requestRef.current && progress.projectId === project.id && progress.operation === 'job-analysis') { setMessage(progress.message); setAnalysisProgress({ completed: progress.completed, total: progress.total }) }
  }), [project.id])
  const evidenceForItem = (item: JobCapability) => explainJobEvidence(item, cards, project.currentSnapshotId)
  const filtered = capabilities.filter((item) => (showGeneral || source === 'general-framework' || item.sourceLevel !== 'general-framework') && (source === 'all' || item.sourceLevel === source) && (evidence === 'all' || evidenceForItem(item).strength === evidence))
  const selected = filtered.find((item) => item.id === selectedId) ?? filtered[0]
  const cardsById = useMemo(() => new Map(cards.map((card) => [card.id, card])), [cards])
  const labelFor = (item: JobCapability): string => evidenceForItem(item).label
  const selectedEvidence = selected ? evidenceForItem(selected) : undefined

  const analyze = async (): Promise<void> => {
    if (!window.confirm('将本项目固定 JD 和已确认的经历事实发送给当前模型，用于提出岗位需求与证据关联。会消耗配额，其他项目与密钥不发送。继续吗？')) return
    const requestId = crypto.randomUUID()
    requestRef.current = requestId; cancelRequestedRef.current = false; setBusy(true); setMessage('正在保存本场资料，随后分析 JD 与已确认事实；本地结果保留，可取消。')
    try {
      await useAppStore.getState().persist(true)
      if (requestRef.current !== requestId || cancelRequestedRef.current) throw new Error('岗位分析已取消。')
      const result = await window.interviewApi.capabilities.analyzeJob({ projectId: project.id, requestId })
      if (requestRef.current !== requestId) return
      if (cancelRequestedRef.current) throw new Error('岗位分析已取消。')
      setProposal(result.capabilities); setMessage(`分析完成：${result.capabilities.length} 项候选结果，请在下方审核采用；未自动替换现有结果。${result.warnings.join(' ')}`)
    } catch (error) { if (requestRef.current === requestId) setMessage(`${providerErrorMessage(error, {}, '分析失败').replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/u, '')} 现有本地结果未改变。`) }
    finally { if (requestRef.current === requestId) { requestRef.current = ''; setBusy(false) } }
  }

  const cancelAnalysis = async (): Promise<void> => {
    cancelRequestedRef.current = true
    setMessage('正在取消分析；本地结果保留。')
    try { await window.interviewApi.capabilities.cancel(requestRef.current) }
    catch (error) { setMessage(`${providerErrorMessage(error, {}, '取消请求未完成')} 本次结果不会采用。`) }
  }

  const generate = (): void => {
    try {
      const result = generateJobCapabilityMatrix(project, cards)
      upsert(project.id, result)
      setSelectedId(result[0]?.id ?? '')
      setFocusedMissing('')
      const explicit = result.filter((item) => item.sourceLevel === 'jd-explicit').length
      const inferred = result.filter((item) => item.sourceLevel === 'jd-inferred').length
      setMessage(explicit + inferred ? `本场 JD 已拆解：明确要求 ${explicit} 项、职责推断 ${inferred} 项。另有 ${GENERAL_JOB_CAPABILITIES.length} 项通用检查，默认收起。` : '未拆出本场岗位要求：请检查 JD 是否含职责/要求正文，或使用 AI 深度分析。通用框架不是针对性分析成功，不代表你缺少所有能力。')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '岗位匹配矩阵生成失败。')
    }
  }

  return <section className="job-matrix-workbench" data-testid="job-capability-matrix">
    <AiTaskPanel purpose="job-analysis" />
    {busy && <div className="analysis-progress" role="status"><progress aria-label="JD 分析流程阶段" max={analysisProgress.total} value={analysisProgress.completed} /><small>流程阶段 {analysisProgress.completed}/{analysisProgress.total}，不是模型思考百分比；等待模型期间请查看下方真实调用状态。</small></div>}
    <header className="job-matrix-toolbar">
      <div><span className="eyebrow">岗位要求层 · 当前项目独立</span><h2>岗位匹配矩阵</h2><p>严格区分 JD 明确要求、根据职责推断和八类通用能力。只显示证据状态，不给出无法解释的匹配百分比。</p></div>
      <div className="preparation-action-row"><button className="primary-button" disabled={busy || project.status !== 'ready'} onClick={generate}>{capabilities.length ? <RefreshCw size={15} /> : <Sparkles size={15} />}{capabilities.length ? '重新分析当前快照' : '生成岗位匹配矩阵'}</button><button className="secondary-button" disabled={busy || project.status !== 'ready'} onClick={() => void analyze()}>AI 深度分析（可选）</button>{busy && <button className="secondary-button" onClick={() => void cancelAnalysis()}>取消分析</button>}</div>
    </header>
    <SourceQualityReview project={project} />
    {message && <div className="notice job-matrix-message" role="status">{message}</div>}
    {proposal.length > 0 && <section className="preparation-proposal"><h3>审核 AI 提出的岗位方向</h3><p>当前结果尚未采用。检查 JD 原句，修改名称、定义、重要度与观察标准后再确认；不会改变简历事实。</p>{proposal.filter((item) => item.sourceLevel !== 'general-framework').map((item) => <details key={item.id}><summary>{item.name} · {item.sourceLabel}</summary><blockquote>{item.sourceAnchor?.quote}</blockquote><label>方向名称<input value={item.name} onChange={(event) => setProposal((rows) => rows.map((row) => row.id === item.id ? { ...row, name: event.target.value } : row))} /></label><label>考察什么<textarea value={item.definition} onChange={(event) => setProposal((rows) => rows.map((row) => row.id === item.id ? { ...row, definition: event.target.value } : row))} /></label><label>重要程度<select value={item.importance} onChange={(event) => setProposal((rows) => rows.map((row) => row.id === item.id ? { ...row, importance: event.target.value as JobCapability['importance'] } : row))}>{Object.entries(IMPORTANCE_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label>观察标准（每行一项）<textarea value={item.observationCriteria?.join('\n')} onChange={(event) => setProposal((rows) => rows.map((row) => row.id === item.id ? { ...row, observationCriteria: event.target.value.split('\n') } : row))} /></label></details>)}<div className="preparation-action-row"><button className="primary-button" disabled={proposal.some((row) => !row.name.trim() || !row.definition?.trim() || !row.observationCriteria?.some((item) => item.trim()))} onClick={() => { upsert(project.id, proposal); setSelectedId(proposal[0]?.id ?? ''); setProposal([]); setMessage('已采用审核后的岗位方向；个人事实未改变，相关准备任务已刷新。') }}>确认采用</button><button className="secondary-button" onClick={() => setProposal([])}>保留原分析</button></div></section>}
    {!capabilities.length ? <section className="panel job-matrix-empty"><Target size={31} /><h3>还没有岗位匹配矩阵</h3><p>先确认能力卡片，再基于当前项目的固定 JD 生成。JD 原文、推断依据和个人事实会分别保留来源。</p><button className="primary-button" disabled={project.status !== 'ready'} onClick={generate}><Sparkles size={15} />开始本地分析</button></section> : <>
      <div className="job-matrix-filters"><Filter size={14} /><label>来源<select aria-label="筛选岗位能力来源" value={source} onChange={(event) => setSource(event.target.value as typeof source)}>{SOURCE_OPTIONS.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label><label>证据<select aria-label="筛选证据状态" value={evidence} onChange={(event) => setEvidence(event.target.value as typeof evidence)}><option value="all">全部状态</option>{Object.entries(EVIDENCE_LABELS).map(([id, label]) => <option value={id} key={id}>{label}</option>)}</select></label><small>共 {capabilities.length} 项 · 当前显示 {filtered.length} 项</small></div>
      <label className="preparation-analysis-choice"><input type="checkbox" checked={showGeneral} onChange={(event) => setShowGeneral(event.target.checked)} />显示辅助通用检查（不是 JD 要求）</label>
      {!filtered.length && <p className="notice">当前没有符合筛选的岗位方向。若只生成了通用框架，请检查 JD 正文或使用 AI 分析；并非对你的能力作了否定判断。</p>}
      <div className="job-matrix-layout">
        <div className="job-matrix-list" role="list">{filtered.map((item) => <button role="listitem" key={item.id} className={item.id === selected?.id ? 'selected' : ''} onClick={() => { setSelectedId(item.id); setFocusedMissing('') }}><span className={`job-source ${item.sourceLevel}`}>{item.sourceLabel}</span><strong>{item.name}</strong><small>{IMPORTANCE_LABELS[item.importance]} · {item.links.length} 张关联卡片</small><span className={`evidence-strength ${evidenceForItem(item).strength}`}>{labelFor(item)}</span><ChevronRight size={14} /></button>)}</div>
        {selected && <article className="job-matrix-detail">
          <header><div><span className={`job-source ${selected.sourceLevel}`}>{selected.sourceLabel}</span><h3>{selected.name}</h3><p>{IMPORTANCE_LABELS[selected.importance]} · 证据判断只依据用户已确认的事实</p></div><span className={`evidence-strength large ${selectedEvidence?.strength}`}>{labelFor(selected)}</span></header>
          <section className="job-matrix-source-card"><h4><Quote size={14} />岗位来源</h4>{selected.sourceAnchor ? <button onClick={() => openSource(selected)}><strong>{selected.sourceAnchor.documentName} · V{selected.sourceAnchor.documentVersion}</strong><span>{selected.sourceAnchor.quote}</span><small>点击打开原始 JD 并定位原句 <ArrowUpRight size={12} /></small></button> : <div><strong>固定八类通用能力框架</strong><span>该项不是 JD 原文或职责推断，不会伪装成岗位明确要求。</span></div>}</section>
          <section className="preparation-definition"><h4>考察什么</h4><p>{selected.definition ?? `确认你在真实工作中如何体现“${selected.name}”。这是准备方向，不是能力分数。`}</p><h4>怎样讲清楚</h4><ul>{(selected.observationCriteria ?? ['说明实际场景', '讲清个人行动', '给出真实结果与依据']).map((criterion, index) => <li key={index}>{criterion}</li>)}</ul><p>{labelFor(selected)}：{selectedEvidence?.description}</p></section>
          <section className="job-matrix-evidence-card"><h4><BadgeCheck size={14} />关联素材与确认状态</h4>{selected.links.length ? <div>{selected.links.map((link) => { const card = cardsById.get(link.cardId); const facts = card ? linkedFacts(card, link.factIds) : []; return <button key={link.cardId} onClick={() => onOpenCard(link.cardId)}><span><strong>{card?.name ?? '能力卡片已不存在'}</strong><small>{link.reason}</small>{facts.length > 0 && <em>{facts.join('；')}</em>}</span><ChevronRight size={14} /></button> })}</div> : <p><CircleDashed size={15} />尚未为这项岗位需求关联素材；不代表你没有相关能力。</p>}</section>
          <div className="job-matrix-detail-grid">
            <section><h4><ShieldAlert size={14} />待补齐或核对字段</h4>{selectedEvidence?.missing.length ? <div className="job-missing-list">{selectedEvidence.missing.map((field) => <button className={focusedMissing === field ? 'active' : ''} key={field} onClick={() => setFocusedMissing(field)}>{field}<ChevronRight size={12} /></button>)}</div> : <p className="job-ready-copy">已确认本人行动和结果，满足本地强依据条件；请继续核对场景与岗位要求。</p>}{focusedMissing && <div className="job-missing-help" role="status"><strong>需要补充：{focusedMissing}</strong><span>请在能力卡片中补充可定位到原资料、且能由你确认的事实；系统不会替你编造。</span><button onClick={() => onCreateTask(selected)}><ListChecks size={13} />生成准备任务</button></div>}</section>
            <section><h4><FileSearch size={14} />建议提问方向</h4>{selected.questionDirections.length ? <ul>{selected.questionDirections.map((item) => <li key={item}>{item}</li>)}</ul> : <p>通用能力将在后续练习计划中结合岗位生成问题。</p>}</section>
          </div>
        </article>}
      </div>
    </>}
  </section>
}
import { AiTaskPanel } from './AiTaskPanel'
