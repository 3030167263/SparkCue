import { Eye, ShieldCheck, Target, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ANSWER_EVALUATION_DISCLAIMER, ANSWER_LEVEL_LABELS, type RecordedAnswerEvidence } from '../../../shared/answerEvaluation'
import type { AnswerCriterionStatus, AnswerDimensionAssessment, AnswerDimensionRubric, AnswerEvaluationTrace, AnswerEvaluationFailure } from '../../../shared/types'

const STATUS_LABELS: Record<AnswerCriterionStatus, string> = {
  fulfilled: '已充分说明', partial: '部分说明', 'not-observed': '尚无支撑原句', 'requires-review': '需要澄清核实'
}

/** Shared review presentation; it never calls a model or reconstructs historical standards. */
export function AnswerQualityDetails({ assessments, rubrics, turns }: {
  assessments?: AnswerDimensionAssessment[]; rubrics: AnswerDimensionRubric[]; turns: RecordedAnswerEvidence[]
}): JSX.Element {
  return <section className="answer-quality-details" data-testid="answer-quality-details">
    <header><Target size={16} /><h4>逐维度回答评价</h4></header>
    <p className="answer-quality-note"><ShieldCheck size={15} />{ANSWER_EVALUATION_DISCLAIMER}</p>
    {!rubrics.length && <p>旧计划没有保存等级标准，不用今天的标准给历史回答补评级。</p>}
    {rubrics.map((rubric) => {
      const assessment = assessments?.find((item) => item.dimensionId === rubric.dimensionId)
      const graded = assessment?.source === 'model'
      return <article className="answer-quality-dimension" key={rubric.dimensionId} data-testid="answer-quality-dimension">
        <header><strong>{rubric.label}</strong><span className={`answer-quality-level ${graded ? assessment.level : 'insufficient'}`}>{graded ? ANSWER_LEVEL_LABELS[assessment.level] : '尚未质量评价'}</span></header>
        <p>{rubric.definition}</p>
        <p>{graded ? assessment.reason : turns.length ? '仅有实际回答或本地初步提示，尚无完整累计语义评价，不以关键词命中代替等级。' : '没有已提交的实际回答，不生成等级。'}</p>
        <details><summary>查看本题等级标准</summary><div className="answer-quality-standards">{rubric.levels.map((level) => <p key={level.level}><strong>{level.label}</strong>：{level.description}</p>)}</div></details>
        <div className="answer-quality-criteria">{rubric.criteria.map((criterion) => {
          const observation = graded ? assessment.criteria.find((item) => item.criterionId === criterion.id) : undefined
          return <section key={criterion.id} className={`answer-quality-criterion ${observation?.status ?? 'unassessed'}`}>
            <header><strong>{criterion.tier === 'core' ? '核心' : '进阶'} · {criterion.description}</strong><span>{observation ? STATUS_LABELS[observation.status] : '尚未评价'}</span></header>
            {observation && <><p>{observation.reason}</p>{observation.evidence.map((evidence, index) => <blockquote key={`${evidence.answerTurnId}-${index}`}>
              <span>{turns.findIndex((turn) => turn.id === evidence.answerTurnId) === 0 ? '主答原句' : '追答原句'} · 已核对文字引用</span>{evidence.quote}
            </blockquote>)}{observation.validationNote && <p>{observation.validationNote}</p>}{observation.status !== 'fulfilled' && <p className="answer-quality-improvement"><strong>下一步：</strong>{observation.improvement}</p>}</>}
          </section>
        })}</div>
      </article>
    })}
  </section>
}

export function AnswerEvaluationTraceButton({ trace, label = '查看 AI 评价请求' }: { trace?: AnswerEvaluationTrace; label?: string }): JSX.Element {
  const [open, setOpen] = useState(false)
  return trace ? <><button className="secondary-button" onClick={() => setOpen(true)}><Eye size={14} />{label}</button>{open && <AnswerEvaluationTraceDialog trace={trace} onClose={() => setOpen(false)} />}</> : <small>本条历史评价未记录请求，不补造发送内容。</small>
}

