import type { SimulationEvaluationDimension } from '../../../shared/types'

/** Read only the locked question snapshot, never today's edited JD or scheme. */
export function ObservationStandards({ dimensions }: { dimensions: SimulationEvaluationDimension[] }): JSX.Element {
  return <details className="observation-standards" data-testid="observation-standards">
    <summary>查看本题观察标准 · {dimensions.length} 个维度</summary>
    <p>这是本场计划保存的练习标准，不是招聘公司的官方评分，也不提供参考答案。</p>
    {dimensions.map((dimension) => <article key={dimension.id}>
      <strong>{dimension.label} · {dimension.required ? '必考' : '辅助'}</strong>
      <p>{dimension.definition || '旧计划未保存该维度的详细定义；仅保留当时的名称，不套用后来修改的标准。'}</p>
      {dimension.observationCriteria?.length ? <ul>{dimension.observationCriteria.map((criterion, index) => <li key={index}>{criterion}</li>)}</ul>
        : <small>旧计划未保存观察细则。</small>}
    </article>)}
  </details>
}
