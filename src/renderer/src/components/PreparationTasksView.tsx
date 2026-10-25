import {
  Archive,
  BadgeCheck,
  CheckCircle2,
  ChevronRight,
  CircleDashed,
  ClipboardCheck,
  FileQuestion,
  Filter,
  ListChecks,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  X
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useRetainedState } from '../services/useRetainedState'
import { useDismissOnRouteLeave } from '../services/navigationHistory'
import {
  createPreparationArtifact,
  createUserPreparationTask,
  sortPreparationTasks
} from '../../../shared/preparationTasks'
import type {
  AnswerLength,
  InterviewProject,
  PreparationArtifactType,
  PreparationTask,
  PreparationTaskStatus,
  PreparationTaskType
} from '../../../shared/types'
import { useAppStore } from '../store/appStore'

const TYPE_LABELS: Record<PreparationTaskType, string> = {
  'fact-completion': '事实补全',
  'answer-preparation': '回答准备',
  'expression-practice': '表达练习',
  'environment-check': '环境检查'
}

const STATUS_LABELS: Record<PreparationTaskStatus, string> = {
  pending: '待开始', 'in-progress': '进行中', completed: '已完成', dismissed: '已忽略'
}

function defaultCriteria(type: PreparationTaskType): string {
  if (type === 'fact-completion') return '确认对应真实事实，或明确记录目前没有可用信息；必须保存完成产物。'
  if (type === 'answer-preparation') return '保存与题目、能力依据和目标时长绑定的回答材料。'
  if (type === 'expression-practice') return '完成一次真实语音练习，并保存本题复盘。'
  return '系统音频、麦克风、语音识别和回答模型全部检查成功。'
}

function artifactTypeFor(task: PreparationTask, noInformation: boolean): PreparationArtifactType {
  if (task.type === 'fact-completion') return noInformation ? 'no-information' : 'fact-confirmation'
  if (task.type === 'answer-preparation') return 'answer-material'
  if (task.type === 'expression-practice') return 'practice-session'
  return 'environment-check'
}

