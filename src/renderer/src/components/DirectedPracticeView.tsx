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
  Sparkles,
  Square,
  Target,
  X
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRetainedState } from '../services/useRetainedState'
import {
  cancelPracticeSession,
  completePracticeSession,
  createPracticeSession,
  previousPracticeSummary,
  recommendPracticeCards,
  recordPracticeResponse,
  startPracticeSession
} from '../../../shared/practice'
import type { AnswerEvaluationFailure, AnswerLength, InterviewProject, PracticeInputMode, PracticeQuestionCount, PracticeSession } from '../../../shared/types'
import {
  captureMicrophone,
  startCloudAsr,
  startFunAsr,
  startRealtimeCloudAsr,
  type AsrRuntime
} from '../services/audio'
import { useAppStore } from '../store/appStore'
import { purposeModel } from '../../../shared/modelCatalog'
import { answerEvaluationFailureFromError, recordPracticeEvaluationFailure, unwrapAnswerEvaluationReply } from '../../../shared/answerEvaluationFailure'
import { AnswerEvaluationFailures } from './AnswerEvaluationDetails'
import { selectPreviousDirectedComparison } from '../../../shared/practiceComparison'
import { SimulationComparisonView } from './SimulationComparisonView'
import { beginPracticeAnswerTiming, snapshotPracticeAnswerTiming } from '../../../shared/practiceTiming'
import { answerDraftScope, saveAnswerDraft } from '../../../shared/answerDraft'
import { useAnswerDraftPersistence } from '../hooks/useAnswerDraftPersistence'
import { AnswerDraftNotice } from './AnswerDraftNotice'
import { PreparationStepGuide } from './PreparationStepGuide'
import { useQuestionGeneration } from '../hooks/useQuestionGeneration'
import { QuestionGenerationControls, QuestionGenerationSummary } from './QuestionGenerationControls'
import { answerEvaluationContextKey, practiceAnswerEvidence } from '../../../shared/answerEvaluationContext'
import { applyPracticeQualityReview, currentAnswerAssessments } from '../../../shared/answerEvaluationReview'
import { AnswerEvaluationTraceButton, AnswerQualityDetails } from './AnswerEvaluationDetails'

