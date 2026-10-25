import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock3,
  FileText,
  History,
  Plus,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Target,
  X
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRetainedState } from '../services/useRetainedState'
import { generateJobCapabilityMatrix } from '../../../shared/jobCapabilityMatrix'
import {
  DEFAULT_SIMULATION_ADVANCED_SETTINGS,
  SIMULATION_DIFFICULTY_LABELS,
  SIMULATION_ROUND_LABELS,
  confirmSimulationPlan,
  createDefaultSimulationDirections,
  createUserSimulationDirection
} from '../../../shared/simulationPlanner'
import type {
  InterviewProject,
  SimulationDifficulty,
  SimulationDirection,
  SimulationDirectionImportance,
  SimulationPlan,
  SimulationPlanSettings,
  SimulationRound
} from '../../../shared/types'
import { useAppStore } from '../store/appStore'
import { PreparationStepGuide } from './PreparationStepGuide'
import { useQuestionGeneration } from '../hooks/useQuestionGeneration'
import { QuestionGenerationControls, QuestionGenerationSummary } from './QuestionGenerationControls'

const DURATION_PRESETS = [10, 20, 30, 45, 60] as const
const IMPORTANCE_LABELS: Record<SimulationDirectionImportance, string> = { high: '高', medium: '中', low: '低' }
const SOURCE_LABELS = {
  'jd-requirement': 'JD 要求',
  'capability-card': '能力卡片',
  'historical-weakness': '历史薄弱项',
  'resume-risk': '简历风险',
  'user-direction': '本场自定义'
} as const

function createSettings(project: InterviewProject, directions: SimulationDirection[]): SimulationPlanSettings {
  return {
    projectId: project.id,
    round: project.round.includes('HR') ? 'hr' : project.round.includes('主管') ? 'supervisor' : project.round.includes('业务') ? 'business' : 'professional',
    durationMinutes: 30,
    durationPreset: 30,
    difficulty: 'standard',
    directions,
    advanced: { ...DEFAULT_SIMULATION_ADVANCED_SETTINGS }
  }
}

