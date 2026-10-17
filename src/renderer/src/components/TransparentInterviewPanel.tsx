import { useLayoutEffect, useRef } from 'react'
import type { AnswerRecord, TranscriptSegment } from '../../../shared/types'

function Feed({ title, tone, children, signature }: { title: string; tone: string; children: React.ReactNode; signature: string }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { const node = ref.current; if (node) node.scrollTop = node.scrollHeight }, [signature])
  return <section className={`transparent-column ${tone}`}><h2>{title}</h2><div ref={ref} className="transparent-feed" tabIndex={0} aria-label={`${title}独立滚动区`}>{children}</div></section>
}
export function TransparentInterviewPanel({ transcripts, records, question, answer, outline, status, error, controls }: {
  transcripts: TranscriptSegment[]; records: AnswerRecord[]; question: string; answer: string; outline: string; status: string; error: string; controls: React.ReactNode
}): JSX.Element {
  const left = transcripts.filter((item) => item.speaker === 'interviewer')
  const right = transcripts.filter((item) => item.speaker === 'candidate')
  const mixed = transcripts.filter((item) => item.speaker === 'mixed')
  const past = records.filter((item) => item.question !== question && item.answer)
  return <div className="transparent-interview" data-testid="transparent-interview">
    <header className="transparent-controls" aria-label="透明面试控制">{controls}</header>
    <p className="transparent-status" role="status">{status}{error ? ` · ${error}` : ''}</p>
    <div className="transparent-columns">
      <Feed title="面试官提问" tone="interviewer" signature={JSON.stringify(left.map((item) => [item.id, item.text]))}>{left.length ? left.map((item) => <article key={item.id} data-kind={item.kind}><small>{item.kind === 'partial' ? '正在说…' : '面试官'}</small><p>{item.text}</p></article>) : <p>等待面试官发言…</p>}{mixed.length > 0 && <details><summary>有 {mixed.length} 条待确认身份的发言</summary>{mixed.map((item) => <p key={item.id}>{item.text}</p>)}<small>不会猜测成面试官或本人，请回完整面板确认归属。</small></details>}</Feed>
      <Feed title="AI 回答建议" tone="ai" signature={JSON.stringify([past.map((item) => item.id), question, answer, outline])}>
        {past.map((item) => <article key={item.id}><small>对应：{item.question}</small><p>{item.answer}</p></article>)}
        {question && <article className="transparent-current"><small title={question}>本轮建议 · 对应左侧最新话题</small><p>{answer || outline || '正在准备建议…'}</p></article>}
        {!question && !past.length && <p>捕获话题后，在这里流式显示建议。</p>}<small>AI 候选稿，请核实后自行表达；不等于你的实际回答。</small>
      </Feed>
      <Feed title="我的实际转写" tone="candidate" signature={JSON.stringify(right.map((item) => [item.id, item.text]))}>{right.length ? right.map((item) => <article key={item.id} data-kind={item.kind}><small>{item.kind === 'partial' ? '正在说…' : '本人实际发言'}</small><p>{item.text}</p></article>) : <p>等待你的实际发言…</p>}</Feed>
    </div>
  </div>
}
