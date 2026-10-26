import { AlertTriangle, ArrowLeft, ArrowRight, ArrowUpRight, BriefcaseBusiness, Download, FileText, History, LoaderCircle, Maximize2, Minimize2, Minus, Radio, RotateCcw, Settings, Upload, UserRound, Volume2, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DocumentsView, type DocumentPreviewRequest } from './components/DocumentsView'
import { needsIntentReview } from '../../shared/intentReview'
import { LiveView } from './components/LiveView'
import { HistoryView } from './components/HistoryView'
import { LiquidAudioSignal } from './components/LiquidAudioSignal'
import { SettingsView } from './components/SettingsView'
import { PreparationWorkbenchView } from './components/PreparationWorkbenchView'
import { PersonalCenterView } from './components/PersonalCenterView'
import type { AppNavigationRequest } from './services/navigation'
import { navigationHistory, useNavigationRoute } from './services/navigationHistory'
import { type InterviewRuntimeUi, useAppStore } from './store/appStore'
import sparkCueLogo from './assets/sparkcue-mark.svg'
import type { DataRecoveryState } from '../../shared/types'
import type { WindowPrivacyStatus } from '../../shared/windowPrivacy'
import { applyUiTheme } from './services/uiTheme'

type View = AppNavigationRequest['destination']

const RUNTIME_STATUS_LABELS: Record<string, string> = {
  idle: '等待下一段声音',
  listening: '正在聆听面试官',
  'possible-question': '已捕获疑似问题',
  preparing: '正在检索相关资料',
  'candidate-pause': '正在准备回答骨架',
  finalizing: '正在确认问题结束',
  generating: '正在生成回答建议',
  updating: '面试官继续讲话，正在更新',
  'transcription-paused': '实时转写已暂停',
  'generation-paused': 'AI 建议已暂停'
}

function dockSignalMode(runtime: InterviewRuntimeUi): string {
  if (runtime.transcriptionPaused || runtime.autoGeneratePaused) return 'paused'
  if (runtime.status === 'possible-question' || runtime.status === 'finalizing') return 'capturing'
  if (['preparing', 'candidate-pause', 'generating', 'updating'].includes(runtime.status)) return 'generating'
  return 'listening'
}

function InterviewDock({ runtime, onResume }: { runtime: InterviewRuntimeUi; onResume: () => void }): JSX.Element {
  const isGroup = useAppStore((state) => state.sessions.find((session) => session.id === state.activeSessionId)?.groupInterview?.config.enabled)
  const signalMode = dockSignalMode(runtime)
  return (
    <aside className="active-interview-dock" data-testid="active-interview-dock" aria-label="正在进行的面试">
      <button className="active-interview-dock-main" onClick={onResume}>
        <span className="dock-live-icon"><Volume2 size={15} /></span>
        <span className="dock-live-copy"><strong>{isGroup && runtime.status === 'listening' ? '正在聆听多人发言' : RUNTIME_STATUS_LABELS[runtime.status] ?? '实时面试进行中'}</strong><small>{runtime.transcriptionPaused || runtime.autoGeneratePaused ? '会话已保留，点击返回后可恢复操作' : '收音与转写仍在继续 · 点击返回面试'}</small></span>
        <LiquidAudioSignal className="dock-liquid-signal" mode={signalMode} level={runtime.audioLevel} spectrum={runtime.audioSpectrum} label="正在进行的面试声音信号" />
        <ArrowUpRight className="dock-resume-icon" size={16} aria-hidden="true" />
      </button>
    </aside>
  )
}

