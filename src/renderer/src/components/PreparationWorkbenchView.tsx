import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LoaderCircle } from 'lucide-react'
import { useAppStore } from '../store/appStore'
import { PurposeModelPicker } from './ModelPicker'
import { DEFAULT_PREPARATION_OPTIONS, PREPARATION_MODULES, preparationModuleRecovery } from '../../../shared/preparationWorkbench'
import type { PreparationDraft, PreparationInsight, PreparationModuleId, PreparationOptions, PreparationQuestion, PreparationRun, PreparationWorkspace } from '../../../shared/preparationWorkbench'
import type { GenerateAnswerRequest } from '../../../shared/types'
import type { PreparationPracticeAttempt, PreparationPracticeDraft } from '../../../shared/preparationPractice'
import { currentPromptConfiguration } from '../../../shared/promptConfiguration'
import { createInterviewProject } from '../../../shared/interviewProjects'
import { analyzeInterviewBinding } from '../../../shared/interviewBinding'
import { purposeModel } from '../../../shared/modelCatalog'
import { rankEvidence } from '../services/knowledge'
import { navigateRoute } from '../services/navigation'
import { useDismissOnRouteLeave, useNavigationField } from '../services/navigationHistory'
import { PreparationQuestionPractice } from './PreparationQuestionPractice'
import { preparationFailureGuide, type PreparationFailureCode } from '../../../shared/preparationFailure'
const SECTIONS = { materials: '本场资料', model: '模型与规则', company: '公司信息', questions: '能力与预测题', trial: '试答' } as const
const inFlight = (run?: PreparationRun): boolean => Boolean(run && ['preparing', 'searching', 'generating', 'repairing'].includes(run.phase))
const PHASE = { preparing: '核对资料', searching: '搜索公司信息', generating: '正在分析', repairing: '正在修复', complete: '准备完成', partial: '部分完成', failed: '准备失败', cancelled: '已取消' }

