import { NaturalPreparationSettings } from './NaturalPreparationSettings'
import { navigateSparkCue } from '../services/navigation'
import {
  AlertTriangle,
  Bot,
  Check,
  Copy,
  FileText,
  History,
  Eye,
  FlaskConical,
  Layers3,
  LoaderCircle,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Settings2,
  ShieldAlert,
  Trash2,
  X
} from 'lucide-react'
import { useState } from 'react'
import { preparePromptQuickApply } from '../../../shared/promptQuickApply'
import { createPortal } from 'react-dom'
import {
  activePromptScheme,
  activePromptSnapshot,
  deletePromptModuleDraft,
  ensureEditablePromptDraft,
  insertStandardGroundingTemplate,
  latestSystemPromptSnapshot,
  restoreGroundingPromptDefault,
  restorePromptModuleDefault,
  updateGroundingPromptDraft,
  updatePromptModuleDraft,
  validateGroundingPrompt,
  validatePromptModule
} from '../../../shared/promptEditing'
import {
  copyCurrentPromptScheme,
  createPromptScheme,
  deletePromptScheme,
  promptSchemeAvailability,
  renamePromptScheme,
  updatePromptSchemeConfigurationDraft
} from '../../../shared/promptSchemes'
import {
  copyPromptSchemeVersion,
  deletePromptSchemeVersion,
  discardPromptSchemeDraft,
  promptSchemeVersions,
  publishPromptSchemeVersion,
  restorePromptSchemeVersionToDraft,
  setPromptSchemeActiveVersion,
  summarizePromptVersionChanges
} from '../../../shared/promptVersions'
import type {
  AnswerFramework,
  AnswerLanguage,
  AnswerLength,
  GroundingLevel,
  InteractionMode,
  PromptExecutionTrace,
  PromptModule,
  PromptSchemeVersion,
  PromptWorkspace
} from '../../../shared/types'
import { useAppStore } from '../store/appStore'
import { PromptTraceViewer } from './PromptTraceDialog'
import { PromptTestWorkbench } from './PromptTestWorkbench'
import { installNaturalAnswerScheme, NATURAL_SCHEME_ID, naturalDefaultSnapshot } from '../../../shared/prompts/naturalAnswerPrompts'

type PromptEditorArea = 'overview' | 'grounding' | 'modules' | 'preview' | 'test' | 'history'
type SchemeDialog = { mode: 'create' | 'copy' | 'rename' | 'delete'; schemeId?: string } | null
type VersionDialog = { mode: 'publish' | 'copy' | 'restore' | 'delete' | 'discard'; versionId?: string } | null

const dimensionLabels: Array<[keyof ReturnType<typeof activePromptSnapshot>['groundingPrompts'][GroundingLevel]['dimensions'], string]> = [
  ['materialPriority', '资料优先'],
  ['externalKnowledgeUsage', '外部知识'],
  ['inferenceLevel', '推演程度'],
  ['answerExpansion', '回答扩展'],
  ['expressionFreedom', '表达自由']
]

const categoryLabels: Record<PromptModule['category'], string> = {
  system: '助手身份',
  grounding: '资料规则',
  answer: '回答行为',
  output: '输出方式',
  context: '运行时上下文'
}

const answerLengthLabels = {
  brief: '简短提示',
  standard: '标准 · 30 秒',
  detailed: '详细 · 60 秒'
} as const

const versionChangeLabels = {
  rules: '回答规则',
  model: '模型配置',
  answer: '输出方式',
  grounding: '资料约束'
} as const

function formatVersionTime(timestamp: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(timestamp)
}

