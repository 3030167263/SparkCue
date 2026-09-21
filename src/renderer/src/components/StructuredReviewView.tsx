import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Clock3,
  FileSearch,
  History,
  Quote,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  buildStructuredSimulationReview,
  compareSimulationPractices
} from '../../../shared/simulationReview'
import type {
  CapabilityCard,
  InterviewProject,
  SimulationCoverageLevel,
  SimulationQuestionReview,
  SimulationSession
} from '../../../shared/types'
import { useAppStore } from '../store/appStore'

const COVERAGE_LABELS: Record<SimulationCoverageLevel, string> = {
  sufficient: '充分',
  partial: '部分',
  missing: '未覆盖'
}

function formatDuration(milliseconds: number): string {
  const total = Math.max(0, Math.round(milliseconds / 1_000))
  const minutes = Math.floor(total / 60)
  return `${minutes} 分 ${String(total % 60).padStart(2, '0')} 秒`
}

function cancellationLabel(reason?: SimulationQuestionReview['cancellationReason']): string {
  return reason === 'time-insufficient' ? '时间不足未完成'
    : reason === 'low-priority' ? '低优先级取消'
      : reason === 'user-skipped' ? '用户跳过'
        : reason === 'user-ended' ? '本场提前结束' : '未完成'
}

export function StructuredReviewView({
  session,
  project,
  cards,
  sessions,
  onSelectSession,
  onNew
}: {
  session: SimulationSession
  project: InterviewProject
  cards: CapabilityCard[]
  sessions: SimulationSession[]
  onSelectSession(id: string): void
  onNew(): void
}): JSX.Element {
  const tasks = useAppStore((state) => state.preparationTasks)
  const saveSession = useAppStore((state) => state.saveSimulationSession)
  const [message, setMessage] = useState('')
  const savingRef = useRef('')
  const result = useMemo(() => buildStructuredSimulationReview({
    session,
    project,
    cards: cards.filter((card) => card.projectId === project.id),
    existingTasks: tasks,
    now: session.endedAt ?? session.updatedAt
  }), [cards, project, session, tasks])
  const review = session.review ?? result.review
  const projectSessions = useMemo(() => sessions
    .filter((item) => item.projectId === project.id && ['COMPLETED', 'CANCELLED'].includes(item.state))
    .sort((left, right) => (right.endedAt ?? right.updatedAt) - (left.endedAt ?? left.updatedAt)), [project.id, sessions])
  const previous = projectSessions.find((item) => item.id !== session.id && item.review && (item.endedAt ?? 0) < (session.endedAt ?? Number.MAX_SAFE_INTEGER))
  const comparison = previous && session.review ? compareSimulationPractices(previous, session, tasks) : undefined

  useEffect(() => {
    if (session.review || savingRef.current === session.id) return
    savingRef.current = session.id
    void saveSession(result.session, result.tasks).then(() => {
      setMessage(`逐题复盘已保存，并关联 ${result.review.questions.reduce((sum, item) => sum + item.preparationTaskIds.length, 0)} 个准备任务。`)
    }).catch((cause) => {
      savingRef.current = ''
      setMessage(cause instanceof Error ? cause.message : '逐题复盘保存失败。')
    })
  }, [result, saveSession, session.id, session.review])

  return <div className="simulation-workbench structured-review" data-testid="structured-simulation-review">
    <header className="simulation-workbench-header structured-review-header">
      <div><span className="eyebrow">逐题复盘与闭环回流</span><h2>{session.state === 'COMPLETED' ? '本场模拟已完成' : '本场模拟已取消'}</h2><p>完成 {review.completedQuestionCount}/{review.questionCount} 道主问题 · 真实用时 {formatDuration(session.elapsedMs)} · 待确认新事实 {session.pendingFacts.length} 条</p></div>
      <div><label>历史模拟<select aria-label="选择模拟复盘记录" value={session.id} onChange={(event) => onSelectSession(event.target.value)}>{projectSessions.map((item, index) => <option key={item.id} value={item.id}>{index === 0 ? '最新 · ' : ''}{new Date(item.endedAt ?? item.updatedAt).toLocaleString()} · {item.state === 'COMPLETED' ? '已完成' : '已取消'}</option>)}</select></label><button className="primary-button" onClick={onNew}><RotateCcw size={14} />再次模拟</button></div>
    </header>
    <div className="structured-review-disclaimer" role="note"><ShieldCheck size={17} /><div><strong>不提供不可解释的综合分数</strong><span>{review.disclaimer}</span></div></div>
    {message && <div className="simulation-runtime-message"><CheckCircle2 size={14} />{message}</div>}

    {comparison && <section className="structured-review-comparison" data-testid="simulation-practice-comparison">
      <header><div><History size={18} /><span><strong>再次练习真实记录比较</strong><small>{new Date(comparison.previous.endedAt).toLocaleString()} 与 {new Date(comparison.current.endedAt).toLocaleString()}</small></span></div><em>只展示事实差异，不推断进步</em></header>
      <div>{[
        ['充分维度', comparison.previous.sufficientDimensionCount, comparison.current.sufficientDimensionCount, comparison.differences.sufficientDimensions],
        ['真实用时（秒）', Math.round(comparison.previous.durationMs / 1_000), Math.round(comparison.current.durationMs / 1_000), Math.round(comparison.differences.durationMs / 1_000)],
        ['追问次数', comparison.previous.followUpCount, comparison.current.followUpCount, comparison.differences.followUps],
        ['已表达卡片事实', comparison.previous.usedCardFactIds.length, comparison.current.usedCardFactIds.length, comparison.differences.usedCardFacts],
        ['未完成任务', comparison.previous.unfinishedTaskIds.length, comparison.current.unfinishedTaskIds.length, comparison.differences.unfinishedTasks]
      ].map(([label, before, after, delta]) => <article key={String(label)}><span>{label}</span><p><b>{before}</b><ArrowRight size={13} /><strong>{after}</strong></p><small>差值 {Number(delta) > 0 ? '+' : ''}{delta}</small></article>)}</div>
      <p>{comparison.note}</p>
    </section>}

    <div className="structured-review-list">{review.questions.map((question) => <QuestionReviewCard key={question.id} question={question} tasks={tasks} />)}</div>
  </div>
}

