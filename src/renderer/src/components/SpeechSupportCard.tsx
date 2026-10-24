import type { SpeechAnswerSupport } from '../../../shared/types'
import { DIALOGUE_ACT_LABELS } from '../services/dialogueState'

export function SpeechSupportCard({ support }: { support?: SpeechAnswerSupport }): JSX.Element {
  return <aside className="speech-support-card" data-testid="speech-support-card" aria-label="口述候选稿核实说明">
    <strong>本轮依据与补充</strong>
    {support?.needsInput?.length ? <section className="speech-needs-input" aria-label="需要补充" data-testid="speech-needs-input"><strong>需要补充</strong>{support.needsInput.map((item, index) => <p key={index}>{item}</p>)}</section> : null}
    <p>{!support || support.status === 'pending' ? '正在整理辅助信息。' : support.status === 'invalid' || support.status === 'partial' ? '部分辅助信息尚未完成，已保留有效内容。' : support.supplements.length ? '下列方法建议与已知事实分开显示。' : '本轮没有新增方法建议。'}</p>
    {support?.intent && <details><summary>本轮意图理解（可纠正的模型判断）</summary><p>{DIALOGUE_ACT_LABELS[support.intent.act]}：{support.intent.focus}</p><blockquote>当前发言依据：{support.intent.questionQuote}</blockquote><small>只依据文字与实际对话，不代表识别了未提供的音频语气。</small></details>}
    {support && (support.supplements.length > 0 || support.warnings.length > 0) && <details><summary>查看补充与核实清单（{support.supplements.length}）</summary>
      {support.supplements.map((item, index) => <article key={`${index}:${item.text}`}><strong>{item.kind === 'method' ? '方法建议' : item.kind === 'action' ? '旧版候选行动' : '旧版候选定性结果'}</strong><p>{item.text}</p>{item.basis === 'general' ? <small>通用方法</small> : <blockquote>资料锚点：{item.anchor}</blockquote>}<small>{item.reason}</small></article>)}
      {support.warnings.map((warning, index) => <p key={index} className="notice">{warning}</p>)}
    </details>}
  </aside>
}
