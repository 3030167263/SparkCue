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
        if (alive.current && revision === sequence.current) { setStatus(saved); setMessage('已保存，面板配色与快捷键已生效'); }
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
    <div className="section-title"><div><h2>极简面板与快捷键</h2><p>面板只显示面试官提问、AI 答案、本人转写和松紧度。其他操作在这里绑定快捷键。Ctrl + Shift + M 始终可以返回完整面板。</p></div></div>
    <div className="panel-color-settings">
      <label className="field"><span>背景颜色</span><input type="color" aria-label="极简面板背景颜色" value={value.backgroundColor ?? DEFAULT_READING.backgroundColor} onChange={event => save({ ...value, backgroundColor: event.target.value })} /><small>使用不透明背景，避免桌面内容干扰阅读。</small></label>
      <label className="field"><span>字体颜色</span><input type="color" aria-label="极简面板字体颜色" value={value.textColor ?? DEFAULT_READING.textColor} onChange={event => save({ ...value, textColor: event.target.value })} /><small>同时应用于三栏文字和松紧度控件。</small></label>
      <div className="panel-color-preview" style={{ background: value.backgroundColor ?? DEFAULT_READING.backgroundColor, color: value.textColor ?? DEFAULT_READING.textColor }}>面试官提问　｜　AI 答案　｜　我的实际转写</div>
      <button className="secondary-button" onClick={() => save({ ...value, backgroundColor: DEFAULT_READING.backgroundColor, textColor: DEFAULT_READING.textColor })}>恢复默认配色</button>
    </div>
    <label className="field"><span>快捷键生效范围</span><select aria-label="阅读快捷键生效范围" value={value.scope} onChange={(event) => save({ ...value, scope: event.target.value as Settings['scope'] })}><option value="global">全局：会议软件获得焦点时也有效</option><option value="panel">仅面板内：先点击极简面板再使用</option></select><small>只在面试进行且极简面板可见时启用。新快捷键默认不绑定。</small></label>
    <div className="reading-key-list">{READING_ACTIONS.map((action) => <div className="reading-key-row" key={action}><label>{READING_LABELS[action]}<small>{action === 'question' ? '切换到最新待查看问题；旧题位置保留' : action === 'follow' ? '开关自动跟随；向上回看会退出跟随' : action === 'latest' ? '直接看当前答案末尾' : action === 'previous' ? '向上回看，保留上下文' : action === 'next' ? '向下移动一段，保留上文末尾' : action === 'detail' ? '依次切换详尽度；下一次回答采用新设置' : action === 'inference' ? '切换仅已确认事实与事实优先加方法推演；下一次回答生效' : action === 'stop' ? '结束本场面试并保存本地记录，请选择不易误触的组合键' : action === 'model' ? '返回完整面板并打开模型选择' : action === 'rewrite' ? '按当前设置重新生成当前题的答案' : '只在实时面试的极简面板可见时使用'}</small></label><button className="secondary-button" aria-label={`设置${READING_LABELS[action]}快捷键`} onClick={() => setRecording(action)}>{recording === action ? '请按组合键… Esc 取消' : value.shortcuts[action]?.replace('Control', 'Ctrl') || '点击录制按键'}</button><button className="text-button" disabled={!value.shortcuts[action]} aria-label={`清除${READING_LABELS[action]}快捷键`} onClick={() => save({ ...value, shortcuts: { ...value.shortcuts, [action]: '' } })}>清除</button></div>)}</div>
    <label className="range-setting"><div><strong>每次移动距离 · {value.distance}% 屏</strong><span>默认半屏；至少保留两行上文，方便接着读。</span></div><input aria-label="续读移动距离" type="range" min="25" max="75" step="5" value={value.distance} onChange={(event) => save({ ...value, distance: Number(event.target.value) })} /></label>
    <label className="range-setting"><div><strong>平滑移动时长 · {value.duration} 毫秒</strong><span>数值越大，移动越缓。系统开启减少动态效果时直接移动。</span></div><input aria-label="续读平滑时长" type="range" min="150" max="600" step="50" value={value.duration} onChange={(event) => save({ ...value, duration: Number(event.target.value) })} /></label>
    <p role="status">{message}{status?.active ? ' · 面试快捷键已启用' : ' · 面试时自动启用'}</p>{(error || status?.error) && <p role="alert" className="inline-error">{error || status?.error}</p>}
    <div className="reading-preview"><div className="reading-preview-actions"><strong>试读效果</strong><button className="secondary-button" onClick={() => sample('previous')}>回看上文</button><button className="secondary-button" onClick={() => sample('next')}>接着读</button></div><div ref={preview} className="reading-preview-text" aria-label="续读试读区" tabIndex={0} onWheel={() => { cancel.current?.(); moving.current = false }} onPointerDown={() => { cancel.current?.(); moving.current = false }}><p>{Array.from({ length: 8 }, (_, index) => `${index + 1}. 我会先明确用户目标，再把关键流程拆成可验证的验收点。\n接着和研发确认边界情况，统一通过标准。\n\n`).join('')}</p></div></div>
  </section>
}
