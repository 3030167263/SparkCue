import { useEffect, useLayoutEffect, useState } from 'react'
import { ANSWER_DETAIL_OPTIONS } from '../../../shared/answerDetail'
import type { TransparentPanelCommand, TransparentPanelState } from '../../../shared/transparentPanel'
import type { AnswerLength, GroundingLevel } from '../../../shared/types'
import { TransparentInterviewPanel } from './TransparentInterviewPanel'
import { DEFAULT_READING, type ReadingStatus } from '../../../shared/reading'
export function TransparentPanelApp(): JSX.Element {
  const [state, setState] = useState<TransparentPanelState | null>(null)
  const [reading, setReading] = useState<ReadingStatus>({ settings: DEFAULT_READING, active: false, registered: [], error: '' })
  useEffect(() => { let alive = true; const off = window.interviewApi.reading.onStatus(setReading); void window.interviewApi.reading.status().then((value) => { if (alive) setReading(value) }); return () => { alive = false; off() } }, [])
  const [dark, setDark] = useState(() => localStorage.getItem('sparkcue-overlay-dark') === '1')
  useLayoutEffect(() => { document.documentElement.classList.add('transparent-interview-surface'); return () => document.documentElement.classList.remove('transparent-interview-surface') }, [])
  useEffect(() => { let alive = true; const unsubscribe = window.interviewApi.transparent.onState((next) => setState(next)); void window.interviewApi.transparent.current().then((next) => { if (alive) setState(next) }); return () => { alive = false; unsubscribe() } }, [])
  const send = (command: TransparentPanelCommand) => { void window.interviewApi.transparent.command(command) }
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (!event.ctrlKey || !event.shiftKey) return
      if (event.code === 'KeyM') { event.preventDefault(); send({ action: 'restore' }) }
      if (event.code === 'Space') { event.preventDefault(); send({ action: 'generation' }) }
    }
    window.addEventListener('keydown', listener); return () => window.removeEventListener('keydown', listener)
  }, [])
  useLayoutEffect(() => { document.documentElement.classList.toggle('transparent-on-dark', dark); localStorage.setItem('sparkcue-overlay-dark', dark ? '1' : '0') }, [dark])
  if (!state) return <div className="transparent-interview"><button className="text-button" onClick={() => send({ action: 'restore' })}>返回完整面板</button><p>同步面试状态中…</p></div>
  return <TransparentInterviewPanel {...state} error={[state.error, reading.error].filter(Boolean).join(' · ')} readingSettings={reading.settings} controls={<>
    <button onClick={() => send({ action: 'restore' })}>完整面板</button>
    <button onClick={() => setDark(!dark)}>{dark ? '切为浅底配色' : '切为深底配色'}</button>
    <label>详尽度<select aria-label="透明面板回答详尽度" value={state.answerLength} onChange={(event) => send({ action: 'detail', value: event.target.value as AnswerLength })}>{ANSWER_DETAIL_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
    <label>档位<select aria-label="透明面板回答档位" value={state.groundingLevel} onChange={(event) => send({ action: 'level', value: Number(event.target.value) as GroundingLevel })}>{Array.from({ length: 10 }, (_, index) => index + 1).map((level) => <option key={level} value={level}>{level}/10</option>)}</select></label>
    {state.inferencePolicy && <label>事实与推演<select aria-label="透明面板方法推演" disabled={state.inferenceSaving} value={state.inferencePolicy} onChange={(event) => send({ action: 'inference', value: event.target.value as 'facts-only' | 'facts-first-inference' })}><option value="facts-first-inference">事实优先 + 方法推演</option><option value="facts-only">仅已确认事实</option>{state.inferencePolicy === 'anchored-actions-qualitative' && <option value="anchored-actions-qualitative" disabled>旧版候选稿权限</option>}</select></label>}
    {state.inferenceFeedback && <small role="status">{state.inferenceFeedback}</small>}
    <button onClick={() => send({ action: 'model' })}>回答模型</button><button onClick={() => send({ action: 'answer-now' })}>立即回答</button><button disabled={!state.question} onClick={() => send({ action: 'rewrite' })}>按新设置重写</button>
    <button onClick={() => send({ action: 'transcription' })}>{state.transcriptionPaused ? '恢复转写' : '暂停转写'}</button><button onClick={() => send({ action: 'generation' })}>{state.generationPaused ? '恢复生成' : '暂停生成'}</button><button onClick={() => send({ action: 'stop' })}>结束面试</button>
  </>} />
}
