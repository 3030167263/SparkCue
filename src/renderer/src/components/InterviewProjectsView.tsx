import {
  AlertTriangle,
  ArrowLeft,
  BriefcaseBusiness,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Clock3,
  FileCheck2,
  FileText,
  Layers3,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Target,
  Trash2,
  X
} from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { assessDocument } from '../../../shared/documentReview'
import {
  createInterviewProject,
  rebindInterviewProject,
  validateInterviewProject,
  type InterviewProjectDraft
} from '../../../shared/interviewProjects'
import type { InterviewProject, KnowledgeDocument } from '../../../shared/types'
import { useAppStore } from '../store/appStore'
import { CapabilityCardsView } from './CapabilityCardsView'
import { JobCapabilityMatrixView } from './JobCapabilityMatrixView'
import { PreparationTasksView } from './PreparationTasksView'
import { DirectedPracticeView } from './DirectedPracticeView'
import { SimulationWorkspaceView } from './SimulationRunView'
import { useNavigationField, useDismissOnRouteLeave } from '../services/navigationHistory'
import { navigateRoute } from '../services/navigation'

type ProjectSection = 'overview' | 'cards' | 'matrix' | 'tasks' | 'practice' | 'simulation' | 'sessions'

const STEPS = ['公司与岗位', '轮次与日期', '主简历', '本场 JD', '补充资料', '可读校验', '确认创建']

const SECTION_HELP: Record<ProjectSection, { purpose: string; result: string; next?: ProjectSection; nextLabel?: string }> = {
  overview: { purpose: '先确认这场面试用哪份简历和哪个岗位。', result: '下面按你要完成的事情给出入口，不要求依次通关。' },
  cards: { purpose: '把你做过的事整理成可用于回答的真实素材。', result: '扫描后核对角色、行动和结果；确认后才作为个人证据。', next: 'matrix', nextLabel: '下一步：看岗位要求' },
  matrix: { purpose: '看清岗位需要什么，以及你有哪些真实例子。', result: '没有依据不等于没有能力；先区分未整理、待确认和暂缺材料。', next: 'tasks', nextLabel: '下一步：补齐材料' },
  tasks: { purpose: '一次补齐一个事实或准备一份回答材料。', result: '保存后说明更新范围；普通备注不会自动变成真实经历。', next: 'practice', nextLabel: '下一步：练习表达' },
  practice: { purpose: '集中练一个方向，回答 3～5 题后看逐题反馈。', result: '题目显示在屏幕上；你用键盘或麦克风作答，不代替你回答。', next: 'simulation', nextLabel: '下一步：整场模拟' },
  simulation: { purpose: '核对整场计划，再像面试一样逐题作答与追答。', result: '主问题为资料驱动的结构化题；提交实际回答后评估并按缺口追问。' },
  sessions: { purpose: '回看这场真实面试的提问、AI 建议和本人回答。', result: '正式记录与练习、模拟分开保存。' }
}

function emptyDraft(): InterviewProjectDraft {
  return {
    companyName: '',
    targetRole: '',
    round: '初试',
    primaryResumeId: '',
    supplementaryResumeIds: [],
    jobDescriptionId: '',
    workMaterialIds: []
  }
}

function draftFromProject(project: InterviewProject): InterviewProjectDraft {
  return {
    name: project.name,
    companyName: project.companyName,
    targetRole: project.targetRole === '待确认岗位' ? '' : project.targetRole,
    round: project.round,
    interviewDate: project.interviewDate,
    primaryResumeId: project.binding.primaryResumeId,
    supplementaryResumeIds: [...project.binding.supplementaryResumeIds],
    jobDescriptionId: project.binding.jobDescriptionId,
    workMaterialIds: [...project.workMaterialIds]
  }
}

function dateInputValue(timestamp?: number): string {
  return timestamp ? new Date(timestamp).toISOString().slice(0, 10) : ''
}

function findDocument(documents: KnowledgeDocument[], id: string): KnowledgeDocument | undefined {
  return documents.find((item) => item.id === id)
}