export function AnswerEvaluationFailures({ failures }: { failures?: AnswerEvaluationFailure[] }): JSX.Element | null {
  return failures?.length ? <section className="answer-review-traces answer-evaluation-failures" aria-label="失败评价记录"><h4>未完成的评价尝试</h4><p>保留最近 5 次失败；不替换已有评价，不生成等级，也不重复提交你的回答。</p>{[...failures].reverse().map((failure, index) => <article key={`${failure.createdAt}-${index}`}><strong>{new Date(failure.createdAt).toLocaleString()}</strong><p>{failure.message}</p>{failure.trace ? <AnswerEvaluationTraceButton trace={failure.trace} label="查看失败请求与发送状态" /> : <p>本次没有可用的请求快照，不补造发送内容。</p>}</article>)}</section> : null
}

function AnswerEvaluationTraceDialog({ trace, onClose }: { trace: AnswerEvaluationTrace; onClose(): void }): JSX.Element {
  const close = useRef<HTMLButtonElement>(null), box = useRef<HTMLElement>(null)
  const [raw, setRaw] = useState(false), [selected, setSelected] = useState(0)
  const actual = trace.requests.length > 0
  const failed = trace.status === 'failed'
  const request = actual ? trace.requests[Math.min(selected, trace.requests.length - 1)] : trace.preview
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    close.current?.focus()
    return () => { if (previous?.isConnected) previous.focus() }
  }, [])
  return createPortal(<div className="document-preview-layer prompt-trace-dialog-layer" role="dialog" aria-modal="true" aria-label="回答评价请求详情" onKeyDown={(event) => {
    if (event.key === 'Escape') { event.preventDefault(); onClose() }
    if (event.key === 'Tab') {
      const elements = Array.from(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled),select,[tabindex="0"]') ?? [])
      const first = elements[0], last = elements.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if ((!event.shiftKey && document.activeElement === last) || !box.current?.contains(document.activeElement)) { event.preventDefault(); first?.focus() }
    }
  }}><section ref={box} className="prompt-trace-dialog question-trace-dialog">
    <header><div><span className="eyebrow">回答评价透明查看</span><h2>{failed ? actual ? '评价失败 · 已尝试调用模型' : '评价失败 · 未调用模型' : actual ? '本次实际发送的评价请求' : '本地 / 演示评价 · 未调用模型'}</h2></div><button ref={close} className="icon-button" aria-label="关闭回答评价请求详情" onClick={onClose}><X size={18} /></button></header>
    <div className="prompt-trace-viewer">
      <div className="question-trace-context"><strong>本次评价使用 {trace.answerTurnIds.length} 段回答 · {request.providerRequest.model}</strong><p>{failed ? actual ? '以下记录本机准备并尝试调用的请求，包括一次格式修正（如有）。请求失败，不证明供应商已接收或评价完成；不会产生新等级。' : '调用前检查失败。以下仅是当时组装的预览，没有向模型发起请求，不产生等级。' : actual ? '以下是当时保存的真实请求，包括一次格式修正（如有），不是使用当前资料重新组装。' : '以下只是本地预览，不能作为模型已经调用或语义评级的证据。'} API Key、密码和认证头不保存在这里。</p></div>
      <div className="prompt-trace-tabs"><button className={!raw ? 'active' : ''} onClick={() => setRaw(false)}>评价规则与实际回答</button><button className={raw ? 'active' : ''} onClick={() => setRaw(true)}>脱敏原始请求</button>{trace.requests.length > 1 && <label>查看请求<select aria-label="选择评价请求" value={selected} onChange={(event) => setSelected(Number(event.target.value))}>{trace.requests.map((item, index) => <option key={index} value={index}>{item.purpose}</option>)}</select></label>}</div>
      {raw ? <div className="prompt-trace-raw"><pre tabIndex={0}>{JSON.stringify(request.providerRequest, null, 2)}</pre></div> : <div className="prompt-trace-modules">{request.messages.map((message, index) => <article key={index} className="included"><header><div><strong>{message.role === 'system' ? '评价规则' : '本题实际回答、锁定标准与事实参照'}</strong><span>决定观察哪些内容、怎样引用原句及核对等级；不能替用户补造事实。</span></div><i>{actual ? failed ? '尝试调用' : '已发送' : '仅预览'}</i></header><pre tabIndex={0}>{message.content}</pre></article>)}</div>}
    </div>
  </section></div>, document.body)
}