const LENGTH_LABELS: Record<AnswerLength, string> = { 'one-line': '一句直答', deep: '深度方案', adaptive: '按需自适应', brief: '简短提示', standard: '约 30 秒', detailed: '约 60 秒' }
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
  const draftScope = `${project.id}:${project.currentSnapshotId}:practice:setup`
  const [primaryJobCapabilityId, setPrimaryJobCapabilityId] = useRetainedState(`${draftScope}:capability`, defaultCapability?.id ?? '')
  const [primaryDirection, setPrimaryDirection] = useRetainedState(`${draftScope}:direction`, defaultCapability?.name ?? cards[0]?.capabilityDirections[0] ?? '岗位匹配')
  const [confirmedCardIds, setConfirmedCardIds] = useRetainedState<string[]>(`${draftScope}:cards`, [])
  const [questionCount, setQuestionCount] = useRetainedState<PracticeQuestionCount>(`${draftScope}:count`, 3)
  const [answerLength, setAnswerLength] = useRetainedState<AnswerLength>(`${draftScope}:length`, 'standard')
  const [usePreviousWeakQuestions, setUsePreviousWeakQuestions] = useRetainedState(`${draftScope}:previous`, true)
  const generation = useQuestionGeneration(project, { kind: 'directed', primaryDirection, primaryJobCapabilityId: primaryJobCapabilityId || undefined, confirmedCardIds, questionCount, answerLength, usePreviousWeakQuestions })
  const [selectedSessionId, setSelectedSessionId] = useState('')
  const [creatingNew, setCreatingNew] = useState(false)
  const active = creatingNew ? undefined : projectSessions.find((item) => item.id === selectedSessionId) ?? recoverable ?? projectSessions[0]
  const [answer, setAnswer] = useState('')
  const [voicePartial, setVoicePartial] = useState('')
  const [inputMode, setInputMode] = useState<PracticeInputMode>('manual')
  const [voiceRecorded, setVoiceRecorded] = useState(false)
  const answerDraftRef = useRef({ answer, voiceRecorded })
  answerDraftRef.current = { answer, voiceRecorded }
  const [voiceRunning, setVoiceRunning] = useState(false)
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const runtimeRef = useRef<AsrRuntime>()
  const voiceStartGenerationRef = useRef(0)
  const voiceStartingRef = useRef(false)
  const voiceMountedRef = useRef(true)
  const pendingVoiceStreamRef = useRef<MediaStream>()
  const recordingScopeRef = useRef<string>()
  const stoppingVoiceRef = useRef<Promise<boolean>>()
  const voiceReviewRef = useRef('')
  const [voiceReview, setVoiceReview] = useState('')
  const savingRef = useRef(false)
  const activeIdRef = useRef(active?.id)
  activeIdRef.current = active?.id
  const previous = previousPracticeSummary(project.id, projectSessions, primaryDirection)
  const recommended = useMemo(() => recommendPracticeCards(primaryDirection, primaryJobCapabilityId || undefined, cards, capabilities), [cards, capabilities, primaryDirection, primaryJobCapabilityId])
  const draftPersistence = useAnswerDraftPersistence({
    scope: answerDraftScope(active), stored: active?.answerDraft,
    value: { text: answer, partialText: voicePartial, inputMode, voiceRecorded, requiresReview: Boolean(voiceReview) },
    restore(value) {
      answerDraftRef.current = { answer: value.text, voiceRecorded: value.voiceRecorded }
      setAnswer(value.text); setVoicePartial(value.partialText); setInputMode(value.inputMode); setVoiceRecorded(value.voiceRecorded)
      voiceReviewRef.current = value.requiresReview ? '已恢复上次未提交的语音文字。录音未自动恢复，请核对后确认。' : ''
      setVoiceReview(voiceReviewRef.current)
    },
    async save(scope, value) {
      const state = useAppStore.getState()
      const current = state.practiceSessions.find((item) => answerDraftScope(item) === scope)
      if (current) await state.savePracticeSession(saveAnswerDraft(current, scope, value))
    }
  })

  useEffect(() => {
    if (!active) setConfirmedCardIds(recommended)
  }, [active, recommended])

  useEffect(() => {
    setSelectedSessionId('')
    setCreatingNew(false)
  }, [project.id])

  const saveTiming = async (start: boolean, keepRunning = false, sessionId = activeIdRef.current): Promise<void> => {
    const current = useAppStore.getState().practiceSessions.find((item) => item.id === sessionId)
    if (!current || current.status !== 'running') return
    const next = start ? beginPracticeAnswerTiming(current) : snapshotPracticeAnswerTiming(current, Date.now(), keepRunning)
    if (next !== current) await saveSession(next)
  }

  useEffect(() => {
    voiceMountedRef.current = true
    const sessionId = active?.id
    const timer = setInterval(() => {
      if (!savingRef.current) void saveTiming(false, true, sessionId).catch(() => setMessage('回答计时检查点保存失败，文字仍在输入框内；请重试保存。'))
    }, 5_000)
    return () => {
      clearInterval(timer)
      voiceMountedRef.current = false
      voiceStartGenerationRef.current += 1
      recordingScopeRef.current = undefined
      pendingVoiceStreamRef.current?.getTracks().forEach((track) => track.stop())
      pendingVoiceStreamRef.current = undefined
      void saveTiming(false, false, sessionId).catch(() => useAppStore.setState({ storageError: '练习计时保存失败，请重试保存。' }))
      void runtimeRef.current?.stop()
    }
  }, [active?.id])

  const resetAnswer = (): void => {
    voiceReviewRef.current = ''
    setVoiceReview('')
    answerDraftRef.current = { answer: '', voiceRecorded: false }
    setAnswer('')
    setVoicePartial('')
    setVoiceRecorded(false)
  }

  const withSaveLock = async (work: () => Promise<void>): Promise<void> => {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try { await work() } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const generatePlan = async (): Promise<void> => {
    await withSaveLock(async () => { try {
      const scope = generation.scope
      const result = await generation.generate()
      if (!result || result.generated.kind !== 'directed' || !generation.isCurrent(scope)) return
      const session = createPracticeSession(result.generated.plan)
      await saveSession(session)
      if (!generation.isCurrent(scope)) return
      setSelectedSessionId(session.id)
      setCreatingNew(false)
      setMessage('题目计划已生成。请确认每题来源与方向后再开始。')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '题目计划生成失败。')
    } })
  }

  const begin = async (): Promise<void> => {
    if (!active || active.status !== 'planned') return
    await withSaveLock(async () => { try {
      const session = startPracticeSession(active)
      await saveSession(session)
      setSelectedSessionId(session.id)
      resetAnswer()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '练习状态保存失败，尚未开始。')
    } })
  }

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
      let timingSaved = true
      try { await saveTiming(false) } catch {
        timingSaved = false
        setMessage('回答计时保存失败，尚未提交回答；请重试。')
      }
      if (runtime) {
        let warning = ''
        let unconfirmedText = ''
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
      }
      return timingSaved && !voiceReviewRef.current
    })()
    stoppingVoiceRef.current = stopping
    void stopping.finally(() => { stoppingVoiceRef.current = undefined })
    return stopping
  }

  const startVoice = async (): Promise<void> => {
    if (voiceStartingRef.current || runtimeRef.current) return
    voiceStartingRef.current = true
    const expectedScope = answerDraftScope(useAppStore.getState().practiceSessions.find((item) => item.id === activeIdRef.current))
    let generation = -1
    let acquiredStream: MediaStream | undefined
    try {
      if (settings.asr.mode === 'demo') throw new Error('演示模式不会伪造语音记录。请在设置中选择本地 FunASR 或云端识别后再录音。')
      if (!await stopVoice()) return
      if (!voiceMountedRef.current) return
      generation = ++voiceStartGenerationRef.current
      voiceStartingRef.current = true
      setMessage('正在连接麦克风与识别服务；切换键盘或离开页面会取消启动。')
      const stream = await captureMicrophone()
      acquiredStream = stream
      if (generation !== voiceStartGenerationRef.current || expectedScope !== answerDraftScope(useAppStore.getState().practiceSessions.find((item) => item.id === activeIdRef.current))) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      pendingVoiceStreamRef.current = stream
      const recordingScope = answerDraftScope(useAppStore.getState().practiceSessions.find((item) => item.id === activeIdRef.current))
      if (!recordingScope) throw new Error('当前题目已变化，请重新开始录音。')
      recordingScopeRef.current = recordingScope
      setInputMode('voice')
      setVoiceRunning(true)
      setVoiceRecorded(false)
      await saveTiming(true)
      setMessage('正在使用麦克风记录真实回答；识别到的文字会实时写入下方输入框。')
      const onMessage = (item: { text: string; final: boolean }): void => {
        const currentSession = useAppStore.getState().practiceSessions.find((candidate) => answerDraftScope(candidate) === recordingScope)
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
      const onError = (error: Error): void => { if (recordingScopeRef.current === recordingScope) setMessage(error.message) }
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
      if (generation !== voiceStartGenerationRef.current || expectedScope !== answerDraftScope(useAppStore.getState().practiceSessions.find((item) => item.id === activeIdRef.current))) {
        await startedRuntime.stop()
        return
      }
      runtimeRef.current = startedRuntime
    } catch (error) {
      acquiredStream?.getTracks().forEach((track) => track.stop())
      if (generation === -1 || generation === voiceStartGenerationRef.current) {
        setVoiceRunning(false)
        setMessage(error instanceof Error ? error.message : '麦克风启动失败。')
      }
    } finally {
      if (generation === -1 || generation === voiceStartGenerationRef.current) voiceStartingRef.current = false
      if (pendingVoiceStreamRef.current === acquiredStream) pendingVoiceStreamRef.current = undefined
    }
  }

  const submit = async (): Promise<void> => {
    if (!active || active.status !== 'running') return
    let submittedDraft = answerDraftRef.current
    await withSaveLock(async () => { try {
      if (!await stopVoice()) return
      submittedDraft = answerDraftRef.current
      if (!await draftPersistence.flush({ text: submittedDraft.answer, partialText: '', inputMode,
        voiceRecorded: submittedDraft.voiceRecorded, requiresReview: Boolean(voiceReviewRef.current) })) return
      // stop() can deliver the final correction while this handler awaits it.
      // Read the live draft, not the render captured before recording stopped.
      const submittedAnswer = answerDraftRef.current.answer
      const submittedVoiceRecorded = answerDraftRef.current.voiceRecorded
      const current = useAppStore.getState().practiceSessions.find((item) => item.id === active.id)
      if (!current || current.currentQuestionIndex !== active.currentQuestionIndex) throw new Error('当前题目已变化，请核对后重试。')
      let session = recordPracticeResponse(current, {
        actualAnswer: submittedAnswer,
        inputMode,
        voiceRecorded: submittedVoiceRecorded
      })
      // The store publishes the next question before disk persistence resolves.
      // Clear the previous answer first so it cannot briefly appear under that question.
      resetAnswer()
      if (session.responses.length === session.plan.questionCount) {
        const result = completePracticeSession({ session, project, existingTasks: allTasks })
        session = result.session
        await saveSession(session, result.tasks)
        setMessage(`练习已完成：生成 ${session.reviews.length} 份逐题复盘，并关联 ${new Set(session.reviews.flatMap((review) => review.preparationTaskIds)).size} 个准备任务。`)
      } else {
        await saveSession(session)
      }
      setSelectedSessionId(session.id)
    } catch (error) {
      answerDraftRef.current = submittedDraft
      setAnswer(submittedDraft.answer)
      setVoiceRecorded(submittedDraft.voiceRecorded)
      setMessage(error instanceof Error ? error.message : '回答保存失败。')
    } })
  }

  const cancel = async (): Promise<void> => {
    if (!active) return
    await withSaveLock(async () => { try {
      await stopVoice()
      const current = useAppStore.getState().practiceSessions.find((item) => item.id === active.id)
      if (!current) throw new Error('当前练习已不存在。')
      const session = cancelPracticeSession(current)
      await saveSession(session)
      setSelectedSessionId(session.id)
      setMessage(`练习已取消，仅保留 ${session.responses.length} 道已完成题及对应复盘。`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '取消失败。')
    } })
  }

  const newPractice = (): void => {
    void stopVoice()
    if (active) {
      setPrimaryDirection(active.plan.primaryDirection)
      setPrimaryJobCapabilityId(active.plan.primaryJobCapabilityId ?? '')
    }
    setSelectedSessionId('')
    setCreatingNew(true)
    resetAnswer()
    setMessage('')
    setConfirmedCardIds(recommended)
  }

  if (active?.status === 'completed' || active?.status === 'cancelled') {
    return <PracticeReview session={active} sessions={projectSessions.filter((item) => item.status === 'completed' || item.status === 'cancelled')} cards={cards} message={message} onSelect={setSelectedSessionId} onNew={newPractice} />
  }

  if (active?.status === 'running') {
    const question = active.plan.questions[active.currentQuestionIndex]
    return <div className="practice-workbench" data-testid="directed-practice-running">
      <header className="practice-workbench-header"><div><span className="eyebrow">真实回答练习</span><h2>{active.plan.primaryDirection}</h2><p>第 {active.currentQuestionIndex + 1}/{active.plan.questionCount} 题 · {LENGTH_LABELS[active.plan.answerLength]}</p></div><button className="secondary-button danger-action" disabled={saving} onClick={() => void cancel()}><X size={14} />取消练习</button></header>
      {question && <div className="practice-running-grid">
        <section className="practice-question-card">
          <div className="practice-progress"><span style={{ width: `${active.currentQuestionIndex / active.plan.questionCount * 100}%` }} /></div>
          <span className="question-order">QUESTION {question.order}</span><h3>{question.text}</h3>
          <div className="practice-question-meta"><span><Target size={13} />主方向：{question.mainDirection}</span>{question.auxiliaryDirection && <span>辅助：{question.auxiliaryDirection}</span>}</div>
          <div className="practice-source-list">{question.sources.map((source) => <article key={`${source.type}-${source.sourceId}`}><b>{SOURCE_LABELS[source.type]}</b><span>{source.detail}</span>{source.quote && <blockquote>{source.quote}</blockquote>}</article>)}</div>
          <div className="practice-dimensions"><b>本题评价维度</b>{question.evaluationDimensions.map((dimension) => <span key={dimension}>{dimension}</span>)}</div>
        </section>
        <section className="practice-answer-card">
          <div className="answer-card-scroll">
          <header><div><span className="eyebrow">你的实际回答</span><h3>{inputMode === 'voice' ? '麦克风转写' : '手动输入'}</h3></div><div className="practice-input-switch"><button className={inputMode === 'manual' ? 'active' : ''} onClick={() => { void stopVoice(); setInputMode('manual') }}>键盘</button><button className={inputMode === 'voice' ? 'active' : ''} onClick={() => setInputMode('voice')}>语音</button></div></header>
          {inputMode === 'voice' && <div className={`practice-voice-status ${voiceRunning ? 'recording' : ''}`}><Mic size={17} /><div><strong>{voiceRunning ? '正在录音与识别' : voiceRecorded ? '已保存真实语音转写' : '尚未开始录音'}</strong><span>{settings.asr.mode === 'local-funasr' ? '本地 FunASR' : settings.asr.mode === 'cloud-realtime' ? '云端实时流' : settings.asr.mode === 'cloud' ? '云端分片识别' : '演示模式不可录音'}</span></div>{voiceRunning ? <button onClick={() => void stopVoice()}><Square size={13} />停止</button> : <button onClick={() => void startVoice()}><Mic size={13} />开始录音</button>}</div>}
          {voiceReview && <div className="practice-voice-status" role="alert"><AlertTriangle size={17} /><div><strong>回答文字需要你核对</strong><span>{voiceReview}</span></div><button onClick={() => { voiceReviewRef.current = ''; setVoiceReview(''); setMessage('已确认手动核对后的文字，可提交回答。') }}>已核对文字，允许提交</button></div>}
          <textarea aria-label="本轮实际回答" aria-describedby="practice-submit-help" value={`${answer}${voicePartial ? `${answer ? ' ' : ''}${voicePartial}` : ''}`} onKeyDown={(event) => { if (event.ctrlKey && event.key === 'Enter' && !event.nativeEvent.isComposing && !saving && !voiceReview && answer.trim() && (inputMode === 'manual' || voiceRecorded)) { event.preventDefault(); void submit() } }} onBlur={() => { void draftPersistence.flush(); if (!voiceRunning) void saveTiming(false).catch(() => setMessage('回答计时保存失败，请重试。')) }} onChange={(event) => { answerDraftRef.current = { ...answerDraftRef.current, answer: event.target.value }; setAnswer(event.target.value); setVoicePartial(''); if (inputMode === 'voice' && !voiceRunning) setInputMode('manual'); void saveTiming(true).catch(() => setMessage('回答计时保存失败，文字仍在输入框内。')) }} placeholder="请完整回答当前问题；手动输入会原样保存，语音模式只保存本次真实麦克风转写。" />
          <AnswerDraftNotice status={draftPersistence.status} failed={draftPersistence.failed} retry={() => { void draftPersistence.flush() }} />
          {message && <div className="practice-inline-message">{message}</div>}
          </div>
          <footer className="answer-card-actions"><span id="practice-submit-help">{answer.trim().length} 字 · Ctrl+Enter 提交{voiceRecorded ? ' · 已记录真实语音' : ''}</span><button className="primary-button" onClick={() => void submit()} disabled={saving || Boolean(voiceReview) || !answer.trim() || (inputMode === 'voice' && !voiceRecorded)}><Send size={14} />{saving ? '正在保存…' : '保存并进入下一题'}</button></footer>
        </section>
      </div>}
    </div>
  }

  if (active?.status === 'planned') {
    return <div className="practice-workbench" data-testid="directed-practice-plan">
      <PreparationStepGuide step={2} kind="练习" />
      <header className="practice-workbench-header"><div><span className="eyebrow">开始前确认</span><h2>结构化题目计划</h2><p>{active.plan.questionCount} 道主问题 · {LENGTH_LABELS[active.plan.answerLength]} · 不会写入正式面试记录</p></div><div><button className="secondary-button" disabled={saving} onClick={newPractice}><RotateCcw size={14} />重新配置</button><button className="primary-button" disabled={saving} onClick={() => void begin()}><ChevronRight size={14} />{saving ? '正在保存…' : '确认并开始'}</button></div></header>
      {message && <div className="notice project-notice">{message}</div>}
      <QuestionGenerationSummary metadata={active.plan.questionGeneration} />
      <div className="practice-plan-list">{active.plan.questions.map((question) => <article key={question.id} className="practice-plan-question"><span>{String(question.order).padStart(2, '0')}</span><div><h3>{question.text}</h3><p><b>主方向</b>{question.mainDirection}{question.auxiliaryDirection && <> · <b>辅助方向</b>{question.auxiliaryDirection}</>}</p><details className="preparation-plan-details"><summary>查看本题依据与评价方向</summary><div>{question.sources.map((source) => <em key={source.sourceId}>{SOURCE_LABELS[source.type]} · {source.detail}</em>)}</div><small>关联卡片：{question.capabilityCardIds.map((id) => cards.find((card) => card.id === id)?.name).filter(Boolean).join('、') || '无'} · 评价：{question.evaluationDimensions.join('、')}</small></details></div></article>)}</div>
    </div>
  }

  return <div className="practice-workbench practice-setup" data-testid="directed-practice-setup">
    <PreparationStepGuide step={1} kind="练习" />
    <header className="practice-workbench-header"><div><span className="eyebrow">项目内定向练习</span><h2>用真实回答练 3～5 题</h2><p>先固定主方向和题目来源；系统只使用当前项目快照、能力卡片、证据缺口和限定通用意图。</p></div><Target size={25} /></header>
    {previous.dimensions.length > 0 && <section className="practice-previous-card"><History size={18} /><div><strong>上次薄弱方向</strong><p>{previous.dimensions.join('、')}</p><small>来源：{previous.sessionId} · {previous.completedAt ? new Date(previous.completedAt).toLocaleString() : '时间未记录'} · 原题 {previous.questionIds?.join('、')}；资料来源：{previous.sources.join('、')} · 开启“使用上次薄弱问题”后会优先安排。</small></div></section>}
    <div className="practice-setup-grid">
      <section className="practice-config-card"><header><span>01</span><div><h3>主练习方向</h3><p>每次只绑定一个主方向，所有题目都会围绕它展开。</p></div></header><label>岗位能力方向<select value={primaryJobCapabilityId} onChange={(event) => { const capability = capabilities.find((item) => item.id === event.target.value); setPrimaryJobCapabilityId(event.target.value); if (capability) setPrimaryDirection(capability.name) }}><option value="">自定义方向</option>{capabilities.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.sourceLabel}</option>)}</select></label><label>本次主方向<input value={primaryDirection} onChange={(event) => { setPrimaryDirection(event.target.value); setPrimaryJobCapabilityId('') }} placeholder="例如：跨团队项目推进" /></label></section>
      <section className="practice-config-card"><header><span>02</span><div><h3>确认关联卡片</h3><p>系统先推荐；你可以逐张确认，不会把未选卡片偷偷带入题目。</p></div></header><div className="practice-card-choices">{cards.length ? cards.map((card) => <label key={card.id} className={confirmedCardIds.includes(card.id) ? 'selected' : ''}><input type="checkbox" checked={confirmedCardIds.includes(card.id)} onChange={() => setConfirmedCardIds((current) => current.includes(card.id) ? current.filter((id) => id !== card.id) : [...current, card.id])} /><span><strong>{card.name}</strong><small>{recommended.includes(card.id) ? '系统推荐' : '可选'} · 完整度 {card.completeness}%</small></span></label>) : <p>当前项目还没有可用能力卡片，仍可用 JD、证据缺口和限定通用意图练习。</p>}</div></section>
      <section className="practice-config-card practice-config-span"><header><span>03</span><div><h3>练习参数</h3><p>题数只允许 3、4、5；回答长度影响目标表达时长，不改变事实边界。</p></div></header><div className="practice-option-row"><fieldset><legend>主问题数量</legend>{([3, 4, 5] as const).map((count) => <button key={count} className={questionCount === count ? 'active' : ''} onClick={() => setQuestionCount(count)}>{count} 题</button>)}</fieldset><fieldset><legend>回答长度</legend>{(['brief', 'standard', 'detailed'] as const).map((length) => <button key={length} className={answerLength === length ? 'active' : ''} onClick={() => setAnswerLength(length)}>{LENGTH_LABELS[length]}</button>)}</fieldset><label className="practice-toggle"><input type="checkbox" checked={usePreviousWeakQuestions} onChange={(event) => setUsePreviousWeakQuestions(event.target.checked)} /><span><strong>使用上次薄弱问题</strong><small>仅使用本项目同一主方向、已有实际回答的上次逐题复盘。</small></span></label></div></section>
    </div>
    <QuestionGenerationControls generation={generation} />
    {message && <div className="practice-inline-message"><AlertTriangle size={14} />{message}</div>}
    <footer className="practice-setup-footer"><div><Clock3 size={15} /><span>预计 {questionCount * (answerLength === 'brief' ? 1 : answerLength === 'standard' ? 2 : 3)}～{questionCount * (answerLength === 'brief' ? 2 : answerLength === 'standard' ? 4 : 6)} 分钟</span></div><button className="primary-button" disabled={saving || generation.busy || !primaryDirection.trim()} onClick={() => void generatePlan()}><FileText size={14} />{saving ? generation.busy ? '正在生成…' : '正在保存…' : !generation.forceRegenerate ? '使用已有题目并预览' : generation.method === 'local-explicit' || generation.provider?.kind === 'mock' ? '生成并预览本地/演示题目' : 'AI 重新出题并预览'}</button></footer>
  </div>
}

