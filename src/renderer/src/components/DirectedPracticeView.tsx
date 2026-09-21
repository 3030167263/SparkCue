import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock3,
  FileText,
  History,
  Mic,
  RotateCcw,
  Send,
  Square,
  Target,
  X
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  cancelPracticeSession,
  completePracticeSession,
  createPracticePlan,
  createPracticeSession,
  previousPracticeSummary,
  recommendPracticeCards,
  recordPracticeResponse,
  startPracticeSession
} from '../../../shared/practice'
import type { AnswerLength, InterviewProject, PracticeInputMode, PracticeQuestionCount, PracticeSession } from '../../../shared/types'
import {
  captureMicrophone,
  startCloudAsr,
  startFunAsr,
  startRealtimeCloudAsr,
  type AsrRuntime
} from '../services/audio'
import { useAppStore } from '../store/appStore'

const LENGTH_LABELS: Record<AnswerLength, string> = { brief: '简短提示', standard: '约 30 秒', detailed: '约 60 秒' }
const SOURCE_LABELS = {
  'jd-explicit': 'JD 原句',
  'capability-card': '能力卡片',
  'evidence-gap': '证据缺口',
  'historical-gap': '上次薄弱项',
  'general-intent': '限定通用意图'
} as const

export function DirectedPracticeView({ project }: { project: InterviewProject }): JSX.Element {
  const allCards = useAppStore((state) => state.capabilityCards)
  const allCapabilities = useAppStore((state) => state.jobCapabilities)
  const allTasks = useAppStore((state) => state.preparationTasks)
  const allSessions = useAppStore((state) => state.practiceSessions)
  const settings = useAppStore((state) => state.settings)
  const providers = useAppStore((state) => state.providers)
  const saveSession = useAppStore((state) => state.savePracticeSession)
  const cards = useMemo(() => allCards.filter((card) => card.projectId === project.id && card.projectSnapshotId === project.currentSnapshotId && card.status !== 'rejected' && card.status !== 'source-stale'), [allCards, project.id, project.currentSnapshotId])
  const capabilities = useMemo(() => allCapabilities.filter((item) => item.projectId === project.id && item.projectSnapshotId === project.currentSnapshotId), [allCapabilities, project.id, project.currentSnapshotId])
  const projectSessions = useMemo(() => allSessions.filter((session) => session.projectId === project.id).sort((left, right) => right.updatedAt - left.updatedAt), [allSessions, project.id])
  const recoverable = projectSessions.find((session) => session.projectSnapshotId === project.currentSnapshotId && (session.status === 'planned' || session.status === 'running'))
  const defaultCapability = capabilities.find((item) => item.importance === 'high' && item.evidenceStrength !== 'strong') ?? capabilities[0]
  const [primaryJobCapabilityId, setPrimaryJobCapabilityId] = useState(defaultCapability?.id ?? '')
  const [primaryDirection, setPrimaryDirection] = useState(defaultCapability?.name ?? cards[0]?.capabilityDirections[0] ?? '岗位匹配')
  const [confirmedCardIds, setConfirmedCardIds] = useState<string[]>([])
  const [questionCount, setQuestionCount] = useState<PracticeQuestionCount>(3)
  const [answerLength, setAnswerLength] = useState<AnswerLength>('standard')
  const [usePreviousWeakQuestions, setUsePreviousWeakQuestions] = useState(true)
  const [active, setActive] = useState<PracticeSession | undefined>(recoverable)
  const [answer, setAnswer] = useState('')
  const [voicePartial, setVoicePartial] = useState('')
  const [inputMode, setInputMode] = useState<PracticeInputMode>('manual')
  const [voiceRecorded, setVoiceRecorded] = useState(false)
  const [voiceStartedAt, setVoiceStartedAt] = useState(0)
  const [voiceRunning, setVoiceRunning] = useState(false)
  const [message, setMessage] = useState('')
  const runtimeRef = useRef<AsrRuntime>()
  const previous = previousPracticeSummary(project.id, projectSessions)
  const recommended = useMemo(() => recommendPracticeCards(primaryDirection, primaryJobCapabilityId || undefined, cards, capabilities), [cards, capabilities, primaryDirection, primaryJobCapabilityId])

  useEffect(() => {
    if (!active) setConfirmedCardIds(recommended)
  }, [active, recommended])

  useEffect(() => () => { void runtimeRef.current?.stop() }, [])

  const resetAnswer = (): void => {
    setAnswer('')
    setVoicePartial('')
    setVoiceRecorded(false)
    setVoiceStartedAt(0)
  }

  const generatePlan = (): void => {
    try {
      const plan = createPracticePlan({
        project,
        primaryDirection,
        primaryJobCapabilityId: primaryJobCapabilityId || undefined,
        cards,
        capabilities,
        confirmedCardIds,
        questionCount,
        answerLength,
        usePreviousWeakQuestions,
        previousSessions: projectSessions
      })
      const session = createPracticeSession(plan)
      saveSession(session)
      setActive(session)
      setMessage('题目计划已生成。请确认每题来源与方向后再开始。')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '题目计划生成失败。')
    }
  }

  const begin = (): void => {
    if (!active || active.status !== 'planned') return
    const session = startPracticeSession(active)
    saveSession(session)
    setActive(session)
    resetAnswer()
  }

  const stopVoice = async (): Promise<void> => {
    const runtime = runtimeRef.current
    runtimeRef.current = undefined
    setVoiceRunning(false)
    if (runtime) await runtime.stop().catch(() => undefined)
  }

  const startVoice = async (): Promise<void> => {
    try {
      if (settings.asr.mode === 'demo') throw new Error('演示模式不会伪造语音记录。请在设置中选择本地 FunASR 或云端识别后再录音。')
      await stopVoice()
      const stream = await captureMicrophone()
      setInputMode('voice')
      setVoiceRunning(true)
      setVoiceRecorded(false)
      setVoiceStartedAt(Date.now())
      setMessage('正在使用麦克风记录真实回答；识别到的文字会实时写入下方输入框。')
      const onMessage = (item: { text: string; final: boolean }): void => {
        if (item.final) {
          setAnswer((current) => `${current}${current.trim() ? ' ' : ''}${item.text.trim()}`.trim())
          setVoicePartial('')
          setVoiceRecorded(true)
        } else setVoicePartial(item.text)
      }
      const onError = (error: Error): void => setMessage(error.message)
      if (settings.asr.mode === 'local-funasr') {
        runtimeRef.current = await startFunAsr(stream, settings.asr.localEndpoint, 'candidate', onMessage, onError, settings.asr.languageMode)
      } else if (settings.asr.mode === 'cloud-realtime') {
        runtimeRef.current = await startRealtimeCloudAsr(stream, 'candidate', {
          providerId: settings.asr.cloudProviderId,
          endpoint: settings.asr.realtimeEndpoint,
          model: settings.asr.realtimeModel,
          protocol: settings.asr.realtimeProtocol,
          delay: settings.asr.realtimeDelay,
          vadSilenceMs: settings.asr.realtimeVadSilenceMs,
          languages: settings.asr.languageMode === 'auto' ? ['zh', 'en'] : [settings.asr.languageMode]
        }, onMessage, onError)
      } else {
        runtimeRef.current = await startCloudAsr(stream, 'candidate', {
          providerId: settings.asr.cloudProviderId,
          endpoint: settings.asr.cloudEndpoint,
          model: settings.asr.cloudModel,
          languageMode: settings.asr.languageMode
        }, onMessage, onError)
      }
    } catch (error) {
      setVoiceRunning(false)
      setMessage(error instanceof Error ? error.message : '麦克风启动失败。')
    }
  }

  const submit = async (): Promise<void> => {
    if (!active || active.status !== 'running') return
    try {
      await stopVoice()
      let session = recordPracticeResponse(active, {
        actualAnswer: answer,
        inputMode,
        voiceRecorded,
        ...(voiceStartedAt ? { durationMs: Date.now() - voiceStartedAt } : {})
      })
      if (session.responses.length === session.plan.questionCount) {
        const result = completePracticeSession({ session, project, existingTasks: allTasks })
        session = result.session
        saveSession(session, result.tasks)
        setMessage(`练习已完成：生成 ${session.reviews.length} 份逐题复盘，并关联 ${new Set(session.reviews.flatMap((review) => review.preparationTaskIds)).size} 个准备任务。`)
      } else {
        saveSession(session)
      }
      setActive(session)
      resetAnswer()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '回答保存失败。')
    }
  }

  const cancel = async (): Promise<void> => {
    if (!active) return
    await stopVoice()
    try {
      const session = cancelPracticeSession(active)
      saveSession(session)
      setActive(session)
      setMessage(`练习已取消，仅保留 ${session.responses.length} 道已完成题及对应复盘。`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '取消失败。')
    }
  }

  const newPractice = (): void => {
    void stopVoice()
    setActive(undefined)
    resetAnswer()
    setMessage('')
    setConfirmedCardIds(recommended)
  }

  if (active?.status === 'completed' || active?.status === 'cancelled') {
    return <PracticeReview session={active} cards={cards} message={message} onNew={newPractice} />
  }

  if (active?.status === 'running') {
    const question = active.plan.questions[active.currentQuestionIndex]
    return <div className="practice-workbench" data-testid="directed-practice-running">
      <header className="practice-workbench-header"><div><span className="eyebrow">真实回答练习</span><h2>{active.plan.primaryDirection}</h2><p>第 {active.currentQuestionIndex + 1}/{active.plan.questionCount} 题 · {LENGTH_LABELS[active.plan.answerLength]}</p></div><button className="secondary-button danger-action" onClick={() => void cancel()}><X size={14} />取消练习</button></header>
      {question && <div className="practice-running-grid">
        <section className="practice-question-card">
          <div className="practice-progress"><span style={{ width: `${active.currentQuestionIndex / active.plan.questionCount * 100}%` }} /></div>
          <span className="question-order">QUESTION {question.order}</span><h3>{question.text}</h3>
          <div className="practice-question-meta"><span><Target size={13} />主方向：{question.mainDirection}</span>{question.auxiliaryDirection && <span>辅助：{question.auxiliaryDirection}</span>}</div>
          <div className="practice-source-list">{question.sources.map((source) => <article key={`${source.type}-${source.sourceId}`}><b>{SOURCE_LABELS[source.type]}</b><span>{source.detail}</span>{source.quote && <blockquote>{source.quote}</blockquote>}</article>)}</div>
          <div className="practice-dimensions"><b>本题评价维度</b>{question.evaluationDimensions.map((dimension) => <span key={dimension}>{dimension}</span>)}</div>
        </section>
        <section className="practice-answer-card">
          <header><div><span className="eyebrow">你的实际回答</span><h3>{inputMode === 'voice' ? '麦克风转写' : '手动输入'}</h3></div><div className="practice-input-switch"><button className={inputMode === 'manual' ? 'active' : ''} onClick={() => { void stopVoice(); setInputMode('manual') }}>键盘</button><button className={inputMode === 'voice' ? 'active' : ''} onClick={() => setInputMode('voice')}>语音</button></div></header>
          {inputMode === 'voice' && <div className={`practice-voice-status ${voiceRunning ? 'recording' : ''}`}><Mic size={17} /><div><strong>{voiceRunning ? '正在录音与识别' : voiceRecorded ? '已保存真实语音转写' : '尚未开始录音'}</strong><span>{settings.asr.mode === 'local-funasr' ? '本地 FunASR' : settings.asr.mode === 'cloud-realtime' ? '云端实时流' : settings.asr.mode === 'cloud' ? '云端分片识别' : '演示模式不可录音'}</span></div>{voiceRunning ? <button onClick={() => void stopVoice()}><Square size={13} />停止</button> : <button onClick={() => void startVoice()}><Mic size={13} />开始录音</button>}</div>}
          <textarea value={`${answer}${voicePartial ? `${answer ? ' ' : ''}${voicePartial}` : ''}`} onChange={(event) => { setAnswer(event.target.value); setVoicePartial(''); if (inputMode === 'voice' && !voiceRunning) setInputMode('manual') }} placeholder="请完整回答当前问题；手动输入会原样保存，语音模式只保存本次真实麦克风转写。" />
          {message && <div className="practice-inline-message">{message}</div>}
          <footer><span>{answer.trim().length} 字{voiceRecorded ? ' · 已记录真实语音' : ''}</span><button className="primary-button" onClick={() => void submit()} disabled={!answer.trim() || (inputMode === 'voice' && !voiceRecorded)}><Send size={14} />保存并进入下一题</button></footer>
        </section>
      </div>}
    </div>
  }

  if (active?.status === 'planned') {
    return <div className="practice-workbench" data-testid="directed-practice-plan">
      <header className="practice-workbench-header"><div><span className="eyebrow">开始前确认</span><h2>结构化题目计划</h2><p>{active.plan.questionCount} 道主问题 · {LENGTH_LABELS[active.plan.answerLength]} · 不会写入正式面试记录</p></div><div><button className="secondary-button" onClick={newPractice}><RotateCcw size={14} />重新配置</button><button className="primary-button" onClick={begin}><ChevronRight size={14} />确认并开始</button></div></header>
      {message && <div className="notice project-notice">{message}</div>}
      <div className="practice-plan-list">{active.plan.questions.map((question) => <article key={question.id} className="practice-plan-question"><span>{String(question.order).padStart(2, '0')}</span><div><h3>{question.text}</h3><p><b>主方向</b>{question.mainDirection}{question.auxiliaryDirection && <> · <b>辅助方向</b>{question.auxiliaryDirection}</>}</p><div>{question.sources.map((source) => <em key={source.sourceId}>{SOURCE_LABELS[source.type]} · {source.detail}</em>)}</div><small>关联卡片：{question.capabilityCardIds.map((id) => cards.find((card) => card.id === id)?.name).filter(Boolean).join('、') || '无'} · 评价：{question.evaluationDimensions.join('、')}</small></div></article>)}</div>
    </div>
  }

  return <div className="practice-workbench practice-setup" data-testid="directed-practice-setup">
    <header className="practice-workbench-header"><div><span className="eyebrow">项目内定向练习</span><h2>用真实回答练 3～5 题</h2><p>先固定主方向和题目来源；系统只使用当前项目快照、能力卡片、证据缺口和限定通用意图。</p></div><Target size={25} /></header>
    {previous.dimensions.length > 0 && <section className="practice-previous-card"><History size={18} /><div><strong>上次薄弱方向</strong><p>{previous.dimensions.join('、')}</p><small>来源：{previous.sources.join('、')} · 开启“使用上次薄弱问题”后会优先安排。</small></div></section>}
    <div className="practice-setup-grid">
      <section className="practice-config-card"><header><span>01</span><div><h3>主练习方向</h3><p>每次只绑定一个主方向，所有题目都会围绕它展开。</p></div></header><label>岗位能力方向<select value={primaryJobCapabilityId} onChange={(event) => { const capability = capabilities.find((item) => item.id === event.target.value); setPrimaryJobCapabilityId(event.target.value); if (capability) setPrimaryDirection(capability.name) }}><option value="">自定义方向</option>{capabilities.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.sourceLabel}</option>)}</select></label><label>本次主方向<input value={primaryDirection} onChange={(event) => setPrimaryDirection(event.target.value)} placeholder="例如：跨团队项目推进" /></label></section>
      <section className="practice-config-card"><header><span>02</span><div><h3>确认关联卡片</h3><p>系统先推荐；你可以逐张确认，不会把未选卡片偷偷带入题目。</p></div></header><div className="practice-card-choices">{cards.length ? cards.map((card) => <label key={card.id} className={confirmedCardIds.includes(card.id) ? 'selected' : ''}><input type="checkbox" checked={confirmedCardIds.includes(card.id)} onChange={() => setConfirmedCardIds((current) => current.includes(card.id) ? current.filter((id) => id !== card.id) : [...current, card.id])} /><span><strong>{card.name}</strong><small>{recommended.includes(card.id) ? '系统推荐' : '可选'} · 完整度 {card.completeness}%</small></span></label>) : <p>当前项目还没有可用能力卡片，仍可用 JD、证据缺口和限定通用意图练习。</p>}</div></section>
      <section className="practice-config-card practice-config-span"><header><span>03</span><div><h3>练习参数</h3><p>题数只允许 3、4、5；回答长度影响目标表达时长，不改变事实边界。</p></div></header><div className="practice-option-row"><fieldset><legend>主问题数量</legend>{([3, 4, 5] as const).map((count) => <button key={count} className={questionCount === count ? 'active' : ''} onClick={() => setQuestionCount(count)}>{count} 题</button>)}</fieldset><fieldset><legend>回答长度</legend>{(['brief', 'standard', 'detailed'] as const).map((length) => <button key={length} className={answerLength === length ? 'active' : ''} onClick={() => setAnswerLength(length)}>{LENGTH_LABELS[length]}</button>)}</fieldset><label className="practice-toggle"><input type="checkbox" checked={usePreviousWeakQuestions} onChange={(event) => setUsePreviousWeakQuestions(event.target.checked)} /><span><strong>使用上次薄弱问题</strong><small>仅在本项目有历史逐题复盘时生效。</small></span></label></div></section>
    </div>
    {message && <div className="practice-inline-message"><AlertTriangle size={14} />{message}</div>}
    <footer className="practice-setup-footer"><div><Clock3 size={15} /><span>预计 {questionCount * (answerLength === 'brief' ? 1 : answerLength === 'standard' ? 2 : 3)}～{questionCount * (answerLength === 'brief' ? 2 : answerLength === 'standard' ? 4 : 6)} 分钟</span></div><button className="primary-button" disabled={!primaryDirection.trim()} onClick={generatePlan}><FileText size={14} />生成并预览题目计划</button></footer>
  </div>
}

