import { ArrowRight, History } from 'lucide-react'
import type { PracticeRecordComparison, SimulationDimensionComparison } from '../../../shared/types'

const COVERAGE: Record<SimulationDimensionComparison['currentCoverage'], string> = {
  sufficient: '充分', partial: '部分', missing: '未覆盖', mixed: '各题覆盖不同，请逐题核对',
  unassessed: '本次未考察或未记录', unverifiable: '依据无法核验'
}

function duration(value?: number): string {
  return value === undefined ? '未记录' : `${(value / 1_000).toFixed(1)} 秒`
}

/** Comparisons live inside the review's existing scrolling surface, not a new root page. */
export function SimulationComparisonView({ comparison, kind = 'simulation' }: { comparison: PracticeRecordComparison; kind?: 'simulation' | 'directed' }): JSX.Element {
  const count = (value?: number) => value === undefined ? '未记录' : `${value} 次`
  const factStatus = { pending: '待确认', confirmed: '已确认', rejected: '已拒绝', 'source-stale': '来源过期' }
  const changes = { added: '新增字段', confirmed: '完成确认', edited: '表达修改', removed: '字段移除', 'status-changed': '状态变化', 'source-changed': '来源或字段类别变化' }
  const fields = { role: '角色', action: '行动', result: '结果', metric: '数据', tool: '工具/方法', time: '时间', team: '团队' }
  return <section className="structured-review-comparison comparison-granular" data-testid={`${kind}-practice-comparison`} data-previous-id={comparison.previous.sessionId} data-current-id={comparison.current.sessionId}>
    <header><div><History size={18} /><span><strong>再次练习真实记录比较</strong><small>{new Date(comparison.previous.endedAt).toLocaleString()} 与 {new Date(comparison.current.endedAt).toLocaleString()}</small></span></div><em>只展示事实差异，不推断进步</em></header>
    <p className="comparison-record-ids">上次：{comparison.previous.sessionId}<br />本次：{comparison.current.sessionId}</p>
    {comparison.directionComparisons.map((direction) => <section className="comparison-direction" key={direction.directionName} data-testid="comparison-direction">
      <h3>{direction.directionName} · 同主方向</h3>
      <div className="comparison-metrics">
        <article><span>回答记录用时 · 不是整场用时</span><p><b>{duration(direction.previousAnswerDurationMs)}</b><ArrowRight size={14} /><strong>{duration(direction.currentAnswerDurationMs)}</strong></p></article>
        <article><span>实际已提追问 · 不计追问建议</span><p><b>{count(direction.previousFollowUpCount)}</b><ArrowRight size={14} /><strong>{count(direction.currentFollowUpCount)}</strong></p></article>
      </div>
      <h4>上次薄弱维度 → 本次是否覆盖</h4>
      {direction.dimensions.length ? direction.dimensions.map((dimension) => <article className="comparison-dimension" key={`${dimension.previousQuestionId}-${dimension.dimensionId}`} data-testid="comparison-dimension">
        <h4>{dimension.label}：{COVERAGE[dimension.previousCoverage]} → {COVERAGE[dimension.currentCoverage]}</h4>
        <details><summary>查看原题、实际回答与判断依据</summary>
          <div className="comparison-answer-reference"><strong>上次原题：{dimension.previousQuestion}</strong><small>题目编号：{dimension.previousQuestionId}</small><p>{dimension.previousAnswer}</p><blockquote>{dimension.previousEvidenceQuote ? `依据原句：${dimension.previousEvidenceQuote}` : '上次未覆盖，没有可定位的支撑原句。'}</blockquote></div>
          {dimension.currentAnswers.length ? dimension.currentAnswers.map((answer) => <div className="comparison-answer-reference" key={answer.questionId}>
            <strong>本次原题：{answer.question}</strong><small>题目编号：{answer.questionId}{answer.answerTurnId ? ` · 回答编号：${answer.answerTurnId}` : ''}</small>
            <p>{answer.actualAnswer}</p><blockquote>{COVERAGE[answer.coverage]} · {answer.evidenceQuote ? `依据原句：${answer.evidenceQuote}` : '没有可核验的支撑原句，不据此判断充分覆盖。'}</blockquote>
          </div>) : <p>本次没有同方向且考察此维度的实际回答，不能判断已经覆盖。</p>}
        </details>
      </article>) : <p>上次共同方向没有可核验的部分或未覆盖项；未考察或依据无法核验的维度不据此判为已覆盖。</p>}
    </section>)}
    <section className="comparison-open-tasks" data-testid="comparison-open-tasks">
      <h3>仍未完成的准备任务 · 当前状态</h3><p>只显示这两次共同方向原题关联的任务，不重建过去的任务状态。</p>
      {comparison.openTasks.length ? comparison.openTasks.map((task) => <article key={task.id}>
        <strong>{task.title}</strong><p>{task.reason}</p>{task.question && <p>原题：{task.question}</p>}
        <small>任务编号：{task.id} · 关联题目：{task.questionIds.join('、')}</small>
      </article>) : <p>这两次记录关联的可读取任务中，没有仍待处理的任务。</p>}
      {comparison.unavailableTaskIds.length > 0 && <p>以下任务记录无法读取，状态未知：{comparison.unavailableTaskIds.join('、')}</p>}
    </section>
    <section className="comparison-open-tasks" data-testid="comparison-card-changes"><h3>新增或完成的能力卡片字段</h3>
      <p role="note">{comparison.cardChanges.note}</p>
      {comparison.cardChanges.status === 'recorded' && <small>上次快照：{new Date(comparison.cardChanges.previousCapturedAt!).toLocaleString()} · 本次快照：{new Date(comparison.cardChanges.currentCapturedAt!).toLocaleString()}</small>}
      {comparison.cardChanges.changes.map((change) => <article key={`${change.cardId}-${change.factId}`}>
        <strong>{change.cardName} · {fields[change.kind]} · {changes[change.change]}</strong>
        <details><summary>查看字段原文、确认状态与资料来源</summary>
          {[{ label: '上次', fact: change.previous }, { label: '本次', fact: change.current }].map(({ label, fact }) =>
            <div className="comparison-answer-reference" key={label}><strong>{label}：{fact ? factStatus[fact.status] : '当时快照中没有该字段'}</strong>
              {fact && <><p>{fact.confirmedText || fact.originalText}</p><small>原始提取：{fact.originalText}</small><blockquote>{fact.source.quote}</blockquote><small>{fact.source.documentName} · V{fact.source.documentVersion} · 字符 {fact.source.range.start}–{fact.source.range.end}</small></>}
            </div>)}
        </details><small>卡片编号：{change.cardId} · 字段编号：{change.factId}</small>
      </article>)}
      {comparison.cardChanges.status === 'recorded' && !comparison.cardChanges.changes.length && <p>两次共同关联卡片的已记录字段没有变化。</p>}
      {comparison.cardChanges.unavailableCardIds.length > 0 && <p>以下卡片未在两次同时选入或快照缺失，不能判断字段变化：{comparison.cardChanges.unavailableCardIds.join('、')}</p>}
    </section>
    <p>{comparison.note}</p>
  </section>
}