function PracticeReview({ session, sessions, cards, message, onSelect, onNew }: { session: PracticeSession; sessions: PracticeSession[]; cards: ReturnType<typeof useAppStore.getState>['capabilityCards']; message: string; onSelect(id: string): void; onNew(): void }): JSX.Element {
  const saveSession = useAppStore((state) => state.savePracticeSession)
  const tasks = useAppStore((state) => state.preparationTasks)
  const comparison = useMemo(() => selectPreviousDirectedComparison(session, sessions, tasks), [session, sessions, tasks])
  const settings = useAppStore((state) => state.settings)
  const providers = useAppStore((state) => state.providers)
  const provider = providers.find((item) => item.id === purposeModel({ settings, providers }, 'practice').providerId)
  const [loadingReviewId, setLoadingReviewId] = useState('')
  const [coachError, setCoachError] = useState('')
  const [pendingFailure, setPendingFailure] = useState<{ sessionId: string; questionId: string; failure: AnswerEvaluationFailure }>()
  const retryFailureSave = async (): Promise<void> => {
    if (!pendingFailure || pendingFailure.sessionId !== session.id || loadingReviewId) return
    setLoadingReviewId(pendingFailure.questionId)
    try {
      const latest = useAppStore.getState().practiceSessions.find((item) => item.id === session.id)
      if (!latest) throw new Error('练习记录已变化。')
      await saveSession(recordPracticeEvaluationFailure(latest, pendingFailure.questionId, pendingFailure.failure))
      setPendingFailure(undefined)
      setCoachError('失败详情已保存；可查看请求或重新评价，不需要重复作答。')
    } catch { setCoachError('失败详情仍未保存；实际回答和已有评价保留，可再次重试保存。') }
    finally { setLoadingReviewId('') }
  }
  const coach = async (questionId: string): Promise<void> => {
    if (loadingReviewId) return
    setLoadingReviewId(questionId)
    setCoachError('')
    try {
      const result = unwrapAnswerEvaluationReply(await window.interviewApi.practice.coachAttempt({ sessionId: session.id, questionId }))
      const latest = useAppStore.getState().practiceSessions.find((item) => item.id === session.id)
      if (!latest || !latest.reviews.some((item) => item.questionId === questionId)) throw new Error('练习记录已变化，未写入过期的 AI 建议。')
      const latestQuestion = latest.plan.questions.find((item) => item.id === questionId)
      const latestResponse = latest.responses.find((item) => item.questionId === questionId)
      if (!latestQuestion || !latestResponse || (result.answerContextKey
        && answerEvaluationContextKey(latestQuestion.text, practiceAnswerEvidence(latestQuestion, latestResponse), latestQuestion.evaluationRubrics ?? []) !== result.answerContextKey)) throw new Error('回答或本题标准已变化，未写入过期评价。')
      const state = useAppStore.getState()
      const project = state.projects.find((item) => item.id === latest.projectId)
      if (!project) throw new Error('项目已变化，未采用这次评价。')
      const updated = applyPracticeQualityReview({ session: latest, project, questionId, result, existingTasks: state.preparationTasks })
      await saveSession(updated.session, updated.tasks)
    } catch (error) {
      setCoachError(error instanceof Error ? error.message : 'AI 补充建议生成失败；原有复盘未受影响。')
      const failure = answerEvaluationFailureFromError(error)
      const latest = useAppStore.getState().practiceSessions.find((item) => item.id === session.id)
      if (failure && latest) {
        try { await saveSession(recordPracticeEvaluationFailure(latest, questionId, failure)); setPendingFailure(undefined) }
        catch {
          setPendingFailure({ sessionId: session.id, questionId, failure })
          setCoachError('评价未完成，且失败详情未保存；实际回答和已有评价仍保留。请点击重试保存失败详情。')
        }
      }
    } finally {
      setLoadingReviewId('')
    }
  }
  return <div className="practice-workbench" data-testid="directed-practice-review">
    <AiTaskPanel purpose="practice" />
    <header className="practice-workbench-header"><div><span className="eyebrow">逐题复盘</span><h2>{session.status === 'completed' ? '定向练习已完成' : '练习已取消'}</h2></div><div className="practice-review-actions">{sessions.length > 1 && <label>查看历史练习<select value={session.id} onChange={(event) => onSelect(event.target.value)}>{sessions.map((item) => <option key={item.id} value={item.id}>{new Date(item.createdAt).toLocaleString()} · {item.plan.primaryDirection} · {item.status === 'completed' ? '已完成' : '已取消'}</option>)}</select></label>}<button className="primary-button" onClick={onNew}><RotateCcw size={14} />再次练习</button></div></header>
    <div className="practice-review-list">
      <p className="answer-review-session-info">保留 {session.responses.length}/{session.plan.questionCount} 道真实回答；未回答题目不会生成复盘。</p>
      {message && <div className="notice project-notice"><CheckCircle2 size={15} />{message}</div>}
      {coachError && <div className="practice-inline-message" role="alert"><AlertTriangle size={14} />{coachError}</div>}
      {pendingFailure?.sessionId === session.id && <button className="secondary-button" disabled={Boolean(loadingReviewId)} onClick={() => void retryFailureSave()}>重试保存失败详情</button>}
      <QuestionGenerationSummary metadata={session.plan.questionGeneration} />
      {comparison && <SimulationComparisonView comparison={comparison} kind="directed" />}
      {session.reviews.map((review, index) => {
        const question = session.plan.questions.find((item) => item.id === review.questionId)
        const response = session.responses.find((item) => item.questionId === review.questionId)
        const turns = question && response ? practiceAnswerEvidence(question, response) : []
        const rubrics = question?.evaluationRubrics ?? []
        const assessments = currentAnswerAssessments({ questionId: review.questionId, rubrics, turns, assessments: review.aiCoach?.qualityAssessments, now: review.createdAt })
        return <article key={review.id}>
          <header><span>{index + 1}</span><div><h3>{review.question}</h3><p>{question?.mainDirection}{question?.auxiliaryDirection ? ` · 辅助：${question.auxiliaryDirection}` : ''}</p></div></header>
          <section className="answer-review-turns"><h4>我的实际主答与追答</h4>{turns.length ? turns.map((turn, turnIndex) => <div key={turn.id}><strong>{turnIndex === 0 ? '主答' : '追答'}</strong>{turnIndex > 0 && <p>追问：{question?.followUp}</p>}<p>{turn.actualAnswer}</p></div>) : <p>{review.actualAnswer}</p>}</section>
          <AnswerQualityDetails assessments={assessments} rubrics={rubrics} turns={turns} />
          <div className="practice-review-columns"><section><h4>{review.qualityApplied ? '有依据的充分项' : '本地初步提示 · 非等级'}</h4>{review.strengths.length ? review.strengths.map((item) => <p key={item}><CheckCircle2 size={13} />{item}</p>) : <p>本题暂无可确认的充分项。</p>}</section><section><h4>{review.qualityApplied ? '本题改进重点' : '本地待核对项 · 非能力结论'}</h4>{review.improvements.length ? review.improvements.map((item) => <p key={item}><AlertTriangle size={13} />{item}</p>) : <p>{review.qualityApplied ? '本次观察没有新增改进项。' : '本地提示不能证明回答已经达标。'}</p>}</section></div>
          <section className="practice-ai-coach">
            <AnswerEvaluationFailures failures={review.evaluationFailures} />
            <div className="practice-ai-coach-header"><div><h4>AI 累计回答评价</h4><p>将本题全部已提交主答、追答、锁定标准及已确认资料片段发送给当前模型。核验原句后更新本题复盘与改进任务，不确认新增个人事实。</p></div><button className="secondary-button" disabled={Boolean(loadingReviewId) || !provider || provider.kind === 'mock'} onClick={() => void coach(review.questionId)}><Sparkles size={14} />{loadingReviewId === review.questionId ? '正在评价…' : review.aiCoach ? '重新评价' : '评价本题回答'}</button></div>
            {(!provider || provider.kind === 'mock') && <small>当前为演示模型，不生成语义等级；如需质量评价，请配置模型后再点击。</small>}
            {review.aiCoach && <div className="practice-ai-coach-result">
              <small>{review.aiCoach.model} · {new Date(review.aiCoach.createdAt).toLocaleString()}</small>
              <AnswerEvaluationTraceButton trace={review.aiCoach.evaluationTrace} />
              <div className="practice-review-columns"><section><h4>有原句依据的优点</h4>{review.aiCoach.strengths.length ? review.aiCoach.strengths.map((item) => <p key={`${item.point}-${item.evidenceQuote}`}>{item.point}<q>{item.evidenceQuote}</q></p>) : <p>本题没有可逐字核对的新增优点。</p>}</section><section><h4>可尝试的改进</h4>{review.aiCoach.improvements.length ? review.aiCoach.improvements.map((item) => <p key={`${item.point}-${item.evidenceQuote ?? ''}`}>{item.point}{item.evidenceQuote && <q>{item.evidenceQuote}</q>}</p>) : <p>没有额外建议。</p>}</section></div>
            </div>}
          </section>
          <section className="answer-review-tasks"><h4>本题关联改进任务</h4>{review.preparationTaskIds.map((id) => {
            const task = tasks.find((item) => item.id === id)
            return task ? <article key={id}><strong>{task.title}</strong><p>{task.reason}</p><p>完成标准：{task.completionCriteria}</p><span>{task.status === 'completed' ? '已完成' : task.status === 'dismissed' ? '已忽略' : '待处理'} · 在准备任务中查看与完成</span></article> : <p key={id}>历史任务已移除，原题与回答仍保留。</p>
          })}{!review.preparationTaskIds.length && <p>{review.qualityApplied ? '本次评价没有需要创建的任务。' : '完成质量评价后按具体观察标准关联任务。'}</p>}</section>
          <footer><span>关联卡片：{question?.capabilityCardIds.map((id) => session.plan.cardSnapshot?.cards.find((card) => card.id === id)?.name ?? (cards.some((card) => card.id === id) ? '历史关联卡片（名称未快照）' : id)).join('、') || '无'}</span><span>准备任务：{review.preparationTaskIds.length} 个</span></footer>
        </article>
      })}
    </div>
  </div>
}
import { AiTaskPanel } from './AiTaskPanel'