export function InterviewProjectsView({
  onStartInterview,
  onOpenHistory
}: {
  onStartInterview(projectId: string): void
  onOpenHistory(projectId: string): void
}): JSX.Element {
  const projects = useAppStore((state) => state.projects)
  const documents = useAppStore((state) => state.documents)
  const sessions = useAppStore((state) => state.sessions)
  const createProject = useAppStore((state) => state.createProject)
  const updateProject = useAppStore((state) => state.updateProject)
  const removeProject = useAppStore((state) => state.removeProject)
  const regeneratePreparationTasks = useAppStore((state) => state.regeneratePreparationTasks)
  const [selectedId] = useNavigationField('projects', 'projectId', projects[0]?.id ?? '')
  const setSelectedId = (projectId: string): void => navigateRoute({ destination: 'projects', section: 'overview', fields: { projectId } })
  const [section, setSection] = useNavigationField<ProjectSection>('projects', 'section', 'overview')
  const [wizardOpen, setWizardOpen] = useState(false)
  useDismissOnRouteLeave('projects', () => setWizardOpen(false))
  const [editingId, setEditingId] = useState('')
  const [step, setStep] = useState(0)
  const [draft, setDraft] = useState<InterviewProjectDraft>(emptyDraft)
  const [message, setMessage] = useState('')
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const [focusCapabilityCardId, setFocusCapabilityCardId] = useState('')
  const [focusJobCapabilityId, setFocusJobCapabilityId] = useState('')
  const selected = projects.find((item) => item.id === selectedId) ?? projects[0]
  const detailRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => { if (detailRef.current) detailRef.current.scrollTop = 0 }, [section, selected?.id])
  const resumes = documents.filter((item) => item.type === 'resume')
  const jds = documents.filter((item) => item.type === 'job-description')
  const materials = documents.filter((item) => ['project', 'portfolio', 'other'].includes(item.type))

  const openCreate = (): void => {
    setDraft(emptyDraft())
    setEditingId('')
    setStep(0)
    setMessage('')
    setWizardOpen(true)
  }
  const openEdit = (project: InterviewProject): void => {
    setDraft(draftFromProject(project))
    setEditingId(project.id)
    setStep(0)
    setMessage('')
    setWizardOpen(true)
  }
  const saveProject = (): void => {
    try {
      const project = editingId
        ? rebindInterviewProject(projects.find((item) => item.id === editingId)!, documents, draft)
        : createInterviewProject(documents, draft)
      if (editingId) updateProject(editingId, project)
      else createProject(project)
      setSelectedId(project.id)
      setWizardOpen(false)
      setMessage(editingId ? '已创建新的项目资料快照并重新分析，旧快照仍可查看。' : '面试项目已创建，资料版本已固定。')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '项目保存失败。')
    }
  }

  if (!projects.length && !wizardOpen) {
    return <div className="page projects-page"><header className="page-header"><div><span className="eyebrow">面试准备工作台</span><h1>面试项目</h1><p>为每一个公司和岗位固定简历、JD 与作品版本，后续练习、模拟和复盘都不会串项目。</p></div><button className="primary-button" onClick={openCreate}><Plus size={15} />新建项目</button></header><section className="panel empty-panel project-empty"><BriefcaseBusiness size={34} /><h2>还没有面试项目</h2><p>准备好一份主简历和一份 JD 后，可以用 7 个明确步骤建立第一个项目。</p><button className="primary-button" onClick={openCreate}><Plus size={15} />创建第一个项目</button></section>{wizardOpen && <ProjectWizard {...{ draft, setDraft, step, setStep, documents, resumes, jds, materials, editing: Boolean(editingId), onClose: () => setWizardOpen(false), onSave: saveProject, message }} />}</div>
  }

  return <div className="projects-workbench" data-testid="interview-projects-workbench">
    <aside className="project-list-panel">
      <header><div><span className="eyebrow">本地项目</span><h1>面试准备</h1></div><button className="icon-button" aria-label="新建面试项目" title="新建面试项目" onClick={openCreate}><Plus size={16} /></button></header>
      <div className="project-list">{projects.map((project) => <button key={project.id} className={project.id === selected?.id ? 'selected' : ''} onClick={() => { setSelectedId(project.id); setDeleteConfirm(false); setMessage('') }}><span className={`project-status-dot ${project.status}`} /><div><strong>{project.name}</strong><small>{project.companyName} · {project.round}</small><em>{project.status === 'ready' ? '资料可读取' : project.status === 'blocked' ? '资料阻断' : '待重新分析'}</em></div><ChevronRight size={14} /></button>)}</div>
    </aside>
    <main ref={detailRef} className="project-detail-panel">{selected && <>
      <header className="project-detail-header"><div><span className="eyebrow">面试项目 · 仅保存在本机</span><h1 title={`${selected.name} · ${selected.companyName} · ${selected.targetRole} · ${selected.round}${selected.interviewDate ? ` · ${new Date(selected.interviewDate).toLocaleDateString()}` : ''}`}>{selected.name}</h1><p title={`${selected.companyName} · ${selected.targetRole} · ${selected.round}`}>{selected.companyName} · {selected.targetRole} · {selected.round}{selected.interviewDate ? ` · ${new Date(selected.interviewDate).toLocaleDateString()}` : ''}</p></div><div><button className="secondary-button" onClick={() => openEdit(selected)}><Pencil size={13} />更换资料/编辑</button><button className="primary-button" disabled={selected.status !== 'ready'} title={selected.status !== 'ready' ? selected.issues.join(' ') : '使用项目当前快照进入实时面试'} onClick={() => onStartInterview(selected.id)}><Play size={14} />开始正式面试</button></div></header>
      {message && <div className="notice project-notice">{message}</div>}
      {selected.status !== 'ready' && <div className="project-blocked-banner" role="alert"><AlertTriangle size={16} /><div><strong>项目尚不可开始</strong><span>{selected.issues.join('；')}</span><small>历史资料快照仍保留，请更换绑定资料后重新分析。</small></div></div>}
      <div className="project-section-tabs" role="tablist" aria-label="面试项目功能">{([
        ['overview', '总览'], ['cards', '能力卡片'], ['matrix', '岗位匹配'], ['tasks', '准备任务'], ['practice', '定向练习'], ['simulation', '模拟面试'], ['sessions', '正式记录']
      ] as Array<[ProjectSection, string]>).map(([id, label]) => <button role="tab" aria-selected={section === id} key={id} className={section === id ? 'active' : ''} onClick={() => { setSection(id); setMessage('') }}>{label}</button>)}</div>
      {section !== 'overview' && <section className="preparation-page-guide">{section === 'practice' || section === 'simulation'
        ? <details className="preparation-guide-details"><summary><strong>{SECTION_HELP[section].purpose}</strong><span>查看说明</span></summary><p>{SECTION_HELP[section].result}</p></details>
        : <div><strong>{SECTION_HELP[section].purpose}</strong><p>{SECTION_HELP[section].result}</p></div>}{SECTION_HELP[section].next && <button className="text-button" onClick={() => setSection(SECTION_HELP[section].next!)}>{SECTION_HELP[section].nextLabel}<ChevronRight size={14} /></button>}</section>}
      {section === 'overview'
        ? <ProjectOverview project={selected} documents={documents} sessions={sessions} onSection={setSection} />
        : section === 'cards'
          ? <CapabilityCardsView key={selected.id} project={selected} focusCardId={focusCapabilityCardId} />
          : section === 'matrix'
            ? <JobCapabilityMatrixView
                key={selected.id}
                project={selected}
                onOpenCard={(cardId) => { setFocusCapabilityCardId(cardId); setSection('cards') }}
                onCreateTask={(capability) => {
                  const tasks = regeneratePreparationTasks(selected.id)
                  setFocusJobCapabilityId(capability.id)
                  setMessage(`已将“${capability.name}”的证据缺口纳入准备任务；当前项目共有 ${tasks.filter((task) => ['pending', 'in-progress'].includes(task.status)).length} 个未完成任务。`)
                  setSection('tasks')
                }}
              />
            : section === 'tasks'
              ? <PreparationTasksView key={selected.id} project={selected} focusJobCapabilityId={focusJobCapabilityId} onOpenCard={(id) => { setFocusCapabilityCardId(id); setSection('cards') }} onOpenMatrix={() => setSection('matrix')} onPractice={() => setSection('practice')} />
              : section === 'practice'
              ? <DirectedPracticeView key={selected.id} project={selected} />
              : section === 'simulation'
                ? <SimulationWorkspaceView key={selected.id} project={selected} />
              : <ProjectModulePlaceholder section={section} project={selected} onStartInterview={onStartInterview} onOpenHistory={onOpenHistory} />}
      <footer className="project-danger-zone"><button className={`secondary-button danger-action ${deleteConfirm ? 'confirm' : ''}`} onClick={() => { if (!deleteConfirm) { setDeleteConfirm(true); setMessage('删除项目不会删除资料和历史面试；请再次点击确认。'); return } removeProject(selected.id); setSelectedId(projects.find((item) => item.id !== selected.id)?.id ?? ''); setDeleteConfirm(false); setMessage('') }}><Trash2 size={13} />{deleteConfirm ? '确认删除项目' : '删除项目'}</button></footer>
    </>}</main>
    {wizardOpen && <ProjectWizard {...{ draft, setDraft, step, setStep, documents, resumes, jds, materials, editing: Boolean(editingId), onClose: () => setWizardOpen(false), onSave: saveProject, message }} />}
  </div>
}

