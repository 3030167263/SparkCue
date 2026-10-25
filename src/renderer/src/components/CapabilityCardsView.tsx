import { AlertTriangle, Check, ChevronRight, CircleHelp, Filter, LoaderCircle, Quote, RotateCcw, ShieldCheck, Sparkles, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { confirmCapabilityCard, rejectCapabilityCard } from '../../../shared/capabilityCards'
import type { CapabilityCard, CapabilityFact, InterviewProject } from '../../../shared/types'
import { useAppStore } from '../store/appStore'
import { SourceQualityReview } from './SourceQualityReview'
import { AiTaskPanel } from './AiTaskPanel'
import { useRetainedState } from '../services/useRetainedState'

const STATUS_LABEL: Record<CapabilityCard['status'], string> = {
  pending: '待确认', confirmed: '已确认', partial: '部分确认', rejected: '已拒绝', 'source-stale': '来源已过期'
}

export function CapabilityCardsView({ project, focusCardId }: { project: InterviewProject; focusCardId?: string }): JSX.Element {
  const allCards = useAppStore((state) => state.capabilityCards)
  const cards = useMemo(() => allCards.filter((card) => card.projectId === project.id), [allCards, project.id])
  const upsert = useAppStore((state) => state.upsertCapabilityCards)
  const update = useAppStore((state) => state.updateCapabilityCard)
  const [selectedId, setSelectedId] = useRetainedState(`${project.id}:cards:selected`, cards.find((card) => card.status !== 'rejected')?.id ?? cards[0]?.id ?? '')
  const [direction, setDirection] = useRetainedState(`${project.id}:cards:direction`, '全部能力')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [useModel, setUseModel] = useState(false)
  const activeRequest = useRef('')
  const [edits, setEdits] = useRetainedState<Record<string, string>>(`${project.id}:cards:edits`, {})
  const directions = useMemo(() => ['全部能力', ...new Set(cards.flatMap((card) => card.capabilityDirections))], [cards])
  const filtered = cards.filter((card) => direction === '全部能力' || card.capabilityDirections.includes(direction))
  const selected = filtered.find((card) => card.id === selectedId) ?? filtered[0]

  useEffect(() => {
    const unsubscribe = window.interviewApi.capabilities.onProgress((progress) => {
      if (progress.requestId !== activeRequest.current || progress.projectId !== project.id) return
      setMessage(progress.message)
      if (progress.cards) upsert(project.id, progress.cards)
    })
    return () => { unsubscribe(); if (activeRequest.current) void window.interviewApi.capabilities.cancel(activeRequest.current); activeRequest.current = '' }
  }, [project.id, upsert])

  useEffect(() => {
    if (focusCardId && cards.some((card) => card.id === focusCardId)) {
      setDirection('全部能力')
      setSelectedId(focusCardId)
      setEdits({})
    }
  }, [cards, focusCardId])

  const extract = async (): Promise<void> => {
    setBusy(true); setMessage('正在按资料区块提取并校验来源…')
    const requestId = crypto.randomUUID()
    activeRequest.current = requestId
    try {
      const local = await window.interviewApi.capabilities.extract({ projectId: project.id })
      if (activeRequest.current !== requestId) return
      upsert(project.id, local.cards)
      const result = useModel ? await window.interviewApi.capabilities.extract({ projectId: project.id, useModel: true, requestId }) : local
      if (activeRequest.current !== requestId) return
      upsert(project.id, result.cards)
      setSelectedId(result.cards.find((card) => card.status !== 'rejected')?.id ?? '')
      setMessage(`${result.cancelled ? '已取消后续分析；' : ''}已检查 ${result.processedBlocks}/${result.totalBlocks ?? result.processedBlocks} 个区块，得到 ${result.cards.length} 张候选卡片${result.usedModel ? '（含 AI 补充）' : '（本地识别）'}。${result.warnings.join(' ')}`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '能力卡片提取失败，可以稍后重试。')
    } finally { if (activeRequest.current === requestId) { activeRequest.current = ''; setBusy(false) } }
  }

  const confirm = (): void => {
    if (!selected) return
    update(confirmCapabilityCard(selected, edits))
    setEdits({})
    setMessage('已保存用户确认内容；原文和模型/规则候选仍完整保留。')
  }

  return <section className="capability-workbench" data-testid="capability-cards-workbench">
    <AiTaskPanel purpose="capabilities" />
    <SourceQualityReview project={project} />
    <header className="capability-toolbar"><div><span className="eyebrow">个人证据层 · 当前项目独立</span><h2>能力卡片</h2><p>按经历或项目整理可核验事实。模型只能提出候选，确认、修改或拒绝由你决定。</p></div><button className="primary-button" disabled={busy || project.status !== 'ready'} onClick={() => void extract()}>{busy ? <LoaderCircle className="spin" size={15} /> : cards.length ? <RotateCcw size={15} /> : <Sparkles size={15} />}{cards.length ? '重新扫描当前快照' : '扫描并生成候选卡片'}</button></header>
    {message && <div className="notice capability-message" role="status">{message}</div>}
    <div className="preparation-analysis-choice"><label><input type="checkbox" checked={useModel} disabled={busy} onChange={(event) => setUseModel(event.target.checked)} />使用 AI 补充识别</label><p>默认仅本机扫描。开启后只发送本项目固定的简历和作品文字区块给当前模型，不发送其他项目或密钥；会消耗配额。AI 候选仍须你确认。</p>{busy && <button className="secondary-button" onClick={() => void window.interviewApi.capabilities.cancel(activeRequest.current)}>取消后续分析</button>}</div>
    <div className="capability-filter"><Filter size={14} /><span>按能力方向筛选</span><select aria-label="按能力方向筛选" value={direction} onChange={(event) => setDirection(event.target.value)}>{directions.map((item) => <option key={item}>{item}</option>)}</select><small>已确认 {cards.filter((card) => card.status === 'confirmed').length} · 部分确认 {cards.filter((card) => card.status === 'partial').length} · 待确认 {cards.filter((card) => card.status === 'pending').length}</small></div>
    {!cards.length ? <div className="panel capability-empty"><ShieldCheck size={30} /><h3>还没有找到回答素材</h3><p>请确认本场简历和作品含有完整的经历文字，或勾选“使用 AI 补充识别”后重新扫描。没有卡片时筛选只有“全部能力”，不是筛选器失效。无法定位到原文的个人事实不会被保留。</p></div> : <div className="capability-layout">
      <div className="capability-card-list">{filtered.map((card) => <button key={card.id} className={card.id === selected?.id ? 'selected' : ''} onClick={() => { setSelectedId(card.id); setEdits({}) }}><span className={`capability-status ${card.status}`}>{STATUS_LABEL[card.status]}</span><strong>{card.name}</strong><small>完整度 {card.completeness}% · {card.sourceAnchors.length} 个来源</small><em>{card.capabilityDirections.join(' · ')}</em><ChevronRight size={15} /></button>)}</div>
      {selected && <CapabilityCardDetail card={selected} edits={edits} setEdits={setEdits} onConfirm={confirm} onReject={() => { update(rejectCapabilityCard(selected)); setMessage('已拒绝该候选；重启或重新扫描都不会自动恢复。') }} />}
    </div>}
  </section>
}

function openSource(fact: CapabilityFact): void {
  window.dispatchEvent(new CustomEvent('open-document-preview', { detail: { documentId: fact.source.documentId, quote: fact.source.quote } }))
}

function CapabilityCardDetail({ card, edits, setEdits, onConfirm, onReject }: { card: CapabilityCard; edits: Record<string, string>; setEdits(value: Record<string, string>): void; onConfirm(): void; onReject(): void }): JSX.Element {
  const groups: Array<{ label: string; facts: CapabilityFact[] }> = [
    { label: '已定位角色', facts: card.confirmedRoles }, { label: '待确认角色', facts: card.pendingRoles },
    { label: '行动', facts: card.confirmedActions }, { label: '结果', facts: card.confirmedResults },
    { label: '数据及单位', facts: card.confirmedMetrics }, { label: '工具与方法', facts: card.toolsAndMethods },
    { label: '时间信息', facts: card.timeInfo ? [card.timeInfo] : [] }, { label: '团队信息', facts: card.teamInfo ? [card.teamInfo] : [] }
  ]
  return <article className="capability-detail">
    <header><div><span className={`capability-status ${card.status}`}>{STATUS_LABEL[card.status]}</span><h3>{card.name}</h3><p>{card.extractionSource === 'model-assisted' ? '本地规则 + 当前模型候选，已逐字段核对原文' : '本地规则候选，已逐字段核对原文'}</p></div><div><button className="secondary-button danger-action" onClick={onReject}><X size={13} />拒绝</button><button className="primary-button" onClick={onConfirm}><Check size={13} />{card.status === 'confirmed' || card.status === 'partial' ? '保存修改并确认' : '确认这张卡片'}</button></div></header>
    {card.status === 'source-stale' && <div className="capability-stale" role="alert"><AlertTriangle size={15} /><span>来源版本已变化，至少一个原句无法在新版本定位。请重新扫描并确认。</span></div>}
    <div className="capability-fact-groups">{groups.map((group) => <section key={group.label}><h4>{group.label}<small>{group.facts.length}</small></h4>{group.facts.length ? group.facts.map((fact) => <div className={`capability-fact ${fact.status}`} key={fact.id}><label><span>用户确认内容</span><input value={edits[fact.id] ?? fact.confirmedText ?? fact.originalText} onChange={(event) => setEdits({ ...edits, [fact.id]: event.target.value })} /></label><button onClick={() => openSource(fact)} title={`打开 ${fact.source.documentName} V${fact.source.documentVersion} 并定位原句`}><Quote size={13} /><span>{fact.source.documentName} · V{fact.source.documentVersion}{fact.source.page ? ` · 第 ${fact.source.page} 页` : ` · 字符 ${fact.source.range.start + 1}-${fact.source.range.end}`}</span><small>{fact.source.quote}</small></button></div>) : <p className="capability-no-fact">资料中没有可定位内容</p>}</section>)}</div>
    <section className="capability-unknowns"><h4><CircleHelp size={14} />未知项必须单独确认</h4>{card.unknowns.length ? <ul>{card.unknowns.map((item) => <li key={item}>{item}</li>)}</ul> : <p>当前资料区块没有识别到明确未知项。</p>}</section>
    {card.extractionWarnings.length > 0 && <section className="capability-warnings"><h4>提取提示</h4>{card.extractionWarnings.map((item) => <p key={item}>{item}</p>)}</section>}
  </article>
}
