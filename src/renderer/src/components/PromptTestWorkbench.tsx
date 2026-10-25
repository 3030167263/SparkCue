import {
  AlertTriangle,
  Check,
  Clipboard,
  Eye,
  FileText,
  FlaskConical,
  LoaderCircle,
  Play,
  RotateCcw,
  Square,
  X
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRetainedState } from '../services/useRetainedState'
import { useDismissOnRouteLeave } from '../services/navigationHistory'
import { SpeechSupportCard } from './SpeechSupportCard'
import { pendingSpeechSupport } from '../../../shared/speechAnswer'
import { fingerprintContent } from '../../../shared/documentIdentity'
import type { SpeechAnswerSupport } from '../../../shared/types'
import { analyzeInterviewBinding } from '../../../shared/interviewBinding'
import { structureForDocument } from '../../../shared/documentStructure'
import type {
  AnswerFramework,
  AnswerLanguage,
  AnswerLength,
  GenerateAnswerRequest,
  GroundingLevel,
  InteractionMode,
  KnowledgeDocument,
  PromptExecutionTrace,
  PromptScheme,
  PromptSchemeVersion,
  StreamChunk
} from '../../../shared/types'
import { rankEvidence } from '../services/knowledge'
import { useAppStore } from '../store/appStore'
import { PromptTraceViewer } from './PromptTraceDialog'
import { purposeModel } from '../../../shared/modelCatalog'

type PromptSource = 'published' | 'draft'
type TestState = 'idle' | 'assembling' | 'streaming' | 'done' | 'cancelled' | 'error'

interface PromptTestWorkbenchProps {
  scheme: PromptScheme
  activeVersion?: PromptSchemeVersion
  source: PromptSource
}

const documentTypeLabels: Record<KnowledgeDocument['type'], string> = {
  resume: '简历',
  'job-description': 'JD',
  project: '项目资料',
  portfolio: '作品资料',
  other: '其他资料'
}

function documentLabel(document: KnowledgeDocument): string {
  return `${document.shortId ? `${document.shortId} · ` : ''}${document.name}`
}

function candidateContextFromDocuments(
  documents: KnowledgeDocument[],
  primaryResume: KnowledgeDocument | undefined,
  jobDescription: KnowledgeDocument | undefined,
  supplementary: KnowledgeDocument[]
): GenerateAnswerRequest['candidateContext'] | undefined {
  if (!primaryResume) return undefined
  const supplementaryResumes = supplementary.filter((document) => document.type === 'resume')
  if (jobDescription) {
    const analyzed = analyzeInterviewBinding(documents, {
      primaryResumeId: primaryResume.id,
      supplementaryResumeIds: supplementaryResumes.map((document) => document.id),
      jobDescriptionId: jobDescription.id,
      status: 'not-started'
    }).binding.analysis
    if (analyzed) {
      return {
        ...(analyzed.candidateName ? { name: analyzed.candidateName } : {}),
        facts: analyzed.candidateFacts,
        sourceDocumentIds: [primaryResume.id, ...supplementaryResumes.map((document) => document.id)]
      }
    }
  }

  const resumes = [primaryResume, ...supplementaryResumes]
  const facts = resumes.flatMap((document) => structureForDocument(document.content, document.type, document.metadata?.structure).blocks
    .map((block) => `${document.shortId || document.name} · ${block.title || '资料'}：${block.text.replace(/\s+/gu, ' ').trim().slice(0, 420)}`))
    .filter((fact) => !fact.endsWith('：'))
    .slice(0, 16)
  return { facts, sourceDocumentIds: resumes.map((document) => document.id) }
}