function ProjectOverview({ project, documents, sessions, onSection }: { project: InterviewProject; documents: KnowledgeDocument[]; sessions: ReturnType<typeof useAppStore.getState>['sessions']; onSection(section: ProjectSection): void }): JSX.Element {
  const currentSnapshot = project.snapshots.find((item) => item.id === project.currentSnapshotId)
  const openTaskCount = useAppStore((state) => state.preparationTasks.filter((task) => task.projectId === project.id && ['pending', 'in-progress'].includes(task.status)).length)
  const stats: Array<{ id: ProjectSection; label: string; value: number; detail: string }> = [
    { id: 'cards', label: '能力卡片', value: project.links.capabilityCardIds.length, detail: '经历候选，核对后可用' },
    { id: 'matrix', label: '岗位匹配', value: project.links.jobMatrixIds.length, detail: 'JD 要求与个人依据' },
    { id: 'tasks', label: '未完成任务', value: openTaskCount, detail: '待准备的缺口与练习' },
    { id: 'practice', label: '最近练习', value: project.links.practiceSessionIds.length, detail: '定向练习记录' },
    { id: 'simulation', label: '模拟面试', value: project.links.simulationPlanIds.length + project.links.simulationSessionIds.length, detail: '已确认计划与模拟记录' },
    { id: 'sessions', label: '正式面试', value: project.links.formalSessionIds.length, detail: '已保存的面试与复盘' }
  ]
  return <div className="project-overview">
    <PreparationJourney project={project} onSection={onSection} />
    <section className="project-stat-grid">{stats.map((item) => <button key={item.id} onClick={() => onSection(item.id)}><span>{item.label}</span><strong>{item.value}</strong><small>{item.detail}</small><ChevronRight size={14} /></button>)}</section>
    <div className="project-overview-columns"><section className="panel project-binding-card"><header><div><span className="eyebrow">当前固定版本</span><h2>资料快照 V{currentSnapshot?.revision ?? '—'}</h2></div><FileCheck2 size={21} /></header>{currentSnapshot ? <div className="project-document-list"><ProjectDocumentRow label="主简历" document={currentSnapshot.primaryResume} live={Boolean(findDocument(documents, currentSnapshot.primaryResume.id))} /><ProjectDocumentRow label="本场 JD" document={currentSnapshot.jobDescription} live={Boolean(findDocument(documents, currentSnapshot.jobDescription.id))} />{currentSnapshot.supplementaryResumes.map((item) => <ProjectDocumentRow key={item.id} label="补充简历" document={item} live={Boolean(findDocument(documents, item.id))} />)}{currentSnapshot.workMaterials.map((item) => <ProjectDocumentRow key={item.id} label={item.type === 'portfolio' ? '作品资料' : '项目资料'} document={item} live={Boolean(findDocument(documents, item.id))} />)}</div> : <p>当前快照缺失，请重新分析项目。</p>}</section><section className="panel project-snapshot-card"><header><div><span className="eyebrow">版本历史</span><h2>{project.snapshots.length} 个不可变快照</h2></div><Layers3 size={21} /></header><div>{[...project.snapshots].reverse().map((snapshot) => <article key={snapshot.id}><strong>V{snapshot.revision}</strong><span>{snapshot.reason === 'created' ? '创建项目' : snapshot.reason === 'binding-changed' ? '更换资料并重新分析' : '重新分析'}</span><small>{new Date(snapshot.capturedAt).toLocaleString()}</small></article>)}</div></section></div>
    {project.links.formalSessionIds.length > 0 && <section className="panel project-recent-sessions"><header><h2>最近正式面试</h2><button className="text-button" onClick={() => onSection('sessions')}>查看全部</button></header>{project.links.formalSessionIds.slice(-3).reverse().map((id) => { const session = sessions.find((item) => item.id === id); return session ? <div key={id}><strong>{session.title}</strong><span>{new Date(session.startedAt).toLocaleString()}</span></div> : null })}</section>}
  </div>
}

