import { useEffect, useRef, useState } from 'react'
import type { GroundingLevel, PromptSchemeSnapshot, PromptWorkspace } from '../../../shared/types'
import { currentPromptConfiguration, effectivePromptSnapshot, validateCurrentPromptSnapshot } from '../../../shared/promptConfiguration'
import { STANDARD_GROUNDING_PROMPT_TEMPLATE, validateGroundingPrompt, validatePromptModule, latestSystemPromptSnapshot } from '../../../shared/promptEditing'
import { copyCurrentPromptScheme, deletePromptScheme, renamePromptScheme } from '../../../shared/promptSchemes'
import { SYSTEM_PROMPT_SCHEME_ID } from '../../../shared/promptWorkspace'
import { installNaturalAnswerScheme, NATURAL_SCHEME_ID, naturalDefaultSnapshot } from '../../../shared/prompts/naturalAnswerPrompts'
import { useAppStore } from '../store/appStore'
import { ModelPicker } from './ModelPicker'
import { PromptPreviewWorkbench } from './PromptPreviewWorkbench'
import { PromptTestWorkbench } from './PromptTestWorkbench'
import { NaturalPreparationSettings } from './NaturalPreparationSettings'
import { PromptDesignWorkbench } from './PromptDesignWorkbench'
import { useNavigationField } from '../services/navigationHistory'
import { useRetainedState } from '../services/useRetainedState'
import { outputTokenLimit } from '../../../shared/outputTokens'

type Section = 'common' | 'design' | 'levels' | 'context' | 'preview' | 'history'
const sections: Array<[Section, string]> = [['common', '常用设置'], ['design', 'AI 帮我写规则'], ['levels', '十档规则'], ['context', '上下文与输出'], ['preview', '预览与测试'], ['history', '历史版本']]
const retainedInputs = new Map<string, PromptSchemeSnapshot>()

function NumberSetting({ label, value, min, max, integer = false, onChange, onInvalid }: {
  label: string; value: number; min: number; max: number; integer?: boolean; onChange(value: number): void; onInvalid(message: string): void
}): JSX.Element {
  const [text, setText] = useRetainedState(`prompt:number:${label}`, String(value))
  const invalid = useRef(!text.trim() || !Number.isFinite(Number(text)) || Number(text) < min || Number(text) > max || (integer && !Number.isInteger(Number(text))))
  useEffect(() => { if (!invalid.current) setText(String(value)) }, [value])
  return <label className="field"><span>{label}</span><input aria-label={label} inputMode="decimal" aria-invalid={invalid.current} value={text} onChange={(event) => {
    const next = event.target.value; setText(next); const parsed = Number(next)
    invalid.current = !next.trim() || !Number.isFinite(parsed) || parsed < min || parsed > max || (integer && !Number.isInteger(parsed))
    if (invalid.current) onInvalid(`${label}尚未完整或超出 ${min}～${max}，保留输入，不覆盖有效设置。`)
    else onChange(parsed)
  }} /><small>{invalid.current ? '此输入未保存；最后有效值保持不变。' : `${min}～${max}${integer ? '，仅整数' : ''}。${integer ? '回答种类仍控制实际篇幅；提高上限不会让一句直答变长。' : '温度不保证答案每次不同。'}`}</small></label>
}

