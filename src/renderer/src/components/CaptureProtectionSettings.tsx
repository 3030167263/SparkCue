import { useEffect, useState } from 'react'
import { RefreshCw, ShieldCheck } from 'lucide-react'
import type { CaptureProtectionStatus } from '../../../shared/captureProtection'
import { useAppStore } from '../store/appStore'

export function CaptureProtectionSettings(): JSX.Element {
  const enabled = useAppStore((state) => state.settings.captureProtection)
  const [status, setStatus] = useState<CaptureProtectionStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    const receive = (value: CaptureProtectionStatus) => { if (live) setStatus(value) }
    const unsubscribe = window.interviewApi.captureProtection.onStatus(receive)
    void window.interviewApi.captureProtection.status().then(receive).catch(() => { if (live) setError('无法读取 Windows 状态；请重新检查。') })
    return () => { live = false; unsubscribe() }
  }, [])

  const toggle = async (next: boolean) => {
    setBusy(true); setError('')
    const previous = useAppStore.getState().settings.captureProtection
    useAppStore.setState((state) => ({ settings: { ...state.settings, captureProtection: next } }))
    try {
      await useAppStore.getState().persist(true)
    } catch {
      useAppStore.setState((state) => ({ settings: { ...state.settings, captureProtection: previous } }))
      setError('本地保存失败，开关未生效；本地资料未删除。')
    }
    try { setStatus(await window.interviewApi.captureProtection.status()) }
    catch { setError('无法读取实际 Windows 状态；请重新检查。') }
    finally { setBusy(false) }
  }

  const retry = async () => {
    setBusy(true); setError('')
    try { setStatus(await window.interviewApi.captureProtection.retry()) }
    catch { setError('重新检查失败；软件仍可正常使用。') }
    finally { setBusy(false) }
  }

  return <div className="capture-protection-settings" data-testid="capture-protection-settings">
    <label className="toggle-row"><div><strong><ShieldCheck size={14} />窗口防捕捉</strong><span id="capture-protection-help">默认开启。本机仍正常显示和操作；兼容的截图、录屏及共享方式会排除此窗口。开关会保存在本机。</span></div><input aria-label="窗口防捕捉" aria-describedby="capture-protection-help" type="checkbox" checked={enabled} disabled={busy} onChange={(event) => void toggle(event.target.checked)} /></label>
    <div className="capture-protection-status" role="status"><p>{busy ? '正在处理并读取实际 Windows 状态…' : status?.message ?? '正在读取 Windows 状态…'}</p><button className="secondary-button" disabled={busy} onClick={() => void retry()}><RefreshCw size={14} />重新检查</button></div>
    {error && <p className="notice" role="alert">{error}</p>}
    <p className="capture-protection-boundary">读取校验通过不保证所有捕获方式都有效；腾讯会议仍需人工验证。拍照、部分录屏工具等可能不遵循该设置。</p>
    {status && <details><summary>查看 {status.windows.length} 个顶层窗口的校验详情</summary>{status.windows.map((window) => <p key={window.handle}>{window.kind === 'application' ? `应用窗口 ${window.windowId}` : '本进程独立窗口'} · 请求 0x{window.requestedAffinity.toString(16)} · 实际 {window.actualAffinity === undefined ? '未能读取' : `0x${window.actualAffinity.toString(16)}`} · {window.message}</p>)}</details>}
  </div>
}