function PreparationJourney({ project, onSection }: { project: InterviewProject; onSection(section: ProjectSection): void }): JSX.Element {
  const state = useAppStore()
  const cards = state.capabilityCards.filter((card) => card.projectId === project.id && card.projectSnapshotId === project.currentSnapshotId && !['rejected', 'source-stale'].includes(card.status))
  const confirmed = cards.filter((card) => ['confirmed', 'partial'].includes(card.status)).length
  const requirements = state.jobCapabilities.filter((row) => row.projectId === project.id && row.projectSnapshotId === project.currentSnapshotId && row.sourceLevel !== 'general-framework').length
  const open = state.preparationTasks.filter((task) => task.projectId === project.id && ['pending', 'in-progress'].includes(task.status)).length
  const steps: Array<{ id: ProjectSection; title: string; status: string }> = [
    { id: 'cards', title: '整理经历', status: cards.length ? `${confirmed}/${cards.length} 张已核对或部分核对` : '先扫描本场资料' },
    { id: 'matrix', title: '看岗位要求', status: requirements ? `${requirements} 项本场岗位要求` : '尚未拆解本场 JD' },
    { id: 'tasks', title: '补齐材料', status: open ? `${open} 个待办` : '无待办不等于准备充分' },
    { id: 'practice', title: '练习表达', status: '一次练一个方向，键盘或语音作答' },
    { id: 'simulation', title: '整场模拟', status: '核对计划后逐题作答与追问' }
  ]
  return <section className="preparation-journey"><h2>这场面试，我该怎么准备？</h2><p>资料可读取不等于经历已经核对。可按需要直接进入任一步，顶部入口仍可快捷切换。</p><div>{steps.map((step, index) => <button key={step.id} onClick={() => onSection(step.id)}><b>{index + 1}</b><strong>{step.title}</strong><small>{step.status}</small><ChevronRight size={14} /></button>)}</div></section>
}

