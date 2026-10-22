import type { SpeechAnswerSupport } from '../../../shared/types'
import { DIALOGUE_ACT_LABELS } from '../services/dialogueState'

export function SpeechSupportCard({ support }: { support?: SpeechAnswerSupport }): JSX.Element {
  return <aside className="speech-support-card" data-testid="speech-support-card" aria-label="口述候选稿核实说明">
    <strong>{support?.supplements.length ? '含待核实补充 · 不等于真实经历' : '口述候选稿 · 仍需本人核实'}</strong>
    <p>{!support || support.status === 'pending' ? '正文先显示；依据与新增推断说明正在整理。' : support.status === 'invalid' ? '辅助说明未通过完整核验，不能宣称这份稿件均有事实依据。' : support.supplements.length ? '下列补充为模型建议或旧版候选内容，未写入简历、能力卡片或个人事实。' : '模型未声明新增推断；这不等于自动完成了事实核实。'}</p>
    {support?.intent && <details><summary>本轮意图理解（可纠正的模型判断）</summary><p>{DIALOGUE_ACT_LABELS[support.intent.act]}：{support.intent.focus}</p><blockquote>当前发言依据：{support.intent.questionQuote}</blockquote><small>只依据文字与实际对话，不代表识别了未提供的音频语气。</small></details>}
    {support && (support.supplements.length > 0 || support.warnings.length > 0) && <details><summary>查看补充与核实清单（{support.supplements.length}）</summary>
      {support.supplements.map((item, index) => <article key={`${index}:${item.text}`}><strong>{item.kind === 'method' ? '方法建议（并非已发生经历）' : item.kind === 'action' ? '旧版候选行动' : '旧版候选定性结果'}</strong><p>{item.text}</p><blockquote>资料锚点：{item.anchor}</blockquote><small>{item.reason} · 锚点可定位不代表该推断真实发生过。</small></article>)}
      {support.warnings.map((warning, index) => <p key={index} className="notice">{warning}</p>)}
    </details>}
  </aside>
}
