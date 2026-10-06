export function PreparationStepGuide({ step, kind }: { step: 1 | 2 | 3; kind: '练习' | '模拟' }): JSX.Element {
  return <nav className="preparation-step-guide" aria-label={`${kind}准备步骤`}>{['配置场景', '核对计划', '开始作答'].map((label, index) => <span key={label} className={index + 1 === step ? 'active' : index + 1 < step ? 'done' : ''} aria-current={index + 1 === step ? 'step' : undefined}><b>{index + 1}</b>{label}</span>)}</nav>
}