function ProjectDocumentRow({ label, document, live }: { label: string; document: InterviewProject['snapshots'][number]['primaryResume']; live: boolean }): JSX.Element {
  return <div><span>{label}</span><strong>{document.shortId} · V{document.version} · {document.name}</strong><small className={live ? 'available' : 'snapshot-only'}>{live ? '资料库可用' : '仅历史快照可用'}</small></div>
}

function ProjectModulePlaceholder({ section, project, onStartInterview, onOpenHistory }: { section: Exclude<ProjectSection, 'overview' | 'cards' | 'matrix' | 'tasks' | 'practice'>; project: InterviewProject; onStartInterview(projectId: string): void; onOpenHistory(projectId: string): void }): JSX.Element {
  const config: Record<Exclude<ProjectSection, 'overview' | 'cards' | 'matrix' | 'tasks' | 'practice'>, { title: string; copy: string; action: string }> = {
    simulation: { title: '结构化模拟面试', copy: '使用当前 JD、能力卡片与时间预算生成可预览的模拟计划。', action: '准备模拟' },
    sessions: { title: '正式面试记录', copy: `当前项目已关联 ${project.links.formalSessionIds.length} 场正式面试，每场都保留启动时的项目和资料快照。`, action: '打开历史复盘' }
  }
  const item = config[section]
  return <section className="panel project-module-placeholder"><Target size={30} /><span className="eyebrow">项目内独立空间</span><h2>{item.title}</h2><p>{item.copy}</p><div>{section === 'simulation' ? <button className="secondary-button" disabled title="该能力将在后续阶段接入">{item.action}</button> : section === 'sessions' ? <><button className="secondary-button" onClick={() => onOpenHistory(project.id)}>{item.action}</button><button className="primary-button" disabled={project.status !== 'ready'} onClick={() => onStartInterview(project.id)}><Play size={14} />开始新面试</button></> : <button className="secondary-button" disabled>{item.action}</button>}</div></section>
}

