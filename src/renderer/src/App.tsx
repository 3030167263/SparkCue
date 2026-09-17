import { ArrowUpRight, FileText, History, LoaderCircle, Maximize2, Minimize2, Minus, Radio, Settings, Volume2, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { DocumentsView, type DocumentPreviewRequest } from './components/DocumentsView'
import { FluidInkBackdrop } from './components/FluidInkBackdrop'
import { LiveView } from './components/LiveView'
import { HistoryView } from './components/HistoryView'
import { LiquidAudioSignal } from './components/LiquidAudioSignal'
import { SettingsView } from './components/SettingsView'
import { type InterviewRuntimeUi, useAppStore } from './store/appStore'
import sparkCueLogo from './assets/sparkcue-logo.png'

type View = 'live' | 'documents' | 'history' | 'settings'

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
  const signalMode = dockSignalMode(runtime)
  return (
    <aside className="active-interview-dock" data-testid="active-interview-dock" aria-label="正在进行的面试">
      <button className="active-interview-dock-main" onClick={onResume}>
        <span className="dock-live-icon"><Volume2 size={15} /></span>
        <span className="dock-live-copy"><strong>{RUNTIME_STATUS_LABELS[runtime.status] ?? '实时面试进行中'}</strong><small>{runtime.transcriptionPaused || runtime.autoGeneratePaused ? '会话已保留，点击返回后可恢复操作' : '收音与转写仍在继续 · 点击返回面试'}</small></span>
        <LiquidAudioSignal className="dock-liquid-signal" mode={signalMode} level={runtime.audioLevel} spectrum={runtime.audioSpectrum} label="正在进行的面试声音信号" />
        <ArrowUpRight className="dock-resume-icon" size={16} aria-hidden="true" />
      </button>
    </aside>
  )
}

export default function App(): JSX.Element {
  const [view, setView] = useState<View>('live')
  const [bootError, setBootError] = useState('')
  const [documentPreviewRequest, setDocumentPreviewRequest] = useState<DocumentPreviewRequest | undefined>()
  const [largeSurface, setLargeSurface] = useState(false)
  const [windowMaximized, setWindowMaximized] = useState(false)
  const hydrated = useAppStore((state) => state.hydrated)
  const hydrate = useAppStore((state) => state.hydrate)
  const compactMode = useAppStore((state) => state.settings.compactMode)
  const interviewRuntime = useAppStore((state) => state.interviewRuntime)
  const changeView = useCallback((nextView: View): void => {
    if (nextView === view) return
    if (compactMode) {
      void window.interviewApi.media.setCompactMode(nextView === 'live')
    }
    setView(nextView)
  }, [compactMode, view])

  useEffect(() => {
    void hydrate().catch((error) => {
      setBootError(error instanceof Error ? error.message : '本地配置加载失败')
    })
  }, [hydrate])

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
    return <div className="boot-screen">{bootError ? <><strong>应用初始化失败</strong><span>{bootError}</span></> : <><LoaderCircle className="spin" size={28} /><span>正在加载本地配置…</span></>}</div>
  }

  return (
    <div className={`app-shell ${compactMode && view === 'live' ? 'compact' : ''} ${largeSurface ? 'display-expanded' : ''} ${windowMaximized ? 'window-maximized' : ''} ${interviewRuntime.isRunning ? 'has-active-interview' : ''} ${interviewRuntime.isRunning && view !== 'live' ? 'has-interview-dock' : ''}`}>
      <header className="window-chrome" data-testid="window-chrome" aria-label="SparkCue 窗口标题栏">
        <div className="window-chrome-drag" onDoubleClick={() => { void window.interviewApi.window.toggleMaximize() }}>
          <span className="window-chrome-brand-mark"><img src={sparkCueLogo} alt="" aria-hidden="true" /></span>
          <strong>SparkCue</strong><span className="window-chrome-divider" aria-hidden="true">·</span><span>面试思路助手</span>
        </div>
        <div className="window-chrome-controls" role="toolbar" aria-label="窗口控制">
          <button className="window-control" type="button" aria-label="最小化窗口" title="最小化" onClick={() => { void window.interviewApi.window.minimize() }}><Minus size={15} strokeWidth={1.8} /></button>
          <button className="window-control" type="button" aria-label={windowMaximized ? '还原窗口' : '最大化窗口'} title={windowMaximized ? '还原' : '最大化'} onClick={() => { void window.interviewApi.window.toggleMaximize() }}>{windowMaximized ? <Minimize2 size={14} strokeWidth={1.8} /> : <Maximize2 size={14} strokeWidth={1.8} />}</button>
          <button className="window-control window-control-close" type="button" aria-label="关闭窗口" title="关闭" onClick={() => { void window.interviewApi.window.close() }}><X size={15} strokeWidth={1.8} /></button>
        </div>
      </header>
      <FluidInkBackdrop quiet={interviewRuntime.isRunning} />
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark"><img src={sparkCueLogo} alt="SparkCue 标志" /></span>
          <div>
            <strong>SparkCue</strong>
            <small>面试思路助手</small>
          </div>
        </div>
        <nav>
          <button className={view === 'live' ? 'active' : ''} aria-current={view === 'live' ? 'page' : undefined} onClick={() => changeView('live')}>
            <Radio size={17} /> 实时面试
          </button>
          <button className={view === 'documents' ? 'active' : ''} aria-current={view === 'documents' ? 'page' : undefined} onClick={() => changeView('documents')}>
            <FileText size={17} /> 资料库
          </button>
          <button className={view === 'history' ? 'active' : ''} aria-current={view === 'history' ? 'page' : undefined} onClick={() => changeView('history')}>
            <History size={17} /> 历史复盘
          </button>
          <button className={view === 'settings' ? 'active' : ''} aria-current={view === 'settings' ? 'page' : undefined} onClick={() => changeView('settings')}>
            <Settings size={17} /> 设置
          </button>
        </nav>
        <div className="sidebar-foot">资料默认仅保存在本机</div>
      </aside>
      <main className="workspace">
        {view !== 'live' && <div className="global-hud" aria-hidden="true"><span className={`live-dot ${interviewRuntime.isRunning ? 'on' : ''}`} /><span>{interviewRuntime.isRunning ? 'SESSION LIVE' : 'SYSTEM READY'}</span><i /><span>LOCAL · PRIVATE</span></div>}
        <div className={`view-frame view-frame-live ${view === 'live' ? 'is-current' : 'is-parked'}`} aria-hidden={view !== 'live'}>
          <LiveView isForeground={view === 'live'} />
        </div>
        {view !== 'live' && <div className={`view-frame view-frame-${view}`} key={view}>
          {view === 'documents' && <DocumentsView previewRequest={documentPreviewRequest} onPreviewRequestHandled={() => setDocumentPreviewRequest(undefined)} />}
          {view === 'history' && <HistoryView />}
          {view === 'settings' && <SettingsView />}
        </div>}
      </main>
      {interviewRuntime.isRunning && view !== 'live' && <InterviewDock runtime={interviewRuntime} onResume={() => changeView('live')} />}
    </div>
  )
}
