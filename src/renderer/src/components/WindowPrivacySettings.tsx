import { useEffect, useState } from 'react'
import { LogOut, RefreshCw, Shield } from 'lucide-react'
import type { WindowPrivacyStatus } from '../../../shared/windowPrivacy'
import { DesktopIdentitySettings } from './DesktopIdentitySettings'

export function WindowPrivacySettings(): JSX.Element {
  const [status, setStatus] = useState<WindowPrivacyStatus>()
  const [shortcut, setShortcut] = useState('Control+Alt+Shift+Q')
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    const apply = (value: WindowPrivacyStatus): void => { if (active) { setStatus(value); setShortcut(value.settings.shortcut) } }
    const off = window.interviewApi.windowPrivacy.onStatus((value) => { if (active) setStatus(value) })
    void window.interviewApi.windowPrivacy.status().then(apply).catch((error) => { if (active) setError(String(error)) })
    return () => { active = false; off() }
  }, [])
  const configure = async (patch: Parameters<typeof window.interviewApi.windowPrivacy.configure>[0]): Promise<void> => {
    setBusy(true); setError('')
    try { const value = await window.interviewApi.windowPrivacy.configure(patch); setStatus(value); setShortcut(value.settings.shortcut) }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  return <><section className="settings-section panel window-privacy-settings" aria-label="窗口隐私与后台运行">
    <div className="section-title"><Shield size={19} /><div><h2>窗口隐私与后台运行</h2><p>隐藏的是窗口入口，不隐藏真实进程。任务管理器仍可找到并结束 SparkCue。</p></div></div>
    {status && <>
      <label className="toggle-row"><div><strong>不显示任务栏图标</strong><span>快捷键正常注册后生效；注册失败时恢复任务栏入口，避免无法唤起。</span></div><input type="checkbox" aria-label="不显示任务栏图标" disabled={busy} checked={status.settings.hideTaskbar} onChange={(event) => void configure({ hideTaskbar: event.target.checked })} /></label>
      <label className="toggle-row"><div><strong>不显示在 Alt+Tab 中</strong><span>使用本程序工具窗口样式，仍可拖动、缩放和交互；不干预其他程序窗口。</span></div><input type="checkbox" aria-label="不显示在 Alt+Tab 中" disabled={busy} checked={status.settings.hideAltTab} onChange={(event) => void configure({ hideAltTab: event.target.checked })} /></label>
      <label className="toggle-row"><div><strong>关闭窗口时进入后台</strong><span>点击 X 只隐藏，收音、实时回答和准备任务继续。真正退出请使用下方“保存并退出”。不创建系统托盘图标。</span></div><input type="checkbox" aria-label="关闭窗口时进入后台" disabled={busy} checked={status.settings.closeToBackground} onChange={(event) => void configure({ closeToBackground: event.target.checked })} /></label>
    </>}
    <label className="field"><span>全局唤起／隐藏快捷键</span><div className="input-action"><input aria-label="全局唤起快捷键" value={shortcut} onChange={(event) => setShortcut(event.target.value)} placeholder="Control+Alt+Shift+Q" /><button className="secondary-button" disabled={busy} onClick={() => void configure({ shortcut })}>保存快捷键</button></div><small>失去焦点仍有效。再次运行 EXE 也会唤起已有实例。配置保存在原用户数据目录的 window-privacy.json，可修改后重启。</small></label>
    <p role="status">{busy ? '正在保存与应用…' : status?.message ?? '正在读取后台设置…'}</p>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <div className="window-privacy-actions"><button className="secondary-button" disabled={busy} onClick={() => void window.interviewApi.windowPrivacy.retryShortcut().then(setStatus).catch((error) => setError(String(error)))}><RefreshCw size={15} />重新注册快捷键</button><button className="secondary-button" onClick={() => void window.interviewApi.window.quit()}><LogOut size={15} />保存并退出 SparkCue</button></div>
    <small>默认文件名windows.software.exe，使用Windows通用应用图标。可在下方“桌面名称与图标”生成自定义应用副本。</small>
    {status?.windows.some((item) => !item.styleVerified) && <p className="notice">部分窗口样式未通过原生读取校验：{status.windows.filter((item) => !item.styleVerified).map((item) => item.error).join('；')}</p>}
  </section><DesktopIdentitySettings /></>
}
