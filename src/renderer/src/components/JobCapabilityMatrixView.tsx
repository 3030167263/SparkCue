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
import { useMemo, useState } from 'react'
import { generateJobCapabilityMatrix, GENERAL_JOB_CAPABILITIES } from '../../../shared/jobCapabilityMatrix'
import type {
  CapabilityCard,
  EvidenceStrength,
  InterviewProject,
  JobCapability,
  JobCapabilitySourceLevel
} from '../../../shared/types'
import { useAppStore } from '../store/appStore'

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
    .map((fact) => fact!.confirmedText || fact!.originalText)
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
  const [source, setSource] = useState<'all' | JobCapabilitySourceLevel>('all')
  const [evidence, setEvidence] = useState<'all' | EvidenceStrength>('all')
  const [selectedId, setSelectedId] = useState(capabilities[0]?.id ?? '')
  const [focusedMissing, setFocusedMissing] = useState('')
  const [message, setMessage] = useState('')
  const filtered = capabilities.filter((item) => (source === 'all' || item.sourceLevel === source) && (evidence === 'all' || item.evidenceStrength === evidence))
  const selected = capabilities.find((item) => item.id === selectedId) ?? filtered[0]
  const cardsById = useMemo(() => new Map(cards.map((card) => [card.id, card])), [cards])

  const generate = (): void => {
    try {
      const result = generateJobCapabilityMatrix(project, cards)
      upsert(project.id, result)
      setSelectedId(result[0]?.id ?? '')
      setFocusedMissing('')
      const explicit = result.filter((item) => item.sourceLevel === 'jd-explicit').length
      const inferred = result.filter((item) => item.sourceLevel === 'jd-inferred').length
      setMessage(`已按当前固定 JD 生成：明确要求 ${explicit} 项、职责推断 ${inferred} 项、通用框架 ${GENERAL_JOB_CAPABILITIES.length} 项。`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '岗位匹配矩阵生成失败。')
    }
  }

  return <section className="job-matrix-workbench" data-testid="job-capability-matrix">
    <header className="job-matrix-toolbar">
      <div><span className="eyebrow">岗位要求层 · 当前项目独立</span><h2>岗位匹配矩阵</h2><p>严格区分 JD 明确要求、根据职责推断和八类通用能力。只显示证据状态，不给出无法解释的匹配百分比。</p></div>
      <button className="primary-button" disabled={project.status !== 'ready'} onClick={generate}>{capabilities.length ? <RefreshCw size={15} /> : <Sparkles size={15} />}{capabilities.length ? '重新分析当前快照' : '生成岗位匹配矩阵'}</button>
    </header>
    {message && <div className="notice job-matrix-message" role="status">{message}</div>}
    {!capabilities.length ? <section className="panel job-matrix-empty"><Target size={31} /><h3>还没有岗位匹配矩阵</h3><p>先确认能力卡片，再基于当前项目的固定 JD 生成。JD 原文、推断依据和个人事实会分别保留来源。</p><button className="primary-button" disabled={project.status !== 'ready'} onClick={generate}><Sparkles size={15} />开始本地分析</button></section> : <>
      <div className="job-matrix-filters"><Filter size={14} /><label>来源<select aria-label="筛选岗位能力来源" value={source} onChange={(event) => setSource(event.target.value as typeof source)}>{SOURCE_OPTIONS.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label><label>证据<select aria-label="筛选证据状态" value={evidence} onChange={(event) => setEvidence(event.target.value as typeof evidence)}><option value="all">全部状态</option>{Object.entries(EVIDENCE_LABELS).map(([id, label]) => <option value={id} key={id}>{label}</option>)}</select></label><small>共 {capabilities.length} 项 · 当前显示 {filtered.length} 项</small></div>
      <div className="job-matrix-layout">
        <div className="job-matrix-list" role="list">{filtered.map((item) => <button role="listitem" key={item.id} className={item.id === selected?.id ? 'selected' : ''} onClick={() => { setSelectedId(item.id); setFocusedMissing('') }}><span className={`job-source ${item.sourceLevel}`}>{item.sourceLabel}</span><strong>{item.name}</strong><small>{IMPORTANCE_LABELS[item.importance]} · {item.links.length} 张关联卡片</small><span className={`evidence-strength ${item.evidenceStrength}`}>{EVIDENCE_LABELS[item.evidenceStrength]}</span><ChevronRight size={14} /></button>)}</div>
        {selected && <article className="job-matrix-detail">
          <header><div><span className={`job-source ${selected.sourceLevel}`}>{selected.sourceLabel}</span><h3>{selected.name}</h3><p>{IMPORTANCE_LABELS[selected.importance]} · 证据判断只依据用户已确认的事实</p></div><span className={`evidence-strength large ${selected.evidenceStrength}`}>{EVIDENCE_LABELS[selected.evidenceStrength]}</span></header>
          <section className="job-matrix-source-card"><h4><Quote size={14} />岗位来源</h4>{selected.sourceAnchor ? <button onClick={() => openSource(selected)}><strong>{selected.sourceAnchor.documentName} · V{selected.sourceAnchor.documentVersion}</strong><span>{selected.sourceAnchor.quote}</span><small>点击打开原始 JD 并定位原句 <ArrowUpRight size={12} /></small></button> : <div><strong>固定八类通用能力框架</strong><span>该项不是 JD 原文或职责推断，不会伪装成岗位明确要求。</span></div>}</section>
          <section className="job-matrix-evidence-card"><h4><BadgeCheck size={14} />个人事实依据</h4>{selected.links.length ? <div>{selected.links.map((link) => { const card = cardsById.get(link.cardId); const facts = card ? linkedFacts(card, link.factIds) : []; return <button key={link.cardId} onClick={() => onOpenCard(link.cardId)}><span><strong>{card?.name ?? '能力卡片已不存在'}</strong><small>{link.reason}</small>{facts.length > 0 && <em>{facts.join('；')}</em>}</span><ChevronRight size={14} /></button> })}</div> : <p><CircleDashed size={15} />当前没有能解释该能力的已确认卡片。</p>}</section>
          <div className="job-matrix-detail-grid">
            <section><h4><ShieldAlert size={14} />缺失字段</h4>{selected.missingFields.length ? <div className="job-missing-list">{selected.missingFields.map((field) => <button className={focusedMissing === field ? 'active' : ''} key={field} onClick={() => setFocusedMissing(field)}>{field}<ChevronRight size={12} /></button>)}</div> : <p className="job-ready-copy">场景、本人行动和结果已满足强依据条件。</p>}{focusedMissing && <div className="job-missing-help" role="status"><strong>需要补充：{focusedMissing}</strong><span>请在能力卡片中补充可定位到原资料、且能由你确认的事实；系统不会替你编造。</span><button onClick={() => onCreateTask(selected)}><ListChecks size={13} />生成准备任务</button></div>}</section>
            <section><h4><FileSearch size={14} />建议提问方向</h4>{selected.questionDirections.length ? <ul>{selected.questionDirections.map((item) => <li key={item}>{item}</li>)}</ul> : <p>通用能力将在后续练习计划中结合岗位生成问题。</p>}</section>
          </div>
        </article>}
      </div>
    </>}
  </section>
}
