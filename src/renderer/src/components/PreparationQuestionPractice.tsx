import { useEffect, useRef, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import type { GenerateAnswerRequest } from '../../../shared/types'
import type { PreparationQuestion } from '../../../shared/preparationWorkbench'
import { PREPARATION_SCORE_DIMENSIONS, type PreparationPracticeAttempt, type PreparationPracticeDraft } from '../../../shared/preparationPractice'
import { PromptTraceViewer } from './PromptTraceDialog'

function Result({ attempt, streamed, onRetry, onCancel, historical = false }: {
  attempt: PreparationPracticeAttempt; streamed?: string; historical?: boolean
  onRetry(part: 'grade' | 'reference'): void; onCancel(): void
}): JSX.Element {
  const result = attempt.grade.result, support = attempt.reference.support
  const busy = attempt.grade.phase === 'pending' || attempt.reference.phase === 'pending'
  return <div className="preparation-practice-result" aria-live="polite">
    <p><strong>{attempt.answer ? '本次作答' : '直接查看参考回答'}</strong> · {new Date(attempt.createdAt).toLocaleString()}</p>
    {attempt.answer && <blockquote>{attempt.answer}</blockquote>}
    {attempt.grade.phase === 'pending' && <p role="status"><LoaderCircle size={15} className="spin" /> 正在评分 · {attempt.gradeModel.modelId}</p>}
    {result && <section><h4>本次得分：{result.score}/100</h4><p>依据本次输入评分，不代表录用判断。</p>
      <ul>{result.dimensions.map((row) => { const definition = PREPARATION_SCORE_DIMENSIONS.find((item) => item.id === row.id)!; return <li key={row.id}><strong>{definition.label} {row.score}/{definition.max}</strong>：{row.reason}{row.evidenceQuote && <blockquote>{row.evidenceQuote}</blockquote>}</li> })}</ul>
      {result.strengths.length > 0 && <><strong>做得好的地方</strong><ul>{result.strengths.map((row, index) => <li key={index}>{row.point}{row.evidenceQuote && <blockquote>{row.evidenceQuote}</blockquote>}</li>)}</ul></>}
      {result.improvements.length > 0 && <><strong>如何改进</strong><ul>{result.improvements.map((row, index) => <li key={index}>{row.point}</li>)}</ul></>}
      <strong>答题思路</strong><ol>{result.approach.map((row, index) => <li key={index}>{row}</li>)}</ol>
    </section>}
    {attempt.answer && ['failed', 'cancelled'].includes(attempt.grade.phase) && <p role="status">{attempt.grade.error} {!historical && !busy && <button className="text-button" onClick={() => onRetry('grade')}>只重试评分</button>}</p>}
    {attempt.grade.trace && <details><summary>查看本次评分请求</summary><pre>{JSON.stringify(attempt.grade.trace, null, 2)}</pre></details>}
    <section><h4>满分参考回答</h4><p>按当前回答设置生成。建议结合本人实际情况核对。</p>
      {attempt.reference.phase === 'pending' && <p role="status"><LoaderCircle size={15} className="spin" /> 正在生成参考回答 · {attempt.answerModel.modelId}</p>}
      <div className="preparation-trial-answer">{streamed ?? attempt.reference.text}</div>
      {support?.sourceCheck?.used?.length ? <details><summary>查看回答使用的原文</summary>{support.sourceCheck.used.map((source) => <article key={source.id}><strong>{source.sourceId.startsWith('turn:') ? '本次作答 · 本人自述' : '简历或资料原文'}</strong><blockquote>{source.quote}</blockquote></article>)}</details> : null}
      {support?.sourceCheck?.methods?.length ? <details><summary>查看推演与方法建议</summary>{support.sourceCheck.methods.map((item, index) => <p key={index}>{item.text}</p>)}<small>这些是建议，不代表本人已经实施。</small></details> : null}
      {support?.needsInput?.length ? <p>需要补充：{support.needsInput.join('；')}</p> : null}
      {support?.sourceCheck?.rejected?.length ? <p>部分内容未通过原文核验，未写入参考回答。</p> : null}
      {attempt.reference.rejectedClaims?.length ? <details><summary>查看本次未采用内容与原因</summary><p>以下内容未被确认为本人事实，不能直接照读。</p><ul>{attempt.reference.rejectedClaims.map((item, index) => <li key={index}>{item}</li>)}</ul></details> : null}
      {['failed', 'cancelled'].includes(attempt.reference.phase) && <p role="status">{attempt.reference.error} {!historical && !busy && <button className="text-button" onClick={() => onRetry('reference')}>只重试参考回答</button>}</p>}
      {attempt.reference.trace && <details><summary>查看 AI 实际收到的内容</summary><PromptTraceViewer trace={attempt.reference.trace} /></details>}
    </section>
    {busy && <button className="secondary-button" onClick={onCancel}>取消本次试答</button>}
  </div>
}

export function PreparationQuestionPractice({ runId, question, initialDraft, attempts, streams, disabled, makeRequest, onAttempt, onDraft, onError }: {
  runId: string; question: PreparationQuestion; initialDraft?: PreparationPracticeDraft; attempts: PreparationPracticeAttempt[]; streams: Record<string, string>; disabled: boolean
  makeRequest(question: string): Promise<GenerateAnswerRequest>; onAttempt(attempt: PreparationPracticeAttempt): void; onDraft(draft: PreparationPracticeDraft): void; onError(message: string): void
}): JSX.Element {
  const [answer, setAnswer] = useState(initialDraft?.answer ?? ''), [submitting, setSubmitting] = useState(false), [saveError, setSaveError] = useState('')
  const current = useRef(answer), dirty = useRef(false), timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => { if (!dirty.current && initialDraft) { current.current = initialDraft.answer; setAnswer(initialDraft.answer) } }, [initialDraft?.answer, initialDraft?.updatedAt])
  const save = async (): Promise<void> => {
    if (!dirty.current) return
    const value: PreparationPracticeDraft = { runId, questionId: question.id, questionText: question.question, answer: current.current, updatedAt: Date.now() }
    try { await window.interviewApi.preparation.savePracticeDraft(value); if (current.current === value.answer) dirty.current = false; onDraft(value); setSaveError('') }
    catch { setSaveError('作答未能保存，请检查本地存储后重试。') }
  }
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); void save() }, [runId, question.id, question.question])
  const matching = attempts.filter((row) => row.runId === runId && row.question.id === question.id && row.question.question === question.question)
  const historic = attempts.filter((row) => row.runId === runId && row.question.id === question.id && row.question.question !== question.question)
  const running = matching.some((row) => row.grade.phase === 'pending' || row.reference.phase === 'pending')
  const start = async (direct: boolean): Promise<void> => {
    if (submitting || running || disabled || (!direct && !current.current.trim())) return
    setSubmitting(true)
    try {
      await save()
      const request = await makeRequest(question.question)
      const attempt = await window.interviewApi.preparation.startPractice({ runId, questionId: question.id, questionText: question.question, answer: current.current, direct, request })
      onAttempt(attempt)
    } catch (error) { onError(String(error).replace(/^Error:\s*(?:Error invoking remote method '[^']+':\s*)?(?:Error:\s*)?/u, '')) }
    finally { setSubmitting(false) }
  }
  const retry = async (attempt: PreparationPracticeAttempt, part: 'grade' | 'reference'): Promise<void> => {
    setSubmitting(true)
    try {
      const request = part === 'reference' ? await makeRequest(question.question) : undefined
      onAttempt(await window.interviewApi.preparation.retryPractice({ attemptId: attempt.id, part, request }))
    } catch (error) { onError(String(error).replace(/^Error:\s*(?:Error invoking remote method '[^']+':\s*)?(?:Error:\s*)?/u, '')) }
    finally { setSubmitting(false) }
  }
  return <div className="preparation-practice">
    <label className="field"><span>你的回答</span><textarea aria-label={`回答：${question.question}`} rows={4} value={answer} maxLength={16000} placeholder="写下你会怎样回答这道题。提交后，AI 会评分并给出改进建议。" onChange={(event) => {
      const value = event.target.value; current.current = value; dirty.current = true; setAnswer(value)
      if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => void save(), 400)
    }} onBlur={() => void save()} /><small>本机保存，可反复练习。不会写入正式面试记录。</small></label>
    {saveError && <p role="alert">{saveError}</p>}
    {disabled && <p>准备资料或规则已变化，请先重新准备。</p>}
    <div className="button-row"><button className="primary-button" disabled={disabled || submitting || running || !answer.trim()} onClick={() => void start(false)}>{submitting ? '正在提交…' : '提交试答并评分'}</button><button className="text-button" disabled={disabled || submitting || running} onClick={() => void start(true)}>直接查看 AI 参考回答</button></div>
    {matching[0] && <Result attempt={matching[0]} streamed={streams[matching[0].id]} onRetry={(part) => void retry(matching[0], part)} onCancel={() => void window.interviewApi.preparation.cancelPractice(matching[0].id)} />}
    {matching.length > 1 && <details><summary>查看本题历史作答 · {matching.length - 1} 次</summary>{matching.slice(1).map((attempt) => <Result key={attempt.id} historical attempt={attempt} onRetry={() => {}} onCancel={() => void window.interviewApi.preparation.cancelPractice(attempt.id)} />)}</details>}
    {historic.length > 0 && <details><summary>查看换题前的作答 · {historic.length} 次</summary>{historic.map((attempt) => <article key={attempt.id}><strong>原题：{attempt.question.question}</strong><Result historical attempt={attempt} onRetry={() => {}} onCancel={() => void window.interviewApi.preparation.cancelPractice(attempt.id)} /></article>)}</details>}
  </div>
}
