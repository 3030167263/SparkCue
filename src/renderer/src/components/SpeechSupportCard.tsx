import type { SpeechAnswerSupport } from '../../../shared/types'
import { useEffect, useRef, useState } from 'react'
import { DIALOGUE_ACT_LABELS } from '../services/dialogueState'
import { incompleteSpokenTask } from '../../../shared/spokenTask'
import { hasSpokenPlanGaps } from '../../../shared/spokenPlanCoverage'

export function SpeechSupportCard({ support, onConfirmFact }: { support?: SpeechAnswerSupport; onConfirmFact?: (text: string) => Promise<void> }): JSX.Element {
  const [retrying, setRetrying] = useState(false), [error, setError] = useState('')
  const [fact, setFact] = useState(''), [savingFact, setSavingFact] = useState(false)
  const taskCoverage = support?.sourceCheck?.taskCoverage
  const taskIncomplete = incompleteSpokenTask(taskCoverage)
  const introduction = support?.sourceCheck?.introduction
  const introductionIncomplete = Boolean(introduction?.missing.length)
  const deliveryIssues = support?.sourceCheck?.deliveryIssues ?? []
  const planCoverage = support?.sourceCheck?.planCoverage ?? []
  const planGaps = hasSpokenPlanGaps(planCoverage)
  const hasSourceRejection = support?.sourceCheck?.rejected.some(item => item.category !== 'scope')
  const hasScopeRejection = support?.sourceCheck?.rejected.some(item => item.category === 'scope')
  const target = useRef(support?.repair?.requestId)
  target.current = support?.repair?.requestId
  useEffect(() => { setError(''); setRetrying(false) }, [support?.repair?.requestId])
  const retry = async (): Promise<void> => {
    if (!support?.repair?.requestId) return
    const requestId = support.repair.requestId
    setRetrying(true); setError('')
    try { await window.interviewApi.llm.retrySupport(requestId) } catch (failure) { if (target.current === requestId) setError(failure instanceof Error ? failure.message : '重试失败，请再试一次。') } finally { if (target.current === requestId) setRetrying(false) }
  }
  const confirm = async (): Promise<void> => {
    if (!onConfirmFact || !fact.trim()) return
    setSavingFact(true); setError('')
    try { await onConfirmFact(fact); setFact('') } catch (failure) { setError(failure instanceof Error ? failure.message : '保存失败，已保留输入。') } finally { setSavingFact(false) }
  }
  return <aside className="speech-support-card" data-testid="speech-support-card" aria-label="口述候选稿核实说明">
    <strong>本轮依据与补充</strong>
    {planCoverage.length > 0 && <details data-testid="spoken-plan-coverage"><summary>档位段落核对{planGaps ? '：尚有缺项' : ''}</summary><p>按最终保留正文核对标记。“已收到”表示有对应段落，段落是否充分回应问题仍需核对。</p>{planCoverage.map((part, index) => <section key={part.partId}><strong>第{index + 1}部分</strong>{part.slots.map(slot => <p key={slot.id}>{slot.description}：{slot.status === 'received' ? '已收到对应正文' : slot.status === 'blocked' ? '该段落有内容未通过校验，请核对保留正文' : slot.status === 'missing' ? '未收到有效的对应段落' : '未标记，暂不能自动核对；请对照自然正文查看'}</p>)}</section>)}</details>}
    {deliveryIssues.map(issue => <p key={issue.code} role="status" data-testid="spoken-delivery-issue">{issue.message}</p>)}
    {support?.effectiveAnswerPolicy && <p data-testid="effective-answer-policy">这条回答使用：{support.effectiveAnswerPolicy.label} · 表达档位{support.effectiveAnswerPolicy.level}/10 · {support.effectiveAnswerPolicy.allowKnowledge ? '允许通用知识与方法' : '仅使用已确认事实'}。个人经历须有来源。{support.effectiveAnswerPolicy.inheritedQuestion ? `承接的问题：${support.effectiveAnswerPolicy.question}` : ''}</p>}
    {support?.verifiedBody && <p role="status">模型未给出可用正文。本题数量已从唯一对应的已核验片段恢复。可展开“本地来源核验”查看原文。</p>}
    {support?.optionalPreparation?.length ? <details><summary>后续可能需要的资料，不影响本题</summary>{support.optionalPreparation.map((item, index) => <p key={index}>{item}</p>)}</details> : null}
    {taskCoverage && <details data-testid="spoken-task-coverage"><summary>{taskCoverage.contract.firstStepOnly ? '本轮只要求第一步' : '本轮问题的回应情况'}</summary>
      {taskCoverage.contract.parts.map((part, index) => { const receipt = taskCoverage.parts.find(item => item.id === part.id); return <article key={part.id}><strong>第{index + 1}部分：{part.question}</strong><p>{receipt?.status === 'received' ? '已收到关联段落。' : receipt?.status === 'clarification' ? '这一部分需要先澄清对象。' : receipt?.status === 'empty' ? '尚未收到符合这一部分范围的内容。' : '尚未关联到这一部分，请对照正文核对。'}</p></article> })}
      {taskCoverage.unassignedStatements > 0 && <p>另有{taskCoverage.unassignedStatements}段未关联到具体部分。</p>}<small>此处记录段落与来源的关联情况，供核对切题程度。</small>
    </details>}
    {support?.derivedFields?.length ? <small>来源引用、方法清单与缺口由本机根据实际显示片段整理；意图说明由模型返回。</small> : null}
    {introduction && <details data-testid="introduction-composition"><summary>自我介绍的组成{introductionIncomplete ? '：尚有缺项' : ''}</summary><p>已采用{introduction.sourceFacts.used}条本人角色或行动。已收到{introduction.connectingStatements}段当前观点或未来应用。</p>{introduction.missing.includes('experience') && <p>尚未采用本轮可用的本人角色或行动。</p>}{introduction.missing.includes('connection') && <p>尚未收到连接经历与岗位的表达。有效事实已保留，可按当前设置重写。</p>}<small>这里只记录来源和段落组成，不代表岗位匹配或回答质量评分。</small></details>}
    {support?.sourceCheck && <details><summary>本地来源核验：采用{support.sourceCheck.used.length}条原文{support.sourceCheck.rejected.length ? `，拦截${support.sourceCheck.rejected.length}段` : ''}{support.sourceCheck.missingSlots.length ? '，方案段落未完整' : ''}</summary>
      {support.sourceCheck.used.map((item) => <article key={item.id}><strong>{item.id} · {item.sourceId}</strong>{item.eventScope && <p>所属原文事件：{item.eventScope.title}{item.eventScope.aliases.length ? `（原文简称：${item.eventScope.aliases.join('、')}）` : ''}</p>}<blockquote>{item.quote}</blockquote><small>核验后的完整事实：{item.text}</small></article>)}
      {support.sourceCheck.factCompositions?.map((group, index) => <article key={`composition:${index}`}><strong>同句采用：{group.factIds.join('、')}</strong><p>{group.text}</p><small>同一事件中的本人行动合并显示，原文与人物归属保持不变。</small></article>)}
      {support.sourceCheck.factProjections?.map((item, index) => <article key={`projection:${index}`}><strong>按本题要求只显示数量：{item.text}</strong><small>取自{item.factId} · {item.sourceId}。完整事实与原文保留在上方，没有计算、换算或推测。</small></article>)}
      {support.sourceCheck.rejected.map((item, index) => <article key={index}><strong>未进入口述正文</strong><p>{item.reason}</p><blockquote>{item.text}</blockquote></article>)}
      {support.sourceCheck.missingSlots.length > 0 && <p>本轮要求的方案段落尚未完整。请使用“按新设置重写”。</p>}
    </details>}
    {support?.needsInput?.length ? <section className="speech-needs-input" aria-label={support.gapType === 'permission' ? '回答权限与资料' : '需要补充'} data-testid="speech-needs-input"><strong>{support.gapType === 'permission' ? '回答权限与资料' : '需要补充'}</strong>{support.needsInput.map((item, index) => <p key={index}>{item}</p>)}</section> : null}
    {support?.needsInput?.length && support.gapType !== 'permission' && onConfirmFact ? <div className="speech-fact-editor"><label className="field"><span>补充本场已确认的信息</span><textarea aria-label="补充本场已确认的信息" value={fact} maxLength={2000} onChange={(event) => setFact(event.target.value)} placeholder="例如：我目前的月薪是……，期望范围是……。只填写你的真实情况。" /><small>仅供本场回答使用，不写成语音转写，也不修改原简历。</small></label><button className="secondary-button" disabled={savingFact || !fact.trim()} onClick={() => void confirm()}>{savingFact ? '正在保存…' : '补充并重写'}</button></div> : null}
    {error && <p role="status">{error}</p>}
    <p>{!support || support.status === 'pending' ? '正在整理辅助信息。' : deliveryIssues.length ? '正文仍需补充，具体原因见上方提示。' : hasSourceRejection ? '部分候选内容未通过来源核验。有效原文已保留。' : hasScopeRejection ? '部分候选内容超出本轮要求，已保留范围内回答。' : planGaps ? '本轮方案段落尚有缺项，详情见档位段落核对。' : support.sourceCheck?.missingSlots.length ? '本轮方案段落未完整，可按当前设置重写。' : introductionIncomplete ? '自我介绍的组成尚未完整，请展开核对。有效正文已保留。' : taskIncomplete ? '本轮问题尚未逐项关联到回答。请展开回应情况，核对是否漏答；可按当前设置重写。' : support.status === 'invalid' || support.status === 'partial' ? '部分辅助信息尚未完成，已保留有效内容。' : support.supplements.length ? '下列方法建议与已知事实分开显示。' : '方法建议清单为空。'}</p>
    {support?.repair && <div className="speech-support-repair" role="status"><span>{support.repair.state === 'running' ? '正在后台补齐辅助信息' : support.repair.state === 'complete' ? '辅助信息已补齐' : support.repair.message || '辅助信息尚未补齐'}</span>{['failed', 'cancelled'].includes(support.repair.state) && support.repair.requestId && <button className="secondary-button" disabled={retrying} onClick={() => void retry()}>{retrying ? '提交重试中…' : '重试补齐'}</button>}{error && <p>{error}</p>}{support.repair.trace && <details><summary>查看补齐请求</summary><pre>{JSON.stringify(support.repair.trace, null, 2)}</pre></details>}</div>}
    {support?.intent && <details><summary>本轮意图理解（可纠正的模型判断）</summary><p>{DIALOGUE_ACT_LABELS[support.intent.act]}：{support.intent.focus}</p><blockquote>当前发言依据：{support.intent.questionQuote}</blockquote><small>只依据文字与实际对话，不代表识别了未提供的音频语气。</small></details>}
    {support && (support.supplements.length > 0 || support.warnings.length > 0) && <details><summary>查看补充与核实清单（{support.supplements.length}）</summary>
      {support.supplements.map((item, index) => <article key={`${index}:${item.text}`}><strong>{item.kind === 'method' ? '方法建议' : item.kind === 'action' ? '旧版候选行动' : '旧版候选定性结果'}</strong><p>{item.text}</p>{item.basis === 'general' ? <small>通用方法</small> : <blockquote>资料锚点：{item.anchor}</blockquote>}<small>{item.reason}</small></article>)}
      {support.warnings.map((warning, index) => <p key={index} className="notice">{warning}</p>)}
    </details>}
  </aside>
}
