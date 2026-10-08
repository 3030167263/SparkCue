import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Clock3,
  FileSearch,
  Quote,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AnswerEvaluationFailures } from './AnswerEvaluationDetails'
import {
  buildStructuredSimulationReview,
  selectPreviousSimulationComparison
} from '../../../shared/simulationReview'
import type {
  CapabilityCard,
  InterviewProject,
  SimulationCoverageLevel,
  SimulationQuestionReview,
  SimulationEvaluationDimension,
  SimulationSession
} from '../../../shared/types'
import type { SimulationQuestionRun } from '../../../shared/types'
import { useAppStore } from '../store/appStore'
import { SimulationComparisonView } from './SimulationComparisonView'
import { ObservationStandards } from './ObservationStandards'
import { QuestionGenerationSummary } from './QuestionGenerationControls'
import { AnswerEvaluationTraceButton, AnswerQualityDetails } from './AnswerEvaluationDetails'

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
  const [saveFeedback, setSaveFeedback] = useState<Record<string, { kind: 'saving' | 'saved' | 'failed'; message: string }>>({})
  const [retryCount, setRetryCount] = useState(0)
  const savingRef = useRef(new Set<string>())
  const feedback = saveFeedback[session.id]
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
  const comparison = useMemo(() => session.review ? selectPreviousSimulationComparison(session, projectSessions, tasks) : undefined, [projectSessions, session, tasks])

  useEffect(() => {
    if (session.review || savingRef.current.has(session.id)) return
    savingRef.current.add(session.id)
    const sessionId = session.id
    setSaveFeedback((previous) => ({ ...previous, [sessionId]: { kind: 'saving', message: '正在保存逐题复盘与准备任务…' } }))
    void saveSession(result.session, result.tasks).then(() => {
      setSaveFeedback((previous) => ({ ...previous, [sessionId]: { kind: 'saved', message: `逐题复盘已保存，并关联 ${result.review.questions.reduce((sum, item) => sum + item.preparationTaskIds.length, 0)} 个准备任务。` } }))
    }).catch((cause) => {
      // Keep the attempt marker: store rollback changes result identities, but
      // must not trigger an unbounded automatic save loop. Retry is explicit.
      setSaveFeedback((previous) => ({ ...previous, [sessionId]: { kind: 'failed', message: `逐题复盘尚未保存：${cause instanceof Error ? cause.message : '保存失败。'} 实际回答仍保留，请重试保存。` } }))
    })
  }, [result, retryCount, saveSession, session.id, session.review])

  return <div className="simulation-workbench structured-review" data-testid="structured-simulation-review">
    <header className="simulation-workbench-header structured-review-header">
      <div><span className="eyebrow">逐题复盘与闭环回流</span><h2>{session.state === 'COMPLETED' ? '本场模拟已完成' : '本场模拟已取消'}</h2></div>
      <div><label>历史模拟<select aria-label="选择模拟复盘记录" value={session.id} onChange={(event) => onSelectSession(event.target.value)}>{projectSessions.map((item, index) => <option key={item.id} value={item.id}>{index === 0 ? '最新 · ' : ''}{new Date(item.endedAt ?? item.updatedAt).toLocaleString()} · {item.state === 'COMPLETED' ? '已完成' : '已取消'}</option>)}</select></label><button className="primary-button" onClick={onNew}><RotateCcw size={14} />再次模拟</button></div>
    </header>
    <div className="structured-review-list">
      <p className="answer-review-session-info">完成 {review.completedQuestionCount}/{review.questionCount} 道主问题 · 真实用时 {formatDuration(session.elapsedMs)} · 待确认新事实 {session.pendingFacts.length} 条</p>
      <div className="structured-review-disclaimer" role="note"><ShieldCheck size={17} /><div><strong>不提供不可解释的综合分数</strong><span>{review.disclaimer}</span></div></div>
      <QuestionGenerationSummary metadata={session.planSnapshot.questionGeneration} />
      {feedback && <div className={`simulation-runtime-message${feedback.kind === 'failed' ? ' error' : ''}`} role={feedback.kind === 'failed' ? 'alert' : 'status'}>
        {feedback.kind === 'failed' ? <AlertTriangle size={14} /> : feedback.kind === 'saved' ? <CheckCircle2 size={14} /> : <Clock3 size={14} />}
        <span>{feedback.message}</span>
        {feedback.kind === 'failed' && <button className="secondary-button" onClick={() => { savingRef.current.delete(session.id); setRetryCount((value) => value + 1) }}>重试保存复盘</button>}
      </div>}
      {comparison && <SimulationComparisonView comparison={comparison} />}
      {review.questions.map((question) => <QuestionReviewCard key={question.id} question={question} dimensions={session.planSnapshot.questions.find((item) => item.id === question.questionId)?.evaluationDimensions ?? []} run={session.questionRuns.find((item) => item.questionId === question.questionId)} tasks={tasks} />)}
    </div>
  </div>
}

