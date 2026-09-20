import { AlertTriangle, Archive, Check, DatabaseBackup, Download, FileWarning, LoaderCircle, RotateCcw, ShieldCheck, Trash2, Upload } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { DataOperationResult, DataRecoveryState } from '../../../shared/types'

type DataAction = 'export' | 'import' | 'restore' | 'corrupt' | 'delete'

export function DataPrivacySettings(): JSX.Element {
  const [recovery, setRecovery] = useState<DataRecoveryState | null>(null)
  const [busy, setBusy] = useState<DataAction | ''>('')
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [section, setSection] = useState<'health' | 'backup' | 'delete'>('health')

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
        <button role="tab" aria-selected={section === 'health'} className={section === 'health' ? 'active' : ''} onClick={() => setSection('health')}>数据健康</button>
        <button role="tab" aria-selected={section === 'backup'} className={section === 'backup' ? 'active' : ''} onClick={() => setSection('backup')}>备份与恢复</button>
        <button role="tab" aria-selected={section === 'delete'} className={section === 'delete' ? 'active' : ''} onClick={() => setSection('delete')}>清除数据</button>
      </div>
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
        <div className="section-title"><DatabaseBackup size={19} /><div><h2>完整备份与恢复</h2><p>备份包含当前全部业务状态和 AI Prompt 方案，但不包含任何 API Key 或 Windows 密文。</p></div></div>
        <div className="data-action-grid">
          <article>
            <span className="data-action-icon"><Download size={17} /></span>
            <div><strong>导出完整备份</strong><p>保存资料文本与版本、面试记录、画像及 AI 方案；后续新增的项目、卡片、矩阵、任务和模拟记录也会随主状态一起导出。</p></div>
            <button className="secondary-button" disabled={busy !== ''} onClick={() => void run('export')}>{busy === 'export' ? <LoaderCircle className="spin" size={14} /> : <Archive size={14} />}选择保存位置</button>
          </article>
          <article>
            <span className="data-action-icon"><Upload size={17} /></span>
            <div><strong>导入完整备份</strong><p>先检查文件格式、状态 Schema、Prompt 工作区和密钥泄露风险；全部通过后才替换当前业务数据。</p></div>
            <button className="secondary-button" disabled={busy !== ''} onClick={() => void run('import')}>{busy === 'import' ? <LoaderCircle className="spin" size={14} /> : <Upload size={14} />}选择备份文件</button>
          </article>
          <article>
            <span className="data-action-icon"><RotateCcw size={17} /></span>
            <div><strong>恢复最近主状态</strong><p>用于误操作或文件异常；恢复资料、会话、设置与用户画像，当前 AI Prompt 方案保持不变。</p></div>
            <button className="secondary-button" disabled={busy !== '' || !recovery?.canRestore} onClick={() => void run('restore')}>{busy === 'restore' ? <LoaderCircle className="spin" size={14} /> : <RotateCcw size={14} />}恢复最近一份</button>
          </article>
        </div>
        <div className="security-note"><ShieldCheck size={16} />明确不进入备份：API Key 明文、safeStorage 密文、认证 Header、离线 FunASR/OCR 环境、模型文件和资料原始文件。导入不会改动这些内容。</div>
      </section>}

      {section === 'delete' && <section className="settings-section panel data-delete-card">
        <div className="section-title"><Trash2 size={19} /><div><h2>删除本地业务数据</h2><p>删除前必须再次确认，且只处理 SparkCue 自己保存的业务状态。</p></div></div>
        <div className="data-delete-scope">
          <div><strong>会删除</strong><span>资料文本与版本、导入记录、面试与复盘、用户画像、AI Prompt 方案、滚动备份和损坏恢复副本。</span></div>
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
