import { useEffect, useLayoutEffect, useState } from 'react'
import { ANSWER_DETAIL_OPTIONS } from '../../../shared/answerDetail'
import type { TransparentPanelCommand, TransparentPanelState } from '../../../shared/transparentPanel'
import type { GroundingLevel } from '../../../shared/types'
import { TransparentInterviewPanel } from './TransparentInterviewPanel'
import { DEFAULT_READING, READING_ACTIONS, readingKey, type ReadingAction, type ReadingStatus } from '../../../shared/reading'
export function TransparentPanelApp(): JSX.Element {
  const [state, setState] = useState<TransparentPanelState | null>(null)
  const [reading, setReading] = useState<ReadingStatus>({ settings: DEFAULT_READING, active: false, registered: [], error: '' })
  useEffect(() => { let alive = true; const off = window.interviewApi.reading.onStatus(setReading); void window.interviewApi.reading.status().then((value) => { if (alive) setReading(value) }); return () => { alive = false; off() } }, [])
  useLayoutEffect(() => { document.documentElement.classList.add('transparent-interview-surface'); return () => document.documentElement.classList.remove('transparent-interview-surface') }, [])
  useEffect(() => { let alive = true; const unsubscribe = window.interviewApi.transparent.onState((next) => setState(next)); void window.interviewApi.transparent.current().then((next) => { if (alive) setState(next) }); return () => { alive = false; unsubscribe() } }, [])
  const send = (command: TransparentPanelCommand) => { void window.interviewApi.transparent.command(command) }
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (!event.ctrlKey || !event.shiftKey || event.repeat || event.isComposing) return
      if (event.code === 'KeyM') { event.preventDefault(); send({ action: 'restore' }) }
      if (event.code === 'Space') { event.preventDefault(); send({ action: 'generation' }) }
    }
    window.addEventListener('keydown', listener); return () => window.removeEventListener('keydown', listener)
  }, [])
  useLayoutEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--panel-background', reading.settings.backgroundColor ?? DEFAULT_READING.backgroundColor!)
    root.style.setProperty('--panel-text', reading.settings.textColor ?? DEFAULT_READING.textColor!)
  }, [reading.settings.backgroundColor, reading.settings.textColor])
  useEffect(() => {
    const action = (value: ReadingAction) => {
      if (!state) return
      if (value === 'detail') {
        const index = ANSWER_DETAIL_OPTIONS.findIndex(item => item.value === state.answerLength)
        send({ action: 'detail', value: ANSWER_DETAIL_OPTIONS[(index + 1) % ANSWER_DETAIL_OPTIONS.length].value })
      } else if (value === 'inference') send({ action: 'inference', value: state.inferencePolicy === 'facts-only' ? 'facts-first-inference' : 'facts-only' })
      else if (['restore', 'transcription', 'generation', 'rewrite', 'answer-now', 'model', 'stop'].includes(value)) send({ action: value } as TransparentPanelCommand)
    }
    const off = window.interviewApi.reading.onAction(action)
    const key = (event: KeyboardEvent) => {
      if (reading.settings.scope !== 'panel' || event.repeat || event.isComposing || event.defaultPrevented || (event.target as HTMLElement)?.closest('input,textarea,select,[contenteditable="true"]')) return
      const match = READING_ACTIONS.find(item => reading.settings.shortcuts[item] && reading.settings.shortcuts[item] === readingKey(event))
      if (match && ['restore', 'transcription', 'generation', 'rewrite', 'answer-now', 'model', 'stop', 'detail', 'inference'].includes(match)) { event.preventDefault(); action(match) }
    }
    window.addEventListener('keydown', key)
    return () => { off(); window.removeEventListener('keydown', key) }
  }, [state, reading.settings])
  if (!state) return <div className="transparent-interview"><button className="text-button" onClick={() => send({ action: 'restore' })}>返回完整面板</button><p>同步面试状态中…</p></div>
  return <TransparentInterviewPanel {...state} error={[state.error, reading.error].filter(Boolean).join(' · ')} readingSettings={reading.settings} controls={<>
    <label>资料松紧度<select aria-label="极简面板回答档位" value={state.groundingLevel} onChange={(event) => send({ action: 'level', value: Number(event.target.value) as GroundingLevel })}>{Array.from({ length: 10 }, (_, index) => index + 1).map((level) => <option key={level} value={level}>{level}/10</option>)}</select></label>
  </>} />
}
