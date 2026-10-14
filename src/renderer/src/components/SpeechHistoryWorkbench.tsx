import { useEffect, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import type { SpeechHistoryItem, SpeechHistorySelection } from '../../../shared/speechHistory'
import type { SpeechStyleWorkspace } from '../../../shared/speechStyle'
import { useAppStore } from '../store/appStore'

export function SpeechHistoryWorkbench({ initialSessionId, onImported }: { initialSessionId?: string; onImported(workspace: SpeechStyleWorkspace): void }): JSX.Element {
  const sessions = useAppStore((state) => state.sessions).filter((session) => session.endedAt)
  const [sessionIds, setSessionIds] = useState<string[]>(initialSessionId ? [initialSessionId] : [])
  const [items, setItems] = useState<SpeechHistoryItem[]>([])
  const [selected, setSelected] = useState<Record<string, SpeechHistorySelection>>({})
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [page, setPage] = useState(0)
  useEffect(() => { if (initialSessionId) { setSessionIds([initialSessionId]); setItems([]); setSelected({}); setConfirmed(false); setPage(0) } }, [initialSessionId])
  const preview = async (): Promise<void> => {
    setBusy(true); setMessage(''); setSelected({}); setConfirmed(false); setPage(0)
    try { setItems(await window.interviewApi.speechStyle.previewHistory(sessionIds)) }
    catch (error) { setMessage(error instanceof Error ? error.message : '历史样本预览失败。'); setItems([]) }
    finally { setBusy(false) }
  }
  const importSelected = async (): Promise<void> => {
    setBusy(true); setMessage('')
    try {
      const next = await window.interviewApi.speechStyle.importHistory({ selections: Object.values(selected), confirmedOwnExpression: confirmed })
      onImported(next)
      setMessage(`已完成本地导入：${next.notice} 不改写原记录，不自动开启云端分析。`)
      setItems(await window.interviewApi.speechStyle.previewHistory(sessionIds)); setSelected({}); setConfirmed(false)
    } catch (error) { setMessage(error instanceof Error ? error.message : '导入失败，选择保留，请检查后重试。') }
    finally { setBusy(false) }
  }
  const visible = items.slice(page * 8, (page + 1) * 8)
  const pages = Math.max(1, Math.ceil(items.length / 8))
  return <div aria-label="历史表达学习">
    <section className="speech-support-card"><h3>从以前的面试学习我怎么说</h3><p>先选择记录并预览，再逐段确认。AI 原稿和他人表达不自动纳入，不从纯文字猜测音色或语速。</p>
      <div className="speech-history-session-list">{sessions.length ? sessions.map((session) => <label key={session.id}><input aria-label={`选择历史面试 ${session.id}`} type="checkbox" disabled={busy} checked={sessionIds.includes(session.id)} onChange={(event) => { setSessionIds((ids) => event.target.checked ? [...ids, session.id].slice(0, 100) : ids.filter((id) => id !== session.id)); setItems([]); setSelected({}); setConfirmed(false) }} /><span><strong>{session.title}</strong><small>{new Date(session.startedAt).toLocaleString()} · {session.transcripts.length}条转写{session.asrMode === 'demo' ? ' · 演示（不学习）' : ''}</small></span></label>) : <p>还没有已结束的面试记录。</p>}</div>
      <button className="secondary-button" disabled={busy || !sessionIds.length} onClick={() => void preview()}>{busy && <LoaderCircle size={14} className="spin" />}预览历史表达样本</button>
    </section>
    {message && <div className="notice" role="status">{message}</div>}
    {items.length > 0 && <><p>共 {items.length} 段；可直接选择 {items.filter((i) => i.decision === 'eligible').length} 段，需要确认身份 {items.filter((i) => i.decision === 'confirm-self').length} 段，排除 {items.filter((i) => i.decision === 'excluded').length} 段。</p>
      <div className="speech-history-items">{visible.map((item) => {
        const key = `${item.sessionId}:${item.transcriptId}`
        return <article className="speech-support-card" key={key}><header><strong>{item.sessionTitle} · 原标记：{item.originalSpeaker === 'candidate' ? '本人' : item.originalSpeaker === 'interviewer' ? '面试官' : '待确认'}</strong><span>{item.decision === 'eligible' ? '可纳入' : item.decision === 'confirm-self' ? '需确认身份' : '已排除'}</span></header><p>{item.text}</p><small>{item.reason}</small>
          {item.decision !== 'excluded' && <label className="speech-own-confirm"><input aria-label={`纳入历史发言 ${item.transcriptId}`} type="checkbox" disabled={busy} checked={Boolean(selected[key])} onChange={(event) => setSelected((current) => { const next = { ...current }; if (event.target.checked) next[key] = { sessionId: item.sessionId, transcriptId: item.transcriptId, contentHash: item.contentHash, confirmSelf: item.decision === 'confirm-self' }; else delete next[key]; return next })} />{item.decision === 'confirm-self' ? '确认这段是本人自然表达，仅在学习选择中纠正身份，不改写原记录。' : '纳入这段本人自然表达'}</label>}
        </article>
      })}</div>
      {pages > 1 && <div className="prompt-basic-actions"><button className="secondary-button" disabled={busy || page === 0} onClick={() => setPage((p) => p - 1)}>上一页</button><span>{page + 1}/{pages}</span><button className="secondary-button" disabled={busy || page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>下一页</button></div>}
      <label className="speech-own-confirm"><input aria-label="确认历史样本是本人原创表达" type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />所选内容由我自然表达或实质改写，不是直接照念 AI 稿。</label>
      <button className="primary-button" disabled={busy || !confirmed || !Object.keys(selected).length} onClick={() => void importSelected()}>{busy && <LoaderCircle size={14} className="spin" />}导入 {Object.keys(selected).length} 条并本地学习</button>
    </>}
    {!items.length && !busy && <p>预览不会学习、不会修改记录，也不会调用云端模型。</p>}
  </div>
}
