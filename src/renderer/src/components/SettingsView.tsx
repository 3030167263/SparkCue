import { Check, Cloud, Cpu, DatabaseBackup, Download, Eye, KeyRound, LoaderCircle, Minimize2, Play, RefreshCw, Save, ShieldCheck, Square, Wifi, Zap } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CLOUD_ASR_PRESETS, REALTIME_ASR_PRESETS, cloudPresetPatch, realtimePresetPatch } from '../../../shared/asrPresets'
import { normalizeMergeGap } from '../services/questionMachine'
import { deepSeekConfigurationHint, normalizeProviderProfile } from '../../../shared/providerNormalization'
import type { AsrMode, AudioRoutingMode, CloudAsrPresetId, LanguageMode, LocalAsrProgress, LocalAsrStatus, RealtimeAsrPresetId, StreamingAsrProtocol, TriggerMode } from '../../../shared/types'
import { useAppStore } from '../store/appStore'
import { PromptSettingsView } from './PromptSettingsView'
import { ModelPicker, PurposeModelPicker } from './ModelPicker'
import { DataPrivacySettings } from './DataPrivacySettings'
import { CaptureProtectionSettings } from './CaptureProtectionSettings'
import { WindowPrivacySettings } from './WindowPrivacySettings'
import { ReadingSettings } from './ReadingSettings'
import { AppearanceSettings } from './AppearanceSettings'
import { useNavigationField } from '../services/navigationHistory'

const localProgressLabel = (phase: LocalAsrProgress['phase']): string => {
  const labels: Record<string, string> = {
    'checking-service': '检查本地服务',
    'checking-runtime': '检查运行环境',
    'checking-device': '检查运行设备',
    'preparing-environment': '准备隔离环境',
    'installing-dependencies': '安装 FunASR 依赖',
    'installing-pytorch': '安装 PyTorch 与 torchaudio',
    'verifying-runtime': '验证运行环境',
    'preparing-models': '下载并校验模型',
    'loading-models': '加载本地模型',
    complete: '完成',
    error: '异常',
    idle: '等待操作'
  }
  return labels[String(phase)] ?? '处理中'
}

