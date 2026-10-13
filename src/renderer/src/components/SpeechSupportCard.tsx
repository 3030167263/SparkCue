import type { SpeechAnswerSupport } from '../../../shared/types'

export function SpeechSupportCard({ support }: { support?: SpeechAnswerSupport }): JSX.Element {
  return <aside className="speech-support-card" data-testid="speech-support-card" aria-label="口述候选稿核实说明">
    <strong>{support?.supplements.length ? '含待核实补充 · 不等于真实经历' : '口述候选稿 · 仍需本人核实'}</strong>
    <p>{!support || support.status === 'pending' ? '正文先显示；依据与新增推断说明正在整理。' : support.status === 'invalid' ? '辅助说明未通过完整核验，不能宣称这份稿件均有事实依据。' : support.supplements.length ? '下列行动或定性结果由模型围绕已有资料推断，未写入简历、能力卡片或个人事实。' : '模型未声明新增推断；这不等于自动完成了事实核实。'}</p>
    {support && (support.supplements.length > 0 || support.warnings.length > 0) && <details><summary>查看补充与核实清单（{support.supplements.length}）</summary>
      {support.supplements.map((item, index) => <article key={`${index}:${item.text}`}><strong>{item.kind === 'action' ? '候选行动' : '候选定性结果'}</strong><p>{item.text}</p><blockquote>资料锚点：{item.anchor}</blockquote><small>{item.reason} · 锚点可定位不代表该推断真实发生过。</small></article>)}
      {support.warnings.map((warning, index) => <p key={index} className="notice">{warning}</p>)}
    </details>}
  </aside>
}
