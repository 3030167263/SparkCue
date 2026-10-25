import { useEffect, useRef, useState } from 'react'
import type { PromptDesignInput, PromptDesignStatus } from '../../../shared/promptDesign'
import { useAppStore } from '../store/appStore'
import { AiTaskPanel } from './AiTaskPanel'
import { effectivePromptSnapshot } from '../../../shared/promptConfiguration'
import { useRetainedState } from '../services/useRetainedState'

let retained: { input: PromptDesignInput; status?: PromptDesignStatus } | undefined
export function PromptDesignWorkbench({ beforeStart }: { beforeStart(): Promise<boolean> }): JSX.Element {
  const documents = useAppStore((state) => state.documents)
  const workspace = useAppStore((state) => state.promptWorkspace)
  const [ids, setIds] = useRetainedState<string[]>('prompt:design:documents', retained?.input.documentIds ?? [])
  const [role, setRole] = useRetainedState('prompt:design:role', retained?.input.role ?? '')
  const [preferences, setPreferences] = useRetainedState('prompt:design:preferences', retained?.input.preferences ?? '')
  const [input, setInput] = useState<PromptDesignInput | undefined>(retained?.input)
  const [status, setStatus] = useState<PromptDesignStatus | undefined>(retained?.status)
  const [message, setMessage] = useState('选择本场资料，由 AI 分析后编写专属规则；不会自动替换现有设置。')
  const [applying, setApplying] = useState(false)
  const mounted = useRef(true)
  const resultHeading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (status?.phase === 'ready') resultHeading.current?.scrollIntoView({ block: 'start', behavior: 'auto' }) }, [status?.phase, status?.requestId])
  useEffect(() => {
    if (retained && retained.input.documentIds.some((id) => !documents.some((doc) => doc.id === id))) { retained = undefined; setInput(undefined); setStatus(undefined); setIds([]); setMessage('原资料范围已变更或删除，旧规则候选未继续展示，请重新选择。') }
  }, [documents])
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    if (retained) return
    let active = true
    void window.interviewApi.aiTasks.list().then((tasks) => {
      const old = tasks.find((task) => task.purpose === 'prompt-design' && task.result)?.result as PromptDesignStatus | undefined
      if (active && old?.result?.input) { retained = { input: old.result.input, status: old }; setInput(old.result.input); setStatus(old); setIds(old.result.input.documentIds); setRole(old.result.input.role); setPreferences(old.result.input.preferences) }
    }).catch(() => undefined)
    return () => { active = false }
  }, [])
  const busy = status?.phase === 'analysing' || status?.phase === 'composing'
  useEffect(() => {
    if (!input) return
    let active = true
    const read = async () => { try { const next = await window.interviewApi.prompts.designStatus(input.requestId); if (active) { setStatus(next); retained = { input, status: next } } } catch { /* Retain truthful last status. */ } }
    void read(); const timer = window.setInterval(() => void read(), 700)
    return () => { active = false; window.clearInterval(timer) }
  }, [input?.requestId])
  const toggle = (id: string) => setIds((old) => old.includes(id) ? old.filter((item) => item !== id) : [...old, id])
  const start = async () => {
    if (!(await beforeStart())) { setMessage('请先完成当前配置保存；现有输入保留。'); return }
    await useAppStore.getState().persist(true)
    const next = { requestId: crypto.randomUUID(), documentIds: ids, role, preferences }
    const initial: PromptDesignStatus = { requestId: next.requestId, phase: 'analysing', completedChunks: 0, totalChunks: 0, message: '正在核对资料范围，尚未声称模型已响应。' }
    retained = { input: next, status: initial }; setInput(next); setStatus(initial)
    const result = await window.interviewApi.prompts.design(next)
    retained = { input: next, status: result }; if (mounted.current) setStatus(result)
  }
  const apply = async () => {
    if (!input) return
    setApplying(true)
    try {
      if (!(await beforeStart())) throw new Error('当前配置尚未保存。')
      const result = await window.interviewApi.prompts.applyDesign(input)
      useAppStore.setState({ promptWorkspace: result.workspace, settings: result.settings })
      setMessage('已采用，下次回答生效；当前回答不会中断。可到“上下文与输出”编辑、停用或移除此策略。')
    } catch (error) { setMessage(String(error)) } finally { setApplying(false) }
  }
  const changed = Boolean(input && (JSON.stringify(input.documentIds) !== JSON.stringify(ids) || input.role !== role || input.preferences !== preferences))
  const adopted = Boolean(workspace && status?.result && effectivePromptSnapshot(workspace).modules.some((module) => module.id === 'ai-interview-strategy' && module.enabled && module.content === status.result!.prompt))
  return <section className="prompt-design-workbench" aria-label="AI 帮我写规则">
    <h3>让 AI 根据本场资料写规则</h3>
    <p>逐块读完选中的简历、唯一 JD 和补充材料，分析岗位重点、可能追问、聊天策略与缺口，再生成可编辑规则。材料与推断不等于本人经历；不会自动发言。</p>
    <AiTaskPanel purpose="prompt-design" />
    <div className="prompt-design-fields"><label className="field"><span>本场目标岗位</span><input aria-label="AI 写规则目标岗位" value={role} placeholder="例如：AI 产品经理 · 实习" onChange={(event) => setRole(event.target.value)} /><small>影响专业术语和岗位匹配，不改变个人事实。</small></label>
      <label className="field"><span>希望怎样表达（选填）</span><textarea aria-label="AI 写规则表达偏好" value={preferences} placeholder="例如：短句、自然一点；追问突出我的判断，不复述整个项目。" rows={3} onChange={(event) => setPreferences(event.target.value)} /><small>描述偏好即可，不需要自己写 Prompt。</small></label></div>
    <fieldset className="prompt-design-documents"><legend>AI 将读取的资料（只有勾选的会发送）</legend>
      {!documents.length && <p>请先在资料库导入简历与 JD。</p>}
      <label className="field"><span>本场 JD · 必选一份</span><select aria-label="AI 写规则 JD" value={ids.find((id) => documents.some((doc) => doc.id === id && doc.type === 'job-description')) ?? ''} onChange={(event) => setIds((old) => [...old.filter((id) => !documents.some((doc) => doc.id === id && doc.type === 'job-description')), ...(event.target.value ? [event.target.value] : [])])}><option value="">选择本场岗位 JD</option>{documents.filter((doc) => doc.type === 'job-description').map((doc) => <option key={doc.id} value={doc.id}>{doc.name}</option>)}</select></label>
      {(['resume', 'materials'] as const).map((kind) => <div key={kind}><strong>{kind === 'resume' ? '简历 · 至少一份' : '补充材料 · 可多选'}</strong>{documents.filter((doc) => kind === 'resume' ? doc.type === 'resume' : !['resume', 'job-description'].includes(doc.type)).map((doc) => <label className="prompt-design-document" key={doc.id}><input type="checkbox" aria-label={`AI 分析资料 ${doc.name}`} checked={ids.includes(doc.id)} onChange={() => toggle(doc.id)} /><span>{doc.name}<small>{doc.content.length.toLocaleString()} 字符 · 完整分块覆盖</small></span></label>)}</div>)}
    </fieldset>
    <p>已选 {ids.length} 份，共 {documents.filter((doc) => ids.includes(doc.id)).reduce((sum, doc) => sum + doc.content.length, 0).toLocaleString()} 字符。每 6000 字符一块，另加一次整合调用（最多 40 块）。真实模型可能收费，只在点击后调用。</p>
    <div className="prompt-flat-actions"><button disabled={busy} onClick={() => void start().catch((error) => { setMessage(String(error)); setStatus((old) => old ? { ...old, phase: 'failed', message: String(error) } : undefined) })}>{busy ? '正在生成规则…' : '分析所选资料并生成规则'}</button>{busy && input && <button onClick={() => void window.interviewApi.prompts.cancelDesign(input.requestId)}>取消本次分析</button>}</div>
    <p role="status">{status?.message ?? message}</p>{busy && <progress aria-label="AI 写规则覆盖进度" value={status?.totalChunks ? status.completedChunks : undefined} max={status?.totalChunks || undefined} />}
    {status?.result && <><h4 ref={resultHeading}>分析与规则预览 · {adopted ? '已采用' : '需明确采用'}</h4><p>{status.result.summary}</p><ul>{status.result.focus.map((item, index) => <li key={index}>{item}</li>)}</ul><h4>待核实与准备缺口</h4><ul>{status.result.risks.map((item, index) => <li key={index}>{item}</li>)}</ul>
      <pre className="prompt-design-result">{status.result.prompt}</pre><details><summary>原文覆盖与脱敏请求</summary>{status.result.coverage.map((doc) => <p key={doc.documentId}>{doc.name}：{doc.characters} 字符 / {doc.chunks} 块</p>)}<pre>{JSON.stringify(status.result.requests, null, 2)}</pre></details>
      {changed && <p className="notice">输入已变化，此结果对应上次资料；请重新生成后再采用。</p>}
      <div className="prompt-flat-actions"><button disabled={busy || applying || changed || adopted} onClick={() => void apply()}>{applying ? '正在保存…' : adopted ? '已采用为本场回答策略' : '采用为本场回答策略'}</button><button onClick={() => void navigator.clipboard.writeText(status.result!.prompt).then(() => setMessage('规则已复制。'), () => setMessage('复制失败，可手动选择规则原文。'))}>复制 AI 规则</button></div><p role="status">{message}</p></>}
  </section>
}
