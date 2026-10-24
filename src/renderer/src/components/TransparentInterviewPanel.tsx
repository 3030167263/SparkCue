import { useEffect, useLayoutEffect, useRef } from 'react'
import type { AnswerRecord, TranscriptSegment } from '../../../shared/types'
import { DEFAULT_READING, emptyReadingSession, type ReadingSession, type ReadingSettings } from '../../../shared/reading'
import { AnswerReader } from './AnswerReader'

function Feed({ title, tone, children, signature }: { title: string; tone: string; children: React.ReactNode; signature: string }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { const node = ref.current; if (node) node.scrollTop = node.scrollHeight }, [signature])
  useEffect(() => {
    const node = ref.current, body = content.current
    if (!node || !body) return
    // Answer controls can change the shared grid's height after a transcript
    // update. Keep the two transcript feeds at their own latest content.
    const observer = new ResizeObserver(() => { node.scrollTop = node.scrollHeight })
    observer.observe(node); observer.observe(body)
    return () => observer.disconnect()
  }, [])
  return <section className={`transparent-column ${tone}`}><h2>{title}</h2><div ref={ref} className="transparent-feed" tabIndex={0} aria-label={`${title}独立滚动区`}><div ref={content}>{children}</div></div></section>
}
export function TransparentInterviewPanel({ transcripts, status, error, controls, readingSession, readingSettings, actionFeedback }: {
  transcripts: TranscriptSegment[]; records: AnswerRecord[]; question: string; answer: string; outline: string; status: string; error: string; controls: React.ReactNode
  readingSession?: ReadingSession; readingSettings?: ReadingSettings
  actionFeedback?: string
}): JSX.Element {
  const left = transcripts.filter((item) => item.speaker === 'interviewer')
  const right = transcripts.filter((item) => item.speaker === 'candidate')
  const mixed = transcripts.filter((item) => item.speaker === 'mixed')
  return <div className="transparent-interview" data-testid="transparent-interview">
    <header className="transparent-controls" aria-label="透明面试控制">{controls}</header>
    <p className="transparent-status" role="status">{status}{actionFeedback ? ` · ${actionFeedback}` : ''}{error ? ` · ${error}` : ''}</p>
    <div className="transparent-columns">
      <Feed title="面试官提问" tone="interviewer" signature={JSON.stringify(left.map((item) => [item.id, item.text]))}>{left.length ? left.map((item) => <article key={item.id} data-kind={item.kind}><small>{item.kind === 'partial' ? '正在说…' : '面试官'}</small><p>{item.text}</p></article>) : <p>等待面试官发言…</p>}{mixed.length > 0 && <details><summary>有 {mixed.length} 条待确认身份的发言</summary>{mixed.map((item) => <p key={item.id}>{item.text}</p>)}<small>不会猜测成面试官或本人，请回完整面板确认归属。</small></details>}</Feed>
      <AnswerReader session={readingSession ?? emptyReadingSession()} settings={readingSettings ?? DEFAULT_READING} />
      <Feed title="我的实际转写" tone="candidate" signature={JSON.stringify(right.map((item) => [item.id, item.text]))}>{right.length ? right.map((item) => <article key={item.id} data-kind={item.kind}><small>{item.kind === 'partial' ? '正在说…' : '本人实际发言'}</small><p>{item.text}</p></article>) : <p>等待你的实际发言…</p>}</Feed>
    </div>
  </div>
}
