import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Mic,
  Pause,
  Play,
  RefreshCcw,
  Send,
  ShieldCheck,
  SkipForward,
  Sparkles,
  Square,
  StopCircle,
  Target,
  TimerReset
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  SIMULATION_FOLLOW_UP_LABELS,
  SIMULATION_RUNTIME_STATE_LABELS,
  advanceSimulationQuestion,
  applySimulationEvaluation,
  beginSimulationAnswer,
  cancelSimulationSession,
  continueSimulationAnswerTiming,
  createSimulationSession,
  enforceSimulationDeadlines,
  failSimulationEvaluation,
  pauseSimulationSession,
  prepareSimulationSession,
  resumeSimulationSession,
  retrySimulationEvaluation,
  retrySimulationFailureSave,
  simulationTimerView,
  skipSimulationQuestion,
  snapshotSimulationTiming,
  startSimulationSession,
  stopSimulationAnswerTiming,
  submitSimulationAnswer
} from '../../../shared/simulationRuntime'
import type { CapabilityCard, InterviewProject, SimulationInputMode, SimulationPlan, SimulationSession } from '../../../shared/types'
import { captureMicrophone, startCloudAsr, startFunAsr, startRealtimeCloudAsr, type AsrRuntime } from '../services/audio'
import { useAppStore } from '../store/appStore'
import { answerEvaluationFailureFromError, unwrapAnswerEvaluationReply } from '../../../shared/answerEvaluationFailure'
import { AnswerEvaluationFailures } from './AnswerEvaluationDetails'
import { SimulationSetupView } from './SimulationSetupView'
import { StructuredReviewView } from './StructuredReviewView'
import { answerDraftScope, saveAnswerDraft } from '../../../shared/answerDraft'
import { useAnswerDraftPersistence } from '../hooks/useAnswerDraftPersistence'
import { AnswerDraftNotice } from './AnswerDraftNotice'
import { ObservationStandards } from './ObservationStandards'

