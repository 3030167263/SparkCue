import { useState } from 'react'
import type { NaturalPreparationStatus } from '../../../shared/naturalPreparation'
import { preparationFailureGuide, preparationIssueGuide } from '../../../shared/preparationFailure'
import { navigateRoute } from '../services/navigation'
import { PurposeModelPicker } from './ModelPicker'

export function PreparationFailureGuide({ status, onRetry }: { status: NaturalPreparationStatus; onRetry(): void }): JSX.Element {
  const [showModel, setShowModel] = useState(false), [feedback, setFeedback] = useState('')
  const failure = status.failure ?? { code: 'request-failed' as const, action: '' }
  const issue = failure.issue, guide = issue ? preparationIssueGuide(issue) : preparationFailureGuide(failure.code)
  const copy = async (): Promise<void> => {
    try { await navigator.clipboard.writeText(JSON.stringify({ requestId: status.requestId, message: status.message, failure }, null, 2)); setFeedback('诊断已复制，包含本次问题摘要和未采用引用；不包含密钥。') }
    catch { setFeedback('未能复制，请直接查看下方错误详情。') }
  }
  return <section className="preparation-failure-guide" aria-label="准备失败处理指引">
    <h3>{guide.title}</h3><p>{guide.explanation}</p>
    {status.restored && <p>这是已保存的失败结果。打开页面没有重新调用AI。</p>}
    {failure.httpStatus && <p>服务响应：{failure.httpStatus}</p>}
    {failure.outputLimit && failure.code === 'output-limit' && <p>本次准备输出上限：{failure.outputLimit} Token。此项只影响后台准备。</p>}
    {failure.legacy && <p>这是之前的失败记录，只保存了错误摘要。具体是哪条引用未通过，当时没有记录；不会据此猜测原因，也不会自动重试。</p>}
    {issue && <div className="preparation-failure-issue"><strong>首先发现的问题：{issue.field}</strong><p>{issue.explanation}</p>
      {issue.documentName && <p>对应材料：{issue.documentName}</p>}
      {issue.documentId && !issue.documentName && <p>模型填写的资料编号：{issue.documentId}（不在本次发送资料中）</p>}
      {issue.modelQuote !== undefined && <details><summary>查看模型返回的引用（未采用）</summary><pre>{issue.modelQuote}</pre><small>仅展示诊断中保存的前800字；不是经过核实的个人事实。</small></details>}
      {issue.documentName && issue.documentId && <button type="button" className="text-button" onClick={() => window.dispatchEvent(new CustomEvent('open-document-preview', { detail: { documentId: issue.documentId } }))}>查看对应资料原文</button>}
    </div>}
    <ol>{guide.steps.map((step) => <li key={step}>{step}</li>)}</ol>
    <div className="button-row">
      <button type="button" className="secondary-button" onClick={onRetry}>重试准备</button>
      {failure.code === 'output-limit' && <button type="button" className="text-button" onClick={() => navigateRoute({ destination: 'settings', section: 'ai', fields: { promptSection: 'common' } })}>调整准备输出上限</button>}
      {['authentication', 'quota', 'rate-limit', 'network', 'model-unavailable', 'configuration'].includes(failure.code) && <button type="button" className="text-button" onClick={() => navigateRoute({ destination: 'settings', section: 'model' })}>检查模型连接</button>}
      {['invalid-json', 'invalid-source', 'configuration'].includes(failure.code) && <button type="button" className="text-button" onClick={() => navigateRoute({ destination: 'settings', section: 'ai', fields: { promptSection: 'context' } })}>检查准备规则</button>}
      <button type="button" className="text-button" aria-expanded={showModel} onClick={() => setShowModel(!showModel)}>更换准备模型</button>
      <button type="button" className="text-button" onClick={() => void copy()}>复制诊断</button>
    </div>
    {showModel && <div className="preparation-recovery-model"><p>打开选择不会调用AI；保存新模型后，将按现有准备流程使用新模型。</p><PurposeModelPicker purpose="preparation" /></div>}
    {feedback && <p role="status">{feedback}</p>}
    <details><summary>查看本次错误详情</summary><pre>{status.message}</pre></details>
    <small>查看指引和诊断不会新增模型调用。点击重试才重新发送准备请求。失败不会清除简历、JD 或已有有效准备结果，也不阻止开始面试。</small>
  </section>
}