export function SimulationSetupView({ project, onStart }: { project: InterviewProject; onStart(plan: SimulationPlan): Promise<void> | void }): JSX.Element {
  const allCards = useAppStore((state) => state.capabilityCards)
  const allCapabilities = useAppStore((state) => state.jobCapabilities)
  const practiceSessions = useAppStore((state) => state.practiceSessions)
  const simulationPlans = useAppStore((state) => state.simulationPlans)
  const upsertCapabilities = useAppStore((state) => state.upsertJobCapabilities)
  const savePlan = useAppStore((state) => state.saveSimulationPlan)
  const cards = useMemo(() => allCards.filter((card) => card.projectId === project.id && card.projectSnapshotId === project.currentSnapshotId && card.status !== 'rejected' && card.status !== 'source-stale'), [allCards, project.currentSnapshotId, project.id])
  const capabilities = useMemo(() => allCapabilities.filter((item) => item.projectId === project.id && item.projectSnapshotId === project.currentSnapshotId), [allCapabilities, project.currentSnapshotId, project.id])
  const previousSessions = useMemo(() => practiceSessions.filter((session) => session.projectId === project.id), [practiceSessions, project.id])
  const defaults = useMemo(() => createDefaultSimulationDirections(project, capabilities, previousSessions), [capabilities, previousSessions, project])
  const latestConfirmed = useMemo(() => simulationPlans.filter((plan) => plan.projectId === project.id && plan.confirmedAt).sort((left, right) => right.updatedAt - left.updatedAt)[0], [project.id, simulationPlans])
  const draftScope = `${project.id}:${project.currentSnapshotId}:simulation:setup`
  const [settings, setSettings] = useRetainedState<SimulationPlanSettings>(draftScope, () => createSettings(project, defaults))
  const [preview, setPreview] = useState<SimulationPlan>()
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [customDirection, setCustomDirection] = useRetainedState(`${draftScope}:direction`, '')
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const generation = useQuestionGeneration(project, { kind: 'simulation', settings })

  const originalSnapshot = useRef(project.currentSnapshotId)
  useEffect(() => {
    if (originalSnapshot.current === project.currentSnapshotId) return
    originalSnapshot.current = project.currentSnapshotId
    setSettings(createSettings(project, defaults))
    setPreview(undefined)
    setMessage('')
  }, [project.id, project.currentSnapshotId])

  useEffect(() => {
    if (capabilities.length || !project.currentSnapshotId) return
    const generated = generateJobCapabilityMatrix(project, cards)
    if (generated.length) upsertCapabilities(project.id, generated)
  }, [capabilities.length, cards, project, upsertCapabilities])

  useEffect(() => {
    setSettings((current) => {
      const directions = [...defaults.map((direction) => {
        const selected = current.directions.find((item) => item.id === direction.id)
        return selected ? { ...direction, enabled: selected.enabled, importance: selected.importance } : direction
      }), ...current.directions.filter((item) => item.sourceType === 'user-added')]
      return JSON.stringify(directions) === JSON.stringify(current.directions) ? current : { ...current, directions }
    })
  }, [defaults])

  const updateSettings = (patch: Partial<SimulationPlanSettings>): void => {
    setSettings((current) => ({ ...current, ...patch }))
    setPreview(undefined)
    setMessage('设置已改变，请重新生成预览。')
  }

  const updateDirection = (id: string, patch: Partial<SimulationDirection>): void => {
    updateSettings({ directions: settings.directions.map((direction) => direction.id === id ? { ...direction, ...patch } : direction) })
  }

  const updateAdvanced = (patch: Partial<SimulationPlanSettings['advanced']>): void => {
    updateSettings({ advanced: { ...settings.advanced, ...patch } })
  }

  const addDirection = (): void => {
    try {
      const next = createUserSimulationDirection(customDirection)
      if (settings.directions.some((item) => item.name.toLowerCase() === next.name.toLowerCase())) throw new Error('该考察方向已经存在。')
      updateSettings({ directions: [...settings.directions, next] })
      setCustomDirection('')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '添加方向失败。')
    }
  }

  const generatePreview = async (): Promise<void> => {
    try {
      const scope = generation.scope
      const result = await generation.generate()
      if (!result || result.generated.kind !== 'simulation' || !generation.isCurrent(scope)) return
      const plan = result.generated.plan
      setPreview(plan)
      setMessage(plan.preview.blockingIssues.length ? '计划已生成，但有高重要方向尚未覆盖，暂时不能确认。' : '计划已生成。请先核对来源、方向、时间与追问上限。')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '模拟计划生成失败。')
    }
  }

  const confirm = async (): Promise<void> => {
    if (!preview || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    const scope = generation.scope
    try {
      const confirmed = confirmSimulationPlan(preview)
      await savePlan(confirmed)
      if (!generation.isCurrent(scope)) return
      setPreview(confirmed)
      setMessage('模拟计划已确认并保存到当前项目。后续运行只会使用这份已确认计划。')
    } catch (error) {
      if (generation.isCurrent(scope)) setMessage(error instanceof Error ? error.message : '计划确认失败。')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const reset = (): void => {
    setSettings(createSettings(project, defaults))
    setPreview(undefined)
    setAdvancedOpen(false)
    setMessage('')
  }

  if (preview) {
    return <SimulationPlanPreview plan={preview} cards={cards} message={message} saving={saving} onBack={() => setPreview(undefined)} onReset={reset} onConfirm={() => void confirm()} onStart={onStart} />
  }

  const selectedCount = settings.directions.filter((item) => item.enabled).length
  return <div className="simulation-workbench simulation-setup" data-testid="simulation-plan-setup">
    <PreparationStepGuide step={1} kind="模拟" />
    <header className="simulation-workbench-header">
      <div><span className="eyebrow">项目内结构化模拟</span><h2>先配置，再查看完整计划</h2><p>系统只从当前 JD、能力卡片与历史薄弱项选题；轮次和难度是 SparkCue 控制参数，不会伪装成公司事实。</p></div>
      <Sparkles size={26} />
    </header>

    {latestConfirmed && <section className="simulation-latest-card"><CheckCircle2 size={18} /><div><strong>已保存一份确认计划</strong><p>{SIMULATION_ROUND_LABELS[latestConfirmed.settings.round]} · {latestConfirmed.settings.durationMinutes} 分钟 · {SIMULATION_DIFFICULTY_LABELS[latestConfirmed.settings.difficulty]} · {latestConfirmed.questions.length} 道主问题</p><small>确认于 {new Date(latestConfirmed.confirmedAt ?? latestConfirmed.updatedAt).toLocaleString()}；重新配置不会覆盖旧计划。</small><button className="secondary-button" onClick={() => { setPreview(latestConfirmed); setMessage('正在查看已保存计划，未重新出题。') }}>查看已保存计划</button></div></section>}

    <div className="simulation-config-grid">
      <section className="simulation-config-card"><header><span>01</span><div><h3>面试场景</h3><p>轮次只调整题型比例；难度控制深度、追问上限和单题预算。</p></div></header>
        <label>面试项目<output className="simulation-project-label">{project.companyName} · {project.targetRole}</output><small>本场所属项目；需要更正公司或岗位时，在项目概览编辑，不改写历史计划。</small></label>
        <div className="simulation-field-pair">
          <label>面试轮次<select value={settings.round} onChange={(event) => updateSettings({ round: event.target.value as SimulationRound })}>{(Object.keys(SIMULATION_ROUND_LABELS) as SimulationRound[]).map((round) => <option key={round} value={round}>{SIMULATION_ROUND_LABELS[round]}</option>)}</select><small>只改变动机、业务、专业或管理类题目的占比。</small></label>
          <label>模拟难度<select value={settings.difficulty} onChange={(event) => updateSettings({ difficulty: event.target.value as SimulationDifficulty })}>{(Object.keys(SIMULATION_DIFFICULTY_LABELS) as SimulationDifficulty[]).map((difficulty) => <option key={difficulty} value={difficulty}>{SIMULATION_DIFFICULTY_LABELS[difficulty]}</option>)}</select><small>当前档位最多追问 {{ beginner: 1, standard: 2, deep: 3, stress: 4 }[settings.difficulty]} 轮，不要求问满。</small></label>
        </div>
      </section>

      <section className="simulation-config-card"><header><span>02</span><div><h3>总时长</h3><p>系统会预留开场与收尾，再为主问、回答和追问分配预算。</p></div></header>
        <div className="simulation-duration-options">{DURATION_PRESETS.map((minutes) => <button key={minutes} className={settings.durationPreset === minutes ? 'active' : ''} onClick={() => updateSettings({ durationMinutes: minutes, durationPreset: minutes })}>{minutes} 分钟</button>)}<button className={settings.durationPreset === 'custom' ? 'active' : ''} onClick={() => updateSettings({ durationPreset: 'custom' })}>自定义</button></div>
        {settings.durationPreset === 'custom' && <label>自定义分钟数<input type="number" min={5} max={180} value={settings.durationMinutes} onChange={(event) => updateSettings({ durationMinutes: Number(event.target.value) || 5, durationPreset: 'custom' })} /><small>支持 5～180 分钟；到时不再开新题，但不会截断正在回答的内容。</small></label>}
      </section>

      <section className="simulation-config-card simulation-config-span"><header><span>03</span><div><h3>本场考察方向</h3><p>默认来自岗位能力矩阵。取消勾选后，该方向不会出现在主方向或辅助方向中。</p></div><em>{selectedCount} 个已选</em></header>
        {!settings.directions.length ? <div className="simulation-empty"><AlertTriangle size={17} /><span>当前岗位矩阵没有可用方向，请先在“岗位匹配”页完成分析。</span></div> : <div className="simulation-direction-list">{settings.directions.map((direction) => <article key={direction.id} className={direction.enabled ? 'selected' : ''}>
          <label className="simulation-direction-toggle"><input type="checkbox" checked={direction.enabled} onChange={(event) => updateDirection(direction.id, { enabled: event.target.checked })} /><span><strong>{direction.name}</strong><small>{direction.sourceLabel}{direction.historicalWeaknesses.length ? ` · ${direction.historicalWeaknesses.length} 个历史薄弱项` : ''}</small></span></label>
          <label className="simulation-importance">重要程度<select aria-label={`${direction.name}重要程度`} value={direction.importance} onChange={(event) => updateDirection(direction.id, { importance: event.target.value as SimulationDirectionImportance })}>{(['high', 'medium', 'low'] as const).map((importance) => <option key={importance} value={importance}>{IMPORTANCE_LABELS[importance]}</option>)}</select></label>
          {direction.sourceType === 'user-added' && <button className="icon-button" aria-label={`移除${direction.name}`} onClick={() => updateSettings({ directions: settings.directions.filter((item) => item.id !== direction.id) })}><X size={13} /></button>}
          {direction.sourceType === 'jd-inferred' && <details className="question-direction-explanation"><summary>为什么推断这个方向？</summary><p>这是 SparkCue 根据职责提出的准备方向，不是公司公布的评价标准。是否考察由你决定，可取消上方勾选。</p>{direction.sourceQuote && <blockquote>{direction.sourceQuote}</blockquote>}</details>}
        </article>)}</div>}
        <div className="simulation-add-direction"><input value={customDirection} onChange={(event) => setCustomDirection(event.target.value)} placeholder="添加本场方向，例如：商业敏感度" /><button className="secondary-button" onClick={addDirection} disabled={!customDirection.trim()}><Plus size={13} />添加方向</button></div>
      </section>
    </div>

    <section className={`simulation-advanced-card ${advancedOpen ? 'open' : ''}`}>
      <button className="simulation-advanced-toggle" onClick={() => setAdvancedOpen((value) => !value)} aria-expanded={advancedOpen}><Settings2 size={17} /><span><strong>高级设置</strong><small>缺口优先、风险题、历史薄弱题、单题时间和评价范围</small></span><ChevronRight size={16} /></button>
      {advancedOpen && <div className="simulation-advanced-content">
        <div className="simulation-toggle-grid">
          <AdvancedToggle label="优先覆盖能力缺口" detail="证据弱或缺失的高重要方向会优先排题。" checked={settings.advanced.prioritizeCapabilityGaps} onChange={(value) => updateAdvanced({ prioritizeCapabilityGaps: value })} />
          <AdvancedToggle label="加入简历风险题" detail="只针对卡片中的待确认字段提问，不虚构风险。" checked={settings.advanced.includeResumeRiskQuestions} onChange={(value) => updateAdvanced({ includeResumeRiskQuestions: value })} />
          <AdvancedToggle label="重复上次薄弱题" detail="把历史逐题复盘中的未覆盖维度作为可查看来源。" checked={settings.advanced.repeatHistoricalWeaknesses} onChange={(value) => updateAdvanced({ repeatHistoricalWeaknesses: value })} />
          <AdvancedToggle label="启用压力追问" detail="仅在压力档允许有依据的质疑；关闭后上限降为深入档。" checked={settings.advanced.enablePressureFollowUps} onChange={(value) => updateAdvanced({ enablePressureFollowUps: value })} />
          <AdvancedToggle label="评价表达质量" detail="把表达质量加入三至五个评价维度，不改变事实判断。" checked={settings.advanced.evaluateExpression} onChange={(value) => updateAdvanced({ evaluateExpression: value })} />
          <AdvancedToggle label="核对能力卡片一致性" detail="发现与已确认卡片冲突时仅标记待澄清，不自动改卡片。" checked={settings.advanced.verifyCapabilityCardConsistency} onChange={(value) => updateAdvanced({ verifyCapabilityCardConsistency: value })} />
        </div>
        <label className="simulation-max-time">单题最长时间<input type="number" min={1} max={30} value={settings.advanced.maxQuestionMinutes} onChange={(event) => updateAdvanced({ maxQuestionMinutes: Math.max(1, Math.min(30, Number(event.target.value) || 1)) })} /><span>分钟</span><small>超时后只重排未开始题，当前回答始终可以正常说完。</small></label>
      </div>}
    </section>

    <QuestionGenerationControls generation={generation} />
    {message && <div className="simulation-message"><AlertTriangle size={14} />{message}</div>}
    <footer className="simulation-setup-footer"><div><ShieldCheck size={16} /><span>当前：{SIMULATION_ROUND_LABELS[settings.round]} · {settings.durationMinutes} 分钟 · {SIMULATION_DIFFICULTY_LABELS[settings.difficulty]} · {selectedCount} 个方向</span></div><button className="primary-button" onClick={() => void generatePreview()} disabled={!selectedCount || generation.busy}><FileText size={14} />{generation.busy ? '正在生成…' : !generation.forceRegenerate ? '使用已有题目并预览模拟计划' : generation.method === 'local-explicit' || generation.provider?.kind === 'mock' ? '生成并预览本地/演示模拟计划' : 'AI 重新出题并预览模拟计划'}</button></footer>
  </div>
}

function AdvancedToggle({ label, detail, checked, onChange }: { label: string; detail: string; checked: boolean; onChange(value: boolean): void }): JSX.Element {
  return <label className={checked ? 'selected' : ''}><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /><span><strong>{label}</strong><small>{detail}</small></span></label>
}

function SimulationPlanPreview({ plan, cards, message, saving, onBack, onReset, onConfirm, onStart }: {
  plan: SimulationPlan
  cards: ReturnType<typeof useAppStore.getState>['capabilityCards']
  message: string
  saving: boolean
  onBack(): void
  onReset(): void
  onConfirm(): void
  onStart(plan: SimulationPlan): Promise<void> | void
}): JSX.Element {
  const confirmed = Boolean(plan.confirmedAt)
  return <div className="simulation-workbench simulation-preview" data-testid="simulation-plan-preview">
    <PreparationStepGuide step={confirmed ? 3 : 2} kind="模拟" />
    <header className="simulation-workbench-header"><div><span className="eyebrow">开始前确认</span><h2>{confirmed ? '模拟计划已确认' : '结构化模拟计划'}</h2><p>{SIMULATION_ROUND_LABELS[plan.settings.round]} · {plan.preview.durationMinutes} 分钟 · {SIMULATION_DIFFICULTY_LABELS[plan.settings.difficulty]} · {plan.questions.length} 道主问题</p></div><div><button className="secondary-button" disabled={saving} onClick={confirmed ? onReset : onBack}><RotateCcw size={14} />{confirmed ? '新建计划' : '返回修改'}</button>{!confirmed && <button className="primary-button" onClick={onConfirm} disabled={saving || plan.preview.blockingIssues.length > 0}><CheckCircle2 size={14} />{saving ? '正在保存…' : '确认并保存计划'}</button>}</div></header>
    <QuestionGenerationSummary metadata={plan.questionGeneration} />
    {message && <div className={`simulation-message ${confirmed ? 'success' : ''}`}>{confirmed ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}{message}</div>}
    <details className="preparation-plan-details"><summary>查看时间预算与来源统计</summary><section className="simulation-preview-summary">
      <article><Clock3 size={17} /><span>开场/收尾预留</span><strong>{Math.round((plan.preview.openingReserveMs + plan.preview.closingReserveMs) / 60_000)} 分钟</strong></article>
      <article><Target size={17} /><span>主问题范围</span><strong>{plan.preview.mainQuestionRange.min}～{plan.preview.mainQuestionRange.max} 题</strong></article>
      <article><Sparkles size={17} /><span>预计追问范围</span><strong>{plan.preview.followUpRange.min}～{plan.preview.followUpRange.max} 轮</strong></article>
      <article><FileText size={17} /><span>三类来源</span><strong>JD {plan.preview.sourceCounts.jdRequirements} · 卡片 {plan.preview.sourceCounts.capabilityCards} · 历史 {plan.preview.sourceCounts.historicalWeaknesses}</strong></article>
    </section></details>
    <section className="simulation-direction-preview"><header><div><span className="eyebrow">覆盖检查</span><h3>考察方向与题量</h3></div></header><div>{plan.preview.directions.map((direction) => <article key={direction.id} className={direction.questionCount ? '' : 'uncovered'}><span className={`importance ${direction.importance}`}>{IMPORTANCE_LABELS[direction.importance]}</span><strong>{direction.name}</strong><em>{direction.questionCount} 道主问题</em></article>)}</div></section>
    {plan.preview.blockingIssues.length > 0 && <section className="simulation-blocking" role="alert"><AlertTriangle size={18} /><div><strong>计划尚不能开始</strong>{plan.preview.blockingIssues.map((issue) => <p key={issue}>{issue}</p>)}</div></section>}
    <div className="simulation-question-list">{plan.questions.map((question) => <article key={question.id} className="simulation-question-plan">
      <span className="simulation-question-number">{String(question.order).padStart(2, '0')}</span><div className="simulation-question-body"><header><div><span>{question.questionType}</span><h3>{question.question}</h3></div><em>最多 {question.followUpRule.maxRounds} 轮追问</em></header>
      <div className="simulation-question-meta"><b>主方向</b>{question.mainDirectionName}{question.directionWeights.filter((item) => item.role === 'auxiliary').map((item) => <span key={item.directionId}>辅助：{item.directionName}</span>)}</div>
      <details className="preparation-plan-details"><summary>查看本题依据、评价标准和时间安排</summary>
      <div className="simulation-weight-row">{question.directionWeights.map((item) => <span key={item.directionId}>{item.directionName} {item.weight}%</span>)}</div>
      <div className="simulation-source-list">{question.sources.map((source) => <article key={`${source.type}-${source.sourceId}`}><b>{SOURCE_LABELS[source.type]}</b><span>{source.detail}</span>{source.quote && <blockquote>{source.quote}</blockquote>}</article>)}</div>
      <div className="simulation-dimension-list"><b>评价维度</b>{question.evaluationDimensions.map((dimension) => <span key={dimension.id}><strong>{dimension.label} {dimension.weight}%</strong><small>{dimension.definition ?? '按本题实际回答核对覆盖情况'}</small></span>)}</div>
      <footer><span><Clock3 size={12} />主问 {Math.round(question.timeBudget.mainQuestionMs / 1_000)} 秒 · 回答 {Math.round(question.timeBudget.answerMs / 1_000)} 秒 · 追问 {Math.round(question.timeBudget.followUpMs / 1_000)} 秒</span><span>关联卡片：{question.capabilityCardIds.map((id) => cards.find((card) => card.id === id)?.name).filter(Boolean).join('、') || '无'}</span></footer>
      </details>
      </div>
    </article>)}</div>
    <section className="simulation-plan-notes"><History size={16} /><div>{plan.preview.warnings.map((warning) => <p key={warning}>{warning}</p>)}</div></section>
    {confirmed && <footer className="simulation-confirmed-footer"><CheckCircle2 size={17} /><div><strong>计划已锁定</strong><span>运行只使用这份已确认计划；未确认的设置和后续草稿不会进入本场模拟。</span></div><button className="primary-button" onClick={() => void onStart(plan)}><ChevronRight size={14} />开始模拟</button></footer>}
  </div>
}