export function PreparationWorkbenchView({ onStartInterview, onOpenHistory }: { onStartInterview(id: string): void; onOpenHistory(id: string): void }): JSX.Element {
  const documents = useAppStore((state) => state.documents), settings = useAppStore((state) => state.settings), providers = useAppStore((state) => state.providers), prompts = useAppStore((state) => state.promptWorkspace)
  const store = { ...useAppStore.getState(), documents, settings, providers, promptWorkspace: prompts }
  const fresh = (): PreparationDraft => ({ id: crypto.randomUUID(), company: '', role: '', round: '业务面', primaryResumeId: documents.find((row) => row.type === 'resume')?.id ?? '', jobDescriptionId: documents.find((row) => row.type === 'job-description')?.id ?? '', materialIds: [] })
  const [workspace, setWorkspace] = useState<PreparationWorkspace>(), [draft, setDraft] = useState<PreparationDraft>(fresh), [options, setOptions] = useState<PreparationOptions>({ ...DEFAULT_PREPARATION_OPTIONS })
  const [section, setSection] = useNavigationField<string>('projects', 'section', 'materials')
  const [run, setRun] = useState<PreparationRun>(), [feedback, setFeedback] = useState(''), [error, setError] = useState(''), [saving, setSaving] = useState(false), [starting, setStarting] = useState(false)
  const [changing, setChanging] = useState<{ questionId: string; requestId: string; startedAt: number }>(), [changeElapsed, setChangeElapsed] = useState(0), [changeError, setChangeError] = useState('')
  const [failureOpen, setFailureOpen] = useState(false), [streams, setStreams] = useState<Record<string, string>>({})
  const loaded = useRef(false), selected = useRef(draft.id), notified = useRef(new Set<string>()), saveEpoch = useRef(0)
  const contentRef = useRef<HTMLElement>(null)
  const visibleRunId = useRef(run?.id)
  visibleRunId.current = run?.id
  useLayoutEffect(() => { contentRef.current?.scrollTo({ top: 0, behavior: 'instant' }) }, [section, draft.id])
  selected.current = draft.id
  const model = purposeModel(store, 'preparation'), answerModel = purposeModel(store, 'answer'), changeModel = purposeModel(store, 'preparation-change'), gradeModel = purposeModel(store, 'preparation-grade')
  const effortSupported = model.providerId === 'deepseek' || /^deepseek[-/]/iu.test(model.modelId)
  const changedDocuments = useMemo(() => Boolean(run && (run.coverage.some((row) => { const document = documents.find((doc) => doc.id === row.documentId); return !row.documentId.startsWith('web-') && (!document || document.content.length !== row.totalCharacters) }) || run.anchors.some((anchor) => !anchor.documentId.startsWith('web-') && documents.find((doc) => doc.id === anchor.documentId)?.content.slice(anchor.start, anchor.end) !== anchor.quote))), [run?.id, run?.updatedAt, documents])
  const stale = Boolean(run && (run.stale || changedDocuments || JSON.stringify(run.draft) !== JSON.stringify(draft) || JSON.stringify(run.options) !== JSON.stringify(options) || run.model.providerId !== model.providerId || run.model.modelId !== model.modelId))
  const busy = inFlight(run)
  const archive = !Object.keys(SECTIONS).includes(section)
  useDismissOnRouteLeave('projects', () => setFailureOpen(false))
  useEffect(() => { let mounted = true; void window.interviewApi.preparation.load().then((value) => { if (!mounted) return; setWorkspace(value); setOptions(value.options); const initial = value.drafts.find((row) => row.id === value.selectedId) ?? value.drafts[0]; if (initial) { setDraft(initial); setRun(value.runs.find((row) => row.draft.id === initial.id)) } loaded.current = true }).catch((e) => setError(String(e))); return () => { mounted = false } }, [])
  useEffect(() => {
    if (!loaded.current) return
    const epoch = ++saveEpoch.current
    const timer = setTimeout(() => { setSaving(true); void window.interviewApi.preparation.save(draft, options).then((value) => { if (epoch !== saveEpoch.current) return; setWorkspace(value); setFeedback('设置已保存，下次准备使用。') }).catch((e) => { if (epoch === saveEpoch.current) setError(`保存失败，输入仍保留：${String(e)}`) }).finally(() => { if (epoch === saveEpoch.current) setSaving(false) }) }, 500)
    return () => clearTimeout(timer)
  }, [draft, options])
  useEffect(() => {
    if (!run?.id || !inFlight(run)) return
    const id = run.id; let mounted = true
    const timer = setInterval(() => { void window.interviewApi.preparation.status(id).then((value) => { if (mounted && value && value.draft.id === selected.current && value.id === visibleRunId.current) { setRun(value); if (!inFlight(value)) void window.interviewApi.preparation.load().then((workspace) => { if (mounted) setWorkspace(workspace) }) } }).catch((e) => setError(String(e))) }, 400)
    return () => { mounted = false; clearInterval(timer) }
  }, [run?.id, busy])
  useEffect(() => {
    if (!run || !['partial', 'failed'].includes(run.phase) || notified.current.has(run.id)) return
    notified.current.add(run.id); setFailureOpen(true)
  }, [run?.id, run?.phase])
  useEffect(() => {
    if (!failureOpen) return
    const previous = document.activeElement as HTMLElement | null
    const close = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setFailureOpen(false)
      if (e.key !== 'Tab') return
      const controls = [...document.querySelectorAll<HTMLElement>('.preparation-issue-dialog button:not(:disabled), .preparation-issue-dialog a[href]')]
      const first = controls[0], last = controls.at(-1)
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
    }
    window.addEventListener('keydown', close)
    return () => { window.removeEventListener('keydown', close); if (previous?.isConnected) previous.focus() }
  }, [failureOpen])
  const updateAttempt = (attempt: PreparationPracticeAttempt): void => setWorkspace((old) => {
    if (!old) return old
    const existing = old.practiceAttempts?.find((row) => row.id === attempt.id)
    const chosen = existing && existing.updatedAt > attempt.updatedAt ? existing : attempt
    return { ...old, practiceAttempts: [chosen, ...(old.practiceAttempts ?? []).filter((row) => row.id !== attempt.id)] }
  })
  const updateDraft = (value: PreparationPracticeDraft): void => setWorkspace((old) => old ? { ...old, practiceDrafts: [value, ...(old.practiceDrafts ?? []).filter((row) => !(row.runId === value.runId && row.questionId === value.questionId && row.questionText === value.questionText))] } : old)
  useEffect(() => {
    const offUpdate = window.interviewApi.preparation.onPracticeUpdate(updateAttempt)
    const offText = window.interviewApi.preparation.onPracticeText((value) => setStreams((old) => ({ ...old, [value.attemptId]: value.text })))
    return () => { offUpdate(); offText() }
  }, [])
  useEffect(() => {
    setChanging(undefined); setChangeError(''); setChangeElapsed(0)
    if (!run?.id) return
    let mounted = true
    void window.interviewApi.preparation.questionStatus(run.id).then((status) => {
      if (mounted && status?.phase === 'running') setChanging({ questionId: status.questionId, requestId: status.requestId, startedAt: status.startedAt })
    })
    return () => { mounted = false }
  }, [run?.id])
  useEffect(() => {
    if (!changing || !run?.id) return
    let mounted = true
    const timer = setInterval(() => {
      setChangeElapsed((Date.now() - changing.startedAt) / 1000)
      void window.interviewApi.preparation.questionStatus(run.id).then(async (status) => {
        if (!mounted || !status || status.requestId !== changing.requestId || status.phase === 'running') return
        const latest = await window.interviewApi.preparation.status(run.id)
        if (!mounted || visibleRunId.current !== run.id) return
        if (latest) setRun(latest)
        setChanging(undefined)
        if (status.phase === 'complete') setFeedback('题目已更换。原能力维度和出题依据保持一致。')
        else { setChangeError(status.error || '换题未完成，原题保留。'); setFeedback('换题未完成，原题保留。') }
      }).catch(() => undefined)
    }, 400)
    return () => { mounted = false; clearInterval(timer) }
  }, [changing?.requestId, run?.id])
  const patch = (value: Partial<PreparationDraft>): void => { setDraft((old) => ({ ...old, ...value })); setFeedback('设置将在停止编辑后保存。') }
  const newDraft = (): void => { setRun(undefined); setDraft(fresh()); setError(''); setFeedback('请选择本场资料。'); setSection('materials') }
  const selectDraft = (id: string): void => { const item = workspace?.drafts.find((row) => row.id === id); if (!item) return; setDraft(item); setRun(workspace?.runs.find((row) => row.draft.id === id)); setError('') }
  const selectResult = (id: string): void => { visibleRunId.current = id; setRun(workspace?.runs.find((row) => row.id === id)); void window.interviewApi.preparation.status(id).then((value) => { if (value?.draft.id === selected.current && visibleRunId.current === id) setRun(value) }).catch((error) => setError(String(error))) }
  const start = async (): Promise<void> => {
    setStarting(true); setError(''); setFailureOpen(false); setFeedback('正在提交本场准备…')
    try { await store.persist(true); const value = await window.interviewApi.preparation.start({ draft, options, model, force: Boolean(run) }); if (value.draft.id !== selected.current) return; setRun(value); setWorkspace(await window.interviewApi.preparation.load()); setFeedback('任务已提交。切换页面后仍会继续。') }
    catch (e) { setError(String(e)) } finally { setStarting(false) }
  }
  const retrySearch = async (): Promise<void> => { if (!run) return; setFeedback('正在重新搜索，只更新搜索资料，不调用准备模型…'); try { const value = await window.interviewApi.preparation.retrySearch(run.id); if (value.draft.id === selected.current) { setRun(value); setFeedback(value.message) } } catch (e) { if (run.draft.id === selected.current) setError(String(e)) } }
  const replace = async (question: PreparationQuestion): Promise<void> => {
    if (!run || changing) return
    const requestId = `replace-${crypto.randomUUID()}`
    setChanging({ questionId: question.id, requestId, startedAt: Date.now() }); setChangeError(''); setError(''); setFeedback(`正在使用 ${changeModel.modelId} 换题…`)
    try { await store.persist(true); const value = await window.interviewApi.preparation.changeQuestion({ runId: run.id, questionId: question.id, requestId }); if (value.draft.id === selected.current && visibleRunId.current === value.id) { setRun(value); setFeedback('题目已更换。原能力维度和出题依据保持一致。') } }
    catch (e) { if (run.draft.id === selected.current) { const message = String(e).replace(/^Error:\s*(?:Error invoking remote method '[^']+':\s*)?(?:Error:\s*)?/u, ''); setChangeError(message); setFeedback('换题未完成，原题保留。') } }
    finally { setChanging((current) => current?.requestId === requestId ? undefined : current) }
  }
  const makeTrialRequest = async (question: string): Promise<GenerateAnswerRequest> => {
    if (!run || stale) throw new Error('准备资料或规则已变化，请重新准备后试答。')
    await store.persist(true)
    const current = useAppStore.getState(), prompts = current.promptWorkspace, selectedAnswerModel = purposeModel(current, 'answer')
    if (!prompts) throw new Error('回答设置尚未加载。')
    const scheme = prompts.schemes.find((row) => row.id === prompts.currentSchemeId), version = prompts.versions.find((row) => row.id === scheme?.activeVersionId)
    if (!scheme || !version) throw new Error('当前回答配置不存在。')
    const bound = current.documents.filter((row) => [draft.primaryResumeId, draft.jobDescriptionId, ...draft.materialIds].includes(row.id))
    const analysis = analyzeInterviewBinding(current.documents, { primaryResumeId: draft.primaryResumeId, jobDescriptionId: draft.jobDescriptionId, supplementaryResumeIds: [], status: 'not-started' }).binding.analysis
    return { requestId: `preparation-practice-${crypto.randomUUID()}`, providerId: selectedAnswerModel.providerId, modelSelection: selectedAnswerModel, question, role: draft.role, groundingLevel: current.settings.groundingLevel, answerLength: current.settings.answerLength, stage: 'final', interactionMode: 'question', transcriptContext: '', customInstructions: current.settings.customInstructions, language: current.settings.asr.languageMode === 'en' ? 'en' : 'zh', framework: 'direct', evidence: rankEvidence(question, bound), candidateContext: analysis ? { name: analysis.candidateName, facts: analysis.candidateFacts, sourceDocumentIds: [draft.primaryResumeId] } : undefined, materialContext: { documentIds: draft.materialIds, jobDescriptionId: draft.jobDescriptionId }, preparationRef: { id: run.id, documentIds: bound.map((row) => row.id) }, promptScheme: { schemeId: scheme.id, versionId: version.id, configurationRevision: currentPromptConfiguration(prompts)?.id } }
  }
  const beginInterview = async (): Promise<void> => {
    try { const project = createInterviewProject(documents, { companyName: draft.company, targetRole: draft.role, round: draft.round, primaryResumeId: draft.primaryResumeId, jobDescriptionId: draft.jobDescriptionId, supplementaryResumeIds: [], workMaterialIds: draft.materialIds }); store.createProject(project); await store.persist(true); onStartInterview(project.id) } catch (e) { setError(String(e)) }
  }
  const sources = (item: PreparationInsight): JSX.Element => <details className="preparation-source-details"><summary>查看{item.sourceIds.length}条预测／分析依据</summary>{item.sourceIds.map((id) => { const anchor = run?.anchors.find((row) => row.id === id); if (!anchor) return null; const web = (run?.analysisSearch ?? run?.search)?.results.find((row) => row.id === anchor.documentId); return <blockquote key={id}><p>{anchor.quote}</p><small>{anchor.documentName} · {id} · 原文片段</small>{web ? <a href={web.url} target="_blank" rel="noreferrer">打开公开来源</a> : <button className="text-button" onClick={() => window.dispatchEvent(new CustomEvent('open-document-preview', { detail: { documentId: anchor.documentId, quote: anchor.quote } }))}>查看资料</button>}</blockquote> })}</details>
  const showModule = (id: PreparationModuleId): JSX.Element => { const module = run?.modules[id]; return <section className="preparation-result-section" key={id}><h2>{PREPARATION_MODULES[id]}</h2>{id === 'round' && <p>以下是AI按轮次推测的准备重点，不是公司确定的流程。任何轮次都可能深挖业务。</p>}{module?.phase === 'ready' ? module.items.length ? module.items.map((item, index) => <article key={index}><p>{item.text}</p><small>AI分析／建议，不是新增个人事实</small>{item.sourceIds.length > 0 && sources(item)}</article>) : <p>当前没有足够资料，不补写。请查看资料缺口。</p> : <p>{module?.error ?? (busy ? '等待本模块返回…' : '尚未完成，可以准备或重试。')}</p>}</section> }
  const questionList = (): JSX.Element => <section className="preparation-result-section"><h2>预计问题与逐题试答</h2>
    <p>输入你的回答，再提交评分。每题满分 100。预测题不是确定考题。</p>
    <p>换题模型：{changeModel.modelId} · 评分模型：{gradeModel.modelId} · 参考回答：{answerModel.modelId} <button className="text-button" onClick={() => setSection('model')}>调整模型</button></p>
    {changeError && <p role="alert" className="preparation-change-error">{changeError}</p>}
    {changeError && run?.lastQuestionChange?.rejectedOutput ? <details><summary>查看本次未采用的换题结果</summary><pre>{JSON.stringify(run.lastQuestionChange.rejectedOutput, null, 2)}</pre></details> : null}
    {run?.modules.questions?.questions?.length ? run.modules.questions.questions.map((question, index) => <article key={`${question.id}:${question.question}`}><h3>{index + 1}. {question.question}</h3>
      <p><b>能力维度：</b>{question.dimension}</p><p><b>考察意图：</b>{question.intent}</p><p><b>预测依据：</b>{question.text}</p>{sources(question)}{question.followUps.length > 0 && <p><b>可能追问：</b>{question.followUps.join('；')}</p>}
      <div className="button-row"><button className="secondary-button" disabled={busy || stale || Boolean(changing)} onClick={() => void replace(question)}>{changing?.questionId === question.id ? <><LoaderCircle size={16} className="spin" />正在换题 · {changeElapsed.toFixed(1)}秒</> : '换一道'}</button>{changing?.questionId === question.id && <button className="text-button" onClick={() => void window.interviewApi.preparation.cancelQuestion(changing.requestId)}>取消换题</button>}</div>
      <PreparationQuestionPractice runId={run.id} question={question} initialDraft={workspace?.practiceDrafts?.find((row) => row.runId === run.id && row.questionId === question.id && row.questionText === question.question)} attempts={workspace?.practiceAttempts ?? []} streams={streams} disabled={stale || busy || changing?.questionId === question.id} makeRequest={makeTrialRequest} onAttempt={updateAttempt} onDraft={updateDraft} onError={setError} />
    </article>) : <p>尚未生成预测题。请先选择资料并开始准备。</p>}
  </section>
  return <div className="preparation-workbench" data-testid="preparation-workbench">
    <header className="preparation-workbench-header"><div><h1>面试准备</h1><p>收集公司信息，预测本轮问题，再逐题作答和评分。</p></div><div className="button-row"><button className="secondary-button" onClick={newDraft}>新建准备</button><button className="text-button" onClick={() => setSection('legacy')}>旧准备记录</button><button className="primary-button" onClick={() => void beginInterview()}>进入正式面试</button></div></header>
    <div className="preparation-workbench-selection"><label className="field"><span>本场准备</span><select aria-label="选择本场准备" value={draft.id} onChange={(e) => selectDraft(e.target.value)}>{!workspace?.drafts.some((row) => row.id === draft.id) && <option value={draft.id}>新准备</option>}{workspace?.drafts.map((row) => <option value={row.id} key={row.id}>{row.company || '未命名公司'} · {row.role || '未命名岗位'} · {row.round}</option>)}</select></label>{workspace?.runs.some((row) => row.draft.id === draft.id) && <label className="field"><span>准备结果版本</span><select aria-label="准备结果版本" value={run?.id ?? ''} onChange={(e) => selectResult(e.target.value)}><option value="" disabled>选择结果</option>{workspace.runs.filter((row) => row.draft.id === draft.id).map((row) => <option key={row.id} value={row.id}>{new Date(row.createdAt).toLocaleString()} · {PHASE[row.id === run?.id ? run.phase : row.phase]}</option>)}</select></label>}<div role="status"><strong>{run ? PHASE[run.phase] : '尚未准备'}{stale ? ' · 配置或资料已改变，需重新准备' : ''}</strong><p>{run?.message ?? '选择本场资料和面试轮次，再点击开始准备。'}</p></div><div className="button-row">{busy ? <button className="secondary-button" onClick={() => void window.interviewApi.preparation.cancel(run!.id)}>取消准备</button> : <button className="primary-button" disabled={starting} onClick={() => void start()}>{starting ? '正在提交…' : run ? '重新准备' : '开始准备'}</button>}{run && ['partial', 'failed'].includes(run.phase) && <button className="text-button" onClick={() => setFailureOpen(true)}>查看本次问题</button>}</div></div>
    <p className="preparation-workbench-feedback" role="status">{saving ? '正在保存…' : feedback}{run ? ` · 准备模型 ${run.model.modelId} · 累计${run.calls}次请求 · 准备耗时${Math.round((run.timing.completeMs ?? Date.now() - run.createdAt) / 1000)}秒` : ''}</p>
    {run?.reusedModules?.length ? <p role="status">已复用{run.reusedModules.length}个来源未变且通过校验的模块，本次只更新其余模块。{run.coverageReused ? '资料覆盖记录沿用上次结果，本次未重新调用模型。' : ''}</p> : null}
    {busy && <div className="preparation-workbench-progress"><span>{run?.reading?.total && run.reading.completed < run.reading.total ? `分段阅读 ${run.reading.completed}/${run.reading.total}批` : `有效模块 ${Object.values(run?.modules ?? {}).filter((row) => row?.phase === 'ready').length}/6`}</span><progress aria-label="准备有效模块数量" max={6} value={Object.values(run?.modules ?? {}).filter((row) => row?.phase === 'ready').length} /><small>仅显示实际完成数量，包含已标明的复用模块，不估算模型思考百分比。</small></div>}
    {error && <div role="alert" className="error-banner">{error}<button className="text-button" onClick={() => setError('')}>关闭提示</button></div>}
    <div className="preparation-workbench-body"><nav aria-label="面试准备分区">{Object.entries(SECTIONS).map(([id, label]) => <button key={id} className={section === id ? 'selected' : ''} onClick={() => setSection(id)}>{label}</button>)}</nav><main ref={contentRef} className="preparation-workbench-content">
      {archive ? <LegacyPreparationArchive onOpenHistory={onOpenHistory} /> : section === 'materials' ? <>
        <h2>这场面试用什么资料</h2><div className="preparation-fields">
          <label className="field"><span>公司名称</span><input aria-label="准备公司名称" value={draft.company} placeholder="例如：目标公司的准确全称" onChange={(e) => patch({ company: e.target.value })} /><small>用于一次公司搜索，避免搜到同名公司。</small></label>
          <label className="field"><span>岗位名称</span><input aria-label="准备岗位名称" value={draft.role} placeholder="例如：AI产品经理" onChange={(e) => patch({ role: e.target.value })} /><small>影响能力维度、预测题和回答重点。</small></label>
          <label className="field"><span>公司官网（选填）</span><input aria-label="准备公司官网" value={draft.officialWebsite ?? ''} placeholder="https://www.example.com" onChange={(e) => patch({ officialWebsite: e.target.value || undefined })} /><small>用于识别用户指定的官网来源。不填也能搜索；不会猜测哪个网站属于该公司。</small></label>
          <label className="field"><span>面试轮次</span><select aria-label="准备面试轮次" value={['业务面', '用人部门领导面', 'HR面'].includes(draft.round) ? draft.round : '其他'} onChange={(e) => patch({ round: e.target.value === '其他' ? '其他轮次' : e.target.value })}><option>业务面</option><option>用人部门领导面</option><option>HR面</option><option>其他</option></select><small>业务面看行动与方法，领导面看判断与协作，HR面看动机与一致性。</small></label>
          {!['业务面', '用人部门领导面', 'HR面'].includes(draft.round) && <label className="field"><span>说明具体轮次</span><input aria-label="其他面试轮次" value={draft.round} onChange={(e) => patch({ round: e.target.value })} /></label>}
          <label className="field"><span>主简历</span><select aria-label="准备主简历" value={draft.primaryResumeId} onChange={(e) => patch({ primaryResumeId: e.target.value })}><option value="">请选择</option>{documents.filter((row) => row.type === 'resume').map((row) => <option value={row.id} key={row.id}>{row.name}</option>)}</select><small>提供本人经历依据，不把预测写成真实经历。</small></label>
          <label className="field"><span>本场JD</span><select aria-label="准备岗位JD" value={draft.jobDescriptionId} onChange={(e) => { const doc = documents.find((row) => row.id === e.target.value); patch({ jobDescriptionId: e.target.value, company: doc?.metadata?.jobDescription?.companyName || draft.company, role: doc?.metadata?.jobDescription?.jobTitle || draft.role }) }}><option value="">请选择</option>{documents.filter((row) => row.type === 'job-description').map((row) => <option value={row.id} key={row.id}>{row.name}</option>)}</select><small>所有能力与预测题应能追溯到本场岗位要求。</small></label>
        </div><h3>补充材料</h3><p>可添加公司介绍、可能追问方向、项目细节等。请选择资料库中非简历、非JD的材料。</p><div className="preparation-material-list">{documents.filter((row) => !['resume', 'job-description'].includes(row.type)).map((row) => <label key={row.id}><input type="checkbox" checked={draft.materialIds.includes(row.id)} onChange={(e) => patch({ materialIds: e.target.checked ? [...draft.materialIds, row.id] : draft.materialIds.filter((id) => id !== row.id) })} />{row.name}</label>)}</div><button className="text-button" onClick={() => navigateRoute({ destination: 'documents' })}>到资料库导入补充材料</button>
        {run && <details><summary>实际分析范围</summary>{run.coverage.map((row) => <p key={row.documentId}>{row.name}：{row.sentCharacters}/{row.totalCharacters}字符</p>)}</details>}
      </> : section === 'model' ? <>
        <h2>准备模型与规则</h2><p>这里决定谁来整理资料、换题和评分。选择不会自动发起请求。</p><PurposeModelPicker purpose="preparation" /><PurposeModelPicker purpose="preparation-change" /><p>换题优先速度；支持时关闭思考。原题依据和能力维度由软件保留。</p><PurposeModelPicker purpose="preparation-grade" /><div className="preparation-fields">
          <label className="field"><span>思考强度</span><select aria-label="准备思考强度" disabled={!effortSupported} value={options.effort} onChange={(e) => setOptions({ ...options, effort: e.target.value as PreparationOptions['effort'] })}><option value="off">关闭思考</option><option value="low">低 · 默认，优先速度</option><option value="high">高 · 更深入，等待可能更长</option><option value="max">最大 · 等待可能明显增加</option></select><small>{effortSupported ? '当前DeepSeek模型支持这些选项；低强度为默认。' : '当前连接未声明可用的思考档位，按服务端默认生成，不发送猜测的思考参数。此处档位仅为保留设置，不代表已生效。'}原始请求可查看。</small></label>
          <label className="field"><span>输出额度</span><select aria-label="准备输出额度模式" value={options.outputMode} onChange={(e) => setOptions({ ...options, outputMode: e.target.value as PreparationOptions['outputMode'] })}><option value="provider-default">{providers.find((row) => row.id === model.providerId)?.kind === 'anthropic' ? '接口要求额度 · 优先模型目录上限' : '服务端默认 · 软件不附加上限'}</option><option value="custom">自定义额度</option></select><small>服务端仍有上下文及输出限制。Anthropic接口必须带额度时，优先使用已获取目录中的模型上限；目录没有额度时发送本页准备额度（默认65536），可改为自定义调整。不会继承实时回答额度。</small></label>
          {options.outputMode === 'custom' && <label className="field"><span>自定义输出Token</span><input aria-label="准备自定义输出额度" type="number" min="64" max="393216" value={options.maxOutputTokens} onChange={(e) => setOptions({ ...options, maxOutputTokens: Number(e.target.value) })} /></label>}
          <label className="field"><span>预计题量</span><input aria-label="准备预计题量" type="number" min="3" max="12" value={options.questionCount} onChange={(e) => setOptions({ ...options, questionCount: Number(e.target.value) })} /><small>3至12题。每题提供考察意图、依据和可能追问。</small></label>
          <label className="field"><span>温度</span><input aria-label="准备温度" type="number" min="0" max="2" step="0.1" value={options.temperature} onChange={(e) => setOptions({ ...options, temperature: Number(e.target.value) })} /><small>DeepSeek开启思考时不采用温度；关闭思考后生效。</small></label>
          <label className="field"><span>公司搜索连接</span><select aria-label="准备搜索连接" value={options.searchProviderId} onChange={(e) => setOptions({ ...options, searchProviderId: e.target.value })}><option value="deepseek">DeepSeek官方搜索 · 沿用该厂商Key</option></select><small>每次首次搜索只发送公司和岗位关键词，不发送简历。未配置时提示补充材料，不伪造搜索结果。</small></label>
        </div><label className="field"><span>补充准备要求</span><textarea aria-label="补充准备要求" rows={7} value={options.instructions} onChange={(e) => setOptions({ ...options, instructions: e.target.value })} placeholder="例如：重点预测需求取舍和跨团队协作的追问；不要只问通用自我介绍。" /><small>增加你关心的预测方向。事实与来源校验继续生效。</small></label><details><summary>查看本次准备实际请求</summary><pre>{JSON.stringify(run?.requests ?? [], null, 2)}</pre></details>
      </> : section === 'company' ? <>
        <h2>公司信息收集</h2><p>{run?.search.cacheHit ? '本次沿用已保存的真实搜索结果，未重新联网。' : ''}{run?.search.message ?? '开始准备后，会搜索一次公司与岗位信息。'}</p>{run?.analysisSearch && <p>下方已有分析仍引用准备时的原网页；最新搜索不会覆盖旧引用。重新准备后才采用新来源。</p>}<div className="button-row"><button className="secondary-button" disabled={!run || busy} onClick={() => void retrySearch()}>重试搜索</button><button className="text-button" onClick={() => { setSection('materials'); setFeedback('可先到资料库导入公司官网、招聘页或员工访谈文字，再勾选为补充材料。') }}>手动补充材料</button></div>
        {run?.search.results.map((row) => <article className="preparation-search-source" key={row.id}><h3><a href={row.url} target="_blank" rel="noreferrer">{row.title}</a></h3><p>{row.nature === 'official' ? '用户指定官网来源' : row.nature === 'employee' ? '员工／社区评价' : '第三方来源'} · {row.contentAvailable ? '有可读正文' : '正文不可读'} · 来源主张，未独立核实 · {new Date(row.retrievedAt).toLocaleString()}</p><details><summary>查看搜集原文</summary><pre>{row.content || '没有取得正文。可手动补充材料。'}</pre></details></article>)}{showModule('company')}{showModule('gaps')}
      </> : section === 'questions' ? <>{showModule('capabilities')}{showModule('round')}{questionList()}{showModule('directions')}</> : <>{questionList()}<button className="text-button" onClick={() => navigateRoute({ destination: 'settings', section: 'ai', fields: { promptSection: 'common' } })}>调整 AI 回答配置</button></>}
    </main></div>
    {failureOpen && run && createPortal(<div className="document-preview-layer" onMouseDown={(e) => { if (e.currentTarget === e.target) setFailureOpen(false) }}><aside className="profile-revision-dialog preparation-issue-dialog" role="dialog" aria-modal="true" aria-label="本次面试准备问题"><header><h2>本次准备未完整通过</h2><button autoFocus className="text-button" onClick={() => setFailureOpen(false)}>关闭提示</button></header><div><p>{run.message}</p><PreparationProblem run={run} onSearch={() => { setFailureOpen(false); setSection('company') }} /><button className="primary-button" onClick={() => void start()}>重试准备</button><small>有效模块和原资料保留。每次操作最多使用原模型修复一次，调用次数可查看。</small></div></aside></div>, document.body)}
  </div>
}

function PreparationProblem({ run, onSearch }: { run: PreparationRun; onSearch(): void }): JSX.Element {
  const missing = Object.entries(PREPARATION_MODULES).filter(([id]) => run.modules[id as PreparationModuleId]?.phase !== 'ready')
  const requestError = missing.length ? run.errors.at(-1) : undefined
  const code: PreparationFailureCode = /401|403|Key/u.test(requestError ?? '') ? 'authentication' : /402/u.test(requestError ?? '') ? 'quota' : /429/u.test(requestError ?? '') ? 'rate-limit' : /404/u.test(requestError ?? '') ? 'model-unavailable' : /400|422/u.test(requestError ?? '') ? 'unsupported-parameters' : /截断/u.test(requestError ?? '') ? 'output-limit' : /超时|超过.*分钟/u.test(requestError ?? '') ? 'timeout' : /JSON|格式|模块/iu.test(requestError ?? '') ? 'invalid-json' : /服务返回5\d\d/u.test(requestError ?? '') ? 'request-failed' : 'network'
  const guide = preparationFailureGuide(code)
  return <>{['failed', 'unreadable'].includes(run.search.phase) && <section><h3>本次搜索问题</h3><p>{run.search.message}</p><p>检查DeepSeek官方连接和账户权限，或手动添加公司材料后重新准备。</p><button className="secondary-button" onClick={onSearch}>处理搜索问题</button></section>}
    {requestError && <section><h3>{guide.title}</h3><p>{requestError}</p><ol>{guide.steps.map((step) => <li key={step}>{step}</li>)}</ol><button className="text-button" onClick={() => navigateRoute({ destination: 'settings', section: 'model' })}>检查模型连接</button></section>}
    {missing.filter(([id]) => run.modules[id as PreparationModuleId]?.phase === 'failed').map(([id, label]) => <section key={id}><h3>{label}校验未通过</h3><p>{run.modules[id as PreparationModuleId]?.error}</p><ol>{preparationModuleRecovery(run.modules[id as PreparationModuleId]?.error).map((step) => <li key={step}>{step}</li>)}</ol><p>{run.repairUsed || run.calls > 1 && !run.reading?.total ? '本次已使用一次原模型自动修复。' : '本次未能完成自动修复，可手动重试。'}有效模块保留。</p></section>)}
    {run.rejectedModules?.length ? <details><summary>查看未采用的模型内容及具体原因</summary><pre>{JSON.stringify(run.rejectedModules, null, 2)}</pre></details> : null}
    {!requestError && missing.length > 0 && <p>本次尚未完成：{missing.map(([, label]) => label).join('、')}。可检查准备要求后重试，不需要改写真实经历。</p>}
  </>
}

function LegacyPreparationArchive({ onOpenHistory }: { onOpenHistory(id: string): void }): JSX.Element {
  const store = useAppStore(), state = store as unknown as Record<string, unknown>
  const groups: Array<[string, string]> = [['capabilityCards', '能力卡片'], ['jobCapabilities', '岗位匹配'], ['preparationTasks', '准备任务'], ['practiceSessions', '定向练习'], ['simulationPlans', '模拟计划'], ['simulationSessions', '模拟记录']]
  return <><h2>旧准备记录</h2><p>旧功能已退出主流程。以下保留原始数据与关联关系，只读查看，不自动变成新准备中的个人事实。</p>{store.projects.map((project) => <section key={project.id} className="preparation-result-section"><h3>{project.name}</h3><p>{project.companyName} · {project.targetRole} · {project.round}</p><button className="text-button" onClick={() => onOpenHistory(project.id)}>查看正式面试复盘</button><details><summary>查看原项目资料快照</summary><pre>{JSON.stringify(project.snapshots, null, 2)}</pre></details>{groups.map(([key, name]) => { const rows = (Array.isArray(state[key]) ? state[key] : []) as Array<Record<string, unknown>>; const related = rows.filter((row) => row.projectId === project.id); return <details key={key}><summary>{name} · {related.length}条</summary>{related.map((row, index) => <article key={String(row.id ?? index)}><strong>{String(row.name ?? row.title ?? row.question ?? `${name}${index + 1}`)}</strong><pre>{JSON.stringify(row, null, 2)}</pre></article>)}</details>})}</section>)}{!store.projects.length && <p>没有旧准备项目。原有独立资料与面试记录仍在资料库和历史复盘。</p>}</>
}
