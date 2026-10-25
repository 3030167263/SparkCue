import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Download,
  Eye,
  FileText,
  MessageSquareText,
  Search,
  Star,
  Trash2
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { frameworkLabel } from '../../../shared/answerEnhancements'
import { buildSessionRounds, chatAssistanceRecords, reviewSession, unassignedReviewTranscripts, type SessionInterviewRound } from '../../../shared/sessionReview'
import type { InterviewSession, PromptExecutionTrace, SessionReview, SessionRoundReview } from '../../../shared/types'
import { useAppStore } from '../store/appStore'
import { PromptTraceDialog } from './PromptTraceDialog'
import { SpeechSupportCard } from './SpeechSupportCard'
import { navigateRoute, navigateSparkCue } from '../services/navigation'
import { useNavigationField, useDismissOnRouteLeave } from '../services/navigationHistory'
import { GroupParticipantsDialog } from './GroupInterviewControls'
import { participantLabel } from '../../../shared/groupInterview'
import { IntentReviewPanel } from './IntentReviewPanel'
import { needsIntentReview } from '../../../shared/intentReview'

export function HistoryView(): JSX.Element {
  const sessions = useAppStore((state) => state.sessions)
  const deleteSession = useAppStore((state) => state.deleteSession)
  const toggleAnswerImportant = useAppStore((state) => state.toggleAnswerImportant)
  const [search, setSearch] = useState('')
  const [selectedId] = useNavigationField('history', 'sessionId', sessions[0]?.id ?? '')
  const setSelectedId = (sessionId: string): void => navigateRoute({ destination: 'history', sessionId, section: 'overview' })
  const [message, setMessage] = useState('')
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const [exporting, setExporting] = useState('')
  const [detailSection, setDetailSection] = useNavigationField<'overview' | 'rounds' | 'chat' | 'transcripts' | 'intent'>('history', 'section', 'overview')
  const [traceView, setTraceView] = useState<{ trace: PromptExecutionTrace; title: string }>()
  const [groupCorrectionOpen, setGroupCorrectionOpen] = useState(false)
  useDismissOnRouteLeave('history', () => { setTraceView(undefined); setGroupCorrectionOpen(false) })

  const filteredSessions = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    if (!keyword) return sessions
    return sessions.filter((session) => [
      session.title,
      session.targetRole,
      ...session.answers.map((answer) => answer.question),
      ...session.transcripts.map((segment) => segment.text)
    ].some((value) => value.toLowerCase().includes(keyword)))
  }, [search, sessions])

  useEffect(() => {
    const openProject = (event: Event): void => {
      const projectId = (event as CustomEvent<{ projectId?: string }>).detail?.projectId
      const session = sessions.find((item) => item.projectId === projectId)
      if (!session) return
      setSelectedId(session.id)
      setSearch('')
    }
    window.addEventListener('open-project-history', openProject)
    return () => window.removeEventListener('open-project-history', openProject)
  }, [sessions])

  const selected = filteredSessions.find((session) => session.id === selectedId) ?? filteredSessions[0]
  const review = useMemo(() => selected ? reviewSession(selected) : null, [selected])
  const displayedRounds = useMemo(() => {
    if (!selected) return []
    const rounds = buildSessionRounds(selected)
    if (!search.trim()) return rounds
    const keyword = search.trim().toLowerCase()
    const matches = rounds.filter((round) => [
      round.question,
      round.aiAnswer?.answer ?? '',
      ...round.candidateResponses.map((segment) => segment.text)
    ].some((value) => value.toLowerCase().includes(keyword)))
    return matches.length ? matches : rounds
  }, [search, selected])
  const unassignedTranscripts = useMemo(() => selected ? unassignedReviewTranscripts(selected) : [], [selected])
  const chatSuggestions = useMemo(() => selected ? chatAssistanceRecords(selected) : [], [selected])
  const roundReviewById = useMemo(() => new Map(review?.rounds.map((item) => [item.roundId, item]) ?? []), [review])

  const exportRecord = async (format: 'markdown' | 'text'): Promise<void> => {
    if (!selected) return
    setExporting(format)
    setMessage('')
    try {
      const result = await window.interviewApi.sessions.export(selected, format)
      setMessage(result.canceled ? '' : `已导出到：${result.path}`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '导出失败')
    } finally {
      setExporting('')
    }
  }

  const removeSelected = (): void => {
    if (!selected) return
    if (!deleteConfirm) {
      setDeleteConfirm(true)
      setMessage('删除后无法在应用内恢复，请再次点击确认。')
      return
    }
    deleteSession(selected.id)
    setDeleteConfirm(false)
    setMessage('面试记录已从本机删除。')
  }

  if (!sessions.length) {
    return (
      <div className="page history-page">
        <header className="page-header"><div><span className="eyebrow">本地面试记录</span><h1>历史与复盘</h1><p>结束一场面试后，这里会生成逐题记录和准备度复盘。</p></div></header>
        <section className="panel empty-panel"><Clock3 size={32} /><h2>还没有历史面试</h2><p>先完成一场实时面试，记录会自动保存在本机。</p></section>
      </div>
    )
  }

  return (
    <>
    <div className="history-layout">
      <aside className="history-list-panel">
        <div className="history-list-header"><div><span className="eyebrow">本地记录</span><h1>历史面试</h1></div><span>{sessions.length} 场</span></div>
        <label className="history-search"><Search size={14} /><input aria-label="搜索历史问题" value={search} placeholder="搜索岗位或历史问题…" onChange={(event) => setSearch(event.target.value)} /></label>
        <div className="history-session-list">
          {!filteredSessions.length && <div className="history-no-result">没有匹配的记录</div>}
          {filteredSessions.map((session) => {
            const sessionReview = reviewSession(session)
            return (
              <button key={session.id} className={selected?.id === session.id ? 'selected' : ''} onClick={() => { setSelectedId(session.id); setDeleteConfirm(false); setMessage('') }}>
                <div><strong>{session.title}</strong><span>{new Date(session.startedAt).toLocaleString()}</span></div>
                <small>{buildSessionRounds(session).length} 回合 · 准备度 {sessionReview.overallScore}</small>
              </button>
            )
          })}
        </div>
      </aside>

      <main className="history-detail">
        {selected && review && (
          <div className="history-detail-content" key={selected.id}>
            <header className="history-detail-header">
            <div><span className="eyebrow">面试复盘</span><h1>{selected.title}</h1><p>{new Date(selected.startedAt).toLocaleString()} · {selected.endedAt ? `持续 ${durationLabel(selected)}` : '进行中'}</p>{selected.projectSnapshot && <p className="session-project-meta">项目 {selected.projectSnapshot.projectName} · {selected.projectSnapshot.companyName} · {selected.projectSnapshot.round} · 资料快照 V{selected.projectSnapshot.documentSnapshot.revision}</p>}{selected.bindingSnapshot && <p className="session-binding-meta">主简历 {selected.bindingSnapshot.primaryResume.shortId} · JD {selected.bindingSnapshot.jobDescription.shortId}{selected.bindingSnapshot.supplementaryResumes.length ? ` · 补充简历 ${selected.bindingSnapshot.supplementaryResumes.map((item) => item.shortId).join('、')}` : ''}</p>}</div>
              <div className="history-actions">
                <button className="secondary-button" disabled={!selected.endedAt} onClick={() => navigateSparkCue('personal', 'speech', selected.id)}>学习我的表达</button>
                <button className="secondary-button" disabled={Boolean(exporting)} onClick={() => void exportRecord('markdown')}><Download size={14} />{exporting === 'markdown' ? '导出中…' : 'Markdown'}</button>
                <button className="secondary-button" disabled={Boolean(exporting)} onClick={() => void exportRecord('text')}><FileText size={14} />{exporting === 'text' ? '导出中…' : 'TXT'}</button>
                <button className={`secondary-button danger-action ${deleteConfirm ? 'confirm' : ''}`} onClick={removeSelected}><Trash2 size={14} />{deleteConfirm ? '确认删除' : '删除'}</button>
              </div>
            </header>
            {message && <div className="notice history-notice">{message}</div>}
            {selected.groupInterview && <div className="live-speaking-controls"><strong>{selected.groupInterview.config.mode === 'discussion' ? '无领导小组讨论' : '多人面试我'}</strong><span>身份可以更正；旧 AI 请求保留当时快照。</span><button className="secondary-button" onClick={() => setGroupCorrectionOpen(true)}>参与者与发言归属</button></div>}

            <div className="page-section-tabs history-section-tabs" role="tablist" aria-label="本场复盘入口">
              <button role="tab" aria-selected={detailSection === 'overview'} className={detailSection === 'overview' ? 'active' : ''} onClick={() => setDetailSection('overview')}>复盘概览</button>
              <button role="tab" aria-selected={detailSection === 'intent'} className={detailSection === 'intent' ? 'active' : ''} onClick={() => setDetailSection('intent')}>意图核对{needsIntentReview(selected) ? ' · 待查看' : ''}</button>
              <button role="tab" aria-selected={detailSection === 'rounds'} className={detailSection === 'rounds' ? 'active' : ''} onClick={() => setDetailSection('rounds')}>{selected.groupInterview ? '多人回合 / 节点' : '问答回合'}（{displayedRounds.length}）</button>
              <button role="tab" aria-selected={detailSection === 'chat'} className={detailSection === 'chat' ? 'active' : ''} onClick={() => setDetailSection('chat')}>聊天辅助（{chatSuggestions.length}）</button>
              <button role="tab" aria-selected={detailSection === 'transcripts'} className={detailSection === 'transcripts' ? 'active' : ''} onClick={() => setDetailSection('transcripts')}>未归档转写（{unassignedTranscripts.length}）</button>
            </div>

            {detailSection === 'intent' && <IntentReviewPanel key={selected.id} session={selected} />}
            {detailSection === 'overview' && <>{needsIntentReview(selected) && <div className="notice intent-review-reminder"><span>可选复盘：让 AI 挑出最多 3 处可能理解偏差，不必逐题手选。</span><button className="secondary-button" onClick={() => setDetailSection('intent')}>去核对或关闭提醒</button></div>}<section className="review-hero panel">
              <div className="review-overall"><span>综合准备度</span><strong>{review.overallScore}</strong><small>/ 100</small></div>
              <div className="review-metrics">
                <ReviewMetric label="问题覆盖" value={review.coverageScore} />
                <ReviewMetric label="资料依据" value={review.evidenceScore} />
                <ReviewMetric label="回答结构" value={review.structureScore} />
                <ReviewMetric label="转写完整" value={review.transcriptionScore} />
              </div>
              <p><AlertCircle size={13} />{review.disclaimer}</p>
            </section>

            <section className="review-locator panel" aria-label="逐题复盘定位">
              <div><CheckCircle2 size={16} /><strong>逐题复盘已建立</strong><span>不再给出无法定位的全场结论；每道题均附“做得较好、建议改进、后续准备”。</span></div>
              <div className="review-locator-counts"><span>做得较好 {review.rounds.reduce((total, item) => total + item.strengths.length, 0)} 条</span><span>建议改进 {review.rounds.reduce((total, item) => total + item.improvements.length, 0)} 条</span><span>后续准备 {review.rounds.reduce((total, item) => total + item.preparationItems.length, 0)} 条</span></div>
            </section></>}

            {detailSection === 'rounds' && <section className="history-section">
              <div className="history-section-title"><MessageSquareText size={17} /><div><h2>{selected.groupInterview ? '多人发言与建议节点' : '面试问答回合'}</h2><p>按“触发发言 → AI 建议 → 我的实际回答”组织；他人观点不作为本人经历，身份待确认内容可核对。</p></div></div>
              <div className="history-answer-list">
                {displayedRounds.length ? displayedRounds.map((round, index) => (
                  <HistoryRound
                    key={round.id}
                    round={round}
                    session={selected}
                    review={roundReviewById.get(round.id)}
                    index={index}
                    onToggleImportant={() => round.aiAnswer && toggleAnswerImportant(selected.id, round.aiAnswer.id)}
                    onViewTrace={(trace, title) => setTraceView({ trace, title })}
                  />
                )) : <div className="panel history-empty-section">本场面试没有可归并的问答回合。</div>}
              </div>
            </section>}

            {detailSection === 'chat' && (chatSuggestions.length > 0 ? <section className="history-section">
              <div className="history-section-title"><MessageSquareText size={17} /><div><h2>聊天辅助记录</h2><p>这是系统基于资料给出的透明表达建议，不代表系统替你发言，也不等同于你的实际回答。</p></div></div>
              <div className="history-answer-list">
                {chatSuggestions.map((item, index) => <article className="panel history-answer" key={item.id}>
                  <header><div><span>交流 {index + 1} · {item.dialogueAct ?? 'chat'}</span><strong>{item.question}</strong></div>{item.promptTrace && <button className="secondary-button history-trace-button" onClick={() => setTraceView({ trace: item.promptTrace!, title: `聊天辅助 · ${item.question}` })}><Eye size={13} />查看 AI 请求</button>}</header>
                  <div className="history-turn-block interviewer"><span>面试官表达</span><p>{item.question}</p></div>
                  {item.speechSupport && <SpeechSupportCard support={item.speechSupport} />}
                  <div className="history-turn-block ai"><span>AI 聊天辅助建议（请核实后自行表达）</span>{item.asrConfirmation === 'unconfirmed' && <p className="notice">语音未确认：这是最终校正文到达前显示的临时建议，请对照转写核实。</p>}<div className="history-answer-text">{item.answer}</div>{item.evidence.length > 0 && <details><summary>资料依据（{item.evidence.length}）</summary>{item.evidence.map((evidence, evidenceIndex) => <blockquote key={evidence.documentId}><strong>[资料{evidenceIndex + 1}] {evidence.documentName}</strong><span>{evidence.quote}</span></blockquote>)}</details>}</div>
                </article>)}
              </div>
            </section> : <section className="panel history-empty-section">本场没有保存聊天辅助记录。</section>)}

            {detailSection === 'transcripts' && (unassignedTranscripts.length > 0 ? <section className="history-section">
              <div className="history-section-title"><FileText size={17} /><div><h2>未归档转写</h2><p>未能可靠归入问答回合的文本保留在这里，供手动核对。</p></div></div>
              <div className="panel history-transcript">
                {unassignedTranscripts.map((segment) => (
                  <div key={segment.id}><span>{new Date(segment.timestamp).toLocaleTimeString()} · {participantLabel(selected, segment)}</span><p>{segment.text}</p></div>
                ))}
              </div>
            </section> : <section className="panel history-empty-section">本场所有可识别转写都已归入问答或聊天记录。</section>)}
          </div>
        )}
      </main>
    </div>
    {traceView && <PromptTraceDialog trace={traceView.trace} title={traceView.title} onClose={() => setTraceView(undefined)} />}
    {groupCorrectionOpen && selected?.groupInterview && <GroupParticipantsDialog sessionId={selected.id} onClose={() => setGroupCorrectionOpen(false)} />}
    </>
  )
}