export default function App(): JSX.Element {
  const [privacyStatus, setPrivacyStatus] = useState<WindowPrivacyStatus>()
  useEffect(() => {
    let active = true
    const offStatus = window.interviewApi.windowPrivacy.onStatus((value) => { if (active) setPrivacyStatus(value) })
    void window.interviewApi.windowPrivacy.status().then((value) => { if (active) setPrivacyStatus(value) }).catch(() => undefined)
    const offQuit = window.interviewApi.window.onBeforeQuit(async () => {
      if (!useAppStore.getState().hydrated) return
      await useAppStore.getState().flushBeforeQuit()
    })
    return () => { active = false; offStatus(); offQuit() }
  }, [])
  const navigationRequest = useNavigationRoute()
  const view = navigationRequest.destination
  const [visited, setVisited] = useState<View[]>(['live'])
  const [bootError, setBootError] = useState('')
  const [bootRecovery, setBootRecovery] = useState<DataRecoveryState | null>(null)
  const [recoveryBusy, setRecoveryBusy] = useState('')
  const [recoveryMessage, setRecoveryMessage] = useState('')
  const [documentPreviewRequest, setDocumentPreviewRequest] = useState<DocumentPreviewRequest | undefined>()
  const [largeSurface, setLargeSurface] = useState(false)
  const [windowMaximized, setWindowMaximized] = useState(false)
  const [windowModeError, setWindowModeError] = useState('')
  const navigationEpoch = useRef(0)
  const workspaceRef = useRef<HTMLElement>(null)
  const routeScroll = useRef(new Map<string, Array<[number, number]>>())
  const routeKey = JSON.stringify(navigationRequest)
  const captureScroll = useCallback((): void => {
    const frame = workspaceRef.current?.querySelector('.view-frame.is-current')
    if (frame) routeScroll.current.set(JSON.stringify(navigationHistory.getSnapshot()), [frame, ...frame.querySelectorAll('*')].map(node => [(node as HTMLElement).scrollLeft, (node as HTMLElement).scrollTop]))
  }, [])
  useLayoutEffect(() => {
    const frame = workspaceRef.current?.querySelector('.view-frame.is-current')
    const positions = routeScroll.current.get(routeKey)
    const id = requestAnimationFrame(() => {
      if (!frame || !positions) return
      ;[frame, ...frame.querySelectorAll('*')].forEach((node, index) => { const position = positions[index]; if (position) { node.scrollLeft = position[0]; node.scrollTop = position[1] } })
    })
    return () => cancelAnimationFrame(id)
  }, [routeKey, visited])
  const hydrated = useAppStore((state) => state.hydrated)
  const hydrate = useAppStore((state) => state.hydrate)
  useEffect(() => window.interviewApi.llm.onChunk((chunk) => { if (chunk.supportUpdate) useAppStore.getState().recordAnswerSupport(chunk) }), [])
  useEffect(() => {
    if (!hydrated) return
    let active = true
    void window.interviewApi.llm.supportUpdates().then((chunks) => { if (active) chunks.forEach((chunk) => useAppStore.getState().recordAnswerSupport(chunk)) }).catch(() => {})
    return () => { active = false }
  }, [hydrated])
  const compactMode = useAppStore((state) => state.settings.compactMode)
  const uiTheme = useAppStore((state) => state.settings.uiTheme)
  useLayoutEffect(() => { if (hydrated) applyUiTheme(uiTheme, true) }, [hydrated, uiTheme])
  const interviewRuntime = useAppStore((state) => state.interviewRuntime)
  const intentReviewCount = useAppStore((state) => state.sessions.filter(needsIntentReview).length)
  const storageError = useAppStore((state) => state.storageError)
  const retryPersist = useAppStore((state) => state.persist)
  const transparentInterview = compactMode && view === 'live' && interviewRuntime.isRunning
  useEffect(() => {
    void window.interviewApi.media.setCompactInterview(transparentInterview).catch((error) => setWindowModeError(String(error)))
  }, [transparentInterview])
  const changeView = useCallback((nextView: View, request?: AppNavigationRequest, offset?: number): void => {
    captureScroll()
    const commit = (): void => {
      if (offset) navigationHistory.move(offset)
      else navigationHistory.push(request ?? { destination: nextView })
      setVisited(previous => previous.includes(nextView) ? previous : [...previous, nextView])
    }
    const epoch = ++navigationEpoch.current
    if (compactMode) {
      void window.interviewApi.media.setCompactMode(nextView === 'live').then(() => {
        if (epoch !== navigationEpoch.current) return
        setWindowModeError('')
        commit()
      }).catch((error: unknown) => {
        if (epoch !== navigationEpoch.current) return
        setWindowModeError(error instanceof Error ? error.message : '窗口模式未能切换，请重试页面入口。')
      })
      return
    }
    commit()
  }, [compactMode, captureScroll])

  useEffect(() => {
    const navigate = (event: Event): void => {
      const request = (event as CustomEvent<AppNavigationRequest>).detail
      if (!request || !['live', 'projects', 'documents', 'history', 'personal', 'settings'].includes(request.destination)) return
      changeView(request.destination, request)
    }
    window.addEventListener('sparkcue-navigate', navigate)
    return () => window.removeEventListener('sparkcue-navigate', navigate)
  }, [changeView])

  const moveHistory = useCallback((offset: number): void => {
    if (document.querySelector('[aria-modal="true"]')) return
    const next = navigationHistory.peek(offset)
    if (next) changeView(next.destination, next, offset)
  }, [changeView])
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
      event.preventDefault()
      moveHistory(event.key === 'ArrowLeft' ? -1 : 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moveHistory])

  useEffect(() => {
    void hydrate().catch((error) => {
      setBootError(error instanceof Error ? error.message : '本地配置加载失败')
      void window.interviewApi.state.recoveryStatus().then(setBootRecovery).catch(() => undefined)
    })
  }, [hydrate])

  const runBootRecovery = async (action: 'restore' | 'import' | 'export'): Promise<void> => {
    setRecoveryBusy(action)
    setRecoveryMessage('')
    try {
      const result = action === 'restore'
        ? await window.interviewApi.data.restoreLatest()
        : action === 'import'
          ? await window.interviewApi.data.importBackup()
          : await window.interviewApi.data.exportCorrupt()
      setBootRecovery(result.recovery)
      if (!result.cancelled) setRecoveryMessage(result.message)
      if (result.ok && action !== 'export') window.location.reload()
    } catch (error) {
      setRecoveryMessage(error instanceof Error ? error.message : '恢复操作失败，请保留当前文件并重试。')
      void window.interviewApi.state.recoveryStatus().then(setBootRecovery).catch(() => undefined)
    } finally {
      setRecoveryBusy('')
    }
  }

  useEffect(() => {
    let active = true
    const refreshLargeSurface = (): void => {
      void window.interviewApi.display.isLargeSurface().then((large) => {
        if (active) setLargeSurface(large)
      }).catch(() => undefined)
    }
    const remove = window.interviewApi.display.onLargeSurface((large) => {
      if (active) setLargeSurface(large)
    })
    refreshLargeSurface()
    // Native fullscreen notifications are not reliable on every Windows GPU
    // stack. This only asks the main process for one boolean twice per second
    // and guarantees the static rendering fallback still applies.
    const poll = window.setInterval(refreshLargeSurface, 500)
    return () => {
      active = false
      window.clearInterval(poll)
      remove()
    }
  }, [])

  useEffect(() => {
    let active = true
    const remove = window.interviewApi.window.onMaximizedChange((maximized) => {
      if (active) setWindowMaximized(maximized)
    })
    void window.interviewApi.window.isMaximized().then((maximized) => {
      if (active) setWindowMaximized(maximized)
    }).catch(() => undefined)
    return () => {
      active = false
      remove()
    }
  }, [])

  useEffect(() => {
    const openReview = (): void => changeView('history')
    window.addEventListener('interview-ended', openReview)
    return () => window.removeEventListener('interview-ended', openReview)
  }, [changeView])

  const startProjectInterview = useCallback((projectId: string): void => {
    changeView('live')
    window.setTimeout(() => window.dispatchEvent(new CustomEvent('prepare-project-interview', { detail: { projectId } })), 0)
  }, [changeView])

  const openProjectHistory = useCallback((projectId: string): void => {
    const sessionId = useAppStore.getState().sessions.find(session => session.projectId === projectId)?.id
    changeView('history', { destination: 'history', section: 'overview', ...(sessionId ? { sessionId } : {}) })
    window.setTimeout(() => window.dispatchEvent(new CustomEvent('open-project-history', { detail: { projectId } })), 0)
  }, [changeView])

  useEffect(() => {
    const openDocument = (event: Event): void => {
      const request = (event as CustomEvent<DocumentPreviewRequest>).detail
      if (!request?.documentId) return
      setDocumentPreviewRequest(request)
      changeView('documents')
    }
    window.addEventListener('open-document-preview', openDocument)
    return () => window.removeEventListener('open-document-preview', openDocument)
  }, [changeView])

  if (!hydrated) {
    return <div className="boot-screen">{bootError ? <section className="boot-recovery-card" data-testid="boot-recovery-card">
      <span className="boot-recovery-logo"><img src={sparkCueLogo} alt="" /></span>
      <div className="boot-recovery-heading"><AlertTriangle size={22} /><div><strong>本地数据需要恢复</strong><span>SparkCue 已停止自动写入，原文件不会被空状态覆盖。</span></div></div>
      <p>{bootRecovery?.message ?? bootError}</p>
      <div className="boot-recovery-facts">
        <span>可用备份 <b>{bootRecovery?.backupCount ?? 0}</b></span>
        <span>损坏副本 <b>{bootRecovery?.corruptFileName ?? '已保留原文件'}</b></span>
      </div>
      <div className="boot-recovery-actions">
        <button className="primary-button" disabled={Boolean(recoveryBusy) || !bootRecovery?.canRestore} onClick={() => void runBootRecovery('restore')}>{recoveryBusy === 'restore' ? <LoaderCircle className="spin" size={14} /> : <RotateCcw size={14} />}恢复最近备份</button>
        <button className="secondary-button" disabled={Boolean(recoveryBusy)} onClick={() => void runBootRecovery('import')}>{recoveryBusy === 'import' ? <LoaderCircle className="spin" size={14} /> : <Upload size={14} />}导入完整备份</button>
        <button className="secondary-button" disabled={Boolean(recoveryBusy) || !bootRecovery?.canExportCorrupt} onClick={() => void runBootRecovery('export')}>{recoveryBusy === 'export' ? <LoaderCircle className="spin" size={14} /> : <Download size={14} />}导出损坏副本</button>
      </div>
      {recoveryMessage && <div className="boot-recovery-message" role="status">{recoveryMessage}</div>}
      <small>API Key、离线语音/OCR 模型和电脑中的资料原文件不会被恢复操作改动。</small>
    </section> : <><LoaderCircle className="spin" size={28} /><span>正在加载本地配置…</span></>}</div>
  }

  return (
    <div className={`app-shell ${compactMode && view === 'live' ? 'compact' : ''} ${largeSurface ? 'display-expanded' : ''} ${windowMaximized ? 'window-maximized' : ''} ${interviewRuntime.isRunning ? 'has-active-interview' : ''} ${interviewRuntime.isRunning && view !== 'live' ? 'has-interview-dock' : ''}`}>
      <header className="window-chrome" data-testid="window-chrome" aria-label="SparkCue 窗口标题栏">
        <div className="window-chrome-drag">
          <span className="window-chrome-brand-mark"><img src={sparkCueLogo} alt="" aria-hidden="true" /></span>
          <strong>SparkCue</strong><span className="window-chrome-divider" aria-hidden="true">·</span><span>为面试来点灵感</span>
        </div>
        <nav className="navigation-history-controls" aria-label="浏览记录">
          <button type="button" className="window-control" aria-label="后退" title="后退（Alt+←）" disabled={!navigationHistory.canBack} onClick={() => moveHistory(-1)}><ArrowLeft size={15} /></button>
          <button type="button" className="window-control" aria-label="前进" title="前进（Alt+→）" disabled={!navigationHistory.canForward} onClick={() => moveHistory(1)}><ArrowRight size={15} /></button>
        </nav>
        <div className="window-chrome-controls" role="toolbar" aria-label="窗口控制">
          <button className="window-control" type="button" aria-label="最小化窗口" title={`隐藏到后台；${privacyStatus?.activeShortcut ?? 'Ctrl+Alt+Shift+Q'} 唤起`} onClick={() => { void window.interviewApi.window.minimize() }}><Minus size={15} strokeWidth={1.8} /></button>
          <button className="window-control" type="button" aria-label={windowMaximized ? '还原窗口' : '最大化窗口'} title={windowMaximized ? '还原' : '最大化'} onClick={() => { void window.interviewApi.window.toggleMaximize() }}>{windowMaximized ? <Minimize2 size={14} strokeWidth={1.8} /> : <Maximize2 size={14} strokeWidth={1.8} />}</button>
          <button className="window-control window-control-close" type="button" aria-label="关闭窗口" title={privacyStatus?.settings.closeToBackground === false ? '保存并退出' : '隐藏到后台，不结束面试'} onClick={() => { void window.interviewApi.window.close() }}><X size={15} strokeWidth={1.8} /></button>
        </div>
      </header>
      {privacyStatus?.recoveryMode && <div className="window-privacy-recovery" role="alert"><strong>全局快捷键未就绪，窗口入口已保留。</strong><span>{privacyStatus.message}</span><button className="secondary-button" onClick={() => changeView('settings')}>打开设置修复</button><button className="secondary-button" onClick={() => void window.interviewApi.windowPrivacy.retryShortcut().then(setPrivacyStatus)}>重新注册</button></div>}
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark"><img src={sparkCueLogo} alt="SparkCue 标志" /></span>
          <div>
            <strong>SparkCue</strong>
            <small>为面试来点灵感</small>
          </div>
        </div>
        <nav>
          <button className={view === 'live' ? 'active' : ''} aria-current={view === 'live' ? 'page' : undefined} onClick={() => changeView('live')}>
            <Radio size={17} /> 实时面试
          </button>
          <button className={view === 'projects' ? 'active' : ''} aria-current={view === 'projects' ? 'page' : undefined} onClick={() => changeView('projects')}>
            <BriefcaseBusiness size={17} /> 面试准备
          </button>
          <button className={view === 'documents' ? 'active' : ''} aria-current={view === 'documents' ? 'page' : undefined} onClick={() => changeView('documents')}>
            <FileText size={17} /> 资料库
          </button>
          <button className={`history-nav ${view === 'history' ? 'active' : ''}`} aria-current={view === 'history' ? 'page' : undefined} onClick={() => changeView('history')}>
            {intentReviewCount > 0 && <span className="intent-review-badge" aria-label={`${intentReviewCount} 场可选意图核对`}>{intentReviewCount > 99 ? '99+' : intentReviewCount}</span>}
            <History size={17} /> 历史复盘
          </button>
          <button className={view === 'settings' ? 'active' : ''} aria-current={view === 'settings' ? 'page' : undefined} onClick={() => changeView('settings')}>
            <Settings size={17} /> 设置
          </button>
          <button className={view === 'personal' ? 'active' : ''} aria-current={view === 'personal' ? 'page' : undefined} onClick={() => changeView('personal')}>
            <UserRound size={17} /> 个人中心
          </button>
        </nav>
        <div className="sidebar-foot">资料默认仅保存在本机</div>
      </aside>
      <main ref={workspaceRef} className="workspace">
        <div className={`view-frame view-frame-live ${view === 'live' ? 'is-current' : 'is-parked'}`} aria-hidden={view !== 'live'}>
          <LiveView isForeground={view === 'live'} />
        </div>
        {visited.filter(item => item !== 'live').map(item => <div className={`view-frame view-frame-${item} ${view === item ? 'is-current' : 'is-parked'}`} aria-hidden={view !== item} key={item}>
          {item === 'documents' && <DocumentsView previewRequest={documentPreviewRequest} onPreviewRequestHandled={() => setDocumentPreviewRequest(undefined)} />}
          {item === 'projects' && <PreparationWorkbenchView onStartInterview={startProjectInterview} onOpenHistory={openProjectHistory} />}
          {item === 'history' && <HistoryView />}
          {item === 'settings' && <SettingsView />}
          {item === 'personal' && <PersonalCenterView />}
        </div>)}
      </main>
      {interviewRuntime.isRunning && view !== 'live' && <InterviewDock runtime={interviewRuntime} onResume={() => changeView('live')} />}
      {storageError && <aside className="global-storage-alert" role="alert" data-testid="global-storage-alert">
        <AlertTriangle size={17} />
        <div><strong>本地数据尚未安全保存</strong><span>{storageError}</span></div>
        <button className="secondary-button" onClick={() => void retryPersist()}><RotateCcw size={13} />重试保存</button>
        <button className="secondary-button" onClick={() => {
          changeView('settings')
          window.setTimeout(() => window.dispatchEvent(new Event('open-data-settings')), 0)
        }}>打开数据与隐私</button>
      </aside>}
      {windowModeError && <aside className="global-storage-alert" role="alert" data-testid="window-mode-alert">
        <AlertTriangle size={17} />
        <div><strong>窗口模式尚未切换</strong><span>{windowModeError} 当前面试和资料没有被删除，可重试页面入口。</span></div>
        <button className="secondary-button" onClick={() => setWindowModeError('')}>关闭提示</button>
      </aside>}
    </div>
  )
}