export function PreparationTasksView({
  project,
  focusJobCapabilityId = '',
  onOpenCard,
  onOpenMatrix,
  onPractice
}: {
  project: InterviewProject
  focusJobCapabilityId?: string
  onOpenCard?(id: string): void
  onOpenMatrix?(): void
  onPractice?(): void
}): JSX.Element {
  const allTasks = useAppStore((state) => state.preparationTasks)
  const allCards = useAppStore((state) => state.capabilityCards)
  const allCapabilities = useAppStore((state) => state.jobCapabilities)
  const regenerate = useAppStore((state) => state.regeneratePreparationTasks)
  const addTask = useAppStore((state) => state.addPreparationTask)
  const completeTask = useAppStore((state) => state.completePreparationTask)
  const updateStatus = useAppStore((state) => state.updatePreparationTaskStatus)
  const cards = useMemo(() => allCards.filter((card) => card.projectId === project.id), [allCards, project.id])
  const matrix = useMemo(() => allCapabilities.filter((item) => item.projectId === project.id), [allCapabilities, project.id])
  const tasks = useMemo(() => sortPreparationTasks(allTasks.filter((task) => task.projectId === project.id)), [allTasks, project.id])
  const [statusFilter, setStatusFilter] = useRetainedState<'all' | PreparationTaskStatus>(`${project.id}:tasks:status`, 'all')
  const [typeFilter, setTypeFilter] = useRetainedState<'all' | PreparationTaskType>(`${project.id}:tasks:type`, 'all')
  const [selectedId, setSelectedId] = useState(() => tasks.find((task) => task.jobCapabilityId === focusJobCapabilityId)?.id ?? tasks[0]?.id ?? '')
  const [message, setMessage] = useState('')
  const [manualOpen, setManualOpen] = useState(false)
  const [artifactOpen, setArtifactOpen] = useState(false)
  useDismissOnRouteLeave('projects', () => { setManualOpen(false); setArtifactOpen(false) })
  const [artifactContent, setArtifactContent] = useRetainedState(`${project.id}:tasks:artifact`, '')
  const [noInformation, setNoInformation] = useState(false)
  const [confirmPersonalFact, setConfirmPersonalFact] = useState(false)
  const [practiceSessionId, setPracticeSessionId] = useState('')
  const [questionReview, setQuestionReview] = useState('')
  const [checks, setChecks] = useState({ systemAudio: false, microphone: false, asr: false, model: false })
  const [draft, setDraft] = useRetainedState(`${project.id}:tasks:manual`, {
    title: '', type: 'fact-completion' as PreparationTaskType, reason: '', completionCriteria: defaultCriteria('fact-completion'),
    question: '', capabilityId: '', targetAnswerLength: 'standard' as AnswerLength
  })
  const filtered = tasks.filter((task) => (statusFilter === 'all' || task.status === statusFilter) && (typeFilter === 'all' || task.type === typeFilter))
  const selected = filtered.find((task) => task.id === selectedId) ?? filtered[0]
  const openCount = tasks.filter((task) => ['pending', 'in-progress'].includes(task.status)).length

  const runGeneration = (): void => {
    try {
      const result = regenerate(project.id)
      const open = result.filter((task) => ['pending', 'in-progress'].includes(task.status))
      const highGapIds = new Set(matrix.filter((item) => item.importance === 'high' && item.evidenceStrength === 'gap').map((item) => item.id))
      const covered = new Set(open.filter((task) => task.jobCapabilityId && highGapIds.has(task.jobCapabilityId)).map((task) => task.jobCapabilityId))
      setSelectedId(open.find((task) => task.jobCapabilityId === focusJobCapabilityId)?.id ?? open[0]?.id ?? result[0]?.id ?? '')
      setMessage(`已按当前快照生成 ${open.length} 个未完成任务；高重要度证据缺口覆盖 ${covered.size}/${highGapIds.size}，重复任务已自动合并。`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '准备任务生成失败。')
    }
  }

  const saveManual = (): void => {
    try {
      const card = cards.find((item) => item.id === draft.capabilityId)
      const capability = matrix.find((item) => item.id === draft.capabilityId)
      const task = createUserPreparationTask({
        project,
        title: draft.title,
        type: draft.type,
        reason: draft.reason,
        completionCriteria: draft.completionCriteria,
        ...(draft.question.trim() ? { question: draft.question } : {}),
        ...(card ? { capabilityCardId: card.id } : {}),
        ...(capability ? { jobCapabilityId: capability.id } : {}),
        ...(draft.type === 'answer-preparation' ? { targetAnswerLength: draft.targetAnswerLength } : {})
      })
      addTask(task)
      setSelectedId(task.id)
      setManualOpen(false)
      setDraft({ title: '', type: 'fact-completion', reason: '', completionCriteria: defaultCriteria('fact-completion'), question: '', capabilityId: '', targetAnswerLength: 'standard' })
      setMessage('已创建用户任务，并保留创建原因与完成标准。')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '任务创建失败。')
    }
  }

  const finishTask = (): void => {
    if (!selected) return
    try {
      const artifact = createPreparationArtifact({
        type: artifactTypeFor(selected, noInformation),
        title: `${selected.title} · 完成产物`,
        content: artifactContent,
        useAsPersonalFact: selected.type === 'fact-completion' && !noInformation && confirmPersonalFact,
        ...(selected.capabilityCardId ? { cardId: selected.capabilityCardId } : {}),
        ...(selected.capabilityFactId ? { factId: selected.capabilityFactId } : {}),
        ...(selected.type === 'expression-practice' ? { practiceSessionId, questionReview } : {}),
        ...(selected.type === 'environment-check' ? { environmentChecks: checks } : {})
      })
      completeTask(selected.id, artifact)
      setArtifactContent('')
      setPracticeSessionId('')
      setQuestionReview('')
      setNoInformation(false)
      setConfirmPersonalFact(false)
      setChecks({ systemAudio: false, microphone: false, asr: false, model: false })
      setArtifactOpen(true)
      setMessage(`已保存完成材料并刷新待办。${selected.capabilityFactId && !noInformation ? '关联原文事实已确认，岗位依据已重算。' : '未新增或伪造能力卡片事实。'}${confirmPersonalFact && !noInformation ? '你核实的补充将作为本项目后续正式回答的依据，可在 AI 请求中查看；不会改写原简历或历史模拟计划。' : '本次材料仅作准备记录，不会自动当成你的真实经历。'}`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '任务尚未达到完成标准。')
    }
  }

  return <section className="preparation-workbench" data-testid="preparation-tasks-workbench">
    <header className="preparation-toolbar">
      <div><span className="eyebrow">证据缺口 → 可完成行动</span><h2>准备任务</h2><p>任务只能来自岗位缺口、能力卡片、复盘或你本人；每项都说明为什么生成、怎样完成以及最终留下什么。</p></div>
      <div><button className="secondary-button" onClick={() => setManualOpen(true)}><Plus size={14} />新建任务</button><button className="primary-button" onClick={runGeneration}><RefreshCw size={14} />{tasks.length ? '刷新任务' : '生成任务'}</button></div>
    </header>
    {message && <div className="notice preparation-message" role="status">{message}</div>}
    <div className="preparation-summary"><span><ListChecks size={14} />未完成 <strong>{openCount}</strong></span><span><CheckCircle2 size={14} />已完成 <strong>{tasks.filter((task) => task.status === 'completed').length}</strong></span><small>当前资料快照 V{project.snapshots.find((item) => item.id === project.currentSnapshotId)?.revision ?? '—'} · 重复刷新不会重复创建未完成任务</small></div>
    {!tasks.length ? <section className="panel preparation-empty"><ClipboardCheck size={31} /><h3>还没有准备任务</h3><p>先生成岗位匹配矩阵和能力卡片，再点击“生成任务”。高重要度证据缺口会被逐项转成可追溯任务。</p><button className="primary-button" onClick={runGeneration}><Sparkles size={15} />生成当前项目任务</button></section> : <>
      <div className="preparation-filters"><Filter size={14} /><label>状态<select aria-label="筛选任务状态" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}><option value="all">全部状态</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label>类型<select aria-label="筛选任务类型" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as typeof typeFilter)}><option value="all">全部类型</option>{Object.entries(TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><small>当前显示 {filtered.length}/{tasks.length}</small></div>
      <div className="preparation-layout">
        <div className="preparation-list" role="list">{filtered.map((task) => <button role="listitem" key={task.id} className={task.id === selected?.id ? 'selected' : ''} onClick={() => { setSelectedId(task.id); setArtifactOpen(false); setArtifactContent(''); setNoInformation(false); setConfirmPersonalFact(false); setPracticeSessionId(''); setQuestionReview(''); setChecks({ systemAudio: false, microphone: false, asr: false, model: false }) }}><span className={`task-status ${task.status}`}>{STATUS_LABELS[task.status]}</span><strong>{task.title}</strong><small>{TYPE_LABELS[task.type]} · {task.priority >= 450 ? '优先补齐' : task.priority >= 250 ? '随后处理' : '按需准备'}</small><em>{task.origin.sourceLabel}</em><ChevronRight size={14} /></button>)}</div>
        {selected ? <article className="preparation-detail" data-testid="preparation-task-detail">
          <header><div><span className={`task-status ${selected.status}`}>{STATUS_LABELS[selected.status]}</span><h3>{selected.title}</h3><p>{TYPE_LABELS[selected.type]} · 创建于 {new Date(selected.createdAt).toLocaleString()}</p></div>{!['completed', 'dismissed'].includes(selected.status) && <div>{selected.status === 'pending' && <button className="secondary-button" onClick={() => updateStatus(selected.id, 'in-progress')}>开始任务</button>}<button className="text-button" onClick={() => updateStatus(selected.id, 'dismissed')}><Archive size={13} />忽略</button></div>}</header>
          <div className="preparation-detail-grid">
            <section><h4><FileQuestion size={14} />为什么生成</h4><p>{selected.reason}</p><dl><div><dt>来源类型</dt><dd>{selected.origin.sourceLabel}</dd></div><div><dt>来源编号</dt><dd>{selected.origin.sourceId}</dd></div><div><dt>资料快照</dt><dd>{selected.projectSnapshotId}</dd></div></dl></section>
            <section><h4><BadgeCheck size={14} />完成标准</h4><p>{selected.completionCriteria}</p><dl>{selected.answerCriterion && <div><dt>本题观察标准</dt><dd>{selected.answerCriterion.dimensionLabel}：{selected.answerCriterion.description}</dd></div>}{selected.question && <div><dt>绑定题目</dt><dd>{selected.question}</dd></div>}{selected.targetAnswerLength && <div><dt>目标回答</dt><dd>{selected.targetAnswerLength === 'brief' ? '简短提示' : selected.targetAnswerLength === 'standard' ? '约 30 秒' : '约 60 秒'}</dd></div>}{selected.capabilityCardId && <div><dt>能力卡片</dt><dd>{cards.find((item) => item.id === selected.capabilityCardId)?.name ?? selected.capabilityCardId}</dd></div>}{selected.jobCapabilityId && <div><dt>岗位能力</dt><dd>{matrix.find((item) => item.id === selected.jobCapabilityId)?.name ?? selected.jobCapabilityId}</dd></div>}</dl></section>
          </div>
          <div className="preparation-action-row">{selected.capabilityCardId && onOpenCard && <button className="secondary-button" onClick={() => onOpenCard(selected.capabilityCardId!)}>核对关联经历</button>}{selected.jobCapabilityId && onOpenMatrix && <button className="secondary-button" onClick={onOpenMatrix}>查看岗位要求</button>}{['answer-preparation', 'expression-practice'].includes(selected.type) && onPractice && <button className="secondary-button" onClick={onPractice}>进入定向练习</button>}</div>
          {selected.occurrences.length > 0 && <section className="preparation-occurrences"><h4><RefreshCw size={14} />复盘命中记录 <small>{selected.occurrences.length} 次</small></h4><div>{selected.occurrences.map((item) => <article key={item.id}><strong>{item.sourceLabel}</strong><span>{item.reason}</span><small>{new Date(item.occurredAt).toLocaleString()}{item.questionId ? ` · 题目 ${item.questionId}` : ''}</small></article>)}</div></section>}
          {selected.status === 'completed' && selected.artifact ? <section className="preparation-artifact"><header><h4><ClipboardCheck size={14} />完成产物</h4><button className="text-button" onClick={() => setArtifactOpen((value) => !value)}>{artifactOpen ? '收起' : '查看完成产物'}</button></header>{artifactOpen && <div data-testid="preparation-artifact-content"><strong>{selected.artifact.title}</strong><p>{selected.artifact.content}</p><small>{new Date(selected.artifact.createdAt).toLocaleString()} · {selected.artifact.type}</small><p className="preparation-impact">{selected.artifact.useAsPersonalFact ? '已由你确认：可用于当前项目、相同资料快照后续的正式回答，不改写原简历或历史答案。' : '作为准备记录保留；未将此材料自动作为新增个人事实发送给模型。'}</p>{selected.artifact.questionReview && <blockquote>{selected.artifact.questionReview}</blockquote>}</div>}</section> : selected.status !== 'dismissed' ? <section className="preparation-completion"><header><div><span className="eyebrow">必须留下产物</span><h4>完成当前任务</h4></div><ShieldCheck size={18} /></header>{selected.type === 'fact-completion' && <label className="task-choice"><input type="checkbox" checked={noInformation} onChange={(event) => setNoInformation(event.target.checked)} /><span><strong>目前没有可用信息</strong><small>选择后仍需说明已核对哪些资料；系统不会补写经历。</small></span></label>}<p className="preparation-impact">{selected.capabilityFactId ? '保存事实确认会更新对应原文事实，重新检查岗位依据与待办。' : '保存后留下可查看的准备材料；不会自动补造经历或提高能力评分。'}</p>{selected.type === 'fact-completion' && !noInformation && <label className="task-choice"><input type="checkbox" checked={confirmPersonalFact} onChange={(event) => setConfirmPersonalFact(event.target.checked)} /><span><strong>我确认这是本人真实事实，可用于本项目后续正式回答</strong><small>默认不选。示例、推测和练习稿不可选；不会改写简历或已锁定的模拟计划。</small></span></label>}<label>完成内容<textarea rows={4} value={artifactContent} placeholder={selected.type === 'fact-completion' ? noInformation ? '例如：已核对主简历和项目资料，目前没有可确认的量化结果。' : '填写你核对来源后确认的真实表述' : '填写本次完成后留下的材料或检查说明'} onChange={(event) => setArtifactContent(event.target.value)} /></label>{selected.type === 'expression-practice' && <><label>语音练习记录编号<input value={practiceSessionId} placeholder="完成真实语音练习后自动生成或手动填入" onChange={(event) => setPracticeSessionId(event.target.value)} /></label><label>本题复盘<textarea rows={3} value={questionReview} placeholder="说明表达清晰度、证据使用和下一次改进点" onChange={(event) => setQuestionReview(event.target.value)} /></label></>}{selected.type === 'environment-check' && <div className="environment-check-grid">{([['systemAudio', '系统音频'], ['microphone', '麦克风'], ['asr', '语音识别'], ['model', '回答模型']] as const).map(([key, label]) => <label key={key}><input type="checkbox" checked={checks[key]} onChange={(event) => setChecks({ ...checks, [key]: event.target.checked })} />{label}<small>{checks[key] ? '检查成功' : '尚未通过'}</small></label>)}</div>}<button className="primary-button" onClick={finishTask}><Save size={14} />保存产物并完成</button></section> : <section className="preparation-dismissed"><CircleDashed size={20} /><p>该任务已忽略。刷新任务时，仍然存在的同一缺口不会自动恢复，避免打扰。</p></section>}
        </article> : <section className="preparation-no-selection"><CircleDashed size={26} /><p>当前筛选下没有任务。</p></section>}
      </div>
    </>}
    {manualOpen && <div className="preparation-dialog-layer" role="dialog" aria-modal="true" aria-label="新建准备任务"><section className="preparation-dialog"><header><div><span className="eyebrow">用户任务</span><h2>新建准备任务</h2><p>说明真实原因和完成标准；系统不会生成没有来源的任务。</p></div><button className="icon-button" aria-label="关闭" onClick={() => setManualOpen(false)}><X size={16} /></button></header><div className="preparation-form"><label>任务类型<select value={draft.type} onChange={(event) => { const type = event.target.value as PreparationTaskType; setDraft({ ...draft, type, completionCriteria: defaultCriteria(type) }) }}>{Object.entries(TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label>任务标题<input autoFocus value={draft.title} placeholder="例如：补充客服智能体项目中的个人行动" onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label><label className="wide">创建原因<textarea rows={3} value={draft.reason} placeholder="说明为什么现在需要准备这项内容" onChange={(event) => setDraft({ ...draft, reason: event.target.value })} /></label><label className="wide">完成标准<textarea rows={3} value={draft.completionCriteria} onChange={(event) => setDraft({ ...draft, completionCriteria: event.target.value })} /></label>{['answer-preparation', 'expression-practice'].includes(draft.type) && <label className="wide">绑定题目<input value={draft.question} placeholder="输入需要准备或练习的具体题目" onChange={(event) => setDraft({ ...draft, question: event.target.value })} /></label>}{draft.type === 'answer-preparation' && <><label>能力依据<select value={draft.capabilityId} onChange={(event) => setDraft({ ...draft, capabilityId: event.target.value })}><option value="">请选择能力卡片或岗位能力</option><optgroup label="能力卡片">{cards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}</optgroup><optgroup label="岗位能力">{matrix.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup></select></label><label>目标回答时长<select value={draft.targetAnswerLength} onChange={(event) => setDraft({ ...draft, targetAnswerLength: event.target.value as AnswerLength })}>{ANSWER_DETAIL_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label></>}</div><footer><button className="secondary-button" onClick={() => setManualOpen(false)}>取消</button><button className="primary-button" onClick={saveManual}><Plus size={14} />创建任务</button></footer></section></div>}
  </section>
}
import { ANSWER_DETAIL_OPTIONS } from "../../../shared/answerDetail"