function ReviewMetric({ label, value }: { label: string; value: number }): JSX.Element {
  return <div><span>{label}</span><strong>{value}</strong><i><b style={{ width: `${value}%` }} /></i></div>
}

function HistoryRound({
  session,
  round,
  review,
  index,
  onToggleImportant,
  onViewTrace
}: {
  session: InterviewSession
  round: SessionInterviewRound
  review?: SessionRoundReview
  index: number
  onToggleImportant(): void
  onViewTrace(trace: PromptExecutionTrace, title: string): void
}): JSX.Element {
  const answer = round.aiAnswer
  return (
    <article className={`panel history-answer ${answer?.important ? 'important' : ''}`}>
      <header><div><span>回合 {index + 1}</span><strong>{round.question}</strong></div><div className="history-answer-header-actions">{answer?.promptTrace && <button className="secondary-button history-trace-button" onClick={() => onViewTrace(answer.promptTrace!, `回合 ${index + 1} · ${round.question}`)}><Eye size={13} />查看 AI 请求</button>}{answer && <button className={`icon-button ${answer.important ? 'starred' : ''}`} title={answer.important ? '取消重点' : '标记为重点'} onClick={onToggleImportant}><Star size={15} fill={answer.important ? 'currentColor' : 'none'} /></button>}</div></header>
      <div className="history-turn-block interviewer"><span>{round.groupNodeLabel ? `触发节点 · ${round.groupNodeLabel}` : '面试官提问'}</span>{round.identityNotice && <p className="notice">{round.identityNotice}</p>}{round.groupSources?.length ? round.groupSources.map((segment) => <p key={segment.id}><strong>{participantLabel(session, segment)}</strong>：{segment.text}</p>) : <p>{round.question}</p>}</div>
      <div className="history-turn-block ai">
        <span>AI 回答建议</span>
        {answer?.asrConfirmation === 'unconfirmed' && <p className="notice">语音未确认：暂停或结束前未收到本轮最终校正文。这是当时已显示的临时建议，请对照转写核实，不代表识别已完成。</p>}
        {answer ? <>
          <div className="history-answer-meta"><span>{answer.speechSupport ? '自然口述候选稿' : frameworkLabel(answer.framework ?? 'direct', answer.language ?? 'zh')}</span><span>{answer.speechSupport ? '检索相关度' : '资料'} {answer.evidenceScore}</span>{!answer.speechSupport && <span>可信度 {answer.confidenceScore}</span>}{answer.groundingLevel && <span>{answer.speechSupport ? '表达档位' : '约束'} {answer.groundingLevel}/10</span>}{answer.sourceMix && !answer.speechSupport && <span>资料句 {answer.sourceMix.evidencePercent}% · 通用句 {answer.sourceMix.generalPercent}%</span>}</div>
          <div className="history-answer-text">{answer.answer}</div>
          {answer.speechSupport && <SpeechSupportCard support={answer.speechSupport} />}
          {answer.evidence.length > 0 && <details><summary>资料依据（{answer.evidence.length}）</summary>{answer.evidence.map((item, evidenceIndex) => <blockquote key={item.documentId}><strong>[资料{evidenceIndex + 1}] {item.documentName}</strong><span>{item.quote}</span></blockquote>)}</details>}
          {answer.followUpQuestions?.length ? <details><summary>可能追问（{answer.followUpQuestions.length}）</summary><ul>{answer.followUpQuestions.map((item) => <li key={item}>{item}</li>)}</ul></details> : null}
          {answer.comparisons?.length ? <details><summary>多模型对比（{answer.comparisons.length}）</summary><div className="history-comparisons">{answer.comparisons.map((item) => <div key={item.providerId}><header><strong>{item.providerName} · {item.model}</strong>{item.promptTrace && <button className="secondary-button history-trace-button" onClick={() => onViewTrace(item.promptTrace!, `${item.providerName} 对比请求`)}><Eye size={12} />请求</button>}</header><p className={item.error ? 'failed' : ''}>{item.error ? `失败：${item.error}` : item.answer}</p>{item.speechSupport && <SpeechSupportCard support={item.speechSupport} />}</div>)}</div></details> : null}
        </> : <p className="history-turn-missing">本回合未生成或未保存 AI 回答建议。</p>}
      </div>
      <div className="history-turn-block actual"><span>我的实际回答</span>{round.candidateResponses.length ? round.candidateResponses.map((segment) => <p key={segment.id}>{segment.text}</p>) : <p className="history-turn-missing">本回合未记录到求职者语音；不会把 AI 建议当作实际回答。</p>}</div>
      {review && <QuestionReview review={review} />}
    </article>
  )
}