function ProjectWizard({ draft, setDraft, step, setStep, documents, resumes, jds, materials, editing, onClose, onSave, message }: {
  draft: InterviewProjectDraft
  setDraft(value: InterviewProjectDraft | ((current: InterviewProjectDraft) => InterviewProjectDraft)): void
  step: number
  setStep(value: number | ((current: number) => number)): void
  documents: KnowledgeDocument[]
  resumes: KnowledgeDocument[]
  jds: KnowledgeDocument[]
  materials: KnowledgeDocument[]
  editing: boolean
  onClose(): void
  onSave(): void
  message: string
}): JSX.Element {
  const validation = useMemo(() => validateInterviewProject(documents, draft), [documents, draft])
  const canContinue = step === 0 ? Boolean(draft.companyName.trim()) : step === 1 ? Boolean(draft.round.trim()) : step === 2 ? Boolean(draft.primaryResumeId) : step === 3 ? Boolean(draft.jobDescriptionId) : step === 5 ? validation.ok : true
  const toggle = (key: 'supplementaryResumeIds' | 'workMaterialIds', id: string): void => setDraft((current) => ({ ...current, [key]: current[key].includes(id) ? current[key].filter((value) => value !== id) : [...current[key], id] }))
  return createPortal(<div className="project-wizard-layer" role="dialog" aria-modal="true" aria-label={editing ? '编辑面试项目' : '新建面试项目'}><section className="project-wizard" data-testid="project-wizard">
    <header><div><span className="eyebrow">{editing ? '新建资料快照' : '新建面试项目'}</span><h2>{STEPS[step]}</h2><p>步骤 {step + 1}/7 · 按固定顺序完成，不会在后台静默更换资料版本。</p></div><button className="icon-button" onClick={onClose} aria-label="关闭"><X size={17} /></button></header>
    <div className="project-wizard-progress">{STEPS.map((label, index) => <span key={label} className={index === step ? 'active' : index < step ? 'done' : ''}><i>{index < step ? <CheckCircle2 size={12} /> : index + 1}</i><b>{label}</b></span>)}</div>
    <div className="project-wizard-body">
      {step === 0 && <div className="project-form-grid"><label>公司名称 <em>必填</em><input autoFocus value={draft.companyName} placeholder="例如：星河科技" onChange={(event) => setDraft({ ...draft, companyName: event.target.value })} /><small>只使用你输入的内容或 JD 元数据，不联网补全。</small></label><label>目标岗位 <span>选填</span><input value={draft.targetRole} placeholder="留空时尝试使用 JD 岗位名称" onChange={(event) => setDraft({ ...draft, targetRole: event.target.value })} /></label></div>}
      {step === 1 && <div className="project-form-grid"><label>面试轮次 <em>必填</em><input autoFocus value={draft.round} placeholder="例如：初试 / 二面 / HR 面" onChange={(event) => setDraft({ ...draft, round: event.target.value })} /></label><label>计划面试日期 <span>选填</span><input type="date" value={dateInputValue(draft.interviewDate)} onChange={(event) => setDraft({ ...draft, interviewDate: event.target.value ? new Date(`${event.target.value}T12:00:00`).getTime() : undefined })} /></label></div>}
      {step === 2 && <DocumentChoice title="选择 1 份主简历" documents={resumes} selected={[draft.primaryResumeId]} radio onToggle={(id) => setDraft({ ...draft, primaryResumeId: id, supplementaryResumeIds: draft.supplementaryResumeIds.filter((value) => value !== id) })} empty="资料库中还没有简历。请先到资料库导入并确认识别结果。" />}
      {step === 3 && <DocumentChoice title="选择 1 份 JD" documents={jds} selected={[draft.jobDescriptionId]} radio onToggle={(id) => setDraft({ ...draft, jobDescriptionId: id })} empty="资料库中还没有 JD。请先导入职位描述。" />}
      {step === 4 && <div className="project-supplement-step"><DocumentChoice title="补充简历（选填）" documents={resumes.filter((item) => item.id !== draft.primaryResumeId)} selected={draft.supplementaryResumeIds} onToggle={(id) => toggle('supplementaryResumeIds', id)} empty="没有其他可选简历。" /><DocumentChoice title="项目/作品资料（可多选）" documents={materials} selected={draft.workMaterialIds} onToggle={(id) => toggle('workMaterialIds', id)} empty="暂无项目或作品资料，可稍后再补充。" /></div>}
      {step === 5 && <div className="project-readiness-check"><header><FileCheck2 size={23} /><div><h3>资料可读与绑定校验</h3><p>只在本地检查当前选中的精确版本。</p></div></header>{validation.ok ? <div className="project-check-success"><CheckCircle2 size={17} /><strong>必需资料齐全且可读</strong><span>创建后会形成不可变的 V1 快照。</span></div> : <ul>{validation.issues.map((issue) => <li key={issue}><AlertTriangle size={13} />{issue}</li>)}</ul>}<div className="project-readiness-files">{[validation.primaryResume, validation.jobDescription, ...validation.supplementaryResumes, ...validation.workMaterials].filter(Boolean).map((item) => <span key={item!.id}><b>{item!.shortId || item!.name}</b>{assessDocument(item!).readiness === 'ready' ? '可读' : '需要注意'}</span>)}</div></div>}
      {step === 6 && <div className="project-confirmation"><h3>{editing ? '确认创建新快照并重新分析' : '确认创建项目'}</h3><dl><div><dt>公司/岗位</dt><dd>{draft.companyName} · {draft.targetRole || findDocument(documents, draft.jobDescriptionId)?.metadata?.jobDescription?.jobTitle || '待确认岗位'}</dd></div><div><dt>轮次</dt><dd>{draft.round}</dd></div><div><dt>主简历</dt><dd>{findDocument(documents, draft.primaryResumeId)?.shortId}</dd></div><div><dt>JD</dt><dd>{findDocument(documents, draft.jobDescriptionId)?.shortId}</dd></div><div><dt>补充资料</dt><dd>{draft.supplementaryResumeIds.length + draft.workMaterialIds.length} 份</dd></div></dl><p><AlertTriangle size={14} />{editing ? '这会新增一个项目资料快照，不会覆盖历史快照。' : '后续能力卡片、岗位矩阵、练习、模拟和正式会话将与该项目隔离。'}</p>{message && <div className="error-banner">{message}</div>}</div>}
    </div>
    <footer><button className="secondary-button" disabled={step === 0} onClick={() => setStep((current) => Math.max(0, current - 1))}><ArrowLeft size={14} />上一步</button>{step < STEPS.length - 1 ? <button className="primary-button" disabled={!canContinue} onClick={() => setStep((current) => Math.min(STEPS.length - 1, current + 1))}>下一步<ChevronRight size={14} /></button> : <button className="primary-button" disabled={!validation.ok} onClick={onSave}>{editing ? <RotateCcw size={14} /> : <CheckCircle2 size={14} />}{editing ? '创建快照并重新分析' : '确认创建项目'}</button>}</footer>
  </section></div>, globalThis.document.body)
}

function DocumentChoice({ title, documents, selected, radio = false, onToggle, empty }: { title: string; documents: KnowledgeDocument[]; selected: string[]; radio?: boolean; onToggle(id: string): void; empty: string }): JSX.Element {
  return <section className="project-document-choice"><h3>{title}</h3>{documents.length ? <div>{documents.map((document) => { const assessment = assessDocument(document); return <label key={document.id} className={selected.includes(document.id) ? 'selected' : ''}><input type={radio ? 'radio' : 'checkbox'} checked={selected.includes(document.id)} onChange={() => onToggle(document.id)} /><FileText size={17} /><span><strong>{document.shortId || document.id} · V{document.version || 1}</strong><b>{document.name}</b><small>{assessment.label} · {document.content.length.toLocaleString()} 字</small></span></label> })}</div> : <p>{empty}</p>}</section>
}