export function SettingsView({ initialSection }: { initialSection?: string }): JSX.Element {
  const settings = useAppStore((state) => state.settings)
  const providers = useAppStore((state) => state.providers)
  const setSettings = useAppStore((state) => state.setSettings)
  const setAsrSettings = useAppStore((state) => state.setAsrSettings)
  const updateProvider = useAppStore((state) => state.updateProvider)
  const [connectionProviderId, setConnectionProviderId] = useState(settings.activeProviderId)
  const provider = useMemo(
    () => providers.find((item) => item.id === connectionProviderId) ?? providers[0],
    [providers, connectionProviderId]
  )
  const [apiKey, setApiKey] = useState('')
  const [saved, setSaved] = useState(false)
  const [catalogBusy, setCatalogBusy] = useState(false)
  const [catalogMessage, setCatalogMessage] = useState('')
  const connectionSelection = useRef(provider.id)
  connectionSelection.current = provider.id
  const [keyError, setKeyError] = useState('')
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [localStatus, setLocalStatus] = useState<LocalAsrStatus | null>(null)
  const [localBusy, setLocalBusy] = useState('')
  const [asrApiKey, setAsrApiKey] = useState('')
  const [asrKeyConfigured, setAsrKeyConfigured] = useState(false)
  const [asrKeySaved, setAsrKeySaved] = useState(false)
  const [asrKeyError, setAsrKeyError] = useState('')
  const [settingsSection, setSettingsSection] = useNavigationField<'speech' | 'model' | 'ai' | 'runtime' | 'data' | 'appearance'>('settings', 'section', 'speech')
  useEffect(() => {
    if (initialSection && ['speech', 'model', 'ai', 'runtime', 'data', 'appearance'].includes(initialSection)) setSettingsSection(initialSection as typeof settingsSection)
  }, [initialSection])
  const [speechSection, setSpeechSection] = useNavigationField<'service' | 'capture' | 'language'>('settings', 'speechSection', 'service')
  const localRuntimeBusy = Boolean(localBusy) || localStatus?.state === 'starting'
  const localPreparationActive = localStatus?.state === 'starting' && localStatus.progress?.total === 6

  useEffect(() => {
    const openDataSettings = (): void => setSettingsSection('data')
    window.addEventListener('open-data-settings', openDataSettings)
    return () => window.removeEventListener('open-data-settings', openDataSettings)
  }, [])

  useEffect(() => {
    let active = true
    const applyStatus = (next: LocalAsrStatus): void => {
      if (!active) return
      setLocalStatus(next)
      if (next.device !== settings.asr.localDevice) setAsrSettings({ localDevice: next.device })
    }
    const remove = window.interviewApi.localAsr.onStatus(applyStatus)
    if (settings.asr.mode === 'local-funasr') {
      void window.interviewApi.localAsr.status(settings.asr.localEndpoint, settings.asr.localDevice).then(applyStatus)
    }
    return () => { active = false; remove() }
  }, [setAsrSettings, settings.asr.localDevice, settings.asr.localEndpoint, settings.asr.mode])

  useEffect(() => {
    let active = true
    setAsrApiKey('')
    setAsrKeySaved(false)
    setAsrKeyError('')
    void window.interviewApi.secrets.has(settings.asr.cloudProviderId).then((configured) => {
      if (active) setAsrKeyConfigured(configured)
    })
    return () => { active = false }
  }, [settings.asr.cloudProviderId])

  const saveKey = async (): Promise<void> => {
    if (!apiKey.trim() && !provider.hasApiKey) return
    setKeyError('')
    setCatalogBusy(true)
    const providerId = provider.id
    try {
      await useAppStore.getState().persist(true)
      if (apiKey.trim()) await window.interviewApi.secrets.set(providerId, apiKey.trim())
      updateProvider(providerId, { hasApiKey: true })
      setApiKey('')
      setSaved(true)
      const catalog = await window.interviewApi.models.refresh(providerId)
      window.dispatchEvent(new CustomEvent('model-catalog-updated', { detail: catalog }))
      if (connectionSelection.current === providerId) setCatalogMessage(catalog.message)
      setTimeout(() => setSaved(false), 1600)
    } catch (error) {
      setKeyError(error instanceof Error ? error.message : 'API Key 保存失败')
    } finally { setCatalogBusy(false) }
  }

  const saveAsrKey = async (): Promise<void> => {
    if (!asrApiKey.trim()) return
    setAsrKeyError('')
    try {
      await window.interviewApi.secrets.set(settings.asr.cloudProviderId, asrApiKey.trim())
      const sharedProvider = providers.find((item) => item.id === settings.asr.cloudProviderId)
      if (sharedProvider) updateProvider(sharedProvider.id, { hasApiKey: true })
      setAsrApiKey('')
      setAsrKeyConfigured(true)
      setAsrKeySaved(true)
      setTimeout(() => setAsrKeySaved(false), 1600)
    } catch (error) {
      setAsrKeyError(error instanceof Error ? error.message : 'ASR API Key 保存失败')
    }
  }

  const selectCloudPreset = (id: CloudAsrPresetId): void => {
    if (id === 'custom') {
      setAsrSettings({ cloudPresetId: 'custom', cloudProviderId: 'asr-custom' })
      return
    }
    setAsrSettings(cloudPresetPatch(id))
  }

  const selectRealtimePreset = (id: RealtimeAsrPresetId): void => {
    if (id === 'custom') {
      setAsrSettings({ realtimePresetId: 'custom', realtimeProtocol: 'custom-json', cloudProviderId: 'asr-custom-realtime' })
      return
    }
    setAsrSettings(realtimePresetPatch(id))
  }

  const testConnection = async (): Promise<void> => {
    const normalized = normalizeProviderProfile({ ...provider, model: provider.connectionModel ?? provider.model })
    if (normalized.changes.length) updateProvider(provider.id, {
      endpoint: normalized.provider.endpoint,
      connectionModel: normalized.provider.model
    })
    setTesting(true)
    setTestResult(null)
    try {
      const result = await window.interviewApi.llm.test(normalized.provider)
      setTestResult({ ok: result.ok, message: result.message })
    } catch (error) {
      setTestResult({ ok: false, message: error instanceof Error ? error.message : '连接测试失败' })
    } finally {
      setTesting(false)
    }
  }

  const toggleAlwaysOnTop = (value: boolean): void => {
    setSettings({ alwaysOnTop: value })
    void window.interviewApi.media.setAlwaysOnTop(value)
  }

  const toggleCompactMode = (value: boolean): void => {
    setSettings({ compactMode: value })
    void window.interviewApi.media.setCompactMode(value)
  }

  const updateOpacity = (value: number): void => {
    // Keep the legacy control wired, but always restore the opaque canvas so
    // the reference white/purple system remains readable on every display.
    void value
    setSettings({ panelOpacity: 1 })
    void window.interviewApi.media.setOpacity(1)
  }

  const runLocalAction = async (action: 'prepare' | 'check' | 'start' | 'stop'): Promise<void> => {
    setLocalBusy(action)
    try {
      const next = action === 'stop'
        ? await window.interviewApi.localAsr.stop()
        : action === 'start'
          ? await window.interviewApi.localAsr.start({ endpoint: settings.asr.localEndpoint, device: settings.asr.localDevice, autoRestart: settings.asr.localAutoRestart })
          : action === 'check'
            ? await window.interviewApi.localAsr.check({ endpoint: settings.asr.localEndpoint, device: settings.asr.localDevice })
            : await window.interviewApi.localAsr.prepare({ endpoint: settings.asr.localEndpoint, device: settings.asr.localDevice })
      setLocalStatus(next)
      if (next.device !== settings.asr.localDevice) setAsrSettings({ localDevice: next.device })
    } catch (error) {
      setLocalStatus({
        state: 'error', installed: localStatus?.installed ?? false, managed: false,
        endpoint: settings.asr.localEndpoint, device: settings.asr.localDevice,
        message: error instanceof Error ? error.message : '本地语音组件操作失败', updatedAt: Date.now()
      })
    } finally {
      setLocalBusy('')
    }
  }

  const selectAsrMode = (mode: AsrMode): void => {
    setAsrSettings({ mode })
    if (mode !== 'local-funasr') return
    // Selecting local mode should never leave the user waiting until the first
    // interview. The main process owns this task and keeps it alive off-page.
    void window.interviewApi.localAsr.prewarm({
      endpoint: settings.asr.localEndpoint,
      device: settings.asr.localDevice,
      autoRestart: settings.asr.localAutoRestart
    }).then((next) => {
      setLocalStatus(next)
      if (next.device !== settings.asr.localDevice) setAsrSettings({ localDevice: next.device })
    }).catch((error) => {
      setLocalStatus({
        state: 'error', installed: false, managed: false,
        endpoint: settings.asr.localEndpoint, device: settings.asr.localDevice,
        message: error instanceof Error ? error.message : '本地模型预热失败', updatedAt: Date.now()
      })
    })
  }

  const asrProviderLabel = settings.asr.cloudProviderId === 'openai'
    ? 'OpenAI'
    : settings.asr.cloudProviderId === 'qwen'
      ? '阿里云百炼'
      : settings.asr.cloudProviderId === 'asr-groq'
        ? 'Groq'
        : settings.asr.cloudProviderId === 'asr-siliconflow'
          ? '硅基流动'
          : '自定义 ASR'
  const currentRealtimePreset = REALTIME_ASR_PRESETS.find((item) => item.id === settings.asr.realtimePresetId)
  const currentCloudPreset = CLOUD_ASR_PRESETS.find((item) => item.id === settings.asr.cloudPresetId)
  const asrKeyControl = (
    <label className="field wide">
      <span>{asrProviderLabel} API Key{asrKeyConfigured ? ' · 已安全配置' : ' · 未配置'}</span>
      <div className="input-action">
        <input type="password" value={asrApiKey} placeholder={asrKeyConfigured ? '已加密保存，输入新值可替换' : '输入该转写服务的 API Key'} onChange={(event) => setAsrApiKey(event.target.value)} />
        <button disabled={!asrApiKey.trim()} onClick={() => void saveAsrKey()}><Save size={14} />{asrKeySaved ? '已保存' : '保存密钥'}</button>
      </div>
      {asrKeyError && <small className="inline-error">{asrKeyError}</small>}
    </label>
  )

  return (
    <div className={`page settings-page ${settingsSection === 'ai' ? 'settings-ai-page' : ''}`}>
      <header className="page-header">
        <div>
          <span className="eyebrow">配置中心</span>
          <h1>{settingsSection === 'appearance' ? '外观' : settingsSection === 'speech' ? '语音与设备' : settingsSection === 'model' ? '模型连接' : settingsSection === 'ai' ? 'AI 回答' : settingsSection === 'runtime' ? '实时控制' : '数据与隐私'}</h1>
          <p>{settingsSection === 'appearance' ? '选择清晰灰白或深灰专注。' : settingsSection === 'speech' ? '选择语音识别方式、语言、音频来源和本地运行组件。' : settingsSection === 'model' ? '保存密钥后获取模型目录，选择回答与准备模型。' : settingsSection === 'ai' ? '直接编辑回答规则，自动保存；预览实际上下文，随时恢复历史设置。' : settingsSection === 'runtime' ? '管理问题触发节奏、自动拼接和窗口显示方式。' : '查看本地数据健康状态，导出、恢复或清理 SparkCue 业务数据。'}</p>
          <div className="page-section-tabs" role="tablist" aria-label="设置入口">
            <button role="tab" aria-selected={settingsSection === 'speech'} className={settingsSection === 'speech' ? 'active' : ''} onClick={() => setSettingsSection('speech')}>语音与设备</button>
            <button role="tab" aria-selected={settingsSection === 'model'} className={settingsSection === 'model' ? 'active' : ''} onClick={() => setSettingsSection('model')}>模型连接</button>
            <button role="tab" aria-selected={settingsSection === 'ai'} className={settingsSection === 'ai' ? 'active' : ''} onClick={() => setSettingsSection('ai')}>AI 回答</button>
            <button role="tab" aria-selected={settingsSection === 'runtime'} className={settingsSection === 'runtime' ? 'active' : ''} onClick={() => setSettingsSection('runtime')}>实时控制</button>
            <button role="tab" aria-selected={settingsSection === 'data'} className={settingsSection === 'data' ? 'active' : ''} onClick={() => setSettingsSection('data')}><DatabaseBackup size={13} />数据与隐私</button>
            <button role="tab" aria-selected={settingsSection === 'appearance'} className={settingsSection === 'appearance' ? 'active' : ''} onClick={() => setSettingsSection('appearance')}>外观</button>
          </div>
        </div>
      </header>

      {settingsSection === 'speech' && <>
        <div className="page-section-tabs" role="tablist" aria-label="语音与设备分类">
          <button role="tab" aria-selected={speechSection === 'service'} className={speechSection === 'service' ? 'active' : ''} onClick={() => setSpeechSection('service')}>识别服务</button>
          <button role="tab" aria-selected={speechSection === 'capture'} className={speechSection === 'capture' ? 'active' : ''} onClick={() => setSpeechSection('capture')}>收音与说话人</button>
          <button role="tab" aria-selected={speechSection === 'language'} className={speechSection === 'language' ? 'active' : ''} onClick={() => setSpeechSection('language')}>转写与回答语言</button>
        </div>
        {speechSection === 'service' && <section className="settings-section panel">
        <div className="section-title"><Cpu size={19} /><div><h2>语音识别方式</h2><p>实时流延迟最低；分片模式用于兼容暂不支持 WebSocket 的服务。</p></div></div>
        <div className="choice-grid four">
          {([
            ['demo', '演示模式', '使用内置问题验证完整工作流'],
            ['local-funasr', '本地 FunASR', '隐私好、可用 GPU、网络依赖低'],
            ['cloud-realtime', '云端实时流', '小音频帧持续发送，优先低延迟'],
            ['cloud', '云端分片兼容', '约 1.6 秒分片，兼容普通转写接口']
          ] as Array<[AsrMode, string, string]>).map(([value, title, description]) => (
            <button
              key={value}
              className={`choice-card ${settings.asr.mode === value ? 'selected' : ''}`}
              onClick={() => selectAsrMode(value)}
            >
              {value.startsWith('cloud') ? <Cloud size={19} /> : <Cpu size={19} />}
              <strong>{title}</strong><span>{description}</span>
              {settings.asr.mode === value && <Check className="choice-check" size={15} />}
            </button>
          ))}
        </div>
        {settings.asr.mode === 'local-funasr' && (
          <div className="local-runtime-card funasr-runtime-card">
            <div className="form-grid model-connection-grid">
              <label className="field"><span>FunASR WebSocket 地址</span><input value={settings.asr.localEndpoint} onChange={(event) => setAsrSettings({ localEndpoint: event.target.value })} /></label>
              <label className="field"><span>运行设备</span><select value={settings.asr.localDevice} onChange={(event) => setAsrSettings({ localDevice: event.target.value as 'cpu' | 'gpu' })}><option value="gpu">GPU · RTX 4060 推荐</option><option value="cpu">CPU · 兼容模式</option></select></label>
            </div>
            <div className={`runtime-status ${localStatus?.state ?? 'not-ready'}`}><span className="live-dot on" /><div><strong>{localStatus?.state === 'running' ? '运行中' : localStatus?.state === 'starting' ? '处理中' : localStatus?.state === 'ready' ? '已准备' : localStatus?.state === 'stopped' ? '已停止' : localStatus?.state === 'port-conflict' ? '端口冲突' : localStatus?.state === 'error' ? '异常' : '未准备'}</strong><small>{localStatus?.message ?? '正在检查本地组件状态…'}</small>{localStatus?.progress && localStatus.progress.total > 0 && <div className="runtime-progress" aria-label={`FunASR 进度：${localProgressLabel(localStatus.progress.phase)} ${localStatus.progress.current}/${localStatus.progress.total}`}><div><span>{localProgressLabel(localStatus.progress.phase)}</span><b>{localStatus.progress.current}/{localStatus.progress.total}</b></div><progress max={localStatus.progress.total} value={localStatus.progress.current} /></div>}</div></div>
            <div className="runtime-actions">
              <button className="secondary-button" disabled={localRuntimeBusy} onClick={() => void runLocalAction('prepare')}>{localBusy === 'prepare' || localPreparationActive ? <LoaderCircle className="spin" size={14} /> : <Download size={14} />}{localPreparationActive && !localBusy ? '正在后台准备…' : '准备/修复组件'}</button>
              <button className="secondary-button" disabled={localRuntimeBusy} onClick={() => void runLocalAction('check')}>{localBusy === 'check' ? <LoaderCircle className="spin" size={14} /> : <RefreshCw size={14} />}快速检查</button>
              <button className="secondary-button" disabled={localRuntimeBusy || localStatus?.state === 'running'} onClick={() => void runLocalAction('start')}>{localBusy === 'start' ? <LoaderCircle className="spin" size={14} /> : <Play size={14} />}启动</button>
              <button className="secondary-button" disabled={Boolean(localBusy) || localStatus?.state !== 'running'} onClick={() => void runLocalAction('stop')}><Square size={13} />停止</button>
            </div>
            {localStatus?.state === 'starting' && <div className="runtime-background-note">本地模型正在后台预热。你可以切换到资料库、实时面试或历史复盘；返回此页会恢复当前进度，完成后进入面试可直接使用。</div>}
            <label className="toggle-row"><div><strong>开始面试时自动启动</strong><span>未运行时由 SparkCue 在后台启动，应用退出时自动停止</span></div><input type="checkbox" checked={settings.asr.localAutoStart} onChange={(event) => setAsrSettings({ localAutoStart: event.target.checked })} /></label>
            <label className="toggle-row"><div><strong>异常退出后自动重启</strong><span>最多重试 3 次，并保留本地运行日志</span></div><input type="checkbox" checked={settings.asr.localAutoRestart} onChange={(event) => setAsrSettings({ localAutoRestart: event.target.checked })} /></label>
            <div className="security-note"><ShieldCheck size={16} />本地 FunASR 处于选中状态时，应用打开后会自动在后台准备组件并预热模型；“快速检查”只验证服务、运行环境和设备，不会下载更新；“准备/修复组件”用于异常修复。下载阶段只展示已确认的阶段，不会伪造字节百分比。组件独立保存在系统应用数据目录。</div>
          </div>
        )}
        {settings.asr.mode === 'cloud-realtime' && (
          <div className="local-runtime-card">
            <div className="realtime-note"><Zap size={16} /><div><strong>{currentRealtimePreset?.name ?? '自定义双向实时流'}</strong><span>{currentRealtimePreset?.description ?? '持续发送 PCM 音频帧，服务端返回临时稿和最终稿；断线时自动重连并保留最近 2 秒音频。'}</span></div></div>
            <div className="form-grid model-connection-grid">
              <label className="field wide"><span>实时转写预设</span><select aria-label="实时转写预设" value={settings.asr.realtimePresetId} onChange={(event) => selectRealtimePreset(event.target.value as RealtimeAsrPresetId)}>{REALTIME_ASR_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}<option value="custom">自定义 WebSocket</option></select></label>
              <label className="field"><span>流式协议</span><select value={settings.asr.realtimeProtocol} onChange={(event) => setAsrSettings({ realtimePresetId: 'custom', realtimeProtocol: event.target.value as StreamingAsrProtocol })}><option value="openai-realtime">OpenAI Realtime</option><option value="dashscope-paraformer">阿里云 Paraformer</option><option value="custom-json">自定义 JSON WebSocket</option></select></label>
              <label className="field"><span>模型</span><input value={settings.asr.realtimeModel} onChange={(event) => setAsrSettings({ realtimePresetId: 'custom', realtimeModel: event.target.value })} /></label>
              <label className="field wide"><span>WebSocket 地址</span><input value={settings.asr.realtimeEndpoint} onChange={(event) => setAsrSettings({ realtimePresetId: 'custom', realtimeEndpoint: event.target.value })} /></label>
              <label className="field"><span>实时稿延迟</span><select value={settings.asr.realtimeDelay} onChange={(event) => setAsrSettings({ realtimeDelay: event.target.value as 'low' | 'medium' | 'high' })}><option value="low">低延迟</option><option value="medium">平衡</option><option value="high">高准确</option></select></label>
              <label className="field"><span>静音确认（毫秒）</span><input type="number" min="300" max="2000" step="100" value={settings.asr.realtimeVadSilenceMs} onChange={(event) => setAsrSettings({ realtimeVadSilenceMs: Math.min(2000, Math.max(300, Number(event.target.value))) })} /></label>
              {asrKeyControl}
            </div>
            <div className="security-note"><ShieldCheck size={16} />标准 API Key 仅在 Electron 主进程读取，不会暴露给页面或写入普通配置文件。</div>
          </div>
        )}
        {settings.asr.mode === 'cloud' && (
          <div className="local-runtime-card">
            <div className="realtime-note"><Cloud size={16} /><div><strong>{currentCloudPreset?.name ?? '自定义分片转写'}</strong><span>{currentCloudPreset?.description ?? '使用 OpenAI 兼容的 multipart/form-data 音频上传接口。'}</span></div></div>
            <div className="form-grid model-connection-grid">
              <label className="field wide"><span>分片转写预设</span><select aria-label="分片转写预设" value={settings.asr.cloudPresetId} onChange={(event) => selectCloudPreset(event.target.value as CloudAsrPresetId)}>{CLOUD_ASR_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}<option value="custom">自定义 OpenAI 兼容接口</option></select></label>
              <label className="field"><span>转写接口</span><input value={settings.asr.cloudEndpoint} onChange={(event) => setAsrSettings({ cloudPresetId: 'custom', cloudEndpoint: event.target.value })} /></label>
              <label className="field"><span>模型</span><input value={settings.asr.cloudModel} onChange={(event) => setAsrSettings({ cloudPresetId: 'custom', cloudModel: event.target.value })} /></label>
              {asrKeyControl}
            </div>
            <div className="security-note"><ShieldCheck size={16} />音频分片会发送到所选服务；API Key 仅在主进程解密使用。</div>
          </div>
        )}
      </section>}
      {speechSection === 'language' && <section className="settings-section panel"><div className="language-mode-block">
          <div><strong>转写与回答语言</strong><span>自动模式会结合 ASR 提示、当前问题和近期对话；锁定模式始终按所选语言转写和回答。</span></div>
          <div className="choice-grid three">
            {([
              ['auto', '自动判断', '适合中英文混说'],
              ['zh', '中文锁定', '始终生成中文回答'],
              ['en', '英文锁定', 'Always answer in English']
            ] as Array<[LanguageMode, string, string]>).map(([value, title, description]) => (
              <button key={value} className={`choice-card ${settings.asr.languageMode === value ? 'selected' : ''}`} onClick={() => setAsrSettings({ languageMode: value })}>
                <strong>{title}</strong><span>{description}</span>
                {settings.asr.languageMode === value && <Check className="choice-check" size={15} />}
              </button>
            ))}
          </div>
        </div>
      </section>}
      {speechSection === 'capture' && <section className="settings-section panel"><div className="language-mode-block">
          <div><strong>音频使用方式</strong><span>电脑音频和麦克风是可靠的来源分流；手机外放进入同一支麦克风时，工具不会伪造说话人身份。</span></div>
          <div className="choice-grid three" aria-label="音频使用方式">
            {([
              ['speakers', '电脑外放 · 双通道可选', '系统音频固定写为面试官；可按需开启麦克风“我”通道，并由串音抑制过滤回录。'],
              ['headphones', '耳机 · 双通道', '系统音频写为面试官，麦克风写为我；串音最少，适合同时保留双方发言。'],
              ['phone', '手机/电话 · 单麦克风', '可启用本地本人声纹验证：高置信才自动分人；不确定时保留“待确认”。']
            ] as Array<[AudioRoutingMode, string, string]>).map(([value, title, description]) => (
              <button key={value} className={`choice-card ${settings.asr.audioRouting === value ? 'selected' : ''}`} onClick={() => setAsrSettings({ audioRouting: value })}>
                <strong>{title}</strong><span>{description}</span>
                {settings.asr.audioRouting === value && <Check className="choice-check" size={15} />}
              </button>
            ))}
          </div>
        </div>
        <label className="toggle-row"><div><strong>手机模式本人声纹验证</strong><span>{settings.asr.audioRouting !== 'phone' ? '请先选择“手机/电话 · 单麦克风”。' : settings.asr.mode !== 'local-funasr' ? '声纹特征仅支持本地 FunASR；请选择本地识别方式后开启。' : '开始面试前需朗读约 11 秒注册本人声纹。匹配不足时不会猜测身份，也不会自动触发回答；特征仅存本机服务内存并在面试结束后清除。'}</span></div><input aria-label="手机模式本人声纹验证" type="checkbox" disabled={settings.asr.audioRouting !== 'phone' || settings.asr.mode !== 'local-funasr'} checked={settings.asr.phoneVoiceprintEnabled} onChange={(event) => setAsrSettings({ phoneVoiceprintEnabled: event.target.checked })} /></label>
        <label className="toggle-row"><div><strong>转写求职者声音</strong><span>{settings.asr.audioRouting === 'phone' ? '手机/电话模式只有一条混合麦克风通道，无法可靠地区分说话人，因此不启用“我”通道。' : settings.asr.audioRouting === 'speakers' ? '电脑外放中也可启用麦克风“我”通道。建议保留串音抑制；若同一句话被双方重复记录，可关闭此项仅保留面试官系统音频。' : '耳机双通道中：本地 FunASR 优先实时处理面试官；求职者声音在自然停顿后写入，不抢占回答触发。'}</span></div><input type="checkbox" disabled={settings.asr.audioRouting === 'phone'} checked={settings.asr.transcribeCandidate} onChange={(event) => setAsrSettings({ transcribeCandidate: event.target.checked })} /></label>
        <label className="toggle-row"><div><strong>双通道串音抑制（推荐）</strong><span>{settings.asr.audioRouting === 'phone' ? '手机/电话模式仅有一条混合音频，串音抑制不适用。' : settings.asr.audioRouting === 'speakers' ? '外放时系统音频固定标为面试官、麦克风固定标为本人；5 秒内的近似重复会保留先到的一条，避免扬声器回录形成重复转写。' : '系统音频固定标为面试官、麦克风固定标为本人；5 秒内检测到跨通道近似重复时保留先到的一条。此功能不使用声纹猜测。'}</span></div><input type="checkbox" disabled={settings.asr.audioRouting === 'phone'} checked={settings.asr.speakerEchoSuppression} onChange={(event) => setAsrSettings({ speakerEchoSuppression: event.target.checked })} /></label>
      </section>}</>}

      {settingsSection === 'model' && <><section className="settings-section panel">
        <div className="section-title"><KeyRound size={19} /><div><h2>模型连接</h2><p>管理接口、密钥与连接测试。回答模型和生成参数在“AI 回答”设置；切换这里的提供商不会改变正在面试的模型。</p></div></div>
        <div className="form-grid model-connection-grid">
          <label className="field"><span>配置的提供商</span><select aria-label="配置的提供商" value={provider.id} onChange={(event) => { setConnectionProviderId(event.target.value); setApiKey(''); setTestResult(null); setKeyError(''); setSaved(false) }}>{providers.map((item) => <option key={item.id} value={item.id}>{item.name}{item.hasApiKey ? ' · 已配置' : ''}</option>)}</select></label>
          <ModelPicker label="连接默认模型" fixedProvider value={{ providerId: provider.id, modelId: provider.connectionModel ?? provider.model }} providers={providers} onChange={(value) => updateProvider(provider.id, { connectionModel: value.modelId })} />
          {provider.kind !== 'mock' && <details className="field wide"><summary>高级连接设置（区域、自建网关）</summary><label className="field"><span>API 地址</span><input aria-label="API 地址" value={provider.endpoint} onChange={(event) => updateProvider(provider.id, { endpoint: event.target.value })} onBlur={() => { const normalized = normalizeProviderProfile(provider); if (normalized.changes.length) updateProvider(provider.id, { endpoint: normalized.provider.endpoint }) }} /><small>默认使用官方地址。更换地址后目录待重新获取；密钥只交给此地址，不会跨厂商试探。</small></label></details>}
          {provider.kind !== 'mock' && <label className="field wide"><span>API Key</span><div className="input-action"><input aria-label="模型 API Key" type="password" value={apiKey} placeholder={provider.hasApiKey ? '已安全保存，输入新值可替换' : '输入所选厂商 API Key'} onChange={(event) => setApiKey(event.target.value)} /><button onClick={() => void saveKey()} disabled={catalogBusy || (!apiKey.trim() && !provider.hasApiKey)}>{catalogBusy ? <LoaderCircle className="spin" size={16} /> : saved ? <Check size={16} /> : <Save size={16} />}{catalogBusy ? '获取目录中' : '保存并获取模型'}</button></div><small role="status">{catalogMessage}</small></label>}
          <div className="field wide connection-row">
            <span>连接测试</span>
            <button className="secondary-button" onClick={() => void testConnection()} disabled={testing}>{testing ? <LoaderCircle className="spin" size={15} /> : <Wifi size={15} />}{testing ? '正在测试…' : '测试当前模型'}</button>
            {testResult && <div className={`connection-result ${testResult.ok ? 'success' : 'failed'}`}>{testResult.ok ? <Check size={14} /> : <span>!</span>}{testResult.message}</div>}
          </div>
          {deepSeekConfigurationHint(provider) && <small className="provider-hint">{deepSeekConfigurationHint(provider)}</small>}
        </div>
        {keyError && <div className="inline-error">{keyError}</div>}
        {!provider.enabled && <div className="notice" role="status"><p>此厂商以前已停用，连接和模型仍可编辑。实际调用前请重新启用；不会自动替换成演示模型。</p><button className="secondary-button" onClick={() => updateProvider(provider.id, { enabled: true })}>启用此厂商连接</button></div>}
        <div className="security-note"><ShieldCheck size={16} />API Key 通过 Windows safeStorage 加密，页面无法读取已保存的明文。</div>
        <div className="form-grid model-connection-grid"><PurposeModelPicker purpose="answer" /><PurposeModelPicker purpose="preparation" /></div>
      </section>

      </>}

      {settingsSection === 'ai' && <PromptSettingsView />}

      {settingsSection === 'data' && <DataPrivacySettings />}
      {settingsSection === 'appearance' && <AppearanceSettings />}

      {settingsSection === 'runtime' && <ReadingSettings />}
      {settingsSection === 'runtime' && <WindowPrivacySettings />}
      {settingsSection === 'runtime' && <section className="settings-section panel">
        <div className="section-title"><SettingsIcon /><div><h2>实时触发</h2><p>默认平衡模式：面试官停顿约 0.8 秒后确认问题。</p></div></div>
        <div className="choice-grid three">
          {([
            ['fast', '快速', '约 0.5 秒，响应更快'],
            ['balanced', '平衡', '约 0.8 秒，默认推荐'],
            ['stable', '稳定', '约 1.2 秒，误触更少']
          ] as Array<[TriggerMode, string, string]>).map(([value, title, description]) => (
            <button key={value} className={`choice-card ${settings.triggerMode === value ? 'selected' : ''}`} onClick={() => setSettings({ triggerMode: value })}><strong>{title}</strong><span>{description}</span>{settings.triggerMode === value && <Check className="choice-check" size={15} />}</button>
          ))}
        </div>
        <label className="range-setting">
          <div><strong>发言自动拼接间隔</strong><span>相邻识别片段在此间隔内会合并为一轮发言，避免连接词、重复修正或短暂停顿被拆成多题；不影响回答骨架的提前准备。</span></div>
          <div className="range-control"><input aria-label="发言自动拼接间隔" type="range" min="250" max="1500" step="50" value={settings.turnMergeGapMs} onChange={(event) => setSettings({ turnMergeGapMs: normalizeMergeGap(Number(event.target.value)) })} /><strong>{(settings.turnMergeGapMs / 1000).toFixed(settings.turnMergeGapMs % 1000 ? 2 : 0)} 秒</strong></div>
        </label>
        <label className="toggle-row"><div><strong>窗口始终置顶</strong><span>方便在会议窗口旁查看实时提示</span></div><input type="checkbox" checked={settings.alwaysOnTop} onChange={(event) => toggleAlwaysOnTop(event.target.checked)} /></label>
        <label className="toggle-row"><div><strong><Minimize2 size={14} />极简面板</strong><span>非面试时保持原面板；面试中为透明三列：左提问、中AI建议、右实际转写，各自跟随最新内容。Ctrl+Shift+M切换</span></div><input type="checkbox" checked={settings.compactMode} onChange={(event) => toggleCompactMode(event.target.checked)} /></label>
        <label className="range-setting"><div><strong><Eye size={14} />窗口透明度</strong><span>沉浸式白底固定为 100%，避免整窗透明造成文字雾化。</span></div><div className="range-control"><input aria-label="窗口透明度" type="range" min="100" max="100" step="5" value={100} disabled onChange={(event) => updateOpacity(Number(event.target.value) / 100)} /><strong>100%</strong></div></label>
        <CaptureProtectionSettings />
      </section>}
    </div>
  )
}

function SettingsIcon(): JSX.Element {
  return <span className="settings-dot">0.8s</span>
}
