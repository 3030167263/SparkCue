import { useEffect, useRef, useState } from 'react'
import { useRetainedState } from '../services/useRetainedState'
import { LoaderCircle } from 'lucide-react'
import { DEFAULT_SPEECH_ANALYSIS_PROMPT, type SpeechAnalysisPreview, type SpeechAnalysisContent } from '../../../shared/speechAnalysis'
import type { SpeechStyleWorkspace } from '../../../shared/speechStyle'

export function SpeechAnalysisWorkbench({ workspace, onUpdated }: { workspace: SpeechStyleWorkspace; onUpdated(workspace: SpeechStyleWorkspace): void }): JSX.Element {
  const [versionId, setVersionId] = useState(workspace.activeVersionId ?? '')
  const [preview, setPreview] = useState<SpeechAnalysisPreview>()
  const [rules, setRules] = useRetainedState('personal:speech:analysis:rules', workspace.analysisPrompt ?? DEFAULT_SPEECH_ANALYSIS_PROMPT)
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [editing, setEditing] = useState<{ versionId: string; content: SpeechAnalysisContent }>()
  const task = useRef('')
  useEffect(() => { if (!versionId && workspace.activeVersionId) setVersionId(workspace.activeVersionId) }, [versionId, workspace.activeVersionId])
  useEffect(() => () => { if (task.current) void window.interviewApi.speechStyle.cancelAnalysis(task.current) }, [])
  const run = async (operation: () => Promise<void>): Promise<void> => {
    setBusy(true); setMessage('')
    try { await operation() } catch (error) { setMessage(error instanceof Error ? error.message : '表达分析失败，原数据保留。') }
    finally { setBusy(false); task.current = '' }
  }
  const makePreview = (): void => { void run(async () => { setPreview(await window.interviewApi.speechStyle.previewAnalysis(versionId)); setConsent(false) }) }
  const analyze = (): void => {
    if (!preview || !consent) return
    void run(async () => {
      task.current = `speech-analysis-${crypto.randomUUID()}`
      const next = await window.interviewApi.speechStyle.analyze({ requestId: task.current, versionId: preview.versionId, previewHash: preview.previewHash, confirmed: true })
      onUpdated(next); setPreview(undefined); setConsent(false); setMessage(next.notice)
    })
  }
  return <div aria-label="AI 表达分析">
    <AiTaskPanel purpose="speech-style" />
    <section className="speech-support-card"><h3>可选：让 AI 深入理解我的表达习惯</h3><p>这不是训练新模型。它把经确认的本人样本整理成有依据的表达建议，用于之后的回答；不学习个人事实、不复制音色。</p>
      <label className="field"><span>分析哪个表达版本</span><select aria-label="AI 分析表达版本" disabled={busy} value={versionId} onChange={(event) => { setVersionId(event.target.value); setPreview(undefined); setConsent(false) }}><option value="">先选择可用版本</option>{[...workspace.versions].reverse().map((version) => <option key={version.id} value={version.id}>V{version.version} · {version.profile.naturalTurnCount}段 · {version.notes}</option>)}</select><small>使用上方选择的表达学习模型；仅发送预览列出的前 10 条有效自然样本。预览与确认发送时都会核对当前模型。</small></label>
      <button className="secondary-button" disabled={busy || !versionId} onClick={makePreview}>查看分析将发送什么</button>
      <details><summary>查看或修改表达分析规则</summary><label className="field"><span>只控制这项可选分析，不修改实时回答方案</span><textarea aria-label="表达分析规则" maxLength={4000} rows={6} disabled={busy} value={rules} onChange={(event) => setRules(event.target.value)} /></label><div className="prompt-basic-actions"><button className="secondary-button" disabled={busy} onClick={() => void run(async () => { onUpdated(await window.interviewApi.speechStyle.configure({ analysisPrompt: rules })); setPreview(undefined); setConsent(false); setMessage('分析规则已保存，请重新预览。') })}>保存分析规则</button><button className="secondary-button" disabled={busy} onClick={() => setRules(DEFAULT_SPEECH_ANALYSIS_PROMPT)}>填入默认规则</button></div></details>
    </section>
    {message && <div className="notice" role="status">{message}</div>}
    {preview && <section className="speech-support-card" aria-label="表达分析发送预览"><h3>{preview.providerName} · {preview.model}</h3><p>本次分析 {preview.sampleRefs.length} 条样本；确认后可能产生调用费用，不会写入正式面试记录。</p>{preview.warnings.map((warning) => <p key={warning}>{warning}</p>)}{preview.messages.map((message, index) => <article key={index}><strong>{message.role === 'system' ? '分析规则' : '本人样本（发送原文）'}</strong><pre>{message.content}</pre></article>)}<details><summary>查看脱敏原始请求</summary><pre>{JSON.stringify(preview.providerRequest, null, 2)}</pre></details><label className="speech-own-confirm"><input aria-label="允许本次表达分析发送样本" type="checkbox" disabled={busy} checked={consent} onChange={(event) => setConsent(event.target.checked)} />我同意把以上样本发送给所选模型，进行这一次分析。</label><div className="prompt-basic-actions"><button className="primary-button" disabled={busy || !consent} onClick={analyze}>{busy ? <LoaderCircle className="spin" size={14} /> : null}{busy ? '正在分析…' : '确认并分析表达'}</button>{busy && <button className="secondary-button" onClick={() => { if (task.current) void window.interviewApi.speechStyle.cancelAnalysis(task.current) }}>取消本次分析</button>}</div></section>}
    {[...workspace.versions].reverse().filter((version) => version.analysis).map((version) => <section className="speech-support-card" data-testid={`speech-analysis-version-${version.id}`} key={version.id}><header><strong>分析 V{version.version}{version.id === workspace.activeVersionId ? ' · 当前使用' : ' · 尚未采用'}</strong><span>{version.analysis!.editedByUser ? '本人修改' : 'AI 候选建议'}</span></header><p>{version.analysis!.summary}</p>{version.analysis!.traits.map((trait, index) => <article key={index}><strong>{trait.label}</strong><p>{trait.guidance}</p><details><summary>查看这项建议的样本依据（{trait.sampleIds.length}条）</summary>{trait.sampleIds.map((id) => <p key={id}>{workspace.samples.find((sample) => sample.id === id)?.text ?? '样本已不存在，请勿采用此版本。'}</p>)}</details></article>)}<div className="prompt-basic-actions"><button className="secondary-button" disabled={busy} onClick={() => setEditing({ versionId: version.id, content: { summary: version.analysis!.summary, traits: structuredClone(version.analysis!.traits) } })}>编辑建议</button><button className="primary-button" disabled={busy || version.id === workspace.activeVersionId} onClick={() => void run(async () => { onUpdated(await window.interviewApi.speechStyle.activateVersion(version.id)); setMessage('已采用此版本并启用本人表达；自然口语方案的下一次回答使用它。') })}>采用并启用本人表达</button></div></section>)}
    {editing && <section className="speech-support-card" aria-label="编辑表达建议"><h3>修改建议并保存为新版本</h3><label className="field"><span>概括</span><input aria-label="表达建议概括" value={editing.content.summary} onChange={(event) => setEditing({ ...editing, content: { ...editing.content, summary: event.target.value } })} /></label>{editing.content.traits.map((trait, index) => <label className="field" key={index}><span>{trait.label}</span><textarea aria-label={`表达建议 ${index + 1}`} rows={3} value={trait.guidance} onChange={(event) => setEditing({ ...editing, content: { ...editing.content, traits: editing.content.traits.map((item, i) => i === index ? { ...item, guidance: event.target.value } : item) } })} /></label>)}<div className="prompt-basic-actions"><button className="primary-button" disabled={busy} onClick={() => void run(async () => { const next = await window.interviewApi.speechStyle.editAnalysis(editing.versionId, editing.content); onUpdated(next); setEditing(undefined); setMessage(next.notice) })}>保存为新的表达版本</button><button className="secondary-button" disabled={busy} onClick={() => setEditing(undefined)}>取消编辑</button></div></section>}
  </div>
}
import { AiTaskPanel } from './AiTaskPanel'