export function PromptSettingsView(): JSX.Element {
  const workspace = useAppStore((state) => state.promptWorkspace)
  const loading = useAppStore((state) => state.promptWorkspaceLoading)
  const loadError = useAppStore((state) => state.promptWorkspaceError)
  const setWorkspace = useAppStore((state) => state.setPromptWorkspace)
  const saveWorkspace = useAppStore((state) => state.savePromptWorkspace)
  const applyWorkspace = useAppStore((state) => state.applyPromptWorkspace)
  const reloadWorkspace = useAppStore((state) => state.reloadPromptWorkspace)
  const providers = useAppStore((state) => state.providers)
  const settings = useAppStore((state) => state.settings)
  const [area, setArea] = useState<PromptEditorArea>('overview')
  const [level, setLevel] = useState<GroundingLevel>(5)
  const [moduleId, setModuleId] = useState('assistant-role')
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [message, setMessage] = useState('')
  const [schemeDialog, setSchemeDialog] = useState<SchemeDialog>(null)
  const [schemeName, setSchemeName] = useState('')
  const [schemeBusy, setSchemeBusy] = useState(false)
  const [versionId, setVersionId] = useState('')
  const [versionDialog, setVersionDialog] = useState<VersionDialog>(null)
  const [versionNotes, setVersionNotes] = useState('')
  const [versionCopyName, setVersionCopyName] = useState('')
  const [previewSource, setPreviewSource] = useState<'published' | 'draft'>('published')
  const [previewQuestion, setPreviewQuestion] = useState('请介绍一下你最相关的项目经历。')
  const [previewRole, setPreviewRole] = useState('产品经理')
  const [previewMode, setPreviewMode] = useState<InteractionMode>('question')
  const [previewStage, setPreviewStage] = useState<'outline' | 'final'>('final')
  const [previewLevel, setPreviewLevel] = useState<GroundingLevel>(5)
  const [previewLength, setPreviewLength] = useState<AnswerLength>('standard')
  const [previewLanguage, setPreviewLanguage] = useState<AnswerLanguage>('zh')
  const [previewFramework, setPreviewFramework] = useState<AnswerFramework>('direct')
  const [previewFacts, setPreviewFacts] = useState('项目经历：负责智能体产品的需求拆解与验证。')
  const [previewEvidence, setPreviewEvidence] = useState('岗位职责：负责 AI 产品规划、跨团队协作和效果验证。')
  const [previewTrace, setPreviewTrace] = useState<PromptExecutionTrace>()
  const [previewBusy, setPreviewBusy] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const [basicDraftAcknowledged, setBasicDraftAcknowledged] = useState(false)
  const [legacyResolved, setLegacyResolved] = useState(false)

  if (loading) {
    return <section className="settings-section panel prompt-loading"><LoaderCircle className="spin" size={20} /><strong>正在加载 AI 回答规则…</strong></section>
  }
  if (!workspace || loadError) {
    return (
      <section className="settings-section panel prompt-loading error">
        <AlertTriangle size={20} />
        <div><strong>Prompt 工作区无法加载</strong><p>{loadError ?? '没有可用的 Prompt 工作区。'}</p></div>
        <button className="secondary-button" onClick={() => void reloadWorkspace()}>重新加载</button>
      </section>
    )
  }

  const scheme = activePromptScheme(workspace)
  const snapshot = activePromptSnapshot(workspace)
  const systemSnapshot = snapshot.naturalAnswer ? naturalDefaultSnapshot(snapshot.model, snapshot.naturalAnswer.preparationModel) : latestSystemPromptSnapshot(workspace)
  const naturalMode = Boolean(snapshot.naturalAnswer)
  const levelLabel = naturalMode ? '表达档位' : '资料约束'
  const activeVersion = workspace.versions.find((item) => item.id === scheme.activeVersionId && item.schemeId === scheme.id)
  const publishedSnapshot = activeVersion?.snapshot ?? snapshot
  const versions = promptSchemeVersions(workspace, scheme.id)
  const selectedVersion = versions.find((item) => item.id === versionId) ?? activeVersion ?? versions[0]
  const previousVersion = selectedVersion
    ? versions.find((item) => item.version < selectedVersion.version)
    : undefined
  const selectedVersionChanges = selectedVersion && previousVersion
    ? summarizePromptVersionChanges(previousVersion.snapshot, selectedVersion.snapshot)
    : []
  const draftChanges = scheme.draft && activeVersion
    ? summarizePromptVersionChanges(activeVersion.snapshot, scheme.draft.snapshot)
    : []
  const preset = snapshot.groundingPrompts[level]
  const systemPreset = systemSnapshot.groundingPrompts[level]
  const groundingWarnings = naturalMode ? (preset.prompt.trim() ? [] : [{ code: 'empty', severity: 'advisory' as const, message: '表达档位为空，本轮将缺少具体程度说明。' }]) : validateGroundingPrompt(preset.prompt)
  const moduleIds = Array.from(new Set([
    ...systemSnapshot.modules.map((item) => item.id),
    ...snapshot.modules.map((item) => item.id)
  ]))
  const selectedModule = snapshot.modules.find((item) => item.id === moduleId)
  const systemModule = systemSnapshot.modules.find((item) => item.id === moduleId)
  const moduleWarnings = selectedModule ? validatePromptModule(selectedModule) : []
  const editable = scheme.source === 'user-custom'
  const legacyRequirementsDiffer = Boolean(settings.customInstructions.trim()) && settings.customInstructions.trim() !== (snapshot.modules.find((m) => m.id === 'user-instructions')?.content.trim() ?? '')
  const configuredProvider = providers.find((item) => item.id === publishedSnapshot.model.providerId)
  const schemeStatus = promptSchemeAvailability(workspace, scheme.id, providers)
  const runtimeProvider = providers.find((item) => item.id === settings.activeProviderId)
  const runtimeApplied = settings.activeProviderId === publishedSnapshot.model.providerId
    && settings.answerLength === publishedSnapshot.answerLength
    && settings.groundingLevel === publishedSnapshot.groundingLevel
    && runtimeProvider?.model === publishedSnapshot.model.model
    && runtimeProvider?.temperature === publishedSnapshot.model.temperature
    && runtimeProvider?.maxOutputTokens === publishedSnapshot.model.maxOutputTokens

  const apply = (operation: () => PromptWorkspace): void => {
    try {
      setWorkspace(operation())
      setSaveState('idle')
      setMessage('修改仅存在于当前草稿，点击“保存草稿”后才会写入本机。')
    } catch (error) {
      setSaveState('error')
      setMessage(error instanceof Error ? error.message : 'Prompt 修改失败。')
    }
  }

  const startEditing = (): void => {
    apply(() => ensureEditablePromptDraft(workspace))
    setMessage('已从系统方案创建“我的 Prompt 方案”。系统默认模板保持不变。')
  }

  const saveDraft = async (): Promise<void> => {
    setSaveState('saving')
    setMessage('')
    try {
      await saveWorkspace(workspace)
      setSaveState('saved')
      setMessage('草稿已保存到本机。它尚未发布为新版本，不会改变正式面试回答。')
    } catch (error) {
      setSaveState('error')
      setMessage(error instanceof Error ? error.message : 'Prompt 草稿保存失败。')
    }
  }

  const copyText = async (content: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(content)
      setMessage('Prompt 已复制到剪贴板。')
    } catch {
      setMessage('复制失败，请在编辑框中手动选择并复制。')
    }
  }

  const enableNaturalScheme = async (): Promise<void> => {
    setSchemeBusy(true)
    try {
      const live = { ...publishedSnapshot.model, maxOutputTokens: Math.max(1536, publishedSnapshot.model.maxOutputTokens), model: publishedSnapshot.model.providerId === 'deepseek' ? 'deepseek-flash' : publishedSnapshot.model.model }
      const deepseek = providers.find((item) => item.id === 'deepseek' && item.enabled)
      const prep = live.providerId === 'mock' ? { ...live, maxOutputTokens: 8192 } : deepseek
        ? { providerId: deepseek.id, model: 'deepseek-v4-pro', temperature: .25, maxOutputTokens: 8192 } : { ...live, maxOutputTokens: 8192 }
      const installed = installNaturalAnswerScheme(workspace, live, prep)
      await saveWorkspace(installed)
      await applyWorkspace(installed, NATURAL_SCHEME_ID)
      setMessage('已启用自然口语方案：十档控制具体→发散；新方案输出上限至少1536 Token，为正文后的核实清单留余量，口述时长不变。旧方案和版本保留。')
    } catch (error) { setMessage(error instanceof Error ? error.message : '自然口语方案未能启用。') }
    finally { setSchemeBusy(false) }
  }

  const openSchemeDialog = (mode: NonNullable<SchemeDialog>['mode'], schemeId = scheme.id): void => {
    const target = workspace.schemes.find((item) => item.id === schemeId)
    setSchemeDialog({ mode, schemeId })
    setSchemeName(mode === 'rename'
      ? target?.name ?? ''
      : mode === 'copy'
        ? `${target?.name ?? scheme.name} 副本`
        : `我的 AI 方案 ${workspace.schemes.filter((item) => item.source === 'user-custom').length + 1}`)
    setMessage('')
  }

  const runActivation = async (target: PromptWorkspace, schemeId = target.currentSchemeId, success = 'AI 方案已应用到实时面试。'): Promise<void> => {
    setLegacyResolved(false)
    setBasicDraftAcknowledged(false)
    setSchemeBusy(true)
    setSaveState('saving')
    setMessage('正在校验模型并同步方案配置…')
    try {
      await applyWorkspace(target, schemeId)
      setSaveState('saved')
      setMessage(success)
    } catch (error) {
      setSaveState('error')
      setMessage(error instanceof Error ? error.message : 'AI 方案应用失败，原运行配置保持不变。')
    } finally {
      setSchemeBusy(false)
    }
  }

  const submitSchemeDialog = async (): Promise<void> => {
    if (!schemeDialog) return
    setSchemeBusy(true)
    try {
      if (schemeDialog.mode === 'rename') {
        const renamed = renamePromptScheme(workspace, schemeDialog.schemeId ?? scheme.id, schemeName)
        await saveWorkspace(renamed)
        setSaveState('saved')
        setMessage('方案名称已保存；历史版本名称不会被改写。')
      } else if (schemeDialog.mode === 'delete') {
        const deleted = deletePromptScheme(workspace, schemeDialog.schemeId ?? scheme.id)
        await applyWorkspace(deleted)
        setSaveState('saved')
        setMessage('自定义方案已删除；如果删除的是当前方案，已安全切回 SparkCue 默认方案。')
      } else {
        const next = schemeDialog.mode === 'create'
          ? createPromptScheme(workspace, schemeName)
          : copyCurrentPromptScheme(workspace, schemeName)
        await applyWorkspace(next)
        setArea('overview')
        setSaveState('saved')
        setMessage(schemeDialog.mode === 'create' ? '新方案已创建并应用。' : '当前方案已复制并应用。')
      }
      setSchemeDialog(null)
    } catch (error) {
      setSaveState('error')
      setMessage(error instanceof Error ? error.message : 'AI 方案操作失败。')
    } finally {
      setSchemeBusy(false)
    }
  }

  const openVersionDialog = (mode: NonNullable<VersionDialog>['mode'], target = selectedVersion): void => {
    setVersionDialog({ mode, versionId: target?.id })
    setVersionNotes('')
    setVersionCopyName(`${scheme.name} V${target?.version ?? activeVersion?.version ?? 1} 副本`)
    setMessage('')
  }

  const setCurrentVersion = async (target: PromptSchemeVersion): Promise<void> => {
    setSchemeBusy(true)
    setSaveState('saving')
    try {
      const next = setPromptSchemeActiveVersion(workspace, target.id)
      await saveWorkspace(next)
      setVersionId(target.id)
      setSaveState('saved')
      setMessage(`V${target.version} 已设为当前方案版本。模型与回答参数可在“方案概览”中应用到实时面试。`)
    } catch (error) {
      setSaveState('error')
      setMessage(error instanceof Error ? error.message : '切换方案版本失败。')
    } finally {
      setSchemeBusy(false)
    }
  }

  const submitVersionDialog = async (): Promise<void> => {
    if (!versionDialog) return
    setSchemeBusy(true)
    setSaveState('saving')
    try {
      if (versionDialog.mode === 'publish') {
        const result = publishPromptSchemeVersion(workspace, versionNotes)
        await saveWorkspace(result.workspace)
        setVersionId(result.version.id)
        setMessage(`已发布 ${scheme.name} V${result.version.version}，并记录 ${result.changes.length} 项变更。`)
      } else if (versionDialog.mode === 'restore') {
        if (!versionDialog.versionId) throw new Error('没有可恢复的版本。')
        const next = restorePromptSchemeVersionToDraft(workspace, versionDialog.versionId)
        setWorkspace(next)
        setSaveState('idle')
        setMessage('所选版本已复制到当前草稿。请检查后点击“保存草稿”，原历史版本不会被改写。')
        setVersionDialog(null)
        return
      } else if (versionDialog.mode === 'discard') {
        const next = discardPromptSchemeDraft(workspace)
        await saveWorkspace(next)
        setMessage('未发布草稿已放弃，当前版本和历史记录保持不变。')
      } else if (versionDialog.mode === 'copy') {
        if (!versionDialog.versionId) throw new Error('没有可复制的版本。')
        const next = copyPromptSchemeVersion(workspace, versionDialog.versionId, versionCopyName)
        await applyWorkspace(next)
        setArea('overview')
        setVersionId('')
        setMessage('所选版本已复制为新的可编辑方案，并应用到实时面试。')
      } else {
        if (!versionDialog.versionId) throw new Error('没有可删除的版本。')
        const next = deletePromptSchemeVersion(workspace, versionDialog.versionId)
        await saveWorkspace(next)
        setVersionId(next.schemes.find((item) => item.id === next.currentSchemeId)?.activeVersionId ?? '')
        setMessage('所选历史版本已删除；当前版本和历史面试记录不受影响。')
      }
      setSaveState('saved')
      setVersionDialog(null)
    } catch (error) {
      setSaveState('error')
      setMessage(error instanceof Error ? error.message : '版本操作失败。')
    } finally {
      setSchemeBusy(false)
    }
  }

  const updateSchemeConfig = (patch: Parameters<typeof updatePromptSchemeConfigurationDraft>[1]): void => {
    setBasicDraftAcknowledged(true)
    apply(() => updatePromptSchemeConfigurationDraft(workspace, patch))
  }

  const saveAndApply = async (): Promise<void> => {
    setSchemeBusy(true)
    setSaveState('saving')
    try {
      const next = preparePromptQuickApply(workspace, providers)
      await applyWorkspace(next, undefined, legacyResolved)
      setBasicDraftAcknowledged(false)
      setSaveState('saved')
      setMessage('已保存并应用：后续新回答使用此版本；当前正在生成的回答不会中断。')
    } catch (error) {
      setSaveState('error')
      setMessage(error instanceof Error ? error.message : '保存或应用失败。修改保留，请重试。')
    } finally { setSchemeBusy(false) }
  }

  const editSupplement = (content: string): void => {
    setBasicDraftAcknowledged(true)
    apply(() => {
      const target = snapshot.modules.some((m) => m.id === 'user-instructions')
        ? workspace : restorePromptModuleDefault(workspace, 'user-instructions')
      return updatePromptModuleDraft(target, 'user-instructions', { content, enabled: true })
    })
  }

  const resolveLegacyRequirements = (choice: 'legacy' | 'merge' | 'current'): void => {
    if (choice !== 'current') {
      const current = snapshot.modules.find((m) => m.id === 'user-instructions')?.content.trim() ?? ''
      editSupplement(choice === 'merge' && current ? `${current}\n\n${settings.customInstructions.trim()}` : settings.customInstructions.trim())
    }
    setLegacyResolved(true)
    setMessage('已选择补充要求来源；保存并应用成功后才完成迁移，原版本仍保留。')
  }

  const dialogTarget = schemeDialog ? workspace.schemes.find((item) => item.id === schemeDialog.schemeId) : undefined
  const dialogTitle = schemeDialog?.mode === 'create' ? '新建 AI 方案'
    : schemeDialog?.mode === 'copy' ? '复制当前方案'
      : schemeDialog?.mode === 'rename' ? '重命名方案'
        : '删除方案'
  const versionDialogTitle = versionDialog?.mode === 'publish' ? '发布新版本'
    : versionDialog?.mode === 'copy' ? '复制历史版本'
      : versionDialog?.mode === 'restore' ? '恢复到草稿'
        : versionDialog?.mode === 'discard' ? '放弃未发布草稿'
          : '删除历史版本'
  const versionDialogTarget = versionDialog?.versionId
    ? versions.find((item) => item.id === versionDialog.versionId)
    : selectedVersion
  const effectivePreviewSource = previewSource === 'draft' && !scheme.draft ? 'published' : previewSource
  const previewSnapshot = effectivePreviewSource === 'draft' && scheme.draft ? scheme.draft.snapshot : activeVersion?.snapshot ?? snapshot

  const updateWorkspacePreferences = async (
    patch: Partial<Pick<PromptWorkspace, 'mode' | 'reviewBeforeSend'>>,
    success: string
  ): Promise<void> => {
    if (schemeBusy || saveState === 'saving') return
    // UI editing state is authoritative here; using a stale persisted copy can
    // silently discard a draft when switching ordinary/advanced mode.
    const current = workspace
    const next = { ...current, ...patch, updatedAt: Date.now() }
    if (patch.mode && patch.mode !== current.mode) setBasicDraftAcknowledged(false)
    setWorkspace(next)
    setSaveState('saving')
    setMessage('正在保存界面与发送偏好…')
    try {
      await saveWorkspace(next)
      setSaveState('saved')
      setMessage(success)
    } catch (error) {
      setWorkspace(current)
      setSaveState('error')
      setMessage(error instanceof Error ? error.message : '偏好保存失败。')
    }
  }

  const openAdvancedArea = async (target: PromptEditorArea): Promise<void> => {
    setArea(target)
    if (workspace.mode !== 'advanced') {
      await updateWorkspacePreferences({ mode: 'advanced' }, '已进入高级模式；完整 Prompt 与版本工具已显示。')
    }
  }

  const runPromptPreview = async (): Promise<void> => {
    if (!activeVersion) {
      setPreviewError('当前方案没有可用的发布版本。')
      return
    }
    setPreviewBusy(true)
    setPreviewError('')
    try {
      const trace = await window.interviewApi.llm.preview({
        source: effectivePreviewSource,
        request: {
          requestId: `preview-${Date.now()}`,
          providerId: previewSnapshot.model.providerId,
          stage: previewStage,
          interactionMode: previewMode,
          dialogueAct: previewMode === 'chat' ? 'chat' : 'question',
          question: previewQuestion,
          role: previewRole,
          answerLength: previewLength,
          groundingLevel: previewLevel,
          transcriptContext: '上一轮讨论了候选人的相关项目背景。',
          evidence: previewEvidence.trim() ? [{ documentId: 'preview-jd', documentName: '预览资料', documentType: 'job-description', quote: previewEvidence.trim(), score: 1 }] : [],
          candidateContext: {
            facts: previewFacts.split(/\r?\n/u).map((item) => item.trim()).filter(Boolean),
            sourceDocumentIds: previewFacts.trim() ? ['preview-resume'] : []
          },
          customInstructions: '',
          language: previewLanguage,
          framework: previewFramework,
          promptScheme: { schemeId: scheme.id, versionId: activeVersion.id }
        }
      })
      setPreviewTrace(trace)
    } catch (error) {
      setPreviewTrace(undefined)
      setPreviewError(error instanceof Error ? error.message : 'AI 请求预览失败。')
    } finally {
      setPreviewBusy(false)
    }
  }

  return (
    <>
    <section className="settings-section panel prompt-settings-shell">
      <header className="prompt-settings-summary">
        <div>
          <span className="eyebrow">AI 行为控制</span>
          <h2>Prompt 与资料使用规则</h2>
          <p>{workspace.mode === 'basic' ? '直接修改日常回答设置，点击“保存并应用”后用于新的回答。高级模式可编辑完整规则并管理版本。' : '正式面试只读取已发布版本。编辑系统模板会建立你的副本；原始模板与历史版本始终保留。'}</p>
        </div>
        <div className="prompt-summary-actions">
          {!naturalMode && <button className="secondary-button" disabled={schemeBusy} onClick={() => void enableNaturalScheme()}>启用自然口语方案</button>}
          <div className="prompt-mode-switch" role="group" aria-label="AI 回答设置显示模式">
            <button className={workspace.mode === 'basic' ? 'active' : ''} disabled={schemeBusy || saveState === 'saving'} onClick={() => void updateWorkspacePreferences({ mode: 'basic' }, '已切换到普通模式。')}>普通模式</button>
            <button className={workspace.mode === 'advanced' ? 'active' : ''} disabled={schemeBusy || saveState === 'saving'} onClick={() => void updateWorkspacePreferences({ mode: 'advanced' }, '已切换到高级模式。')}>高级模式</button>
          </div>
          <div className="prompt-scheme-meta">
            <span className={scheme.source === 'system-default' ? 'system' : 'custom'}>{scheme.source === 'system-default' ? '系统默认' : '我的自定义'}</span>
            <strong>{scheme.name}</strong>
            <small>当前基线 V{activeVersion?.version ?? 1}{scheme.draft ? ' · 有未发布草稿' : ''}</small>
          </div>
        </div>
      </header>

      {workspace.templateUpdate && (
        <div className="prompt-update-notice"><AlertTriangle size={16} /><span>发现新版系统模板 {workspace.templateUpdate.toRevision}。当前方案和草稿均未被覆盖。</span></div>
      )}

      {workspace.mode === 'basic' ? (
        <div className="prompt-basic-workspace">
          <section className="prompt-basic-hero">
            <div>
              <span className="eyebrow">当前正式配置</span>
              <h3>{scheme.name} · V{activeVersion?.version ?? 1}</h3>
              <p>实时面试会使用这个已发布版本。未发布草稿不会悄悄影响回答。</p>
            </div>
            <label className="field prompt-basic-scheme-picker">
              <span>切换 AI 方案</span>
              <select aria-label="普通模式切换 AI 方案" disabled={schemeBusy} value={scheme.id} onChange={(event) => void runActivation(workspace, event.target.value, 'AI 方案与模型参数已同步到实时面试。')}>
                {workspace.schemes.map((item) => {
                  const itemVersion = workspace.versions.find((version) => version.id === item.activeVersionId && version.schemeId === item.id)
                  return <option key={item.id} value={item.id}>{item.name} · V{itemVersion?.version ?? 1}</option>
                })}
              </select>
              <small>会同步该方案的模型、默认回答长度和{levelLabel}，不会复制 API Key。</small>
            </label>
          </section>

          {scheme.draft && !basicDraftAcknowledged ? <section className="prompt-review-toggle-card" role="status"><div><strong>这个方案有未发布修改</strong><small>为避免覆盖高级模式草稿，请先确认是否继续编辑。保存并应用会发布全部草稿修改，而不只是下方常用设置。</small></div><button className="secondary-button" onClick={() => setBasicDraftAcknowledged(true)}>继续编辑现有草稿</button></section> : null}
          {legacyRequirementsDiffer && !legacyResolved && <section className="speech-support-card" aria-label="旧补充要求迁移"><h3>发现两处不同的补充要求</h3><p>旧模型连接页的要求不会绕过已发布方案发送。请选择保留哪份内容，保存成功前不会清除旧设置。</p><strong>旧要求</strong><p>{settings.customInstructions}</p><strong>方案要求</strong><p>{snapshot.modules.find((m) => m.id === 'user-instructions')?.content || '未填写'}</p><div className="prompt-basic-actions"><button className="secondary-button" disabled={Boolean(scheme.draft && !basicDraftAcknowledged)} onClick={() => resolveLegacyRequirements('legacy')}>采用旧要求</button><button className="secondary-button" disabled={Boolean(scheme.draft && !basicDraftAcknowledged)} onClick={() => resolveLegacyRequirements('merge')}>合并到草稿</button><button className="secondary-button" onClick={() => resolveLegacyRequirements('current')}>仅用当前方案要求</button></div></section>}
          <section className="panel prompt-basic-editor" aria-label="常用回答设置">
            <header className="prompt-editor-heading"><div><h3>常用回答设置</h3><p>{!editable ? '直接修改即可自动建立你的方案副本，系统模板不会被覆盖。' : '修改尚未生效；保存并应用会保留旧版本，并用于下一次回答。'}</p></div></header>
            <fieldset className="prompt-basic-fields" disabled={schemeBusy || saveState === 'saving' || Boolean(scheme.draft && !basicDraftAcknowledged)}>
              <label className="field"><span>回答提供商</span><select aria-label="常用回答提供商" value={snapshot.model.providerId} onChange={(event) => { const provider = providers.find((p) => p.id === event.target.value); if (provider) updateSchemeConfig({ model: { providerId: provider.id, model: provider.connectionModel ?? provider.model, temperature: provider.temperature, maxOutputTokens: provider.maxOutputTokens } }) }}>{providers.map((p) => <option key={p.id} value={p.id}>{p.name}{!p.enabled ? '（未启用）' : p.kind !== 'mock' && !p.hasApiKey ? '（未配置密钥）' : ''}</option>)}</select><small>决定由谁生成答案；接口和密钥只在“模型连接”设置。</small></label>
              <label className="field"><span>回答模型</span><input aria-label="常用回答模型" value={snapshot.model.model} onChange={(event) => updateSchemeConfig({ model: { model: event.target.value } })} /><small>填写提供商支持的模型名称；快速模型优先用于实时回答。</small></label>
              <label className="field"><span>默认{levelLabel}</span><select aria-label={`常用默认${levelLabel}`} value={snapshot.groundingLevel} onChange={(event) => updateSchemeConfig({ groundingLevel: Number(event.target.value) as GroundingLevel })}>{Object.values(snapshot.groundingPrompts).map((p) => <option key={p.level} value={p.level}>{p.level} 档 · {p.name}</option>)}</select><small>{snapshot.groundingPrompts[snapshot.groundingLevel].description} 面试时仍可临时调整。</small></label>
              <label className="field"><span>默认回答种类</span><select aria-label="常用回答种类" value={snapshot.answerLength} onChange={(event) => updateSchemeConfig({ answerLength: event.target.value as AnswerLength })}>{Object.entries(answerLengthLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><small>控制口述时长，不代表模型实际生成速度；面试中可热切换。</small></label>
              <label className="field"><span>表达变化程度（温度）</span><input aria-label="常用表达温度" type="number" min="0" max="2" step="0.05" value={snapshot.model.temperature} onChange={(event) => updateSchemeConfig({ model: { temperature: Math.max(0, Math.min(2, Number(event.target.value) || 0)) } })} /><small>较低通常更稳定，较高更有变化；不能保证十档答案一定不同。</small></label>
              <label className="field"><span>输出空间上限（Token）</span><input aria-label="常用输出上限" type="number" min="64" max="8192" value={snapshot.model.maxOutputTokens} onChange={(event) => updateSchemeConfig({ model: { maxOutputTokens: Math.max(64, Math.min(8192, Number(event.target.value) || 64)) } })} /><small>为正文和核实清单留空间；上限不等于实际用量，可能影响费用。</small></label>
              {snapshot.naturalAnswer && <NaturalPreparationSettings configuration={snapshot.naturalAnswer} providers={providers} disabled={false} saveMode="quick" onChange={(naturalAnswer) => updateSchemeConfig({ naturalAnswer })} />}
              <label className="field prompt-basic-wide"><span>我的补充要求</span><textarea aria-label="常用补充要求" rows={3} value={snapshot.modules.find((m) => m.id === 'user-instructions')?.content ?? ''} placeholder="例如：先说结论，再解释我的判断；技术名词保留英文。" onChange={(event) => editSupplement(event.target.value)} /><small>随已发布方案发送给模型；更改不会修改简历或 JD。完整规则可在高级模式查看。</small></label>
            </fieldset>
            <div className="prompt-basic-actions"><span role="status">{scheme.draft ? '有待应用修改；使用页面底部“保存并应用”。' : '显示当前已发布设置'}</span></div>
          </section>

          <label className="prompt-review-toggle-card">
            <div><ShieldAlert size={18} /><span><strong>发送前审阅</strong><small>开启后，自动识别到问题时先在本机展示完整请求；只有点击“确认发送”才会调用大模型。为避免重复确认，预回答骨架会暂停。</small></span></div>
            <input aria-label="发送前审阅" type="checkbox" checked={workspace.reviewBeforeSend} onChange={(event) => void updateWorkspacePreferences({ reviewBeforeSend: event.target.checked }, event.target.checked ? '发送前审阅已开启；正式回答发送前会等待确认。' : '发送前审阅已关闭；恢复实时自动生成。')} />
          </label>

          <div className="prompt-basic-actions">
            <button className="secondary-button" onClick={() => navigateSparkCue('personal', 'speech')}>个人表达学习</button>
            <button className="secondary-button" onClick={() => void openAdvancedArea('preview')}><Eye size={15} />查看 AI 将收到什么</button>
            <button className="secondary-button" onClick={() => void openAdvancedArea('test')}><FlaskConical size={15} />测试当前方案</button>
            <button className="primary-button" onClick={() => void openAdvancedArea('overview')}><Settings2 size={15} />进入高级设置</button>
          </div>
          <div className="prompt-basic-safety"><ShieldAlert size={15} /><span><strong>{naturalMode ? '表达与事实权限独立' : '事实边界仍然有效'}</strong>：{naturalMode ? '1档最具体，10档最发散。围绕已有事实的新增行动与定性结果始终待核实；身份与数字须有依据。' : '提高资料松紧度只会增加通用知识、方法论与假设示例，不会把未经确认的内容包装成你的真实经历。'}</span></div>
        </div>
      ) : <div className="prompt-workbench">
        <aside className="prompt-workbench-nav">
          <div className="prompt-area-tabs" role="tablist" aria-label="Prompt 编辑区域">
            <button className={area === 'overview' ? 'active' : ''} onClick={() => setArea('overview')}><Settings2 size={15} />方案概览</button>
            <button className={area === 'grounding' ? 'active' : ''} onClick={() => setArea('grounding')}><FileText size={15} />10 档规则</button>
            <button className={area === 'modules' ? 'active' : ''} onClick={() => setArea('modules')}><Layers3 size={15} />Prompt 模块</button>
            <button className={area === 'preview' ? 'active' : ''} onClick={() => setArea('preview')}><Eye size={15} />AI 将看到什么</button>
            <button className={area === 'test' ? 'active' : ''} onClick={() => setArea('test')}><FlaskConical size={15} />Prompt 测试</button>
            <button className={area === 'history' ? 'active' : ''} onClick={() => { setArea('history'); setVersionId(activeVersion?.id ?? versions[0]?.id ?? '') }}><History size={15} />版本历史</button>
            <button onClick={() => navigateSparkCue('personal', 'speech')}><FileText size={15} />个人表达（个人中心）</button>
          </div>

          {area === 'overview' ? (
            <div className="prompt-item-list prompt-scheme-list" aria-label="AI 方案列表">
              {workspace.schemes.map((item) => {
                const itemVersion = workspace.versions.find((version) => version.id === item.activeVersionId && version.schemeId === item.id)
                const itemProvider = providers.find((provider) => provider.id === itemVersion?.snapshot.model.providerId)
                return (
                  <div key={item.id} className={`prompt-scheme-list-item ${scheme.id === item.id ? 'selected' : ''}`}>
                    <button disabled={schemeBusy} onClick={() => void runActivation(workspace, item.id, `已切换到“${item.name}”，模型与回答配置已同步。`)}>
                      <Bot size={16} />
                      <span><strong>{item.name}</strong><small>{itemProvider?.name ?? '提供商不可用'} · V{itemVersion?.version ?? 1}{item.draft ? ' · 草稿' : ''}</small></span>
                      {scheme.id === item.id && <i>当前</i>}
                    </button>
                    {item.source === 'user-custom' && (
                      <div className="prompt-scheme-row-actions">
                        <button aria-label={`重命名 ${item.name}`} title="重命名" onClick={() => openSchemeDialog('rename', item.id)}><Pencil size={12} /></button>
                        <button aria-label={`删除 ${item.name}`} title="删除" onClick={() => openSchemeDialog('delete', item.id)}><Trash2 size={12} /></button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          ) : area === 'grounding' ? (
            <div className="prompt-item-list" aria-label={naturalMode ? '回答表达档位' : '回答松紧度档位'}>
              {Array.from({ length: 10 }, (_, index) => (index + 1) as GroundingLevel).map((itemLevel) => {
                const item = snapshot.groundingPrompts[itemLevel]
                return (
                  <button key={itemLevel} className={level === itemLevel ? 'selected' : ''} onClick={() => setLevel(itemLevel)}>
                    <b>{itemLevel}</b><span><strong>{item.name}</strong><small>{item.shortName}</small></span>
                    {item.origin === 'user-custom' && <i>已改</i>}
                  </button>
                )
              })}
            </div>
          ) : area === 'modules' ? (
            <div className="prompt-item-list module-list" aria-label="Prompt 模块">
              {moduleIds.map((id) => {
                const item = snapshot.modules.find((module) => module.id === id)
                const fallback = systemSnapshot.modules.find((module) => module.id === id)
                if (!item && !fallback) return null
                return (
                  <button key={id} className={moduleId === id ? 'selected' : ''} onClick={() => setModuleId(id)}>
                    <span><strong>{item?.label ?? fallback?.label}</strong><small>{item ? categoryLabels[item.category] : '已从草稿移除'}</small></span>
                    {!item ? <i className="deleted">已删</i> : item.origin === 'user-custom' ? <i>已改</i> : null}
                  </button>
                )
              })}
            </div>
          ) : area === 'preview' || area === 'test' ? (
            <div className="prompt-item-list prompt-preview-source-list" aria-label="Prompt 预览来源">
              <button className={effectivePreviewSource === 'published' ? 'selected' : ''} onClick={() => { setPreviewSource('published'); setPreviewTrace(undefined) }}>
                <b>V{activeVersion?.version ?? 1}</b><span><strong>当前发布版本</strong><small>正式面试实际使用</small></span><i>正式</i>
              </button>
              <button disabled={!scheme.draft} className={effectivePreviewSource === 'draft' && scheme.draft ? 'selected' : ''} onClick={() => { setPreviewSource('draft'); setPreviewTrace(undefined) }}>
                <b>草</b><span><strong>未发布草稿</strong><small>{scheme.draft ? '仅预览，不影响正式面试' : '当前没有草稿'}</small></span>{scheme.draft && <i>预览</i>}
              </button>
            </div>
          ) : (
            <div className="prompt-item-list prompt-version-list" aria-label="方案版本历史">
              {versions.map((item) => (
                <button key={item.id} className={selectedVersion?.id === item.id ? 'selected' : ''} onClick={() => setVersionId(item.id)}>
                  <b>V{item.version}</b>
                  <span><strong>{item.notes || '未填写修改备注'}</strong><small>{formatVersionTime(item.updatedAt)}</small></span>
                  {item.id === scheme.activeVersionId ? <i>当前</i> : scheme.draft?.baseVersionId === item.id ? <i>草稿源</i> : null}
                </button>
              ))}
            </div>
          )}

          {area === 'overview' ? (
            <div className="prompt-scheme-create-actions">
              <button className="secondary-button" disabled={schemeBusy} onClick={() => openSchemeDialog('create')}><Plus size={14} />新建</button>
              <button className="secondary-button" disabled={schemeBusy} onClick={() => openSchemeDialog('copy')}><Copy size={14} />复制当前</button>
            </div>
          ) : area === 'history' ? (
            <div className="prompt-version-nav-actions">
              {editable && scheme.draft ? <button className="primary-button" disabled={schemeBusy || !draftChanges.length} onClick={() => openVersionDialog('publish')}><Save size={14} />发布新版本</button> : null}
              {editable && scheme.draft ? <button className="secondary-button" disabled={schemeBusy} onClick={() => openVersionDialog('discard')}><RotateCcw size={14} />放弃草稿</button> : null}
              {!editable && <button className="primary-button" disabled={schemeBusy || !selectedVersion} onClick={() => openVersionDialog('copy')}><Copy size={14} />复制所选版本</button>}
            </div>
          ) : area === 'preview' ? (
            <div className="prompt-preview-nav-note"><Eye size={14} /><span>只组装请求，不联网、不调用模型。</span></div>
          ) : area === 'test' ? (
            <div className="prompt-preview-nav-note prompt-test-nav-note"><FlaskConical size={14} /><span>会调用当前模型，但不会写入面试记录。</span></div>
          ) : !editable && <button className="primary-button prompt-copy-scheme" onClick={startEditing}><Copy size={15} />编辑为我的方案</button>}
        </aside>

        <div className="prompt-editor-pane">
          {area === 'overview' ? (
            <div className="prompt-scheme-overview">
              <header className="prompt-editor-heading">
                <div><span>{scheme.source === 'system-default' ? '系统默认方案' : '我的自定义方案'}</span><h3>{scheme.name}</h3><p>方案负责绑定模型参数、默认回答长度和{levelLabel}；API Key 始终独立保存在模型连接中。</p></div>
                <span className={`prompt-origin-badge ${scheme.source === 'system-default' ? 'system' : 'custom'}`}>{scheme.source === 'system-default' ? '只读基线' : scheme.draft ? '未发布草稿' : '用户方案'}</span>
              </header>

              <div className={`prompt-scheme-runtime ${schemeStatus.available ? runtimeApplied ? 'applied' : 'pending' : 'blocked'}`}>
                {schemeStatus.available ? <Check size={16} /> : <AlertTriangle size={16} />}
                <div>
                  <strong>{runtimeApplied ? '已应用到实时面试' : schemeStatus.available ? '方案可用，等待应用' : '方案暂不可用'}</strong>
                  <span>{runtimeApplied ? `${configuredProvider?.name ?? publishedSnapshot.model.providerId}、已发布版本的回答长度与${levelLabel}已同步。` : schemeStatus.message}</span>
                </div>
              </div>

              <div className="prompt-scheme-config-grid">
                <label className="field"><span>模型提供商</span><select aria-label="方案模型提供商" disabled={schemeBusy || saveState === 'saving'} value={snapshot.model.providerId} onChange={(event) => {
                  const provider = providers.find((item) => item.id === event.target.value)
                  if (!provider) return
                  updateSchemeConfig({ model: { providerId: provider.id, model: provider.connectionModel ?? provider.model, temperature: provider.temperature, maxOutputTokens: provider.maxOutputTokens } })
                }}>{providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}{provider.enabled ? '' : ' · 已停用'}</option>)}</select><small>密钥不会复制到方案，也不会出现在 Prompt 文件中。</small></label>
                <label className="field"><span>模型名称</span><input aria-label="方案模型名称" disabled={schemeBusy || saveState === 'saving'} value={snapshot.model.model} onChange={(event) => updateSchemeConfig({ model: { model: event.target.value } })} /><small>切换方案时会同步到对应模型提供商。</small></label>
                <label className="field"><span>默认{levelLabel}</span><select aria-label={`方案默认${levelLabel}`} disabled={schemeBusy || saveState === 'saving'} value={snapshot.groundingLevel} onChange={(event) => updateSchemeConfig({ groundingLevel: Number(event.target.value) as GroundingLevel })}>{Array.from({ length: 10 }, (_, index) => (index + 1) as GroundingLevel).map((itemLevel) => <option key={itemLevel} value={itemLevel}>{itemLevel} 档 · {snapshot.groundingPrompts[itemLevel].name}</option>)}</select><small>面试中仍可临时热切换，不会改写方案默认值。</small></label>
                {snapshot.naturalAnswer && <NaturalPreparationSettings configuration={snapshot.naturalAnswer} providers={providers} disabled={schemeBusy || saveState === 'saving'} onChange={(naturalAnswer) => updateSchemeConfig({ naturalAnswer })} />}
                <label className="field"><span>默认回答长度</span><select aria-label="方案默认回答长度" disabled={schemeBusy || saveState === 'saving'} value={snapshot.answerLength} onChange={(event) => updateSchemeConfig({ answerLength: event.target.value as typeof snapshot.answerLength })}><option value="brief">简短提示</option><option value="standard">标准 · 30 秒</option><option value="detailed">详细 · 60 秒</option></select><small>应用方案后，实时面试顶部控件会立即同步。</small></label>
                <label className="field"><span>温度（0～2）</span><input aria-label="方案温度" type="number" min="0" max="2" step="0.05" disabled={schemeBusy || saveState === 'saving'} value={snapshot.model.temperature} onChange={(event) => updateSchemeConfig({ model: { temperature: Math.max(0, Math.min(2, Number(event.target.value) || 0)) } })} /></label>
                <label className="field"><span>最大输出 Token（64～8192）</span><input aria-label="方案最大输出 Token" type="number" min="64" max="8192" step="1" disabled={schemeBusy || saveState === 'saving'} value={snapshot.model.maxOutputTokens} onChange={(event) => updateSchemeConfig({ model: { maxOutputTokens: Math.max(64, Math.min(8192, Number(event.target.value) || 64)) } })} /></label>
              </div>

              <div className="prompt-scheme-scope-note">
                <ShieldAlert size={16} /><div><strong>影响范围</strong><span>应用后只会改变新的 AI 回答所使用的模型、生成参数、默认回答长度与默认{levelLabel}；不会修改已保存的面试记录、模型接口地址或 API Key。</span></div>
              </div>

              <div className="prompt-editor-actions prompt-scheme-main-actions">
                {!editable && <button className="secondary-button" onClick={() => openSchemeDialog('copy')}><Copy size={14} />复制为可编辑方案</button>}
                {editable && <button className="secondary-button" onClick={() => openSchemeDialog('rename')}><Pencil size={14} />重命名</button>}
                <button className="primary-button" disabled={schemeBusy || !schemeStatus.available} onClick={() => void runActivation(workspace)}>{schemeBusy ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />}{runtimeApplied ? '重新应用当前方案' : '应用到实时面试'}</button>
                {editable && <button className="danger-button" disabled={schemeBusy} onClick={() => openSchemeDialog('delete')}><Trash2 size={14} />删除方案</button>}
              </div>
            </div>
          ) : area === 'grounding' ? (
            <>
              <header className="prompt-editor-heading">
                <div><span>{naturalMode ? '表达档位' : '松紧度'} {level}</span><h3>{preset.name}</h3><p>{preset.description}</p></div>
                <span className={`prompt-origin-badge ${preset.origin === 'system-default' ? 'system' : 'custom'}`}>{preset.origin === 'system-default' ? '系统默认' : '我的自定义'}</span>
              </header>

              <div className="prompt-dimension-grid">
                {(naturalMode ? [['answerExpansion', '视角展开'], ['expressionFreedom', '方向广度']] as typeof dimensionLabels : dimensionLabels).map(([key, label]) => <div key={key}><span>{label}</span><strong>{preset.dimensions[key] as number}</strong><i><b style={{ width: `${preset.dimensions[key]}%` }} /></i></div>)}
                <div className="wide"><span>示例方式</span><strong>{preset.dimensions.exampleUsage}</strong></div>
                <div className="wide"><span>个人事实保护</span><strong>{preset.dimensions.personalFactProtection}</strong></div>
              </div>

              <details className="system-prompt-reference">
                <summary>查看不可变的系统默认 Prompt</summary>
                <pre>{systemPreset.prompt}</pre>
              </details>

              <label className="prompt-editor-field">
                <span>当前草稿 Prompt</span>
                <textarea
                  aria-label={`${naturalMode ? '表达档位' : '松紧度'} ${level} Prompt`}
                  value={preset.prompt}
                  readOnly={schemeBusy || saveState === 'saving'}
                  onChange={(event) => apply(() => updateGroundingPromptDraft(workspace, level, event.target.value))}
                />
              </label>

              <div className="prompt-validation-list" aria-label="Prompt 格式建议">
                <strong>{groundingWarnings.length ? `格式建议 ${groundingWarnings.length} 项` : '格式检查通过'}</strong>
                {groundingWarnings.length ? groundingWarnings.map((item) => (
                  <div key={item.code} className={item.severity}><ShieldAlert size={14} /><span>{item.message}</span></div>
                )) : <div className="passed"><Check size={14} /><span>资料不足处理、个人事实边界、通用知识和输出要求均已覆盖。</span></div>}
              </div>

              <div className="prompt-editor-actions">
                <button className="secondary-button" onClick={() => void copyText(preset.prompt)}><Copy size={14} />复制 Prompt</button>
                <button className="secondary-button" disabled={schemeBusy} onClick={() => apply(() => insertStandardGroundingTemplate(workspace, level))}><FileText size={14} />插入标准模板</button>
                <button className="secondary-button" disabled={schemeBusy} onClick={() => apply(() => restoreGroundingPromptDefault(workspace, level))}><RotateCcw size={14} />恢复系统默认</button>
              </div>
            </>
          ) : area === 'preview' ? (
            <div className="prompt-preview-workspace">
              <header className="prompt-editor-heading">
                <div><span>请求透明化</span><h3>AI 将看到什么</h3><p>预览与正式回答使用同一个组装器和供应商请求构建器。未发布草稿仅能在这里查看。</p></div>
                <span className={`prompt-origin-badge ${effectivePreviewSource === 'draft' ? 'custom' : 'system'}`}>{effectivePreviewSource === 'draft' ? '草稿预览' : `正式 V${activeVersion?.version ?? 1}`}</span>
              </header>
              {effectivePreviewSource === 'draft' && <div className="prompt-preview-warning"><AlertTriangle size={15} /><span>此草稿不会用于正式面试；发布为新版本后才能生效。</span></div>}
              <div className="prompt-preview-scope-note">
                <Eye size={15} />
                <div>
                  <strong>这里只模拟本次请求</strong>
                  <span>修改下方内容只会改变本次预览，不调用模型，也不会写入简历、JD、资料库或正式面试配置。</span>
                </div>
              </div>
              <div className="prompt-preview-controls">
                <section className="prompt-preview-control-group" aria-labelledby="prompt-preview-scene-heading">
                  <header><span>01</span><div><h4 id="prompt-preview-scene-heading">本轮场景</h4><p>告诉 AI 这是谁的面试、面试官刚说了什么，以及应该按答题还是聊天方式回应。</p></div></header>
                  <div className="prompt-preview-control-grid">
                    <label className="field wide">
                      <span>当前问题或聊天内容</span>
                      <input aria-label="Prompt 预览问题" aria-describedby="prompt-preview-question-help" placeholder="例如：请具体说说你如何推动跨部门项目。" value={previewQuestion} onChange={(event) => setPreviewQuestion(event.target.value)} />
                      <small id="prompt-preview-question-help" className="prompt-field-help"><b>用途：</b>模拟面试官本轮刚说的话。<b>影响：</b>决定 AI 本次要回答或接住的核心内容。</small>
                    </label>
                    <label className="field">
                      <span>目标岗位</span>
                      <input aria-label="Prompt 预览岗位" aria-describedby="prompt-preview-role-help" placeholder="例如：AI 产品经理" value={previewRole} onChange={(event) => setPreviewRole(event.target.value)} />
                      <small id="prompt-preview-role-help" className="prompt-field-help"><b>用途：</b>说明正在面试的岗位。<b>影响：</b>调整术语、回答重点和 JD 匹配方向，不会改写简历事实。</small>
                    </label>
                    <label className="field">
                      <span>对话模式</span>
                      <select aria-label="Prompt 预览对话模式" aria-describedby="prompt-preview-mode-help" value={previewMode} onChange={(event) => setPreviewMode(event.target.value as InteractionMode)}><option value="question">提问 / 追问</option><option value="chat">聊天交流</option></select>
                      <small id="prompt-preview-mode-help" className="prompt-field-help"><b>用途：</b>告诉 AI 当前交流类型。<b>影响：</b>{previewMode === 'question' ? '生成直接回答，并优先解决面试官的问题。' : '生成自然的交流回应，不强行套用正式答题结构。'}</small>
                    </label>
                  </div>
                </section>

                <section className="prompt-preview-control-group" aria-labelledby="prompt-preview-answer-heading">
                  <header><span>02</span><div><h4 id="prompt-preview-answer-heading">回答控制</h4><p>控制 AI 可以使用哪些信息，以及答案的长度、语言和组织方式。</p></div></header>
                  <div className="prompt-preview-control-grid">
                    <label className="field">
                      <span>{previewSnapshot.naturalAnswer ? '表达档位' : '资料约束'}</span>
                      <select aria-label="Prompt 预览资料约束" aria-describedby="prompt-preview-grounding-help" value={previewLevel} onChange={(event) => setPreviewLevel(Number(event.target.value) as GroundingLevel)}>{Array.from({ length: 10 }, (_, index) => (index + 1) as GroundingLevel).map((item) => <option key={item} value={item}>{item}/10 · {previewSnapshot.groundingPrompts[item].name}</option>)}</select>
                      <small id="prompt-preview-grounding-help" className="prompt-field-help"><b>当前 {previewLevel} 档：</b>{previewSnapshot.groundingPrompts[previewLevel].description}<b>{previewSnapshot.naturalAnswer ? '独立权限：' : '始终不允许：'}</b>{previewSnapshot.naturalAnswer ? '新增行动与定性结果作为待核实候选稿，不自动成为个人事实。' : '把推测包装成你的真实经历。'}</small>
                    </label>
                    <label className="field">
                      <span>回答种类</span>
                      <select aria-label="Prompt 预览回答种类" aria-describedby="prompt-preview-length-help" value={previewLength} onChange={(event) => setPreviewLength(event.target.value as AnswerLength)}><option value="brief">简短提示</option><option value="standard">标准 · 30 秒</option><option value="detailed">详细 · 60 秒</option></select>
                      <small id="prompt-preview-length-help" className="prompt-field-help"><b>用途：</b>设置可读时长。<b>影响：</b>{previewLength === 'brief' ? '只保留能快速扫读的关键提示。' : previewLength === 'standard' ? '生成约 30 秒的标准口述内容。' : '生成约 60 秒、展开更充分的详细回答。'}</small>
                    </label>
                    <label className="field">
                      <span>输出阶段</span>
                      <select aria-label="Prompt 预览输出阶段" aria-describedby="prompt-preview-stage-help" value={previewStage} onChange={(event) => setPreviewStage(event.target.value as 'outline' | 'final')}><option value="outline">回答骨架</option><option value="final">完整回答</option></select>
                      <small id="prompt-preview-stage-help" className="prompt-field-help"><b>用途：</b>选择生成进度。<b>影响：</b>{previewStage === 'outline' ? '只生成便于快速浏览的回答要点。' : '生成可以直接参考的完整口述稿。'}</small>
                    </label>
                    <label className="field">
                      <span>语言</span>
                      <select aria-label="Prompt 预览语言" aria-describedby="prompt-preview-language-help" value={previewLanguage} onChange={(event) => setPreviewLanguage(event.target.value as AnswerLanguage)}><option value="zh">中文</option><option value="en">英文</option></select>
                      <small id="prompt-preview-language-help" className="prompt-field-help"><b>用途：</b>设置本次输出语言。<b>影响：</b>只改变回答表达，不翻译或修改资料原文。</small>
                    </label>
                    <label className="field wide">
                      <span>回答结构</span>
                      <select aria-label="Prompt 预览回答结构" aria-describedby="prompt-preview-framework-help" value={previewFramework} onChange={(event) => setPreviewFramework(event.target.value as AnswerFramework)}><option value="direct">直接回答</option><option value="star">STAR</option></select>
                      <small id="prompt-preview-framework-help" className="prompt-field-help"><b>用途：</b>控制答案组织方式。<b>影响：</b>{previewFramework === 'direct' ? '先给结论，再补充依据和细节。' : '按情境、任务、行动、结果组织经历类回答。'}</small>
                    </label>
                  </div>
                </section>

                <section className="prompt-preview-control-group" aria-labelledby="prompt-preview-material-heading">
                  <header><span>03</span><div><h4 id="prompt-preview-material-heading">测试资料</h4><p>模拟正式面试中已绑定的简历事实和 JD 检索结果，仅用于检查最终请求内容。</p></div></header>
                  <div className="prompt-preview-control-grid">
                    <label className="field wide">
                      <span>示例简历事实（每行一条）</span>
                      <textarea aria-label="Prompt 预览简历事实" aria-describedby="prompt-preview-facts-help" placeholder="例如：负责智能体产品的需求拆解与验证。" value={previewFacts} onChange={(event) => setPreviewFacts(event.target.value)} />
                      <small id="prompt-preview-facts-help" className="prompt-field-help"><b>用途：</b>模拟已绑定简历中的真实信息。<b>影响：</b>AI 可以把这些内容作为候选人事实引用；不会写入正式资料库。</small>
                    </label>
                    <label className="field wide">
                      <span>示例 JD / 检索资料</span>
                      <textarea aria-label="Prompt 预览资料" aria-describedby="prompt-preview-evidence-help" placeholder="例如：岗位要求具备跨团队协作和数据分析能力。" value={previewEvidence} onChange={(event) => setPreviewEvidence(event.target.value)} />
                      <small id="prompt-preview-evidence-help" className="prompt-field-help"><b>用途：</b>模拟本场 JD 或检索命中的资料片段。<b>影响：</b>用于判断岗位匹配并支撑回答；不会修改正式 JD。</small>
                    </label>
                  </div>
                </section>
              </div>
              <div className="prompt-editor-actions prompt-preview-actions">
                <button className="primary-button" disabled={previewBusy || !previewQuestion.trim()} onClick={() => void runPromptPreview()}>{previewBusy ? <LoaderCircle className="spin" size={14} /> : <Eye size={14} />}{previewBusy ? '正在组装…' : '查看 AI 将收到的内容'}</button>
                <span>{previewSnapshot.model.providerId} · {previewSnapshot.model.model}</span>
              </div>
              {previewError && <div className="prompt-preview-error"><AlertTriangle size={14} />{previewError}</div>}
              {previewTrace && <PromptTraceViewer key={`${previewTrace.versionId}-${previewTrace.assembledAt}`} trace={previewTrace} />}
            </div>
          ) : area === 'test' ? (
            <PromptTestWorkbench key={`${scheme.id}-${activeVersion?.id ?? 'none'}-${effectivePreviewSource}`} scheme={scheme} activeVersion={activeVersion} source={effectivePreviewSource} />
          ) : area === 'history' && selectedVersion ? (
            <div className="prompt-version-overview">
              <header className="prompt-editor-heading">
                <div><span>{scheme.name} · 不可变快照</span><h3>版本 V{selectedVersion.version}</h3><p>{selectedVersion.notes || '此版本没有填写修改备注。'}</p></div>
                <span className={`prompt-origin-badge ${selectedVersion.id === scheme.activeVersionId ? 'custom' : 'system'}`}>{selectedVersion.id === scheme.activeVersionId ? '当前使用' : '历史版本'}</span>
              </header>

              <div className="prompt-version-meta-grid">
                <div><span>创建时间</span><strong>{formatVersionTime(selectedVersion.createdAt)}</strong></div>
                <div><span>模板来源</span><strong>{selectedVersion.templateRevision}</strong></div>
                <div><span>模型配置</span><strong>{selectedVersion.snapshot.model.providerId} · {selectedVersion.snapshot.model.model}</strong></div>
                <div><span>默认行为</span><strong>{selectedVersion.snapshot.groundingLevel} 档 · {answerLengthLabels[selectedVersion.snapshot.answerLength]}</strong></div>
              </div>

              <div className={`prompt-version-draft-state ${scheme.draft ? draftChanges.length ? 'changed' : 'clean' : 'none'}`}>
                {scheme.draft ? <FileText size={16} /> : <Check size={16} />}
                <div>
                  <strong>{scheme.draft ? draftChanges.length ? `当前草稿有 ${draftChanges.length} 项待发布变更` : '当前草稿与使用版本一致' : '当前没有未发布草稿'}</strong>
                  <span>{scheme.draft ? `草稿来源 V${versions.find((item) => item.id === scheme.draft?.baseVersionId)?.version ?? '—'}；保存草稿不会改写任何历史版本。` : '编辑十档规则、Prompt 模块或方案配置后，会在这里显示版本差异。'}</span>
                </div>
              </div>

              <section className="prompt-version-change-section">
                <header><div><span className="eyebrow">变更摘要</span><h4>{previousVersion ? `相较 V${previousVersion.version}` : '初始版本'}</h4></div><strong>{selectedVersionChanges.length} 项</strong></header>
                {selectedVersionChanges.length ? (
                  <div className="prompt-version-change-list">
                    {selectedVersionChanges.map((item) => (
                      <article key={item.id}>
                        <span>{versionChangeLabels[item.category]}</span>
                        <div><strong>{item.label}</strong><p>{item.detail}</p></div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="prompt-version-empty"><History size={20} /><div><strong>{previousVersion ? '与上一保留版本没有可见差异' : '这是该方案的首个版本'}</strong><span>{previousVersion ? '版本仍保留独立快照，可继续查看或恢复。' : '后续发布会在这里按模块记录改动。'}</span></div></div>
                )}
              </section>

              <div className="prompt-editor-actions prompt-version-actions">
                <button className="secondary-button" disabled={schemeBusy || selectedVersion.id === scheme.activeVersionId || Boolean(scheme.draft)} title={scheme.draft ? '请先发布或放弃草稿' : undefined} onClick={() => void setCurrentVersion(selectedVersion)}><Check size={14} />设为当前版本</button>
                <button className="secondary-button" disabled={schemeBusy || !editable} onClick={() => openVersionDialog('restore')}><RotateCcw size={14} />恢复到草稿</button>
                <button className="secondary-button" disabled={schemeBusy} onClick={() => openVersionDialog('copy')}><Copy size={14} />复制为新方案</button>
                <button className="danger-button" disabled={schemeBusy || !editable || selectedVersion.id === scheme.activeVersionId || scheme.draft?.baseVersionId === selectedVersion.id || versions.length <= 1} onClick={() => openVersionDialog('delete')}><Trash2 size={14} />删除版本</button>
              </div>
            </div>
          ) : selectedModule ? (
            <>
              <header className="prompt-editor-heading">
                <div><span>{categoryLabels[selectedModule.category]} · {selectedModule.technicalName}</span><h3>{selectedModule.label}</h3><p>{selectedModule.description}</p></div>
                <span className={`prompt-origin-badge ${selectedModule.origin === 'system-default' ? 'system' : 'custom'}`}>{selectedModule.origin === 'system-default' ? '系统默认' : '我的自定义'}</span>
              </header>
              <div className="prompt-module-impact"><strong>修改影响</strong><span>{selectedModule.impact}</span></div>
              <label className="toggle-row prompt-module-toggle"><div><strong>启用此模块</strong><span>关闭后，此模块不会进入新的 AI 请求；编辑系统模板时自动创建你的副本。</span></div><input type="checkbox" disabled={schemeBusy || saveState === 'saving'} checked={selectedModule.enabled} onChange={(event) => apply(() => updatePromptModuleDraft(workspace, selectedModule.id, { enabled: event.target.checked }))} /></label>
              <label className="prompt-editor-field">
                <span>模块内容</span>
                <textarea aria-label={`${selectedModule.label} Prompt`} value={selectedModule.content} readOnly={schemeBusy || saveState === 'saving'} onChange={(event) => apply(() => updatePromptModuleDraft(workspace, selectedModule.id, { content: event.target.value }))} />
              </label>
              <div className="prompt-validation-list">
                <strong>{moduleWarnings.length ? `格式建议 ${moduleWarnings.length} 项` : '格式检查通过'}</strong>
                {moduleWarnings.length ? moduleWarnings.map((item) => <div key={item.code} className={item.severity}><AlertTriangle size={14} /><span>{item.message}</span></div>) : <div className="passed"><Check size={14} /><span>模块内容可用。</span></div>}
              </div>
              <div className="prompt-editor-actions">
                <button className="secondary-button" onClick={() => void copyText(selectedModule.content)}><Copy size={14} />复制</button>
                <button className="secondary-button" disabled={schemeBusy || !systemModule} onClick={() => apply(() => restorePromptModuleDefault(workspace, selectedModule.id))}><RotateCcw size={14} />恢复系统默认</button>
                <button className="danger-button" disabled={schemeBusy} onClick={() => apply(() => deletePromptModuleDraft(workspace, selectedModule.id))}><Trash2 size={14} />从草稿移除</button>
              </div>
            </>
          ) : (
            <div className="prompt-module-deleted">
              <Trash2 size={22} /><h3>此模块已从当前草稿移除</h3><p>系统默认模板没有被删除，你可以随时恢复。</p>
              <button className="secondary-button" disabled={schemeBusy || !systemModule} onClick={() => apply(() => restorePromptModuleDefault(workspace, moduleId))}><RotateCcw size={14} />恢复系统默认模块</button>
            </div>
          )}
        </div>
      </div>}

      <footer className="prompt-settings-footer">
        <div className={saveState === 'error' ? 'error' : saveState === 'saved' ? 'success' : ''}>{message || (scheme.draft ? '当前有未发布草稿。' : '当前没有未发布修改。')}</div>
        {workspace.mode === 'advanced'
          ? <button className="primary-button" disabled={!scheme.draft || saveState === 'saving'} onClick={() => void saveDraft()}>{saveState === 'saving' ? <LoaderCircle className="spin" size={15} /> : saveState === 'saved' ? <Check size={15} /> : <Save size={15} />}{saveState === 'saving' ? '保存中…' : saveState === 'saved' ? '已保存' : '保存草稿'}</button>
          : <button className="primary-button" disabled={schemeBusy || saveState === 'saving' || Boolean(scheme.draft && !basicDraftAcknowledged)} onClick={() => void saveAndApply()}>{schemeBusy ? <LoaderCircle className="spin" size={15} /> : <Save size={15} />}{schemeBusy ? '正在保存并应用…' : '保存并应用'}</button>}
      </footer>
    </section>
    {schemeDialog && createPortal(
      <div className="document-preview-layer prompt-scheme-dialog-layer" role="presentation">
        <aside className="prompt-scheme-dialog" role="dialog" aria-modal="true" aria-label={dialogTitle}>
          <header><div><span className="eyebrow">AI 方案</span><h2>{dialogTitle}</h2></div><button className="icon-button" aria-label="关闭方案弹窗" disabled={schemeBusy} onClick={() => setSchemeDialog(null)}><X size={18} /></button></header>
          {schemeDialog.mode === 'delete' ? (
            <div className="prompt-scheme-delete-copy"><AlertTriangle size={22} /><p>确定删除“{dialogTarget?.name ?? scheme.name}”吗？方案及其 Prompt 版本会从本机移除；历史面试记录不受影响。删除当前方案时会自动切回 SparkCue 默认方案。</p></div>
          ) : (
            <label className="field"><span>方案名称</span><input autoFocus aria-label="AI 方案名称" maxLength={40} value={schemeName} onChange={(event) => setSchemeName(event.target.value)} /><small>{schemeDialog.mode === 'create' ? '从最新系统默认模板开始，模型配置使用系统安全默认值。' : schemeDialog.mode === 'copy' ? '复制当前草稿、十档规则和模型配置，源方案保持不变。' : '只修改方案显示名称，不重写不可变历史版本。'}</small></label>
          )}
          <footer>
            <button className="secondary-button" disabled={schemeBusy} onClick={() => setSchemeDialog(null)}>取消</button>
            <button className={schemeDialog.mode === 'delete' ? 'danger-button' : 'primary-button'} disabled={schemeBusy || (schemeDialog.mode !== 'delete' && !schemeName.trim())} onClick={() => void submitSchemeDialog()}>{schemeBusy ? <LoaderCircle className="spin" size={14} /> : schemeDialog.mode === 'delete' ? <Trash2 size={14} /> : <Check size={14} />}{schemeBusy ? '处理中…' : schemeDialog.mode === 'delete' ? '确认删除' : '确认'}</button>
          </footer>
        </aside>
      </div>,
      globalThis.document.body
    )}
    {versionDialog && createPortal(
      <div className="document-preview-layer prompt-scheme-dialog-layer" role="presentation">
        <aside className="prompt-scheme-dialog prompt-version-dialog" role="dialog" aria-modal="true" aria-label={versionDialogTitle}>
          <header><div><span className="eyebrow">版本管理</span><h2>{versionDialogTitle}</h2></div><button className="icon-button" aria-label="关闭版本弹窗" disabled={schemeBusy} onClick={() => setVersionDialog(null)}><X size={18} /></button></header>
          {versionDialog.mode === 'publish' ? (
            <label className="field"><span>修改备注（选填）</span><textarea autoFocus aria-label="版本修改备注" maxLength={240} placeholder="例如：加强 6 档的通用知识边界，并调整默认回答长度。" value={versionNotes} onChange={(event) => setVersionNotes(event.target.value)} /><small>将发布 V{Math.max(0, ...versions.map((item) => item.version)) + 1}。留空时会根据变更模块自动生成备注；旧版本不会被覆盖。</small></label>
          ) : versionDialog.mode === 'copy' ? (
            <label className="field"><span>新方案名称</span><input autoFocus aria-label="版本副本方案名称" maxLength={40} value={versionCopyName} onChange={(event) => setVersionCopyName(event.target.value)} /><small>以 {scheme.name} V{versionDialogTarget?.version ?? '—'} 的不可变快照创建独立方案，并沿用其模型与回答配置，不复制 API Key。</small></label>
          ) : (
            <div className="prompt-scheme-delete-copy">
              <AlertTriangle size={22} />
              <p>{versionDialog.mode === 'restore'
                ? `把 ${scheme.name} V${versionDialogTarget?.version ?? '—'} 复制到当前草稿吗？${scheme.draft ? '现有未发布草稿会被替换。' : ''}历史版本本身不会被修改。`
                : versionDialog.mode === 'discard'
                  ? '确定放弃当前未发布草稿吗？已发布版本和历史面试记录不受影响，但本次未发布修改无法恢复。'
                  : `确定删除 ${scheme.name} V${versionDialogTarget?.version ?? '—'} 吗？该快照会从本机版本列表移除；当前使用版本、草稿来源版本和系统版本始终禁止删除。`}</p>
            </div>
          )}
          <footer>
            <button className="secondary-button" disabled={schemeBusy} onClick={() => setVersionDialog(null)}>取消</button>
            <button className={versionDialog.mode === 'delete' || versionDialog.mode === 'discard' ? 'danger-button' : 'primary-button'} disabled={schemeBusy || (versionDialog.mode === 'copy' && !versionCopyName.trim()) || (versionDialog.mode === 'publish' && !draftChanges.length)} onClick={() => void submitVersionDialog()}>
              {schemeBusy ? <LoaderCircle className="spin" size={14} /> : versionDialog.mode === 'delete' ? <Trash2 size={14} /> : versionDialog.mode === 'restore' || versionDialog.mode === 'discard' ? <RotateCcw size={14} /> : versionDialog.mode === 'copy' ? <Copy size={14} /> : <Save size={14} />}
              {schemeBusy ? '处理中…' : versionDialog.mode === 'delete' ? '确认删除' : versionDialog.mode === 'discard' ? '放弃草稿' : versionDialog.mode === 'restore' ? '恢复到草稿' : versionDialog.mode === 'copy' ? '创建并应用' : '发布新版本'}
            </button>
          </footer>
        </aside>
      </div>,
      globalThis.document.body
    )}
    </>
  )
}
