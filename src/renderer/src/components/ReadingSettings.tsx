import { useEffect, useRef, useState } from 'react'
import { DEFAULT_READING, READING_ACTIONS, READING_LABELS, normalizeReadingSettings, readingKey, type ReadingAction, type ReadingSettings as Settings, type ReadingStatus } from '../../../shared/reading'
import { animateReading } from '../services/readingScroll'

export function ReadingSettings(): JSX.Element {
  const [value, setValue] = useState<Settings>(DEFAULT_READING), [status, setStatus] = useState<ReadingStatus>()
  const [recording, setRecording] = useState<ReadingAction>(), [message, setMessage] = useState('正在读取阅读设置…'), [error, setError] = useState('')
  const draft = useRef(value), sequence = useRef(0), alive = useRef(true)
  const preview = useRef<HTMLDivElement>(null), cancel = useRef<(() => void)>(), moving = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const save = (next: Settings): void => {
    draft.current = next; setValue(next); setError(''); setMessage('正在保存…')
    clearTimeout(timer.current)
    const revision = ++sequence.current
    timer.current = setTimeout(() => {
      try { normalizeReadingSettings(next) } catch (cause) { if (alive.current) { setError(String(cause instanceof Error ? cause.message : cause)); setMessage('尚未应用，已保留输入'); } return }
      void window.interviewApi.reading.configure(next).then((saved) => {
        if (alive.current && revision === sequence.current) { setStatus(saved); setMessage('已保存，下次续读使用'); }
      }).catch((cause) => { if (alive.current && revision === sequence.current) { setError(String(cause instanceof Error ? cause.message : cause)); setMessage('保存失败，已保留输入和原有效设置'); } })
    }, 300)
  }
  useEffect(() => {
    alive.current = true
    const off = window.interviewApi.reading.onStatus(setStatus)
    void window.interviewApi.reading.status().then((saved) => { if (alive.current && sequence.current === 0) { setValue(saved.settings); draft.current = saved.settings; setStatus(saved); setMessage('设置已加载'); } })
    return () => { alive.current = false; off(); cancel.current?.(); void window.interviewApi.reading.suspend(false) }
  }, [])
  useEffect(() => {
    if (!recording) return
    void window.interviewApi.reading.suspend(true)
    const record = (event: KeyboardEvent): void => {
      event.preventDefault(); event.stopImmediatePropagation()
      if (event.key === 'Escape') { setRecording(undefined); return }
      if (event.repeat || event.isComposing) return
      const key = readingKey(event)
      if (!key) return
      save({ ...draft.current, shortcuts: { ...draft.current.shortcuts, [recording]: key } }); setRecording(undefined)
    }
    const blur = (): void => setRecording(undefined)
    window.addEventListener('keydown', record, true); window.addEventListener('blur', blur)
    return () => { window.removeEventListener('keydown', record, true); window.removeEventListener('blur', blur); void window.interviewApi.reading.suspend(false) }
  }, [recording])
  const sample = (direction: 'next' | 'previous'): void => {
    if (!preview.current || moving.current) return
    moving.current = true; cancel.current = animateReading(preview.current, direction, value.distance, value.duration, () => { moving.current = false })
  }
  return <section className="settings-section reading-settings" aria-label="提词与连续阅读">
    <div className="section-title"><div><h2>提词与连续阅读</h2><p>AI 继续生成，阅读位置由你控制。快捷键作用于极简面板中间的 AI 答案。</p></div></div>
    <label className="field"><span>快捷键生效范围</span><select aria-label="阅读快捷键生效范围" value={value.scope} onChange={(event) => save({ ...value, scope: event.target.value as Settings['scope'] })}><option value="global">全局：会议软件获得焦点时也有效</option><option value="panel">仅面板内：先点击极简面板再使用</option></select><small>只在面试进行且极简面板可见时启用。新快捷键默认不绑定。</small></label>
    <div className="reading-key-list">{READING_ACTIONS.map((action) => <div className="reading-key-row" key={action}><label>{READING_LABELS[action]}<small>{action === 'question' ? '切换到最新待查看问题；旧题位置保留' : action === 'follow' ? '开关自动跟随；向上回看会退出跟随' : action === 'latest' ? '直接看当前答案末尾' : action === 'previous' ? '向上回看，保留上下文' : '向下移动一段，保留上文末尾'}</small></label><button className="secondary-button" aria-label={`设置${READING_LABELS[action]}快捷键`} onClick={() => setRecording(action)}>{recording === action ? '请按组合键… Esc 取消' : value.shortcuts[action]?.replace('Control', 'Ctrl') || '点击录制按键'}</button><button className="text-button" disabled={!value.shortcuts[action]} aria-label={`清除${READING_LABELS[action]}快捷键`} onClick={() => save({ ...value, shortcuts: { ...value.shortcuts, [action]: '' } })}>清除</button></div>)}</div>
    <label className="range-setting"><div><strong>每次移动距离 · {value.distance}% 屏</strong><span>默认半屏；至少保留两行上文，方便接着读。</span></div><input aria-label="续读移动距离" type="range" min="25" max="75" step="5" value={value.distance} onChange={(event) => save({ ...value, distance: Number(event.target.value) })} /></label>
    <label className="range-setting"><div><strong>平滑移动时长 · {value.duration} 毫秒</strong><span>数值越大，移动越缓。系统开启减少动态效果时直接移动。</span></div><input aria-label="续读平滑时长" type="range" min="150" max="600" step="50" value={value.duration} onChange={(event) => save({ ...value, duration: Number(event.target.value) })} /></label>
    <p role="status">{message}{status?.active ? ' · 面试快捷键已启用' : ' · 面试时自动启用'}</p>{(error || status?.error) && <p role="alert" className="inline-error">{error || status?.error}</p>}
    <div className="reading-preview"><div className="reading-preview-actions"><strong>试读效果</strong><button className="secondary-button" onClick={() => sample('previous')}>回看上文</button><button className="secondary-button" onClick={() => sample('next')}>接着读</button></div><div ref={preview} className="reading-preview-text" aria-label="续读试读区" tabIndex={0} onWheel={() => { cancel.current?.(); moving.current = false }} onPointerDown={() => { cancel.current?.(); moving.current = false }}><p>{Array.from({ length: 8 }, (_, index) => `${index + 1}. 我会先明确用户目标，再把关键流程拆成可验证的验收点。\n接着和研发确认边界情况，统一通过标准。\n\n`).join('')}</p></div></div>
  </section>
}
