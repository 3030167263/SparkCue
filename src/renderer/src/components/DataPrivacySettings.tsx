import { AlertTriangle, Archive, Check, Cloud, Cpu, DatabaseBackup, Download, FileWarning, KeyRound, LoaderCircle, RotateCcw, ShieldCheck, Trash2, Upload } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { DataOperationResult, DataRecoveryState } from '../../../shared/types'
import { useAppStore } from '../store/appStore'
import { useNavigationField } from '../services/navigationHistory'

type DataAction = 'export' | 'import' | 'restore' | 'corrupt' | 'delete'

export function DataPrivacySettings(): JSX.Element {
  const settings = useAppStore((state) => state.settings)
  const providers = useAppStore((state) => state.providers)
  const [recovery, setRecovery] = useState<DataRecoveryState | null>(null)
  const [busy, setBusy] = useState<DataAction | ''>('')
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [section, setSection] = useNavigationField<'privacy' | 'health' | 'backup' | 'delete'>('settings', 'dataSection', 'privacy')
  const activeProvider = providers.find((provider) => provider.id === settings.activeProviderId)
  const asrLabel = settings.asr.mode === 'local-funasr'
    ? `本地 FunASR · ${settings.asr.localDevice.toUpperCase()}`
    : settings.asr.mode === 'cloud-realtime'
      ? `云端实时流 · ${settings.asr.realtimeModel}`
      : settings.asr.mode === 'cloud'
        ? `云端分片 · ${settings.asr.cloudModel}`
        : '演示模式 · 不发送音频'

  const refresh = async (): Promise<void> => {
    setRecovery(await window.interviewApi.state.recoveryStatus())
  }

  useEffect(() => {
    void refresh().catch((error) => setMessage({ ok: false, text: error instanceof Error ? error.message : '无法读取本地数据状态。' }))
  }, [])

  const run = async (action: DataAction): Promise<void> => {
    setBusy(action)
    setMessage(null)
    try {
      let result: DataOperationResult
      if (action === 'export') result = await window.interviewApi.data.exportBackup()
      else if (action === 'import') result = await window.interviewApi.data.importBackup()
      else if (action === 'restore') result = await window.interviewApi.data.restoreLatest()
      else if (action === 'corrupt') result = await window.interviewApi.data.exportCorrupt()
      else result = await window.interviewApi.data.deleteAll()
      setRecovery(result.recovery)
      if (!result.cancelled) setMessage({ ok: result.ok, text: result.message })
      if (result.ok && ['import', 'restore', 'delete'].includes(action)) window.location.reload()
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : '数据操作失败，请保留当前窗口并重试。' })
      await refresh().catch(() => undefined)
    } finally {
      setBusy('')
      if (action === 'delete') setConfirmDelete(false)
    }
  }

  const backupLabel = recovery?.latestBackupAt
    ? new Date(recovery.latestBackupAt).toLocaleString('zh-CN', { hour12: false })
    : '尚无滚动备份'

  return (
    <div className="data-privacy-workspace" data-testid="data-privacy-settings">
      <div className="page-section-tabs data-section-tabs" role="tablist" aria-label="数据与隐私功能">
        <button role="tab" aria-selected={section === 'privacy'} className={section === 'privacy' ? 'active' : ''} onClick={() => setSection('privacy')}>发送范围</button>
        <button role="tab" aria-selected={section === 'health'} className={section === 'health' ? 'active' : ''} onClick={() => setSection('health')}>数据健康</button>
        <button role="tab" aria-selected={section === 'backup'} className={section === 'backup' ? 'active' : ''} onClick={() => setSection('backup')}>备份与恢复</button>
        <button role="tab" aria-selected={section === 'delete'} className={section === 'delete' ? 'active' : ''} onClick={() => setSection('delete')}>清除数据</button>
      </div>
      {section === 'privacy' && <section className="settings-section panel privacy-disclosure-card" data-testid="privacy-disclosure">
        <div className="section-title"><ShieldCheck size={19} /><div><h2>本地数据与第三方发送范围</h2><p>这里按当前设置说明哪些内容只留在本机、何时会发送给第三方，以及如何导出或删除。</p></div></div>
        <div className="privacy-current-services">
          <article><Cpu size={17} /><div><span>当前语音识别</span><strong>{asrLabel}</strong><small>{settings.asr.mode === 'local-funasr' || settings.asr.mode === 'demo' ? '音频不发送给云端 ASR。' : '面试音频会发送给所选云端语音服务。'}</small></div></article>
          <article><Cloud size={17} /><div><span>当前回答模型</span><strong>{activeProvider ? `${activeProvider.name} · ${activeProvider.model}` : '未选择'}</strong><small>{activeProvider?.kind === 'mock' ? '演示模型不发送网络请求。' : '生成回答时发送当前问题与本轮所需的最小资料上下文。'}</small></div></article>
          <article><KeyRound size={17} /><div><span>密钥处理</span><strong>Windows safeStorage 加密</strong><small>API Key 不进入资料、备份、Prompt 版本、请求 Trace 或发布报告。</small></div></article>
        </div>
        <div className="privacy-scope-grid">
          <article><strong>始终保存在本机</strong><p>完整资料文本与版本、项目、能力卡片、岗位矩阵、准备任务、转写、回答、模拟记录、复盘、Prompt 方案与阶段时延。</p></article>
          <article><strong>调用回答模型时</strong><p>只发送当前问题、最近必要对话、所选简历事实、能力卡片压缩内容、JD/检索片段和本次回答规则；不会发送整台电脑文件。</p></article>
          <article><strong>使用云端语音时</strong><p>发送所选音频流或约 1.6 秒音频分片给当前 ASR 服务。本地 FunASR、演示模式和本地 OCR 不上传音频或图片。</p></article>
          <article><strong>不会进入任何 AI 请求</strong><p>API Key、认证 Header、Windows 密文、其他未绑定项目资料、原始文件路径、离线模型文件和恢复备份。</p></article>
        </div>
        <div className="privacy-actions"><button className="secondary-button" onClick={() => setSection('backup')}><Download size={14} />导出全部业务数据</button><button className="danger-outline-button" onClick={() => setSection('delete')}><Trash2 size={14} />查看删除范围</button></div>
      </section>}
      {section === 'health' && <section className="settings-section panel data-health-card">
        <div className="section-title"><ShieldCheck size={19} /><div><h2>本地数据健康</h2><p>SparkCue 会先校验再迁移，损坏时停止覆盖，并保留原文件供恢复。</p></div></div>
        <div className={`data-health-status ${recovery?.status ?? 'loading'}`}>
          {recovery ? recovery.status === 'healthy' ? <Check size={18} /> : <AlertTriangle size={18} /> : <LoaderCircle className="spin" size={18} />}
          <div>
            <strong>{!recovery ? '正在检查本地数据…' : recovery.status === 'healthy' ? '本地数据状态正常' : '需要恢复本地数据'}</strong>
            <span>{recovery?.message ?? `当前 Schema V${recovery?.schemaVersion ?? 2}；每次成功保存会滚动保留最近三份完整主状态。`}</span>
          </div>
        </div>
        <div className="data-health-grid">
          <div><span>可用滚动备份</span><strong>{recovery?.backupCount ?? '—'} 份</strong></div>
          <div><span>最近备份</span><strong>{backupLabel}</strong></div>
          <div><span>损坏副本</span><strong>{recovery?.corruptFileName ?? '无'}</strong></div>
        </div>
        {recovery?.status === 'recovery-required' && <div className="data-recovery-actions">
          <button className="secondary-button" disabled={busy !== '' || !recovery.canRestore} onClick={() => void run('restore')}><RotateCcw size={14} />恢复最近备份</button>
          <button className="secondary-button" disabled={busy !== '' || !recovery.canExportCorrupt} onClick={() => void run('corrupt')}><FileWarning size={14} />导出损坏副本</button>
        </div>}
      </section>}

      {section === 'backup' && <section className="settings-section panel data-management-card">
        <div className="section-title"><DatabaseBackup size={19} /><div><h2>完整备份与恢复</h2><p>备份包含当前业务状态、AI Prompt 方案和共享题库，但不包含任何 API Key 或 Windows 密文。</p></div></div>
        <div className="data-action-grid">
          <article>
            <span className="data-action-icon"><Download size={17} /></span>
            <div><strong>导出完整备份</strong><p>保存资料、项目、卡片、矩阵、任务、练习与模拟记录、画像及 AI 方案；共享题目、收藏、来源和出题缓存也一并保存。</p></div>
            <button className="secondary-button" disabled={busy !== ''} onClick={() => void run('export')}>{busy === 'export' ? <LoaderCircle className="spin" size={14} /> : <Archive size={14} />}选择保存位置</button>
          </article>
          <article>
            <span className="data-action-icon"><Upload size={17} /></span>
            <div><strong>导入完整备份</strong><p>先检查资料、AI 方案、题库和凭据风险，通过后恢复。旧备份如果没有题库，会保留现有题目；恢复时会取消未完成的出题请求。</p></div>
            <button className="secondary-button" disabled={busy !== ''} onClick={() => void run('import')}>{busy === 'import' ? <LoaderCircle className="spin" size={14} /> : <Upload size={14} />}选择备份文件</button>
          </article>
          <article>
            <span className="data-action-icon"><RotateCcw size={17} /></span>
            <div><strong>恢复最近主状态</strong><p>用于误操作或文件异常；恢复资料、会话、设置与用户画像，当前 AI Prompt 方案和共享题库保持不变。</p></div>
            <button className="secondary-button" disabled={busy !== '' || !recovery?.canRestore} onClick={() => void run('restore')}>{busy === 'restore' ? <LoaderCircle className="spin" size={14} /> : <RotateCcw size={14} />}恢复最近一份</button>
          </article>
        </div>
        <div className="security-note"><ShieldCheck size={16} />明确不进入备份：API Key 明文、safeStorage 密文、认证 Header、离线 FunASR/OCR 环境、模型文件和资料原始文件。导入不会改动这些内容。</div>
      </section>}

      {section === 'delete' && <section className="settings-section panel data-delete-card">
        <div className="section-title"><Trash2 size={19} /><div><h2>删除本地业务数据</h2><p>删除前必须再次确认，且只处理 SparkCue 自己保存的业务状态。</p></div></div>
        <div className="data-delete-scope">
          <div><strong>会删除</strong><span>资料文本与版本、导入记录、面试与复盘、用户画像、AI Prompt 方案、共享题库（含收藏、来源与出题缓存）、滚动备份和损坏恢复副本。</span></div>
          <div><strong>不会删除</strong><span>应用程序、API Key、离线 FunASR/OCR 环境与模型、电脑中的简历/JD 原文件。</span></div>
        </div>
        {!confirmDelete ? <button className="danger-outline-button" disabled={busy !== ''} onClick={() => setConfirmDelete(true)}><Trash2 size={14} />查看并确认删除</button> : <div className="data-delete-confirm" role="alertdialog" aria-label="确认删除全部本地业务数据">
          <AlertTriangle size={18} />
          <div><strong>这是不可撤销的业务数据清空</strong><span>如果仍需保留记录，请先导出完整备份。</span></div>
          <button className="secondary-button" disabled={busy !== ''} onClick={() => setConfirmDelete(false)}>取消</button>
          <button className="stop-button" disabled={busy !== ''} onClick={() => void run('delete')}>{busy === 'delete' ? <LoaderCircle className="spin" size={14} /> : <Trash2 size={14} />}确认删除</button>
        </div>}
      </section>}

      {message && <div className={`data-operation-message ${message.ok ? 'success' : 'error'}`} role="status">{message.ok ? <Check size={15} /> : <AlertTriangle size={15} />}<span>{message.text}</span></div>}
    </div>
  )
}