function QuestionReviewCard({ question, tasks }: { question: SimulationQuestionReview; tasks: ReturnType<typeof useAppStore.getState>['preparationTasks'] }): JSX.Element {
  const [open, setOpen] = useState(question.order === 1)
  return <article className={`structured-review-question ${question.status}`}>
    <button className="structured-review-question-head" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <span>{String(question.order).padStart(2, '0')}</span>
      <div><h3>{question.mainQuestion}</h3><p><b>{question.mainDirectionName}</b>{question.auxiliaryDirectionNames.length ? ` · 辅助：${question.auxiliaryDirectionNames.join('、')}` : ''} · {question.status === 'completed' ? '已完成' : cancellationLabel(question.cancellationReason)}</p></div>
      <div><em>{question.answerTurns.length} 段真实回答</em><em>{question.followUpCount} 次追问</em><strong>{open ? '收起' : '查看详情'}</strong></div>
    </button>
    {open && <div className="structured-review-question-body">
      <section className="structured-review-sources"><header><FileSearch size={14} /><h4>题目方向与来源</h4></header><div>{question.sources.map((source) => <article key={`${source.type}-${source.sourceId}`}><strong>{source.label}</strong><span>{source.detail}</span>{source.quote && <blockquote><Quote size={12} />{source.quote}</blockquote>}</article>)}</div></section>

      <section className="structured-review-dialogue"><header><Sparkles size={14} /><h4>完整问答环节</h4></header>{question.answerTurns.length ? <div>{question.answerTurns.map((turn, index) => <article key={turn.id}><div><span>{turn.kind === 'main' ? '主问题' : `追问 ${index}`}</span><p>{turn.prompt}</p></div><div><span>我的实际回答 · {turn.inputMode === 'voice' ? '语音转写' : '键盘输入'} · {formatDuration(turn.durationMs)}</span><p>{turn.actualAnswer}</p></div></article>)}</div> : <div className="structured-review-empty"><AlertTriangle size={18} /><p>本题没有候选人真实转写，因此不评价表达质量或实际作答，也不会生成虚构回答。</p></div>}</section>

      {question.followUps.length > 0 && <section className="structured-review-followups"><header><Target size={14} /><h4>追问依据</h4></header>{question.followUps.map((item) => <article key={item.decisionId}><span>第 {item.round} 轮 · {item.targetDimensionId ?? '目标维度'}</span><strong>{item.prompt}</strong><p>{item.reason}</p>{item.evidenceQuote && <blockquote>依据原句：{item.evidenceQuote}</blockquote>}</article>)}</section>}

      <section className="structured-review-dimensions"><header><Target size={14} /><h4>评价维度</h4></header>{question.dimensions.length ? <div>{question.dimensions.map((dimension) => <article key={dimension.dimensionId} className={dimension.coverage}><div><strong>{dimension.label}</strong><span>{dimension.required ? '必考' : '辅助'}</span><em>{COVERAGE_LABELS[dimension.coverage]}</em></div>{dimension.evidenceQuote ? <blockquote><Quote size={12} />{dimension.evidenceQuote}</blockquote> : <p>{dimension.missingContent || '本次回答没有可定位的支撑原句。'}</p>}</article>)}</div> : <div className="structured-review-empty"><p>没有真实回答，不生成任何维度评价。</p></div>}</section>

      <section className="structured-review-card-facts"><header><ClipboardList size={14} /><h4>能力卡片事实使用情况</h4></header><div>{[
        { kind: 'used', label: '已使用', facts: question.cardFacts.used },
        { kind: 'unused', label: '可用但未表达', facts: question.cardFacts.availableUnused },
        { kind: 'clarify', label: '需要澄清', facts: question.cardFacts.needsClarification }
      ].map(({ kind, label, facts }) => <article className={kind} key={kind}><h5>{label}<span>{facts.length}</span></h5>{facts.length ? facts.map((fact) => <div key={fact.factId}><strong>{fact.cardName} · {fact.text}</strong><small>{fact.sourceLabel}</small><blockquote>{fact.sourceQuote}</blockquote></div>) : <p>本题没有此类卡片事实。</p>}</article>)}</div></section>

      <section className="structured-review-tasks"><header><RefreshCw size={14} /><h4>准备任务回流</h4><span>{question.preparationTaskIds.length} 个</span></header>{question.preparationTaskIds.length ? <div>{question.preparationTaskIds.map((id) => { const task = tasks.find((item) => item.id === id); return task ? <article key={id}><div><strong>{task.title}</strong><p>{task.reason}</p></div><span>{task.status === 'completed' ? '已完成' : task.status === 'dismissed' ? '已忽略' : `待处理 · 命中 ${task.occurrences.length} 次`}</span></article> : null })}</div> : <p>本题没有需要回流的准备任务。</p>}</section>
    </div>}
  </article>
}