export function PromptSettingsView(): JSX.Element {
  const workspace = useAppStore((state) => state.promptWorkspace)
  const providers = useAppStore((state) => state.providers)
  const legacyInstructions = useAppStore((state) => state.settings.customInstructions)
  const loadError = useAppStore((state) => state.promptWorkspaceError)
  const [section, setSection] = useNavigationField<Section>('settings', 'promptSection', 'common')
  const [level, setLevel] = useState<GroundingLevel>(5)
  const [draft, setDraft] = useState<PromptSchemeSnapshot | undefined>(() => workspace ? retainedInputs.get(workspace.currentSchemeId) ?? effectivePromptSnapshot(workspace) : undefined)
  const [status, setStatus] = useState(workspace ? '已生效，下次回答使用；修改会自动保存。' : '正在读取当前配置…')
  const [failure, setFailure] = useState(false)
  const [tick, setTick] = useState(0)
  const [wide, setWide] = useState(false)
  const [previewTab, setPreviewTab] = useNavigationField<'preview' | 'test'>('settings', 'previewTab', 'preview')
  const testTab = previewTab === 'test'
  const setTestTab = (value: boolean): void => setPreviewTab(value ? 'test' : 'preview')
  const [schemeName, setSchemeName] = useRetainedState('prompt:scheme-name', '我的回答方案')
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const dirty = useRef(false), sequence = useRef(0), immediate = useRef(false), saving = useRef(false), mounted = useRef(true), owner = useRef('')
  const pending = useRef<PromptSchemeSnapshot>()
  const pendingNotes = useRef<string>()
  const content = useRef<HTMLDivElement>(null)
  useEffect(() => { content.current?.scrollTo({ top: 0 }) }, [section, testTab])
  const flushRef = useRef<() => Promise<boolean>>(async () => true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; if (dirty.current) void flushRef.current() } }, [])
  useEffect(() => {
    if (!workspace) return
    if (!dirty.current || owner.current !== workspace.currentSchemeId) {
      const retained = retainedInputs.get(workspace.currentSchemeId)
      owner.current = workspace.currentSchemeId
      const next = retained ?? effectivePromptSnapshot(workspace)
      pending.current = next; setDraft(next); dirty.current = Boolean(retained)
      if (retained) { sequence.current++; setTick((value) => value + 1) }
      else setStatus('已生效，下次回答使用；修改会自动保存。')
    }
  }, [workspace])
  const flush = async (): Promise<boolean> => {
    if (!dirty.current || !pending.current) return true
    if (saving.current) return false
    const current = useAppStore.getState().promptWorkspace
    if (!current) return false
    const captured = sequence.current, snapshot = structuredClone(pending.current), notes = pendingNotes.current
    try { validateCurrentPromptSnapshot(snapshot) } catch (error) { if (mounted.current) { setStatus(String(error)); setFailure(true) } return false }
    saving.current = true
    if (mounted.current) { setStatus('正在保存…输入仍可编辑'); setFailure(false) }
    try {
      const result = await window.interviewApi.prompts.configure({ schemeId: current.currentSchemeId, baseRevision: currentPromptConfiguration(current)?.id, snapshot, notes })
      owner.current = result.workspace.currentSchemeId
      retainedInputs.delete(current.currentSchemeId)
      if (captured === sequence.current) { dirty.current = false; pending.current = snapshot }
      else retainedInputs.set(result.workspace.currentSchemeId, structuredClone(pending.current!))
      useAppStore.setState({ promptWorkspace: result.workspace, settings: result.settings, promptWorkspaceError: undefined })
      if (mounted.current) { setStatus(captured === sequence.current ? '已生效，下次回答使用；当前答案不会被中断。' : '上一处已保存，继续保存新输入…'); setFailure(false) }
      return true
    } catch (error) { if (mounted.current) { setFailure(true); setStatus(`保存失败，输入保留：${String(error)}`) } return false }
    finally { saving.current = false; if (dirty.current && captured !== sequence.current) { if (mounted.current) setTick((value) => value + 1); else void flushRef.current() } }
  }
  flushRef.current = flush
  useEffect(() => { if (!dirty.current) return; const timer = window.setTimeout(() => void flushRef.current(), immediate.current ? 0 : 500); return () => window.clearTimeout(timer) }, [tick])
  const edit = (change: (snapshot: PromptSchemeSnapshot) => void, instantly = false, notes?: string): void => {
    const next = structuredClone(pending.current ?? draft!); change(next)
    pending.current = next; dirty.current = true; immediate.current = instantly
    pendingNotes.current = notes
    retainedInputs.set(owner.current, next); sequence.current++; setTick((value) => value + 1); setDraft(next)
    setStatus(instantly ? '正在保存选项…' : '输入已保留，停止编辑约 0.5 秒后保存'); setFailure(false)
  }
  const saveWorkspace = async (next: PromptWorkspace): Promise<void> => { await window.interviewApi.prompts.save(next); useAppStore.getState().setPromptWorkspace(next) }
  const rename = async (): Promise<void> => {
    if (!(await flushRef.current())) return
    const latest = useAppStore.getState().promptWorkspace!
    await saveWorkspace(renamePromptScheme(latest, latest.currentSchemeId, schemeName))
    setStatus('方案名称已保存；回答规则和历史不变。')
  }
  const adoptLegacy = async (): Promise<void> => {
    if (!(await flushRef.current())) return
    const original = useAppStore.getState().settings.customInstructions.trim()
    if (!original) return
    edit((next) => {
      let module = next.modules.find((item) => item.id === 'user-instructions')
      if (!module) { module = structuredClone(latestSystemPromptSnapshot(useAppStore.getState().promptWorkspace!).modules.find((item) => item.id === 'user-instructions')!); next.modules.push(module) }
      if (!module.content.includes(original)) module.content = `${module.content}\n${original}`.trim()
      module.enabled = true; module.origin = 'user-custom'
    }, true)
    if (!(await flushRef.current())) return
    const store = useAppStore.getState(); store.setSettings({ customInstructions: '' })
    try { await store.persist(true); setStatus('旧补充要求已合并到当前规则并生效，旧字段已清空；没有改写历史。') }
    catch { store.setSettings({ customInstructions: original }); throw new Error('规则已合并，但旧字段清理保存失败；原内容保留，请重试合并。') }
  }
  const switchScheme = async (id: string): Promise<void> => {
    if (!(await flushRef.current())) return
    const latest = useAppStore.getState().promptWorkspace!, next = { ...latest, currentSchemeId: id }
    const snapshot = effectivePromptSnapshot(next, id)
    await saveWorkspace(next)
    const result = await window.interviewApi.prompts.configure({ schemeId: id, snapshot, notes: '切换回答方案' })
    useAppStore.setState({ promptWorkspace: result.workspace, settings: result.settings })
    dirty.current = false; owner.current = id; pending.current = snapshot; setDraft(snapshot); setStatus('方案已切换，下次回答使用；无需发布。')
  }
  const action = (operation: () => Promise<void>): void => { void operation().catch((error) => { setFailure(true); setStatus(String(error)) }) }
  const removeScheme = async (): Promise<void> => {
    if (!deleteConfirm) { setDeleteConfirm(true); setStatus('再点击一次确认删除当前个人方案；历史答案中的请求快照不会删除。'); return }
    if (!(await flushRef.current())) return
    const id = useAppStore.getState().promptWorkspace!.currentSchemeId
    await switchScheme(SYSTEM_PROMPT_SCHEME_ID)
    await saveWorkspace(deletePromptScheme(useAppStore.getState().promptWorkspace!, id))
    retainedInputs.delete(id); setDeleteConfirm(false); setStatus('个人方案已删除，已使用系统默认。历史回答及请求快照保留。')
  }
  const copy = (text: string): void => { void navigator.clipboard.writeText(text).then(() => setStatus('已复制'), () => setStatus('复制失败，请选择正文手动复制。')) }
  const retry = async (): Promise<void> => {
    const latest = await window.interviewApi.prompts.load()
    useAppStore.getState().setPromptWorkspace(latest)
    await flushRef.current()
  }
  if (!workspace || !draft) return <section className="prompt-loading"><p>{loadError || '正在加载回答设置…'}</p><button onClick={() => void useAppStore.getState().reloadPromptWorkspace()}>重新读取</button></section>
  const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)!, baseline = workspace.versions.find((item) => item.id === scheme.activeVersionId)!, current = currentPromptConfiguration(workspace)
  const defaults = draft.naturalAnswer ? naturalDefaultSnapshot(draft.model, draft.naturalAnswer.preparationModel) : latestSystemPromptSnapshot(workspace)
  const preset = draft.groundingPrompts[level]
  const checkpoints = new Map<string, NonNullable<PromptWorkspace['configuration']>['revisions'][number]>()
  workspace.configuration?.revisions.filter((item) => item.schemeId === scheme.id).forEach((item) => checkpoints.set(item.checkpointId, item))
  const restore = (snapshot: PromptSchemeSnapshot): void => edit((next) => Object.assign(next, structuredClone(snapshot)), true, '恢复历史设置：原件保留，建立新检查点')
  return <section className="prompt-settings-flat" data-testid="prompt-settings-immediate">
    <header className="prompt-settings-summary"><div><span className="eyebrow">AI 回答 · 即时配置</span><h2>{scheme.name}</h2><p>选项立即保存，文字停止编辑约 0.5 秒后保存。只影响下一次请求；编辑系统默认会建立个人副本，历史原件不改写。</p></div></header>
    <div className={`prompt-autosave-status ${failure ? 'error' : ''}`} role="status" aria-live="polite"><span>{status}</span>{failure && <button onClick={() => action(retry)}>重试保存</button>}<small>当前修订 R{current?.revision ?? 1} · 系统模板始终可恢复</small></div>
    {legacyInstructions.trim() && <div className="notice prompt-legacy-migration" aria-label="旧补充要求迁移"><p>旧连接页的补充要求仍会发送。可合并到“上下文与输出”的用户补充规则，统一管理；不会覆盖原规则。</p><pre>{legacyInstructions}</pre><button className="secondary-button" onClick={() => action(adoptLegacy)}>合并旧补充要求</button></div>}
    <div className="prompt-flat-workbench"><nav className="prompt-flat-nav" aria-label="AI 回答分区">{sections.map(([id, label]) => <button key={id} className={section === id ? 'selected' : ''} onClick={() => setSection(id)}>{label}</button>)}</nav><div ref={content} className="prompt-flat-content">
      {section === 'common' && <><h3>常用设置</h3>{!draft.naturalAnswer && <button onClick={() => action(async () => { if (!(await flushRef.current())) return; const next = installNaturalAnswerScheme(useAppStore.getState().promptWorkspace!, draft.model); await saveWorkspace(next); await switchScheme(NATURAL_SCHEME_ID) })}>启用自然口语方案</button>}<div className="form-grid">
        <label className="field"><span>当前回答方案</span><select aria-label="当前回答方案" value={scheme.id} onChange={(event) => action(() => switchScheme(event.target.value))}>{workspace.schemes.map((item) => <option value={item.id} key={item.id}>{item.name}{item.source === 'system-default' ? ' · 系统默认' : ''}</option>)}</select><small>切换规则与模型；缺少 Key 不妨碍配置，只限制实际调用。</small></label>
        <ModelPicker label="面试回答模型" providers={providers} value={{ providerId: draft.model.providerId, modelId: draft.model.model }} onChange={(value) => edit((next) => { next.model.providerId = value.providerId; next.model.model = value.modelId }, true)} />
        <label className="field"><span>默认回答档位</span><select aria-label="默认回答档位" value={draft.groundingLevel} onChange={(event) => edit((next) => { next.groundingLevel = Number(event.target.value) as GroundingLevel }, true)}>{Object.values(draft.groundingPrompts).map((item) => <option key={item.level} value={item.level}>{item.level} 档 · {item.name}</option>)}</select><small>{draft.groundingPrompts[draft.groundingLevel].description}</small></label>
        <label className="field"><span>默认回答种类</span><select aria-label="默认回答种类" value={draft.answerLength} onChange={(event) => edit((next) => { next.answerLength = event.target.value as typeof next.answerLength }, true)}>{ANSWER_DETAIL_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select><small>{ANSWER_DETAIL[draft.answerLength].description} 仅影响下一次请求，不中断当前答案。</small></label>
        <NumberSetting label="表达变化程度（温度）" value={draft.model.temperature} min={0} max={2} onChange={(value) => edit((next) => { next.model.temperature = value })} onInvalid={setStatus} />
        <NumberSetting label="回答输出空间上限" value={draft.model.maxOutputTokens} min={64} max={outputTokenLimit(draft.model)} integer onChange={(value) => edit((next) => { next.model.maxOutputTokens = value })} onInvalid={setStatus} />
        {draft.naturalAnswer && <NaturalPreparationSettings configuration={draft.naturalAnswer} providers={providers} disabled={false} saveMode="quick" onChange={(change) => edit((next) => { next.naturalAnswer = { ...next.naturalAnswer!, ...change } }, true)} />}
      </div><div className="prompt-flat-actions"><input aria-label="方案名称" value={schemeName} onChange={(event) => setSchemeName(event.target.value)} placeholder="新方案或重命名后的名称" /><button onClick={() => action(async () => { if (!(await flushRef.current())) return; const next = copyCurrentPromptScheme(useAppStore.getState().promptWorkspace!, schemeName.trim()); await saveWorkspace(next); await switchScheme(next.currentSchemeId) })}>复制为新方案</button><button disabled={scheme.source === 'system-default'} onClick={() => action(rename)}>重命名我的方案</button>{scheme.source !== 'system-default' && <button className="danger-action" onClick={() => action(removeScheme)}>{deleteConfirm ? '确认删除当前方案' : '删除我的方案'}</button>}</div><p>密钥只在“模型连接”保存，不进入方案、修订或导出。</p></>}
      {section === 'levels' && <><h3>十档规则</h3><p>修改影响所选档位下所有新回答；规则越完整，行为越容易理解和控制。</p><label className="field"><span>查看和编辑哪个档位</span><select aria-label="编辑回答档位" value={level} onChange={(event) => setLevel(Number(event.target.value) as GroundingLevel)}>{Object.values(draft.groundingPrompts).map((item) => <option key={item.level} value={item.level}>{item.level} 档 · {item.name}</option>)}</select><small>{preset.description}</small></label>
        <label className="field"><span>档位名称</span><input aria-label="档位名称" value={preset.name} onChange={(event) => edit((next) => { next.groundingPrompts[level].name = event.target.value })} /></label><label className="field"><span>首页档位说明</span><textarea aria-label="档位说明" rows={2} value={preset.description} onChange={(event) => edit((next) => { next.groundingPrompts[level].description = event.target.value })} /><small>首页同步读取这里，不再维护两份说明。</small></label>
        <label className={`field ${wide ? 'expanded-prompt' : ''}`}><span>本档回答规则</span><textarea aria-label="当前档位 Prompt" rows={wide ? 22 : 12} value={preset.prompt} onChange={(event) => edit((next) => { next.groundingPrompts[level].prompt = event.target.value; next.groundingPrompts[level].origin = 'user-custom' })} /><small>建议说明资料不足的处理、事实边界、通用知识、推演和输出要求。可编辑或清空；建议不会阻止保存。</small></label>
        <div className="prompt-flat-actions"><button onClick={() => setWide(!wide)}>{wide ? '收起编辑区' : '展开宽编辑区'}</button><button onClick={() => copy(preset.prompt)}>复制规则</button><button onClick={() => edit((next) => { next.groundingPrompts[level].prompt = STANDARD_GROUNDING_PROMPT_TEMPLATE })}>插入标准模板</button><button onClick={() => edit((next) => { next.groundingPrompts[level] = structuredClone(defaults.groundingPrompts[level]) }, true)}>恢复本档默认</button></div>
        {validateGroundingPrompt(preset.prompt).map((warning) => <p className={warning.severity === 'high-risk' ? 'inline-error' : 'notice'} key={warning.code}>建议：{warning.message}</p>)}<details><summary>查看系统默认原文</summary><pre>{defaults.groundingPrompts[level].prompt}</pre></details></>}
      {section === 'context' && <><h3>上下文与输出</h3><p>模块直接展开编辑。关闭的模块不会发送；原始简历与当前问题在预览中查看，不在此改写。</p>{draft.modules.map((module) => <div className="prompt-flat-module" key={module.id}><label className="toggle-row"><div><strong>{module.label}</strong><span>{module.description} {module.impact}</span></div><input type="checkbox" aria-label={`启用${module.label}`} checked={module.enabled} onChange={(event) => edit((next) => { next.modules.find((item) => item.id === module.id)!.enabled = event.target.checked }, true)} /></label><label className="field"><span>{module.label}规则正文</span><textarea aria-label={`${module.label}规则正文`} rows={6} value={module.content} onChange={(event) => edit((next) => { const item = next.modules.find((item) => item.id === module.id)!; item.content = event.target.value; item.origin = 'user-custom' })} /></label><div className="prompt-flat-actions"><button onClick={() => copy(module.content)}>复制</button><button onClick={() => edit((next) => { const original = defaults.modules.find((item) => item.id === module.id); if (original) Object.assign(next.modules.find((item) => item.id === module.id)!, structuredClone(original)) }, true)}>恢复默认</button><button onClick={() => edit((next) => { next.modules = next.modules.filter((item) => item.id !== module.id) }, true)}>移除此模块</button></div>{validatePromptModule(module).map((warning) => <p key={warning.code} className={warning.severity === 'high-risk' ? 'inline-error' : 'notice'}>建议：{warning.message}</p>)}</div>)}<button onClick={() => edit((next) => { for (const module of defaults.modules) if (!next.modules.some((item) => item.id === module.id)) next.modules.push(structuredClone(module)) }, true)}>恢复已移除系统模块</button></>}
      {section === 'preview' && <><div className="prompt-flat-actions"><button className={!testTab ? 'selected' : ''} onClick={() => setTestTab(false)}>AI 将看到什么（不联网）</button><button className={testTab ? 'selected' : ''} onClick={() => setTestTab(true)}>实际模型测试（可能收费）</button></div>{dirty.current && <p role="status">当前输入尚未保存。请先等待“已生效”或重试；预览不使用未保存输入。</p>}{testTab ? <PromptTestWorkbench scheme={scheme} activeVersion={{ ...baseline, snapshot: effectivePromptSnapshot(workspace) }} source="published" /> : <PromptPreviewWorkbench workspace={workspace} />}<label className="toggle-row"><div><strong>正式回答发送前审阅</strong><span>开启后需人工确认才调用，默认关闭以保持实时速度。</span></div><input aria-label="发送前审阅" type="checkbox" checked={workspace.reviewBeforeSend} onChange={(event) => action(async () => { const checked = event.target.checked; if (!(await flushRef.current())) return; await saveWorkspace({ ...useAppStore.getState().promptWorkspace!, reviewBeforeSend: checked }); setStatus('审阅偏好已保存') })} /></label></>}
      {section === 'history' && <><h3>历史版本</h3><p>连续编辑合并为检查点展示，内部修订仍不可变；恢复产生新记录，不改写历史答案。</p>{[...checkpoints.values()].reverse().map((revision) => <div className="prompt-history-row" key={revision.id}><strong>R{revision.revision} · {new Date(revision.createdAt).toLocaleString()}{revision.id === current?.id ? ' · 当前' : ''}</strong><span>{revision.notes}</span><details><summary>查看原件</summary><pre>{JSON.stringify(revision.snapshot, null, 2)}</pre></details><button onClick={() => restore(revision.snapshot)}>恢复为新设置</button></div>)}{workspace.versions.filter((item) => item.schemeId === scheme.id).reverse().map((version) => <div className="prompt-history-row" key={version.id}><strong>旧版 V{version.version} · {version.notes}</strong><details><summary>查看历史原件</summary><pre>{JSON.stringify(version.snapshot, null, 2)}</pre></details><button onClick={() => restore(version.snapshot)}>恢复为新设置</button></div>)}{workspace.configuration?.archivedDrafts.filter((item) => item.schemeId === scheme.id).map((archive, index) => <div className="prompt-history-row" key={index}><strong>{archive.label}</strong><span>升级时没有自动启用或丢弃。</span><details><summary>查看归档修改</summary><pre>{JSON.stringify(archive.draft.snapshot, null, 2)}</pre></details><button onClick={() => restore(archive.draft.snapshot)}>采用归档为新设置</button></div>)}</>}
      {section === 'design' && <PromptDesignWorkbench beforeStart={() => flushRef.current()} />}
    </div></div>
  </section>
}
import { ANSWER_DETAIL, ANSWER_DETAIL_OPTIONS } from "../../../shared/answerDetail"
