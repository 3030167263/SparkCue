import {
  AlertTriangle,
  Check,
  Copy,
  FileText,
  Layers3,
  LoaderCircle,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2
} from 'lucide-react'
import { useState } from 'react'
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
import type { GroundingLevel, PromptModule, PromptWorkspace } from '../../../shared/types'
import { useAppStore } from '../store/appStore'

type PromptEditorArea = 'grounding' | 'modules'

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

export function PromptSettingsView(): JSX.Element {
  const workspace = useAppStore((state) => state.promptWorkspace)
  const loading = useAppStore((state) => state.promptWorkspaceLoading)
  const loadError = useAppStore((state) => state.promptWorkspaceError)
  const setWorkspace = useAppStore((state) => state.setPromptWorkspace)
  const saveWorkspace = useAppStore((state) => state.savePromptWorkspace)
  const reloadWorkspace = useAppStore((state) => state.reloadPromptWorkspace)
  const [area, setArea] = useState<PromptEditorArea>('grounding')
  const [level, setLevel] = useState<GroundingLevel>(5)
  const [moduleId, setModuleId] = useState('assistant-role')
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [message, setMessage] = useState('')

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
  const systemSnapshot = latestSystemPromptSnapshot(workspace)
  const activeVersion = workspace.versions.find((item) => item.id === scheme.activeVersionId && item.schemeId === scheme.id)
  const preset = snapshot.groundingPrompts[level]
  const systemPreset = systemSnapshot.groundingPrompts[level]
  const groundingWarnings = validateGroundingPrompt(preset.prompt)
  const moduleIds = Array.from(new Set([
    ...systemSnapshot.modules.map((item) => item.id),
    ...snapshot.modules.map((item) => item.id)
  ]))
  const selectedModule = snapshot.modules.find((item) => item.id === moduleId)
  const systemModule = systemSnapshot.modules.find((item) => item.id === moduleId)
  const moduleWarnings = selectedModule ? validatePromptModule(selectedModule) : []
  const editable = scheme.source === 'user-custom'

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
      setMessage('草稿已保存到本机。它尚未发布为新版本，也不会在 Phase 7 前改变正式回答。')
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

  return (
    <section className="settings-section panel prompt-settings-shell">
      <header className="prompt-settings-summary">
        <div>
          <span className="eyebrow">AI 行为控制 · Phase 4</span>
          <h2>Prompt 与资料使用规则</h2>
          <p>本阶段可编辑并保存草稿；正式面试仍使用兼容规则，新 Prompt 将在 Phase 7 通过统一组装器接入。</p>
        </div>
        <div className="prompt-scheme-meta">
          <span className={scheme.source === 'system-default' ? 'system' : 'custom'}>{scheme.source === 'system-default' ? '系统默认' : '我的自定义'}</span>
          <strong>{scheme.name}</strong>
          <small>当前基线 V{activeVersion?.version ?? 1}{scheme.draft ? ' · 有未发布草稿' : ''}</small>
        </div>
      </header>

      {workspace.templateUpdate && (
        <div className="prompt-update-notice"><AlertTriangle size={16} /><span>发现新版系统模板 {workspace.templateUpdate.toRevision}。当前方案和草稿均未被覆盖。</span></div>
      )}

      <div className="prompt-workbench">
        <aside className="prompt-workbench-nav">
          <div className="prompt-area-tabs" role="tablist" aria-label="Prompt 编辑区域">
            <button className={area === 'grounding' ? 'active' : ''} onClick={() => setArea('grounding')}><FileText size={15} />10 档规则</button>
            <button className={area === 'modules' ? 'active' : ''} onClick={() => setArea('modules')}><Layers3 size={15} />Prompt 模块</button>
          </div>

          {area === 'grounding' ? (
            <div className="prompt-item-list" aria-label="回答松紧度档位">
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
          ) : (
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
          )}

          {!editable && <button className="primary-button prompt-copy-scheme" onClick={startEditing}><Copy size={15} />编辑为我的方案</button>}
        </aside>

        <div className="prompt-editor-pane">
          {area === 'grounding' ? (
            <>
              <header className="prompt-editor-heading">
                <div><span>松紧度 {level}</span><h3>{preset.name}</h3><p>{preset.description}</p></div>
                <span className={`prompt-origin-badge ${preset.origin === 'system-default' ? 'system' : 'custom'}`}>{preset.origin === 'system-default' ? '系统默认' : '我的自定义'}</span>
              </header>

              <div className="prompt-dimension-grid">
                {dimensionLabels.map(([key, label]) => <div key={key}><span>{label}</span><strong>{preset.dimensions[key] as number}</strong><i><b style={{ width: `${preset.dimensions[key]}%` }} /></i></div>)}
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
                  aria-label={`松紧度 ${level} Prompt`}
                  value={preset.prompt}
                  readOnly={!editable}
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
                <button className="secondary-button" disabled={!editable} onClick={() => apply(() => insertStandardGroundingTemplate(workspace, level))}><FileText size={14} />插入标准模板</button>
                <button className="secondary-button" disabled={!editable} onClick={() => apply(() => restoreGroundingPromptDefault(workspace, level))}><RotateCcw size={14} />恢复系统默认</button>
              </div>
            </>
          ) : selectedModule ? (
            <>
              <header className="prompt-editor-heading">
                <div><span>{categoryLabels[selectedModule.category]} · {selectedModule.technicalName}</span><h3>{selectedModule.label}</h3><p>{selectedModule.description}</p></div>
                <span className={`prompt-origin-badge ${selectedModule.origin === 'system-default' ? 'system' : 'custom'}`}>{selectedModule.origin === 'system-default' ? '系统默认' : '我的自定义'}</span>
              </header>
              <div className="prompt-module-impact"><strong>修改影响</strong><span>{selectedModule.impact}</span></div>
              <label className="toggle-row prompt-module-toggle"><div><strong>启用此模块</strong><span>关闭后，未来统一组装器不会把此模块发送给模型。</span></div><input type="checkbox" disabled={!editable} checked={selectedModule.enabled} onChange={(event) => apply(() => updatePromptModuleDraft(workspace, selectedModule.id, { enabled: event.target.checked }))} /></label>
              <label className="prompt-editor-field">
                <span>模块内容</span>
                <textarea aria-label={`${selectedModule.label} Prompt`} value={selectedModule.content} readOnly={!editable} onChange={(event) => apply(() => updatePromptModuleDraft(workspace, selectedModule.id, { content: event.target.value }))} />
              </label>
              <div className="prompt-validation-list">
                <strong>{moduleWarnings.length ? `格式建议 ${moduleWarnings.length} 项` : '格式检查通过'}</strong>
                {moduleWarnings.length ? moduleWarnings.map((item) => <div key={item.code} className={item.severity}><AlertTriangle size={14} /><span>{item.message}</span></div>) : <div className="passed"><Check size={14} /><span>模块内容可用。</span></div>}
              </div>
              <div className="prompt-editor-actions">
                <button className="secondary-button" onClick={() => void copyText(selectedModule.content)}><Copy size={14} />复制</button>
                <button className="secondary-button" disabled={!editable || !systemModule} onClick={() => apply(() => restorePromptModuleDefault(workspace, selectedModule.id))}><RotateCcw size={14} />恢复系统默认</button>
                <button className="danger-button" disabled={!editable} onClick={() => apply(() => deletePromptModuleDraft(workspace, selectedModule.id))}><Trash2 size={14} />从草稿移除</button>
              </div>
            </>
          ) : (
            <div className="prompt-module-deleted">
              <Trash2 size={22} /><h3>此模块已从当前草稿移除</h3><p>系统默认模板没有被删除，你可以随时恢复。</p>
              <button className="secondary-button" disabled={!editable || !systemModule} onClick={() => apply(() => restorePromptModuleDefault(workspace, moduleId))}><RotateCcw size={14} />恢复系统默认模块</button>
            </div>
          )}
        </div>
      </div>

      <footer className="prompt-settings-footer">
        <div className={saveState === 'error' ? 'error' : saveState === 'saved' ? 'success' : ''}>{message || (scheme.draft ? '当前有未发布草稿。' : '当前没有未发布修改。')}</div>
        <button className="primary-button" disabled={!scheme.draft || saveState === 'saving'} onClick={() => void saveDraft()}>{saveState === 'saving' ? <LoaderCircle className="spin" size={15} /> : saveState === 'saved' ? <Check size={15} /> : <Save size={15} />}{saveState === 'saving' ? '保存中…' : saveState === 'saved' ? '已保存' : '保存草稿'}</button>
      </footer>
    </section>
  )
}