function testRequestId(): string {
  return `prompt-test-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export function PromptTestWorkbench({ scheme, activeVersion, source }: PromptTestWorkbenchProps): JSX.Element {
  const documents = useAppStore((state) => state.documents)
  const settings = useAppStore((state) => state.settings)
  const providers = useAppStore((state) => state.providers)
  const testModel = purposeModel({ settings, providers }, 'prompt-test')
  const snapshot = source === 'draft' && scheme.draft ? scheme.draft.snapshot : activeVersion?.snapshot
  const resumes = useMemo(() => documents.filter((document) => document.type === 'resume'), [documents])
  const jobDescriptions = useMemo(() => documents.filter((document) => document.type === 'job-description'), [documents])
  const [question, setQuestion] = useRetainedState(`prompt:${scheme.id}:test:question`, '请介绍一次最能体现岗位匹配度的项目经历。')
  const [role, setRole] = useRetainedState(`prompt:${scheme.id}:test:role`, '')
  const [mode, setMode] = useState<InteractionMode>('question')
  const [groundingLevel, setGroundingLevel] = useState<GroundingLevel>(snapshot?.groundingLevel ?? 5)
  const [answerLength, setAnswerLength] = useState<AnswerLength>(snapshot?.answerLength ?? 'standard')
  const [stage, setStage] = useState<'outline' | 'final'>('final')
  const [language, setLanguage] = useState<AnswerLanguage>('zh')
  const [framework, setFramework] = useState<AnswerFramework>('direct')
  const [transcriptContext, setTranscriptContext] = useRetainedState(`prompt:${scheme.id}:test:transcript`, '')
  const [resumeId, setResumeId] = useState('')
  const [jobDescriptionId, setJobDescriptionId] = useState('')
  const [supplementaryIds, setSupplementaryIds] = useState<string[]>([])
  const [state, setState] = useState<TestState>('idle')
  const [answer, setAnswer] = useState('')
  const [speechSupport, setSpeechSupport] = useState<SpeechAnswerSupport>()
  const [error, setError] = useState('')
  const [trace, setTrace] = useState<PromptExecutionTrace>()
  const [traceOpen, setTraceOpen] = useState(false)
  useDismissOnRouteLeave('settings', () => setTraceOpen(false))
  const [elapsedMs, setElapsedMs] = useState(0)
  const [notice, setNotice] = useState('')
  const requestIdRef = useRef('')
  const completedRequestRef = useRef<{ id: string; revision: string }>()
  const answerBufferRef = useRef('')
  const startedAtRef = useRef(0)

  useEffect(() => {
    if (!snapshot) return
    setGroundingLevel(snapshot.groundingLevel)
    setAnswerLength(snapshot.answerLength)
  }, [snapshot?.answerLength, snapshot?.groundingLevel, source])

  useEffect(() => {
    if (!resumes.some((document) => document.id === resumeId)) setResumeId(resumes[0]?.id ?? '')
    if (!jobDescriptions.some((document) => document.id === jobDescriptionId)) {
      const next = jobDescriptions[0]
      setJobDescriptionId(next?.id ?? '')
      if (next?.metadata?.jobDescription?.jobTitle) setRole(next.metadata.jobDescription.jobTitle)
    }
  }, [documents, jobDescriptionId, jobDescriptions, resumeId, resumes])

  useEffect(() => {
    const validIds = new Set(documents.map((document) => document.id))
    setSupplementaryIds((current) => current.filter((id) => validIds.has(id) && id !== resumeId && id !== jobDescriptionId))
  }, [documents, jobDescriptionId, resumeId])

  useEffect(() => window.interviewApi.llm.onChunk((chunk: StreamChunk) => {
    if (chunk.supportUpdate) {
      if (completedRequestRef.current?.id === chunk.requestId && completedRequestRef.current.revision === chunk.supportUpdate.configurationRevision && fingerprintContent(answerBufferRef.current.trim()) === chunk.supportUpdate.answerHash) setSpeechSupport(chunk.speechSupport)
      return
    }
    if (!requestIdRef.current || chunk.requestId !== requestIdRef.current) return
    if (chunk.text) {
      answerBufferRef.current += chunk.text
      setAnswer(answerBufferRef.current)
      setState('streaming')
    }
    if (!chunk.done) return
    if (chunk.promptTrace) { setTrace(chunk.promptTrace); completedRequestRef.current = { id: chunk.requestId, revision: chunk.promptTrace.versionId } }
    if (chunk.speechSupport) setSpeechSupport(chunk.speechSupport)
    setElapsedMs(Math.max(0, Date.now() - startedAtRef.current))
    requestIdRef.current = ''
    if (chunk.error) {
      setError(chunk.error)
      setState('error')
    } else {
      setState('done')
    }
  }), [])

  useEffect(() => () => {
    if (requestIdRef.current) void window.interviewApi.llm.cancel(requestIdRef.current)
  }, [])

  const primaryResume = resumes.find((document) => document.id === resumeId)
  const jobDescription = jobDescriptions.find((document) => document.id === jobDescriptionId)
  const supplementaryOptions = documents.filter((document) => document.id !== resumeId && document.id !== jobDescriptionId)
  const supplementary = documents.filter((document) => supplementaryIds.includes(document.id))
  const selectedDocuments = [primaryResume, jobDescription, ...supplementary].filter((document): document is KnowledgeDocument => Boolean(document))
  const busy = state === 'assembling' || state === 'streaming'

  const selectJobDescription = (id: string): void => {
    setJobDescriptionId(id)
    const document = jobDescriptions.find((item) => item.id === id)
    if (document?.metadata?.jobDescription?.jobTitle) setRole(document.metadata.jobDescription.jobTitle)
  }

  const toggleSupplementary = (id: string): void => {
    setSupplementaryIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  }

  const buildRequest = (requestId: string, inputReadyAt: number): GenerateAnswerRequest => {
    if (!snapshot || !activeVersion) throw new Error('当前方案没有可测试的版本。')
    const evidence = rankEvidence(question, selectedDocuments)
    const candidateContext = candidateContextFromDocuments(documents, primaryResume, jobDescription, supplementary)
    const preparedAt = Date.now()
    return {
      requestId,
      providerId: testModel.providerId,
      modelSelection: { ...testModel },
      stage,
      interactionMode: mode,
      dialogueAct: mode === 'chat' ? 'chat' : 'question',
      question: question.trim(),
      role: role.trim() || jobDescription?.metadata?.jobDescription?.jobTitle || '',
      answerLength,
      groundingLevel,
      transcriptContext: transcriptContext.trim(),
      evidence,
      materialContext: { documentIds: supplementary.filter((doc) => !['resume', 'job-description'].includes(doc.type)).map((doc) => doc.id), jobDescriptionId: jobDescription?.id ?? '' },
      candidateContext,
      customInstructions: '',
      language,
      framework,
      promptScheme: { schemeId: scheme.id, versionId: activeVersion.id, configurationRevision: currentPromptConfiguration(useAppStore.getState().promptWorkspace!, scheme.id)?.id },
      latencyContext: {
        origin: 'prompt-test',
        questionFinalizedAt: inputReadyAt,
        contextReadyAt: preparedAt,
        contextPreparationIssue: 'Prompt 测试使用手动输入，不包含音频与 ASR 阶段；资料检索和简历预扫描均计入上下文准备。'
      }
    }
  }

  const runTest = async (): Promise<void> => {
    if (!question.trim() || !snapshot || !activeVersion || busy) return
    const requestId = testRequestId()
    const request = buildRequest(requestId, Date.now())
    setState('assembling')
    setAnswer('')
    setSpeechSupport(snapshot?.naturalAnswer ? pendingSpeechSupport() : undefined)
    setError('')
    setNotice('')
    setTrace(undefined)
    setTraceOpen(false)
    setElapsedMs(0)
    answerBufferRef.current = ''
    requestIdRef.current = requestId
    startedAtRef.current = Date.now()
    try {
      const preview = await window.interviewApi.llm.preview({ source, request })
      if (requestIdRef.current !== requestId) return
      setTrace(preview)
      setSpeechSupport(preview.levelMeaning === 'specificity' ? pendingSpeechSupport() : undefined)
      setState('streaming')
      await window.interviewApi.llm.promptTest({ source, request })
    } catch (runError) {
      if (requestIdRef.current !== requestId) return
      requestIdRef.current = ''
      setError(runError instanceof Error ? runError.message : 'Prompt 测试启动失败。')
      setState('error')
    }
  }

  const cancelTest = async (): Promise<void> => {
    const requestId = requestIdRef.current
    if (!requestId) return
    requestIdRef.current = ''
    await window.interviewApi.llm.cancel(requestId)
    setElapsedMs(Math.max(0, Date.now() - startedAtRef.current))
    setState('cancelled')
    setNotice('测试生成已停止；已生成的内容和请求快照仍保留在本页。')
  }

  const resetTest = (): void => {
    if (requestIdRef.current) void window.interviewApi.llm.cancel(requestIdRef.current)
    requestIdRef.current = ''
    answerBufferRef.current = ''
    setState('idle')
    setAnswer('')
    setError('')
    setTrace(undefined)
    setSpeechSupport(undefined)
    setTraceOpen(false)
    setElapsedMs(0)
    setNotice('')
  }

  const copyAnswer = async (): Promise<void> => {
    if (!answer) return
    try {
      await navigator.clipboard.writeText(answer)
      setNotice('测试回答已复制。')
    } catch {
      setNotice('复制失败，请手动选择测试回答。')
    }
  }

  if (!snapshot || !activeVersion) {
    return <div className="prompt-test-unavailable"><AlertTriangle size={20} /><div><strong>当前方案没有可测试版本</strong><span>请先完成当前设置的自动保存，再进入测试。</span></div></div>
  }

  return (
    <div className="prompt-test-workspace">
      <AiTaskPanel purpose="prompt-test" />
      <header className="prompt-editor-heading">
        <div><span>安全沙盒</span><h3>Prompt 测试</h3><p>使用真实组装器和当前模型生成测试回答；结果只留在本页，不会写入面试记录或历史复盘。</p></div>
        <span className={`prompt-origin-badge ${source === 'draft' ? 'custom' : 'system'}`}>{source === 'draft' ? '历史草稿测试' : '测试当前已保存设置'}</span>
      </header>

      <div className="prompt-test-safety-note"><FlaskConical size={16} /><div><strong>点击生成会真实调用模型</strong><span>会消耗所选模型的 API 配额；API Key 不会进入 Prompt、测试结果或请求快照。</span></div></div>

      <section className="prompt-test-section" aria-labelledby="prompt-test-question-heading">
        <header><div><span className="eyebrow">测试输入</span><h4 id="prompt-test-question-heading">模拟本轮面试</h4></div><small>{testModel.providerId} · {testModel.modelId}</small></header>
        <div className="prompt-test-grid">
          <label className="field wide"><span>测试问题或聊天内容</span><textarea aria-label="Prompt 测试问题" aria-describedby="prompt-test-question-help" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="例如：请介绍一次你推动跨部门项目的经历。" /><small id="prompt-test-question-help">决定本次测试回答的核心内容；不会添加到正式转写。</small></label>
          <label className="field"><span>目标岗位</span><input aria-label="Prompt 测试目标岗位" aria-describedby="prompt-test-role-help" value={role} onChange={(event) => setRole(event.target.value)} placeholder="例如：AI 产品经理" /><small id="prompt-test-role-help">影响术语、侧重点和岗位匹配表达。</small></label>
          <label className="field"><span>对话模式</span><select aria-label="Prompt 测试对话模式" aria-describedby="prompt-test-mode-help" value={mode} onChange={(event) => setMode(event.target.value as InteractionMode)}><option value="question">提问 / 追问</option><option value="chat">聊天交流</option></select><small id="prompt-test-mode-help">{mode === 'question' ? '按面试答题规则生成直接答案。' : '按聊天辅助规则生成自然回应。'}</small></label>
          <label className="field"><span>资料约束</span><select aria-label="Prompt 测试资料约束" aria-describedby="prompt-test-grounding-help" value={groundingLevel} onChange={(event) => setGroundingLevel(Number(event.target.value) as GroundingLevel)}>{Array.from({ length: 10 }, (_, index) => (index + 1) as GroundingLevel).map((level) => <option key={level} value={level}>{level}/10 · {snapshot.groundingPrompts[level].name}</option>)}</select><small id="prompt-test-grounding-help">{snapshot.groundingPrompts[groundingLevel].description}</small></label>
          <label className="field"><span>回答种类</span><select aria-label="Prompt 测试回答种类" aria-describedby="prompt-test-length-help" value={answerLength} onChange={(event) => setAnswerLength(event.target.value as AnswerLength)}>{ANSWER_DETAIL_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select><small id="prompt-test-length-help">控制信息覆盖和表达结构，不代表生成耗时；深度方案仍受输出空间上限限制。</small></label>
          <label className="field"><span>输出阶段</span><select aria-label="Prompt 测试输出阶段" aria-describedby="prompt-test-stage-help" value={stage} onChange={(event) => setStage(event.target.value as 'outline' | 'final')}><option value="outline">回答骨架</option><option value="final">完整回答</option></select><small id="prompt-test-stage-help">{stage === 'outline' ? '只生成快速浏览的要点。' : '生成可直接参考的口述稿。'}</small></label>
          <label className="field"><span>语言</span><select aria-label="Prompt 测试语言" aria-describedby="prompt-test-language-help" value={language} onChange={(event) => setLanguage(event.target.value as AnswerLanguage)}><option value="zh">中文</option><option value="en">英文</option></select><small id="prompt-test-language-help">只改变回答表达语言，不修改资料原文。</small></label>
          <label className="field"><span>回答结构</span><select aria-label="Prompt 测试回答结构" aria-describedby="prompt-test-framework-help" value={framework} onChange={(event) => setFramework(event.target.value as AnswerFramework)}><option value="direct">直接回答</option><option value="star">STAR</option></select><small id="prompt-test-framework-help">{framework === 'direct' ? '先结论，再给依据和岗位关联。' : '按情境、任务、行动、结果组织。'}</small></label>
          <label className="field wide"><span>可选历史上下文</span><textarea aria-label="Prompt 测试历史上下文" aria-describedby="prompt-test-context-help" value={transcriptContext} onChange={(event) => setTranscriptContext(event.target.value)} placeholder="例如：上一轮讨论了项目背景，面试官现在继续追问个人贡献。" /><small id="prompt-test-context-help">用于测试追问、指代和多轮聊天；留空表示没有历史对话。</small></label>
        </div>
      </section>

      <section className="prompt-test-section" aria-labelledby="prompt-test-material-heading">
        <header><div><span className="eyebrow">本地资料</span><h4 id="prompt-test-material-heading">选择本次测试使用的资料</h4></div><small>已选择 {selectedDocuments.length} 份</small></header>
        <div className="prompt-test-material-grid">
          <label className="field"><span>主简历</span><select aria-label="Prompt 测试主简历" aria-describedby="prompt-test-resume-help" value={resumeId} onChange={(event) => setResumeId(event.target.value)}><option value="">不使用简历</option>{resumes.map((document) => <option key={document.id} value={document.id}>{documentLabel(document)}</option>)}</select><small id="prompt-test-resume-help">用于提取候选人姓名和真实经历事实。</small></label>
          <label className="field"><span>岗位 JD</span><select aria-label="Prompt 测试岗位 JD" aria-describedby="prompt-test-jd-help" value={jobDescriptionId} onChange={(event) => selectJobDescription(event.target.value)}><option value="">不使用 JD</option>{jobDescriptions.map((document) => <option key={document.id} value={document.id}>{documentLabel(document)}</option>)}</select><small id="prompt-test-jd-help">用于岗位匹配、职责和任职要求检索。</small></label>
        </div>
        <div className="prompt-test-supplementary">
          <div><strong>补充资料</strong><span>可多选其他简历、项目、作品或资料；只发送与测试问题检索匹配的片段。</span></div>
          {supplementaryOptions.length ? (
            <div className="prompt-test-document-list">
              {supplementaryOptions.map((document) => (
                <label key={document.id} className={supplementaryIds.includes(document.id) ? 'selected' : ''}>
                  <input type="checkbox" checked={supplementaryIds.includes(document.id)} onChange={() => toggleSupplementary(document.id)} />
                  <FileText size={14} />
                  <span><strong>{documentLabel(document)}</strong><small>{documentTypeLabels[document.type]}</small></span>
                </label>
              ))}
            </div>
          ) : <div className="prompt-test-no-documents">资料库中没有其他可选资料。</div>}
        </div>
      </section>

      <div className="prompt-test-actions">
        <button className="primary-button" disabled={busy || !question.trim()} onClick={() => void runTest()}>{state === 'assembling' ? <LoaderCircle className="spin" size={15} /> : <Play size={15} />}{state === 'assembling' ? '正在组装请求…' : state === 'streaming' ? '正在生成…' : '生成测试回答'}</button>
        {busy && <button className="danger-button" onClick={() => void cancelTest()}><Square size={14} />停止生成</button>}
        {(answer || trace || error) && <button className="secondary-button" disabled={busy} onClick={resetTest}><RotateCcw size={14} />重新测试</button>}
        <span>测试不会写入面试复盘或用户画像。</span>
      </div>

      <section className={`prompt-test-result ${state}`} aria-live="polite">
        <header>
          <div>
            {state === 'assembling' || state === 'streaming' ? <LoaderCircle className="spin" size={17} /> : state === 'done' ? <Check size={17} /> : state === 'error' ? <AlertTriangle size={17} /> : state === 'cancelled' ? <Square size={15} /> : <FlaskConical size={17} />}
            <span><strong>{state === 'idle' ? '等待开始测试' : state === 'assembling' ? '正在准备真实请求' : state === 'streaming' ? '模型正在流式生成' : state === 'done' ? '测试回答已完成' : state === 'cancelled' ? '测试生成已停止' : '测试失败'}</strong><small>{elapsedMs ? `用时 ${(elapsedMs / 1000).toFixed(1)} 秒` : source === 'draft' ? '本次将测试未发布草稿。' : '本次将测试当前已保存的设置。'}</small></span>
          </div>
          <div className="prompt-test-result-actions">
            {answer && <button className="secondary-button" onClick={() => void copyAnswer()}><Clipboard size={13} />复制回答</button>}
            {trace && <button className="secondary-button" aria-expanded={traceOpen} onClick={() => setTraceOpen((open) => !open)}>{traceOpen ? <X size={13} /> : <Eye size={13} />}{traceOpen ? '收起 AI 请求' : '查看本次 AI 请求'}</button>}
          </div>
        </header>
        {error && <div className="prompt-test-error"><AlertTriangle size={14} />{error}</div>}
        {answer ? <pre>{answer}</pre> : state === 'idle' ? <p>配置测试问题和资料后点击“生成测试回答”。系统会先展示最终请求快照，再调用模型。</p> : state === 'assembling' ? <p>正在使用与正式面试相同的组装器生成模块和脱敏请求…</p> : state === 'streaming' ? <p>已发送请求，等待模型返回第一个文字片段…</p> : null}
        {notice && <div className="prompt-test-notice">{notice}</div>}
        {speechSupport && <SpeechSupportCard support={speechSupport} />}
      </section>

      {traceOpen && trace && <div className="prompt-test-trace"><PromptTraceViewer trace={trace} /></div>}
    </div>
  )
}
import { AiTaskPanel } from './AiTaskPanel'
import { currentPromptConfiguration } from '../../../shared/promptConfiguration'
import { ANSWER_DETAIL_OPTIONS } from "../../../shared/answerDetail"
