import { cloneElement, useId, useState, type ReactElement } from 'react'
import type { AnswerFramework, AnswerLanguage, AnswerLength, GroundingLevel, InteractionMode, PromptExecutionTrace, PromptWorkspace } from '../../../shared/types'
import { currentPromptConfiguration, effectivePromptSnapshot } from '../../../shared/promptConfiguration'
import { PromptTraceViewer } from './PromptTraceDialog'
import { useRetainedState } from '../services/useRetainedState'

function Field({ label, help, children }: { label: string; help: string; children: ReactElement<{ 'aria-describedby'?: string }> }): JSX.Element {
  const id = useId()
  return <label className="field"><span>{label}</span>{cloneElement(children, { 'aria-describedby': id })}<small id={id}>{help}</small></label>
}
export function PromptPreviewWorkbench({ workspace }: { workspace: PromptWorkspace }): JSX.Element {
  const snapshot = effectivePromptSnapshot(workspace)
  const [question, setQuestion] = useRetainedState(`prompt:${workspace.currentSchemeId}:preview:question`, '请介绍一下你最相关的项目经历。')
  const [role, setRole] = useRetainedState(`prompt:${workspace.currentSchemeId}:preview:role`, '产品经理')
  const [mode, setMode] = useState<InteractionMode>('question')
  const [level, setLevel] = useState<GroundingLevel>(snapshot.groundingLevel)
  const [length, setLength] = useState<AnswerLength>(snapshot.answerLength)
  const [stage, setStage] = useState<'outline' | 'final'>('final')
  const [language, setLanguage] = useState<AnswerLanguage>('zh')
  const [framework, setFramework] = useState<AnswerFramework>('direct')
  const [facts, setFacts] = useRetainedState(`prompt:${workspace.currentSchemeId}:preview:facts`, '')
  const [evidence, setEvidence] = useState('')
  const [history, setHistory] = useState('')
  const [trace, setTrace] = useState<PromptExecutionTrace>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const preview = async (): Promise<void> => {
    setBusy(true); setError('')
    try {
      const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)!
      setTrace(await window.interviewApi.llm.preview({ source: 'published', request: {
        requestId: `preview-${Date.now()}`, providerId: snapshot.model.providerId, question, role, stage, interactionMode: mode,
        answerLength: length, groundingLevel: level, language, framework, customInstructions: '', transcriptContext: history,
        candidateContext: { facts: facts.split('\n').filter((item) => item.trim()), sourceDocumentIds: facts.trim() ? ['preview-resume'] : [] },
        evidence: evidence.trim() ? [{ documentId: 'preview-jd', documentName: '预览资料（非正式资料）', documentType: 'job-description', quote: evidence, score: 1 }] : [],
        promptScheme: { schemeId: scheme.id, versionId: scheme.activeVersionId, configurationRevision: currentPromptConfiguration(workspace)?.id }
      } }))
    } catch (error) { setError(String(error)) } finally { setBusy(false) }
  }
  return <div className="prompt-preview-flat">
    <h3>AI 将看到什么</h3><p>这里只影响本次预览，不调用模型，也不会修改正式面试配置。已展示的快照不会随输入变化，需重新点击查看。</p>
    <h4>本轮场景</h4><div className="form-grid">
      <Field label="当前问题" help="决定 AI 本轮需要回答或承接的核心内容。"><textarea aria-label="预览当前问题" rows={3} value={question} placeholder="例如：说说你在这个项目中的具体贡献。" onChange={(event) => setQuestion(event.target.value)} /></Field>
      <Field label="目标岗位" help="影响术语、回答重点和岗位匹配方向，不改变简历事实。"><input aria-label="预览目标岗位" value={role} placeholder="例如：AI 产品经理" onChange={(event) => setRole(event.target.value)} /></Field>
      <Field label="对话模式" help="提问模式生成直接答案；聊天模式提供自然交流建议。"><select aria-label="预览对话模式" value={mode} onChange={(event) => setMode(event.target.value as InteractionMode)}><option value="question">提问</option><option value="chat">聊天</option></select></Field>
    </div><h4>回答控制</h4><div className="form-grid">
      <Field label="本次档位" help={`${snapshot.groundingPrompts[level].description} 只改变本次资料使用与表达边界，不确认新的个人事实。`}><select aria-label="预览资料约束" value={level} onChange={(event) => setLevel(Number(event.target.value) as GroundingLevel)}>{Object.values(snapshot.groundingPrompts).map((item) => <option key={item.level} value={item.level}>{item.level} · {item.name}</option>)}</select></Field>
      <Field label="回答种类" help="控制信息覆盖与展开方式：一句直答、要点、自然作答、展开、深度或自适应；不改变事实权限。"><select aria-label="预览回答种类" value={length} onChange={(event) => setLength(event.target.value as AnswerLength)}>{ANSWER_DETAIL_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></Field>
      <Field label="输出阶段" help="骨架用于快速浏览回答方向；完整回答提供可参考的口述稿。"><select aria-label="预览输出阶段" value={stage} onChange={(event) => setStage(event.target.value as typeof stage)}><option value="outline">骨架</option><option value="final">完整回答</option></select></Field>
      <Field label="语言" help="仅控制回答语言，不修改或翻译原始资料。"><select aria-label="预览语言" value={language} onChange={(event) => setLanguage(event.target.value as AnswerLanguage)}><option value="zh">中文</option><option value="en">英文</option></select></Field>
      <Field label="回答结构" help="直接回答采用结论优先；STAR 用于经历型问题，强调情境、行动和结果。"><select aria-label="预览回答结构" value={framework} onChange={(event) => setFramework(event.target.value as AnswerFramework)}><option value="direct">直接回答</option><option value="star">STAR</option></select></Field>
    </div><h4>测试资料（不写入资料库）</h4><div className="form-grid">
      <Field label="示例简历事实" help="这些文字作为本次预览的候选人事实；请只填真实内容，不写入正式资料库。"><textarea aria-label="预览简历事实" rows={4} value={facts} placeholder="例如：负责需求访谈，整理用户反馈。每行一条。" onChange={(event) => setFacts(event.target.value)} /></Field>
      <Field label="示例 JD / 检索资料" help="用于岗位匹配和答案支撑，不修改正式 JD，也不自动认定为本人经历。"><textarea aria-label="预览 JD 检索资料" rows={4} value={evidence} placeholder="例如：岗位要求具备跨团队协作与数据分析能力。" onChange={(event) => setEvidence(event.target.value)} /></Field>
      <Field label="最近对话" help="帮助理解这句话承接的背景和追问，不增加已经发生的个人事实。"><textarea aria-label="预览最近对话" rows={3} value={history} placeholder="例如：上一轮讨论了项目目标，面试官接着问个人贡献。" onChange={(event) => setHistory(event.target.value)} /></Field>
    </div><button className="primary-button" disabled={busy || !question.trim()} onClick={() => void preview()}>{busy ? '正在组装（不联网）' : '查看 AI 将收到的内容'}</button>{error && <p role="alert">{error}</p>}{trace && <PromptTraceViewer trace={trace} />}
  </div>
}
import { ANSWER_DETAIL_OPTIONS } from "../../../shared/answerDetail"