function QuestionReview({ review }: { review: SessionRoundReview }): JSX.Element {
  return <section className="question-review" aria-label={`“${review.question}”的逐题复盘`}>
    <header><CheckCircle2 size={15} /><div><strong>本题复盘</strong><span>以下结论仅对应本题，不会混入其他面试问题。</span></div></header>
    <div className="question-review-columns">
      <ReviewBucket kind="good" title="做得较好" items={review.strengths} />
      <ReviewBucket kind="improve" title="建议改进" items={review.improvements} />
      <ReviewBucket kind="prepare" title="后续准备" items={review.preparationItems} />
    </div>
  </section>
}

function ReviewBucket({ kind, title, items }: { kind: 'good' | 'improve' | 'prepare'; title: string; items: string[] }): JSX.Element {
  return <section className={`question-review-bucket ${kind}`}><h4>{kind === 'good' ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}{title}</h4>{items.length ? <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul> : <p>本题暂无此类记录。</p>}</section>
}

function durationLabel(session: InterviewSession): string {
  const duration = Math.max(0, (session.endedAt ?? Date.now()) - session.startedAt)
  const minutes = Math.floor(duration / 60_000)
  const seconds = Math.round((duration % 60_000) / 1000)
  return minutes ? `${minutes} 分 ${seconds} 秒` : `${seconds} 秒`
}