function PracticeReview({ session, cards, message, onNew }: { session: PracticeSession; cards: ReturnType<typeof useAppStore.getState>['capabilityCards']; message: string; onNew(): void }): JSX.Element {
  return <div className="practice-workbench" data-testid="directed-practice-review">
    <header className="practice-workbench-header"><div><span className="eyebrow">逐题复盘</span><h2>{session.status === 'completed' ? '定向练习已完成' : '练习已取消'}</h2><p>保留 {session.responses.length}/{session.plan.questionCount} 道真实回答；未回答题目不会生成复盘。</p></div><button className="primary-button" onClick={onNew}><RotateCcw size={14} />再次练习</button></header>
    {message && <div className="notice project-notice"><CheckCircle2 size={15} />{message}</div>}
    <div className="practice-review-list">{session.reviews.map((review, index) => { const question = session.plan.questions.find((item) => item.id === review.questionId); return <article key={review.id}><header><span>{index + 1}</span><div><h3>{review.question}</h3><p>{question?.mainDirection}{question?.auxiliaryDirection ? ` · 辅助：${question.auxiliaryDirection}` : ''}</p></div></header><section><h4>我的实际回答</h4><p>{review.actualAnswer}</p></section><div className="practice-review-columns"><section><h4>做得较好</h4>{review.strengths.length ? review.strengths.map((item) => <p key={item}><CheckCircle2 size={13} />{item}</p>) : <p>本题暂无可确认的充分项。</p>}</section><section><h4>需要补充</h4>{review.improvements.length ? review.improvements.map((item) => <p key={item}><AlertTriangle size={13} />{item}</p>) : <p>计划维度已覆盖。</p>}</section></div><footer><span>关联卡片：{question?.capabilityCardIds.map((id) => cards.find((card) => card.id === id)?.name).filter(Boolean).join('、') || '无'}</span><span>准备任务：{review.preparationTaskIds.length} 个</span></footer></article> })}</div>
  </div>
}
