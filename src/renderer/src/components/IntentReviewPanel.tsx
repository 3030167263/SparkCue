import { useState } from 'react'
import type { InterviewSession } from '../../../shared/types'
import { intentReviewHash, INTENT_REVIEW_RULES, type IntentReview } from '../../../shared/intentReview'
import { useAppStore } from '../store/appStore'
import { AiTaskPanel } from './AiTaskPanel'

export function IntentReviewPanel({ session }: { session: InterviewSession }): JSX.Element {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const [edits, setEdits] = useState<Record<string, string>>({})
  const review = session.intentReview
  const stale = Boolean(review && review.sourceHash !== intentReviewHash(session))
  const save = async (value: IntentReview, success: string) => {
    setBusy(true)
    try { await useAppStore.getState().saveIntentReview(session.id, value); setMessage(success) }
    catch (error) { setMessage(`未保存：${String(error)}`) }
    finally { setBusy(false) }
  }
  const generate = async () => {
    setBusy(true); setMessage('准备实际对话，等待 AI 挑选；可以离开页面，原回答不会改变。')
    const reviewBefore = JSON.stringify(useAppStore.getState().sessions.find((item) => item.id === session.id)?.intentReview)
    try {
      await useAppStore.getState().persist(true)
      const result = await window.interviewApi.intentReview.generate(session.id)
      const prior = useAppStore.getState().sessions.find((item) => item.id === session.id)?.intentReview
      if (JSON.stringify(prior) !== reviewBefore) throw new Error('生成期间本场纠正或提醒设置已改变，未用迟到结果覆盖。')
      const confirmed = prior?.sourceHash === result.sourceHash ? prior.items.filter((item) => item.decision === 'confirmed') : []
      result.items = [...confirmed, ...result.items.filter((item) => !confirmed.some((old) => old.segmentId === item.segmentId))].slice(0, 3)
      await useAppStore.getState().saveIntentReview(session.id, result)
      setMessage(result.localOnly ? '这是本地演示，没有分析真实意图；请选真实模型后重试。' : result.items.length ? `已保存 ${result.items.length} 处待核对内容；不会自动采用。` : 'AI 未挑出明显疑点；不等于已证明所有意图理解正确。')
    } catch (error) { setMessage(`核对未完成：${String(error)}；原记录保留，可重试。`) }
    finally { setBusy(false) }
  }
  const dismiss = () => void save(review && !stale ? { ...review, dismissed: true } : { version: 1, createdAt: Date.now(), sourceHash: intentReviewHash(session), dismissed: true, localOnly: true, items: [] }, '已关闭本场提醒；以后仍可回来核对，不影响面试。')
  return <section className="intent-review-panel" aria-label="面试意图核对">
    <header><h2>让 AI 帮我挑选值得纠正的理解</h2><p>最多 3 处，不必逐题检查。模型只提出疑点，由你决定是否采用；跳过不会阻止下次面试。</p></header>
    <p>纠正仅用于同一份 JD 原文的后续回答，不自动推广到其他公司。本人实际回答与 AI 建议始终分开，不会因为纠正而改写历史。</p>
    <AiTaskPanel purpose="intent-review" scopeId={session.id} />
    <div className="button-row"><button className="primary-button" disabled={busy || !session.endedAt} onClick={() => void generate()}>{busy ? '正在核对…' : 'AI 挑选意图疑点'}</button>{busy && <button className="secondary-button" onClick={() => void window.interviewApi.intentReview.cancel(session.id).catch((error) => setMessage(String(error)))}>取消核对</button>}<button className="text-button" disabled={busy} onClick={dismiss}>本场不再提醒</button></div>
    {message && <p role="status">{message}</p>}
    {stale && <p className="notice">原始转写已更正，旧纠正已停止用于回答；请重新核对。</p>}
    {review?.dismissed && <p>本场提醒已关闭；下面仍可查看、确认或撤回。</p>}
    {review?.localOnly && <p className="notice">本地演示结果不会用于正式回答的意图纠正。</p>}
    {review?.items.map((item, index) => <article className="intent-review-item" key={item.segmentId}>
      <h3>核对 {index + 1} · {item.decision === 'confirmed' ? '已确认，可撤回' : item.decision === 'dismissed' ? '已忽略' : '待你确认'}</h3>
      <blockquote>{item.quote}</blockquote><p>为什么挑这句：{item.reason}</p>
      <label className="field"><span>你认为面试官真正想了解什么？</span><textarea aria-label={`意图纠正 ${index + 1}`} maxLength={600} rows={3} value={edits[item.segmentId] ?? item.correction ?? item.suggestedFocus} onChange={(event) => setEdits((current) => ({ ...current, [item.segmentId]: event.target.value }))} /><small>可直接采用 AI 建议，也可修改。这里只记住回应重点，不补写你的经历。</small></label>
      <div className="button-row"><button className="secondary-button" disabled={busy || stale || review.localOnly} onClick={() => void save({ ...review, items: review.items.map((row) => row.segmentId === item.segmentId ? { ...row, decision: 'confirmed', correction: edits[item.segmentId] ?? item.correction ?? item.suggestedFocus } : row) }, '已确认；仅相同岗位资料的下一次回答会参考。')}>确认这个重点</button><button className="text-button" disabled={busy || stale} onClick={() => void save({ ...review, items: review.items.map((row) => row.segmentId === item.segmentId ? { ...row, decision: 'dismissed' } : row) }, '已忽略或撤回；不会再用于新回答。')}>{item.decision === 'confirmed' ? '撤回采用' : '忽略这条'}</button></div>
    </article>)}
    <details><summary>本次核对规则与实际请求</summary><pre>{review?.trace ? JSON.stringify(review.trace, null, 2) : INTENT_REVIEW_RULES}</pre><p>确认后的纠正可在下一次回答的“查看 AI 请求”中核对是否发送。</p></details>
  </section>
}
