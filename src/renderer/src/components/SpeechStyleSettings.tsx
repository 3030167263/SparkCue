import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createSpeechStyleWorkspace, speechStyleContext, type SpeechStyleWorkspace, type SpeechSampleMode } from '../../../shared/speechStyle'
import { SpeechHistoryWorkbench } from './SpeechHistoryWorkbench'
import { SpeechAnalysisWorkbench } from './SpeechAnalysisWorkbench'
import { useNavigationField } from '../services/navigationHistory'
import { useRetainedState } from '../services/useRetainedState'

const labels: Record<SpeechSampleMode, string> = { 'read-aloud': '朗读（只学测得的节奏）', natural: '自由表达', 'user-rewrite': '本人改写', 'user-example': '本人示例' }
export function SpeechStyleSettings({ initialSessionId }: { initialSessionId?: string } = {}): JSX.Element {
  const workbenchRef = useRef<HTMLDivElement>(null)
  const [workspace, setWorkspace] = useState<SpeechStyleWorkspace>(createSpeechStyleWorkspace)
  const [tab, setTab] = useNavigationField<'settings' | 'samples' | 'versions' | 'history' | 'analysis'>('personal', 'speechTab', initialSessionId ? 'history' : 'settings')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [text, setText] = useRetainedState('personal:speech:sample', '')
  const [sampleMode, setSampleMode] = useState<SpeechSampleMode>('user-example')
  const [own, setOwn] = useState(false)
  const [page, setPage] = useState(0)
  const [clearOpen, setClearOpen] = useState(false)
  useEffect(() => { workbenchRef.current?.closest('.prompt-editor-pane')?.scrollTo({ top: 0 }) }, [tab])
  useEffect(() => {
    let active = true
    const update = (next: SpeechStyleWorkspace): void => { if (active) { setWorkspace(next); setLoaded(true) } }
    const unsubscribe = window.interviewApi.speechStyle.onUpdate(update)
    void window.interviewApi.speechStyle.load().then(update).catch((error) => { if (active) setError(String(error)) })
    return () => { active = false; unsubscribe() }
  }, [])
  useEffect(() => {
    if (!clearOpen) return
    const listener = (event: KeyboardEvent): void => { if (event.key === 'Escape') setClearOpen(false) }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [clearOpen])
  const run = async (task: () => Promise<SpeechStyleWorkspace>): Promise<void> => {
    setBusy(true); setError('')
    try { setWorkspace(await task()); setLoaded(true) } catch (error) { setError(error instanceof Error ? error.message : String(error)); try { setWorkspace(await window.interviewApi.speechStyle.load()) } catch { /* Preserve the error and original data. */ } } finally { setBusy(false) }
  }
  const active = workspace.versions.find((version) => version.id === workspace.activeVersionId)
  const perPage = 6
  const samples = [...workspace.samples].reverse().slice(page * perPage, (page + 1) * perPage)
  const versions = [...workspace.versions].reverse().slice(page * perPage, (page + 1) * perPage)
  const maxPage = Math.max(0, Math.ceil((tab === 'samples' ? workspace.samples.length : workspace.versions.length) / perPage) - 1)
  return <div className="speech-style-workbench" ref={workbenchRef} aria-label="本人表达工作台">
    <header className="prompt-editor-heading"><div><span>{tab === 'analysis' ? '可选 AI 分析：确认发送后才调用模型' : '本地筛选与统计，不额外调用模型'}</span><h3>个人表达</h3><p>仅用于自然口语方案的新回答；样本只教表达方式，不写入简历、能力卡片或永久事实画像。</p></div></header>
    <div className="prompt-trace-tabs" role="tablist" aria-label="个人表达入口">
      {([['settings', '学习设置'], ['history', '从历史面试学习'], ['analysis', '可选 AI 分析'], ['samples', `样本（${workspace.samples.length}）`], ['versions', `风格版本（${workspace.versions.length}）`]] as const).map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} onClick={() => { setTab(key); setPage(0) }}>{label}</button>)}
    </div>
    {error && <div className="error-banner" role="alert">{error}</div>}
    <div className="prompt-scheme-scope-note" role="status"><strong>{active ? `当前可用V${active.version}` : '通用口语回退'}</strong><span>{workspace.notice}</span></div>
    {tab === 'analysis' ? <SpeechAnalysisWorkbench workspace={workspace} onUpdated={setWorkspace} /> : tab === 'history' ? <SpeechHistoryWorkbench initialSessionId={initialSessionId} onImported={setWorkspace} /> : tab === 'settings' ? <>
      <div className="prompt-scheme-config-grid">
        <label className="field"><span>新回答采用的表达方式</span><select aria-label="个人表达使用模式" disabled={!loaded || busy} value={workspace.mode} onChange={(event) => void run(() => window.interviewApi.speechStyle.configure({ mode: event.target.value as 'natural' | 'personal' }))}><option value="natural">通用自然口语</option><option value="personal">本人表达偏好</option></select><small>仅影响下一次生成。切换不重新做整份资料的强模型准备；样本不足时自动用通用口语。</small></label>
        <label className="field"><span>默认本人表达来源</span><select aria-label="个人表达默认来源" disabled={!loaded || busy} value={workspace.deliveryMode} onChange={(event) => void run(() => window.interviewApi.speechStyle.configure({ deliveryMode: event.target.value as 'read-aloud' | 'natural' }))}><option value="natural">自由表达／本人改写</option><option value="read-aloud">朗读AI稿（不学原创措辞）</option></select><small>面试中也可切换；用于标记随后收到的本人语音。与AI稿高度相近的文本仍归为朗读。</small></label>
      </div>
      <label className="prompt-review-toggle-card"><div><strong>面试结束后自动学习本人表达</strong><small>默认关闭。开启后只处理此后开始的面试；仅纳入已确认本人、最终校正且无明显异常的转写。不会默认存录音。</small></div><input aria-label="自动学习本人表达" type="checkbox" disabled={!loaded || busy} checked={workspace.autoLearn} onChange={(event) => { const autoLearn = event.target.checked; setWorkspace((current) => ({ ...current, autoLearn })); void run(() => window.interviewApi.speechStyle.configure({ autoLearn })) }} /></label>
      <section className="speech-support-card"><strong>添加本人表达样本</strong><p>至少3条不同的自然表达／本人改写／本人示例、合计300汉字才生成个人措辞版本。朗读文本不计入门槛；没有PCM计时不推断语速。</p>
        <label className="field"><span>样本类型</span><select aria-label="个人表达样本类型" value={sampleMode} onChange={(event) => { setSampleMode(event.target.value as SpeechSampleMode); setOwn(false) }}>{Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="field"><span>本人表达原文</span><textarea aria-label="本人表达样本" maxLength={3000} rows={5} placeholder="写下你自己自然说出或亲自改写的一段话。不要直接复制AI候选稿。" value={text} onChange={(event) => setText(event.target.value)} /><small>只提取句长及常用承接方式，原文保存在本机；不把示例内容当作简历事实。</small></label>
        {sampleMode !== 'read-aloud' && <label className="speech-own-confirm"><input aria-label="确认样本是本人表达" type="checkbox" checked={own} onChange={(event) => setOwn(event.target.checked)} />这段由我自行表达或实质改写，不是直接复制AI原稿。</label>}
        <button className="primary-button" disabled={!loaded || busy || !text.trim() || sampleMode !== 'read-aloud' && !own} onClick={() => void run(async () => { const next = await window.interviewApi.speechStyle.addSample({ mode: sampleMode, text, ownExpression: own }); setText(''); setOwn(false); return next })}>保存样本并本地学习</button>
      </section>
      <div className="prompt-basic-actions"><button className="secondary-button" disabled={!loaded || busy} onClick={() => void run(() => window.interviewApi.speechStyle.learn())}>重新学习当前样本</button><button className="secondary-button" disabled={busy} onClick={() => setClearOpen(true)}>清空个人表达</button></div>
    </> : tab === 'samples' ? <div className="speech-style-samples">
      {!workspace.samples.length && <p>还没有本人样本。开启自动学习或在“学习设置”添加本人示例。</p>}
      {samples.map((sample) => <article className="speech-support-card" key={sample.id}><header><strong>{labels[sample.mode]} · {sample.source === 'session' ? '面试转写' : '本人添加'}</strong><label><input aria-label={`纳入样本 ${sample.id}`} type="checkbox" checked={sample.included} disabled={busy} onChange={(event) => { const included = event.target.checked; setWorkspace((current) => ({ ...current, samples: current.samples.map((item) => item.id === sample.id ? { ...item, included } : item) })); void run(() => window.interviewApi.speechStyle.includeSample(sample.id, included)) }} />纳入学习</label></header><p>{sample.text}</p><small>{new Date(sample.createdAt).toLocaleString()}{sample.audioDurationMs ? ` · PCM片段${sample.audioDurationMs}ms` : ' · 无音频计时，不推断语速'}{sample.exclusionReason ? ` · ${sample.exclusionReason}` : ''}</small></article>)}
    </div> : <div className="speech-style-versions">
      {!workspace.versions.length && <p>达到3轮／300汉字的本人自然表达门槛后生成不可变版本。</p>}
      {versions.map((version) => <article className="speech-support-card" key={version.id}><header><strong>V{version.version} · {new Date(version.createdAt).toLocaleString()}{version.id === workspace.activeVersionId ? ' · 当前使用' : ''}</strong><button className="text-button" disabled={busy || version.id === workspace.activeVersionId} onClick={() => void run(() => window.interviewApi.speechStyle.activateVersion(version.id))}>使用此版本</button></header><p>{version.notes} · {version.profile.naturalTurnCount}轮 · {version.profile.chineseCharacters}汉字</p><details><summary>查看表达偏好与样本依据</summary><pre>{speechStyleContext(version)}</pre>{version.samples.map((ref) => <p key={ref.id}>{workspace.samples.find((sample) => sample.id === ref.id && sample.contentHash === ref.contentHash)?.text ?? '原样本不在当前工作区，不能重新采用此版本。'}</p>)}</details></article>)}
    </div>}
    {(tab === 'samples' || tab === 'versions') && maxPage > 0 && <div className="prompt-basic-actions"><button className="secondary-button" disabled={page <= 0} onClick={() => setPage((value) => value - 1)}>上一页</button><span>{page + 1}/{maxPage + 1}</span><button className="secondary-button" disabled={page >= maxPage} onClick={() => setPage((value) => value + 1)}>下一页</button></div>}
    {clearOpen && createPortal(<div className="document-preview-layer" role="presentation"><aside className="profile-revision-dialog" role="dialog" aria-modal="true" aria-label="清空个人表达确认"><header><h2>清空个人表达</h2><button className="text-button" onClick={() => setClearOpen(false)}>取消清空</button></header><div className="speech-style-clear-body"><p>将删除本人表达样本、风格版本及其本地恢复副本，并关闭自动学习。简历、JD、面试复盘、Prompt方案、密钥和离线模型保持不变。</p><button className="primary-button" disabled={busy} onClick={() => void run(async () => { const next = await window.interviewApi.speechStyle.clear(); setClearOpen(false); return next })}>确认清空个人表达</button></div></aside></div>, document.body)}
  </div>
}