function formatDuration(milliseconds: number): string {
  const total = Math.max(0, Math.ceil(milliseconds / 1_000))
  const minutes = Math.floor(total / 60)
  return `${String(minutes).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function cardFactIds(card: CapabilityCard): string[] {
  return [...new Set([
    ...card.confirmedRoles,
    ...card.pendingRoles,
    ...card.confirmedActions,
    ...card.confirmedResults,
    ...card.confirmedMetrics,
    ...card.toolsAndMethods,
    ...(card.timeInfo ? [card.timeInfo] : []),
    ...(card.teamInfo ? [card.teamInfo] : [])
  ].filter((fact) => fact.status !== 'rejected').map((fact) => fact.id))]
}

export function SimulationWorkspaceView({ project }: { project: InterviewProject }): JSX.Element {
  const sessions = useAppStore((state) => state.simulationSessions)
  const cards = useAppStore((state) => state.capabilityCards)
  const saveSession = useAppStore((state) => state.saveSimulationSession)
  const projectSessions = useMemo(() => sessions.filter((session) => session.projectId === project.id).sort((left, right) => right.updatedAt - left.updatedAt), [project.id, sessions])
  const [selectedSessionId, setSelectedSessionId] = useState(projectSessions[0]?.id ?? '')
  const activeSession = projectSessions.find((session) => session.id === selectedSessionId) ?? projectSessions[0]
  const [showSetup, setShowSetup] = useState(!activeSession)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!selectedSessionId && projectSessions[0]) setSelectedSessionId(projectSessions[0].id)
  }, [projectSessions, selectedSessionId])

  const start = async (plan: SimulationPlan): Promise<void> => {
    setError('')
    try {
      const relatedCards = cards.filter((card) => card.projectId === project.id)
      const facts = plan.cardSnapshot
        ? Object.fromEntries(plan.cardSnapshot.cards.map((card) => [card.id, card.facts.filter((fact) => fact.status !== 'rejected').map((fact) => fact.id)]))
        : Object.fromEntries(relatedCards.map((card) => [card.id, cardFactIds(card)]))
      let session = createSimulationSession(plan, facts)
      await saveSession(session)
      session = prepareSimulationSession(session)
      await saveSession(session)
      session = startSimulationSession(session)
      await saveSession(session)
      setSelectedSessionId(session.id)
      setShowSetup(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '模拟启动失败。')
    }
  }

  return <div className="simulation-workspace-shell">
    {error && <div className="simulation-runtime-global-error" role="alert"><AlertTriangle size={15} />{error}</div>}
    {activeSession && !showSetup
      ? <SimulationRunView session={activeSession} project={project} cards={cards} sessions={projectSessions} onSelectSession={setSelectedSessionId} onNew={() => { setError(''); setShowSetup(true) }} />
      : <SimulationSetupView project={project} onStart={start} />}
  </div>
}

export function SimulationRunView({ session, project, cards, sessions, onSelectSession, onNew }: { session: SimulationSession; project: InterviewProject; cards: CapabilityCard[]; sessions: SimulationSession[]; onSelectSession(id: string): void; onNew(): void }): JSX.Element {
  const settings = useAppStore((state) => state.settings)
  const saveSession = useAppStore((state) => state.saveSimulationSession)
  const [now, setNow] = useState(Date.now())
  const [answer, setAnswer] = useState('')
  const [voicePartial, setVoicePartial] = useState('')
  const [inputMode, setInputMode] = useState<SimulationInputMode>('manual')
  const [voiceRecorded, setVoiceRecorded] = useState(false)
  const answerDraftRef = useRef({ answer, voiceRecorded })
  answerDraftRef.current = { answer, voiceRecorded }
  const [voiceRunning, setVoiceRunning] = useState(false)
  const [message, setMessage] = useState('')
  const [pendingFailureSave, setPendingFailureSave] = useState<SimulationSession>()
  const [cancelConfirm, setCancelConfirm] = useState(false)
  const runtimeRef = useRef<AsrRuntime>()
  const voiceStartGenerationRef = useRef(0)
  const voiceStartingRef = useRef(false)
  const voiceMountedRef = useRef(true)
  const pendingVoiceStreamRef = useRef<MediaStream>()
  const recordingScopeRef = useRef<string>()
  const actionRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const stoppingVoiceRef = useRef<Promise<boolean>>()
  const voiceReviewRef = useRef('')
  const [voiceReview, setVoiceReview] = useState('')
  const evaluatingTurnRef = useRef('')
  const persistenceRef = useRef(false)
  const lastPersistRef = useRef(Date.now())
  const question = session.planSnapshot.questions[session.currentQuestionIndex]
  const run = question ? session.questionRuns.find((item) => item.questionId === question.id) : undefined
  const latestDecision = run ? [...run.followUpDecisions].reverse().find((item) => item.decision === 'ask') : undefined
  const currentPrompt = session.state === 'FOLLOW_UP' || (session.state === 'ANSWERING' && latestDecision && run?.answerTurns.at(-1)?.prompt !== latestDecision.prompt)
    ? latestDecision?.prompt ?? question?.question
    : question?.question
  const timers = simulationTimerView(session, now)
  const progress = session.planSnapshot.questions.length ? session.questionRuns.filter((item) => ['completed', 'cancelled'].includes(item.status)).length / session.planSnapshot.questions.length * 100 : 0
  const canSubmit = !busy && !voiceReview && Boolean(answer.trim()) && (inputMode !== 'voice' || voiceRecorded)
  const draftPersistence = useAnswerDraftPersistence({
    scope: answerDraftScope(session), stored: session.answerDraft,
    value: { text: answer, partialText: voicePartial, inputMode, voiceRecorded, requiresReview: Boolean(voiceReview) },
    restore(value) {
      answerDraftRef.current = { answer: value.text, voiceRecorded: value.voiceRecorded }
      setAnswer(value.text); setVoicePartial(value.partialText); setInputMode(value.inputMode); setVoiceRecorded(value.voiceRecorded)
      voiceReviewRef.current = value.requiresReview ? '已恢复上次未提交的语音文字。录音未自动恢复，请核对后确认。' : ''
      setVoiceReview(voiceReviewRef.current)
    },
    async save(scope, value) {
      const state = useAppStore.getState()
      const current = state.simulationSessions.find((item) => answerDraftScope(item) === scope)
      if (current) await state.saveSimulationSession(saveAnswerDraft(current, scope, value))
    }
  })
  const flushLatestDraft = (): Promise<boolean> => draftPersistence.flush({ text: answerDraftRef.current.answer,
    partialText: '', inputMode: voiceReviewRef.current ? 'manual' : inputMode,
    voiceRecorded: answerDraftRef.current.voiceRecorded, requiresReview: Boolean(voiceReviewRef.current) })

  const stopVoice = (): Promise<boolean> => {
    voiceStartGenerationRef.current += 1
    voiceStartingRef.current = false
    pendingVoiceStreamRef.current?.getTracks().forEach((track) => track.stop())
    pendingVoiceStreamRef.current = undefined
    if (!runtimeRef.current && !stoppingVoiceRef.current) recordingScopeRef.current = undefined
    if (stoppingVoiceRef.current) return stoppingVoiceRef.current
    const runtime = runtimeRef.current
    runtimeRef.current = undefined
    setVoiceRunning(false)
    const stopping = (async () => {
      if (runtime) {
        let warning = ''
        let unconfirmedText = ''
        let timingSaved = true
        const latest = useAppStore.getState().simulationSessions.find((item) => item.id === session.id)
        if (latest) {
          const frozen = stopSimulationAnswerTiming(latest)
          if (frozen !== latest) {
            try { await saveSession(frozen) }
            catch { timingSaved = false; setMessage('回答计时尚未保存。录音会安全停止，请重试提交；本题没有被标为完成。') }
          }
        }
        try {
          await runtime.stop()
          const result = runtime.finalization?.()
          if (result && !result.complete) { warning = result.message; unconfirmedText = result.unconfirmedText }
        } catch {
          warning = '录音收尾失败，回答可能不完整。请核对并补齐文字后确认，再提交。'
        }
        if (warning) {
          voiceReviewRef.current = warning
          setVoiceReview(warning)
          setMessage(warning)
          // A partial is only an editable manual draft, never confirmed ASR output.
          if (unconfirmedText) {
            const draft = `${answerDraftRef.current.answer} ${unconfirmedText}`.trim()
            answerDraftRef.current = { ...answerDraftRef.current, answer: draft }
            setAnswer(draft)
            setVoicePartial('')
          }
          setInputMode('manual')
        }
        if (!timingSaved) return false
      }
      return !voiceReviewRef.current
    })()
    stoppingVoiceRef.current = stopping
    void stopping.then(() => { stoppingVoiceRef.current = undefined }, () => { stoppingVoiceRef.current = undefined })
    return stopping
  }

  useEffect(() => { voiceMountedRef.current = true; return () => {
    voiceMountedRef.current = false
    voiceStartGenerationRef.current += 1
    recordingScopeRef.current = undefined
    pendingVoiceStreamRef.current?.getTracks().forEach((track) => track.stop())
    pendingVoiceStreamRef.current = undefined
    void runtimeRef.current?.stop()
  } }, [])

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (persistenceRef.current || actionRef.current) return
      const latest = useAppStore.getState().simulationSessions.find((item) => item.id === session.id)
      if (!latest) return
      const timestamp = Date.now()
      const enforced = enforceSimulationDeadlines(latest, timestamp)
      const shouldCheckpoint = enforced === latest && ['ASKING', 'ANSWERING', 'FOLLOW_UP'].includes(latest.state) && timestamp - lastPersistRef.current >= 5_000
      if (enforced === latest && !shouldCheckpoint) return
      persistenceRef.current = true
      const target = enforced === latest ? snapshotSimulationTiming(latest, timestamp) : enforced
      void saveSession(target).catch((cause) => setMessage(cause instanceof Error ? cause.message : '计时状态保存失败。')).finally(() => {
        lastPersistRef.current = timestamp
        persistenceRef.current = false
      })
    }, 500)
    return () => window.clearInterval(interval)
  }, [saveSession, session.id])

  useEffect(() => {
    if (session.state !== 'EVALUATING' || !run?.answerTurns.length) return
    const turn = run.answerTurns.at(-1)!
    if (evaluatingTurnRef.current === turn.id) return
    evaluatingTurnRef.current = turn.id
    let disposed = false
    setMessage('正在核对回答中的角色、行动、结果与资料一致性……')
    void window.interviewApi.simulation.evaluateAttempt({ sessionId: session.id, answerTurnId: turn.id }).then(unwrapAnswerEvaluationReply).then(async (result) => {
      if (disposed) return
      const latest = useAppStore.getState().simulationSessions.find((item) => item.id === session.id)
      if (!latest || latest.state !== 'EVALUATING') return
      const next = applySimulationEvaluation(latest, result.candidate)
      await saveSession(next)
      setMessage(next.state === 'FOLLOW_UP' ? '已选择一个最高优先级缺口进行追问。' : '本题覆盖判断完成。')
    }).catch(async (cause) => {
      if (disposed) return
      const latest = useAppStore.getState().simulationSessions.find((item) => item.id === session.id)
      if (!latest || latest.state !== 'EVALUATING') return
      const text = cause instanceof Error ? cause.message : '回答覆盖判断失败。'
      const code = /JSON|字段|维度|引用/u.test(text) ? 'invalid-model-output' : 'model-failed'
      let failed: SimulationSession | undefined
      try {
        failed = failSimulationEvaluation(latest, text, code, Date.now(), answerEvaluationFailureFromError(cause))
        await saveSession(failed)
        setPendingFailureSave(undefined)
        setMessage(text)
      } catch {
        if (failed) setPendingFailureSave(failed)
        setMessage('评价未完成，失败状态尚未保存；实际回答仍保留，请点击重试保存失败状态。')
      }
    })
    return () => { disposed = true }
  }, [run?.answerTurns.length, saveSession, session.id, session.state])

  const startVoice = async (): Promise<void> => {
    if (voiceStartingRef.current || runtimeRef.current) return
    voiceStartingRef.current = true
    const expectedScope = answerDraftScope(useAppStore.getState().simulationSessions.find((item) => item.id === session.id))
    let generation = -1
    let acquiredStream: MediaStream | undefined
    try {
      if (settings.asr.mode === 'demo') throw new Error('演示模式不会伪造语音回答，请选择本地 FunASR 或云端识别。')
      if (!await stopVoice()) return
      if (!voiceMountedRef.current) return
      generation = ++voiceStartGenerationRef.current
      voiceStartingRef.current = true
      setMessage('正在连接麦克风与识别服务；切换键盘、暂停或离开页面会取消启动。')
      const latest = useAppStore.getState().simulationSessions.find((item) => item.id === session.id) ?? session
      const continued = continueSimulationAnswerTiming(latest)
      if (continued !== latest) await saveSession(continued)
      const stream = await captureMicrophone()
      acquiredStream = stream
      if (generation !== voiceStartGenerationRef.current || expectedScope !== answerDraftScope(useAppStore.getState().simulationSessions.find((item) => item.id === session.id))) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      pendingVoiceStreamRef.current = stream
      const recordingScope = answerDraftScope(useAppStore.getState().simulationSessions.find((item) => item.id === session.id))
      if (!recordingScope) throw new Error('当前题目已变化，请重新开始录音。')
      recordingScopeRef.current = recordingScope
      setInputMode('voice')
      setVoiceRunning(true)
      setVoiceRecorded(false)
      setMessage('正在记录真实回答；最终转写会原样保存到本场模拟。')
      const onMessage = (item: { text: string; final: boolean }): void => {
        const currentSession = useAppStore.getState().simulationSessions.find((candidate) => answerDraftScope(candidate) === recordingScope)
        if (recordingScopeRef.current !== recordingScope || !currentSession) return
        if (item.final) {
          const current = answerDraftRef.current.answer
          const next = `${current}${current.trim() ? ' ' : ''}${item.text.trim()}`.trim()
          answerDraftRef.current = { answer: next, voiceRecorded: true }
          setAnswer(next)
          setVoicePartial('')
          setVoiceRecorded(true)
        } else setVoicePartial(item.text)
      }
      const onError = (cause: Error): void => { if (recordingScopeRef.current === recordingScope) setMessage(cause.message) }
      let startedRuntime: AsrRuntime
      if (settings.asr.mode === 'local-funasr') {
        startedRuntime = await startFunAsr(stream, settings.asr.localEndpoint, 'candidate', onMessage, onError, settings.asr.languageMode,
          undefined, undefined, undefined, [], (event) => {
            if (recordingScopeRef.current !== recordingScope) return
            if (event.state !== 'connected') setVoicePartial('')
            setMessage(event.message)
          })
      } else if (settings.asr.mode === 'cloud-realtime') {
        startedRuntime = await startRealtimeCloudAsr(stream, 'candidate', {
          providerId: settings.asr.cloudProviderId,
          endpoint: settings.asr.realtimeEndpoint,
          model: settings.asr.realtimeModel,
          protocol: settings.asr.realtimeProtocol,
          delay: settings.asr.realtimeDelay,
          vadSilenceMs: settings.asr.realtimeVadSilenceMs,
          languages: settings.asr.languageMode === 'auto' ? ['zh', 'en'] : [settings.asr.languageMode]
        }, onMessage, onError)
      } else {
        startedRuntime = await startCloudAsr(stream, 'candidate', {
          providerId: settings.asr.cloudProviderId,
          endpoint: settings.asr.cloudEndpoint,
          model: settings.asr.cloudModel,
          languageMode: settings.asr.languageMode
        }, onMessage, onError)
      }
      if (pendingVoiceStreamRef.current === stream) pendingVoiceStreamRef.current = undefined
      if (generation !== voiceStartGenerationRef.current || expectedScope !== answerDraftScope(useAppStore.getState().simulationSessions.find((item) => item.id === session.id))) {
        await startedRuntime.stop()
        return
      }
      runtimeRef.current = startedRuntime
    } catch (cause) {
      acquiredStream?.getTracks().forEach((track) => track.stop())
      if (generation === -1 || generation === voiceStartGenerationRef.current) {
        setVoiceRunning(false)
        setMessage(cause instanceof Error ? cause.message : '麦克风启动失败。')
      }
    } finally {
      if (generation === -1 || generation === voiceStartGenerationRef.current) voiceStartingRef.current = false
      if (pendingVoiceStreamRef.current === acquiredStream) pendingVoiceStreamRef.current = undefined
    }
  }

  const startAnswer = async (): Promise<void> => {
    try {
      const current = useAppStore.getState().simulationSessions.find((item) => item.id === session.id) ?? session
      await saveSession(beginSimulationAnswer(current))
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : '无法开始回答。')
    }
  }

  const submit = async (): Promise<void> => {
    if (actionRef.current) return
    actionRef.current = true; setBusy(true)
    try {
      const latest = useAppStore.getState().simulationSessions.find((item) => item.id === session.id) ?? session
      const frozen = stopSimulationAnswerTiming(latest)
      if (frozen !== latest) await saveSession(frozen)
      if (!await stopVoice()) return
      if (!await draftPersistence.flush({ text: answerDraftRef.current.answer, partialText: '', inputMode,
        voiceRecorded: answerDraftRef.current.voiceRecorded, requiresReview: Boolean(voiceReviewRef.current) })) return
      const current = useAppStore.getState().simulationSessions.find((item) => item.id === session.id) ?? frozen
      const next = submitSimulationAnswer(current, {
        actualAnswer: answerDraftRef.current.answer,
        inputMode,
        voiceRecorded: answerDraftRef.current.voiceRecorded
      })
      evaluatingTurnRef.current = ''
      await saveSession(next)
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : '回答保存失败。')
    } finally {
      actionRef.current = false; setBusy(false)
    }
  }

  const continueAnswerClock = (): void => {
    const latest = useAppStore.getState().simulationSessions.find((item) => item.id === session.id) ?? session
    const continued = continueSimulationAnswerTiming(latest)
    if (continued !== latest) void saveSession(continued).catch(() => setMessage('作答计时未恢复，请稍后重试；文字仍在当前输入框中。'))
  }

  const update = async (transition: (current: SimulationSession) => SimulationSession, successMessage = ''): Promise<void> => {
    if (actionRef.current) return
    actionRef.current = true; setBusy(true)
    try {
      await stopVoice()
      if (!await flushLatestDraft()) return
      const current = useAppStore.getState().simulationSessions.find((item) => item.id === session.id) ?? session
      await saveSession(transition(current))
      if (successMessage) setMessage(successMessage)
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : '模拟状态保存失败。')
    } finally {
      actionRef.current = false; setBusy(false)
    }
  }

  const retry = async (): Promise<void> => {
    evaluatingTurnRef.current = ''
    await update(retrySimulationEvaluation, '正在重新进行覆盖判断……')
  }

  const retryFailureSave = async (): Promise<void> => {
    if (!pendingFailureSave || pendingFailureSave.id !== session.id || busy) return
    setBusy(true)
    try {
      const latest = useAppStore.getState().simulationSessions.find((item) => item.id === session.id)
      if (!latest) throw new Error('会话已变化，未写入旧失败状态。')
      await saveSession(retrySimulationFailureSave(latest, pendingFailureSave))
      setPendingFailureSave(undefined)
      setMessage('失败状态已保存；可查看请求或重新评估，不需要重复作答。')
    } catch { setMessage('失败状态仍未保存；实际回答保留，可再次重试保存。') }
    finally { setBusy(false) }
  }

  if (session.state === 'PLANNED' || session.state === 'READY') {
    const continueStart = async (): Promise<void> => {
      let next = session
      if (next.state === 'PLANNED') {
        next = prepareSimulationSession(next)
        await saveSession(next)
      }
      if (next.state === 'READY') next = startSimulationSession(next)
      await saveSession(next)
    }
    return <div className="simulation-workbench simulation-runtime-empty"><Sparkles size={34} /><span className="eyebrow">已恢复启动进度</span><h2>{SIMULATION_RUNTIME_STATE_LABELS[session.state]}</h2><p>计划和项目快照已经保存。继续后会从第一道未开始题进入模拟。</p><button className="primary-button" onClick={() => void continueStart()}><Play size={14} />继续开始</button></div>
  }

  if (session.state === 'COMPLETED' || session.state === 'CANCELLED') {
    return <StructuredReviewView session={session} project={project} cards={cards} sessions={sessions} onSelectSession={onSelectSession} onNew={onNew} />
  }

  return <div className="simulation-workbench simulation-runtime" data-testid="simulation-runtime">
    <header className="simulation-runtime-header" title={`${session.planSnapshot.settings.round} · ${session.planSnapshot.settings.difficulty} · 计划快照已锁定`}>
      <AiTaskPanel purpose="simulation" compact />
      <div><span className="eyebrow">结构化模拟进行中</span><h2>{SIMULATION_RUNTIME_STATE_LABELS[session.state]}</h2><p>{session.planSnapshot.settings.round.toUpperCase()} · {session.planSnapshot.settings.difficulty} · 计划快照已锁定</p></div>
      <div className="simulation-runtime-clocks"><article><Clock3 size={15} /><span>全场剩余</span><strong>{formatDuration(timers.remainingMs)}</strong></article><article><TimerReset size={15} /><span>本题用时</span><strong>{formatDuration(timers.currentQuestionElapsedMs)}</strong></article><article><Sparkles size={15} /><span>追问轮数</span><strong>{run?.followUpCount ?? 0}/{question?.followUpRule.maxRounds ?? 0}</strong></article></div>
    </header>
    <div className="simulation-runtime-progress"><span style={{ width: `${progress}%` }} /></div>

    <div className="simulation-runtime-grid">
      <section className="simulation-runtime-question-card">
        <header><span>QUESTION {question?.order ?? '—'} / {session.planSnapshot.questions.length}</span><em>{question?.mainDirectionName}</em></header>
        <h3>{currentPrompt}</h3>
        {latestDecision?.decision === 'ask' && ['FOLLOW_UP', 'ANSWERING'].includes(session.state) && <div className="simulation-follow-up-reason"><Target size={14} /><div><strong>{latestDecision.trigger ? SIMULATION_FOLLOW_UP_LABELS[latestDecision.trigger] : '继续追问'}</strong><span>只针对一个最高优先级缺口：{latestDecision.reason}</span></div></div>}
        <div className="simulation-runtime-dimensions"><b>本题观察维度</b>{question?.evaluationDimensions.map((dimension) => {
          const values = run?.evaluations.filter((item) => item.dimensionId === dimension.id) ?? []
          const sufficient = values.some((item) => item.coverage === 'sufficient')
          return <span key={dimension.id} className={sufficient ? 'sufficient' : ''}>{sufficient ? <CheckCircle2 size={11} /> : null}{dimension.label}</span>
        })}</div>
        {question && <ObservationStandards dimensions={question.evaluationDimensions} />}
        <div className="simulation-runtime-source-note"><ShieldCheck size={14} /><span>关联卡片仅用于确定追问方向和事实核验，界面与问题都不会泄露卡片答案。</span></div>
        {run?.answerTurns.length ? <div className="simulation-runtime-transcript"><b>本题已保存回答</b>{run.answerTurns.map((turn) => <article key={turn.id}><span>{turn.kind === 'main' ? '主答' : '追答'} · {turn.inputMode === 'voice' ? '语音' : '键盘'}</span><p>{turn.actualAnswer}</p></article>)}</div> : null}
      </section>

      <section className="simulation-runtime-answer-card">
        <div className="answer-card-scroll">
        {session.state === 'PAUSED' ? <div className="simulation-runtime-state-panel"><Pause size={30} /><h3>模拟已暂停</h3><p>题目、回答草稿、计时和追问状态都已保存。暂停期间不会累计用时。</p><button className="primary-button" disabled={busy} onClick={() => void update(resumeSimulationSession, '已从原状态继续。')}><Play size={14} />继续模拟</button></div>
          : session.state === 'ERROR' ? <div className="simulation-runtime-state-panel error"><AlertTriangle size={30} /><h3>覆盖判断未完成</h3><p>{session.error?.message}</p><small>你的回答已保存，本题没有被误标为完成。</small><AnswerEvaluationFailures failures={run?.evaluationFailures} /><button className="primary-button" onClick={() => void retry()}><RefreshCcw size={14} />重新评估</button></div>
            : session.state === 'EVALUATING' ? <div className="simulation-runtime-state-panel evaluating">{pendingFailureSave?.id === session.id ? <><AlertTriangle size={30} /><h3>失败状态尚未保存</h3><p>实际回答已保留，评价没有完成。重试保存只记录失败详情，不再次调用模型。</p><button className="primary-button" disabled={busy} onClick={() => void retryFailureSave()}>重试保存失败状态</button></> : <><Sparkles size={30} /><h3>正在核对回答覆盖</h3><p>模型只返回候选判断；本地规则仍会核验证据原句、追问原因与上限。</p><span className="simulation-runtime-spinner" /></>}</div>
              : session.state === 'NEXT_QUESTION' ? <div className="simulation-runtime-state-panel"><CheckCircle2 size={30} /><h3>本题已结束</h3><p>已保存真实回答、覆盖判断、追问理由和模型候选。超时后的未开始题已按重要程度重新安排。</p><button className="primary-button" onClick={() => void update(advanceSimulationQuestion)}><ChevronRight size={14} />进入下一题</button></div>
                : session.state === 'ASKING' || session.state === 'FOLLOW_UP' ? <div className="simulation-runtime-state-panel ready"><Mic size={30} /><h3>{session.state === 'FOLLOW_UP' ? '请回答本轮追问' : '准备好后开始回答'}</h3><p>计时已经开始；点击后可用键盘或真实麦克风转写作答。</p><button className="primary-button" onClick={() => void startAnswer()}><Play size={14} />开始回答</button></div>
                  : <>
                    <header><div><span className="eyebrow">你的真实回答</span><h3>{inputMode === 'voice' ? '麦克风实时转写' : '手动输入'}</h3></div><div className="practice-input-switch"><button className={inputMode === 'manual' ? 'active' : ''} onClick={() => { void stopVoice(); setInputMode('manual') }}>键盘</button><button className={inputMode === 'voice' ? 'active' : ''} onClick={() => setInputMode('voice')}>语音</button></div></header>
                    {inputMode === 'voice' && <div className={`practice-voice-status ${voiceRunning ? 'recording' : ''}`}><Mic size={17} /><div><strong>{voiceRunning ? '正在录音与识别' : voiceRecorded ? '真实语音转写已就绪' : '尚未开始录音'}</strong><span>{settings.asr.mode === 'local-funasr' ? '本地 FunASR' : settings.asr.mode === 'cloud-realtime' ? '云端实时流' : settings.asr.mode === 'cloud' ? '云端分片识别' : '演示模式不可录音'}</span></div>{voiceRunning ? <button onClick={() => void stopVoice()}><Square size={13} />停止</button> : <button onClick={() => void startVoice()}><Mic size={13} />开始录音</button>}</div>}
                    {voiceReview && <div className="practice-voice-status" role="alert"><AlertTriangle size={17} /><div><strong>回答文字需要你核对</strong><span>{voiceReview}</span></div><button onClick={() => { voiceReviewRef.current = ''; setVoiceReview(''); setMessage('已确认手动核对后的文字，可提交回答。') }}>已核对文字，允许提交</button></div>}
                    <textarea aria-label="本轮实际回答" aria-describedby="simulation-submit-help" value={`${answer}${voicePartial ? `${answer ? ' ' : ''}${voicePartial}` : ''}`} onKeyDown={(event) => { if (event.ctrlKey && event.key === 'Enter' && !event.nativeEvent.isComposing && canSubmit) { event.preventDefault(); void submit() } }} onBlur={() => { void draftPersistence.flush() }} onChange={(event) => { continueAnswerClock(); answerDraftRef.current = { ...answerDraftRef.current, answer: event.target.value }; setAnswer(event.target.value); setVoicePartial(''); if (inputMode === 'voice' && !voiceRunning) setInputMode('manual') }} placeholder="请按真实情况回答。角色、行动、结果和决策越具体，越可能提前结束追问。" />
                    <AnswerDraftNotice status={draftPersistence.status} failed={draftPersistence.failed} retry={() => { void draftPersistence.flush() }} />
                  </>}
        {message && <div className="simulation-runtime-message" role="status">{message}</div>}
        </div>
        {session.state === 'ANSWERING' && <footer className="answer-card-actions"><span id="simulation-submit-help">{answer.trim().length} 字 · Ctrl+Enter 提交{timers.remainingMs <= 0 ? ' · 时间已到，仍可完成当前回答' : ''}</span><button className="primary-button" onClick={() => void submit()} disabled={!canSubmit}><Send size={14} />{busy ? '正在保存…' : '提交并判断覆盖'}</button></footer>}
      </section>
    </div>

    <footer className="simulation-runtime-actions"><div title="本场模拟记录只保存在本机，新事实须本人核实后才能使用"><span className="simulation-runtime-live-dot" />待核实 {session.pendingFacts.length} 条</div><div>{['ASKING', 'ANSWERING', 'FOLLOW_UP', 'NEXT_QUESTION'].includes(session.state) && <button className="secondary-button" disabled={busy} onClick={() => void update(pauseSimulationSession)}><Pause size={13} />暂停</button>}{['ASKING', 'ANSWERING', 'FOLLOW_UP'].includes(session.state) && <button className="secondary-button" disabled={busy} onClick={() => void update(skipSimulationQuestion, '当前题已标记为用户跳过。')}><SkipForward size={13} />跳过本题</button>}<button disabled={busy} className={`secondary-button danger-action ${cancelConfirm ? 'confirm' : ''}`} onClick={() => { if (!cancelConfirm) { setCancelConfirm(true); setMessage('再次点击“确认结束”才会结束本场，未完成题会保留原因。'); return } void update(cancelSimulationSession) }}><StopCircle size={13} />{cancelConfirm ? '确认结束' : '结束模拟'}</button></div></footer>
  </div>
}
import { AiTaskPanel } from './AiTaskPanel'