function QuestionReviewCard({ question, dimensions, run, tasks }: { question: SimulationQuestionReview; dimensions: SimulationEvaluationDimension[]; run?: SimulationQuestionRun; tasks: ReturnType<typeof useAppStore.getState>['preparationTasks'] }): JSX.Element {
  const [open, setOpen] = useState(question.order === 1)
  return <article className={`structured-review-question ${question.status}`}>
    <button className="structured-review-question-head" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <span>{String(question.order).padStart(2, '0')}</span>
      <div><h3>{question.mainQuestion}</h3><p><b>{question.mainDirectionName}</b>{question.auxiliaryDirectionNames.length ? ` · 辅助：${question.auxiliaryDirectionNames.join('、')}` : ''} · {question.status === 'completed' ? '已完成' : cancellationLabel(question.cancellationReason)}</p></div>
      <div><em>{question.answerTurns.length} 段真实回答</em><em>{question.followUpCount} 次追问</em><strong>{open ? '收起' : '查看详情'}</strong></div>
    </button>
    {open && <div className="structured-review-question-body">
      <ObservationStandards dimensions={dimensions} />
      <section className="structured-review-sources"><header><FileSearch size={14} /><h4>题目方向与来源</h4></header><div>{question.sources.map((source) => <article key={`${source.type}-${source.sourceId}`}><strong>{source.label}</strong><span>{source.detail}</span>{source.quote && <blockquote><Quote size={12} />{source.quote}</blockquote>}</article>)}</div></section>

      <section className="structured-review-dialogue"><header><Sparkles size={14} /><h4>完整问答环节</h4></header>{question.answerTurns.length ? <div>{question.answerTurns.map((turn, index) => <article key={turn.id}><div><span>{turn.kind === 'main' ? '主问题' : `追问 ${index}`}</span><p>{turn.prompt}</p></div><div><span>我的实际回答 · {turn.inputMode === 'voice' ? '语音转写' : '键盘输入'} · {formatDuration(turn.durationMs)}</span><p>{turn.actualAnswer}</p></div></article>)}</div> : <div className="structured-review-empty"><AlertTriangle size={18} /><p>本题没有候选人真实转写，因此不评价表达质量或实际作答，也不会生成虚构回答。</p></div>}</section>

      {question.followUps.length > 0 && <section className="structured-review-followups"><header><Target size={14} /><h4>追问依据</h4></header>{question.followUps.map((item) => <article key={item.decisionId}><span>第 {item.round} 轮 · {item.targetDimensionId ?? '目标维度'}</span><strong>{item.prompt}</strong><p>{item.reason}</p>{item.evidenceQuote && <blockquote>依据原句：{item.evidenceQuote}</blockquote>}</article>)}</section>}

      <AnswerQualityDetails assessments={question.qualityAssessments} rubrics={dimensions.flatMap((dimension) => dimension.evaluationRubric ? [dimension.evaluationRubric] : [])} turns={question.answerTurns} />
      <AnswerEvaluationFailures failures={run?.evaluationFailures} />
      <section className="answer-review-traces"><h4>本题 AI 评价请求</h4>{run?.modelCandidates.some((candidate) => candidate.evaluationTrace) ? run.modelCandidates.filter((candidate) => candidate.evaluationTrace).map((candidate, index) => <AnswerEvaluationTraceButton key={candidate.id} trace={candidate.evaluationTrace} label={`查看第 ${index + 1} 次评价请求`} />) : <p>本条记录没有模型评价请求；不补造历史调用。</p>}</section>
      {!question.qualityAssessments?.length && <section className="structured-review-dimensions"><header><Target size={14} /><h4>旧版覆盖提示 · 非质量等级</h4></header>{question.dimensions.length ? <div>{question.dimensions.map((dimension) => <article key={dimension.dimensionId} className={dimension.coverage}><div><strong>{dimension.label}</strong><span>{dimension.required ? '必考' : '辅助'}</span><em>{COVERAGE_LABELS[dimension.coverage]}</em></div>{dimension.evidenceQuote ? <blockquote><Quote size={12} />{dimension.evidenceQuote}</blockquote> : <p>{dimension.missingContent || '本次回答没有可定位的支撑原句。'}</p>}</article>)}</div> : <div className="structured-review-empty"><p>没有真实回答，不生成任何维度评价。</p></div>}</section>}

      <section className="structured-review-card-facts"><header><ClipboardList size={14} /><h4>能力卡片事实使用情况</h4></header><div>{[
        { kind: 'used', label: '已使用', facts: question.cardFacts.used },
        { kind: 'unused', label: '可用但未表达', facts: question.cardFacts.availableUnused },
        { kind: 'clarify', label: '需要澄清', facts: question.cardFacts.needsClarification }
      ].map(({ kind, label, facts }) => <article className={kind} key={kind}><h5>{label}<span>{facts.length}</span></h5>{facts.length ? facts.map((fact) => <div key={fact.factId}><strong>{fact.cardName} · {fact.text}</strong><small>{fact.sourceLabel}</small><blockquote>{fact.sourceQuote}</blockquote></div>) : <p>本题没有此类卡片事实。</p>}</article>)}</div></section>

      <section className="structured-review-tasks"><header><RefreshCw size={14} /><h4>准备任务回流</h4><span>{question.preparationTaskIds.length} 个</span></header>{question.preparationTaskIds.length ? <div>{question.preparationTaskIds.map((id) => { const task = tasks.find((item) => item.id === id); return task ? <article key={id}><div><strong>{task.title}</strong><p>{task.reason}</p></div><span>{task.status === 'completed' ? '已完成' : task.status === 'dismissed' ? '已忽略' : `待处理 · 命中 ${task.occurrences.length} 次`}</span></article> : null })}</div> : <p>本题没有需要回流的准备任务。</p>}</section>
    </div>}
  </article>
}
