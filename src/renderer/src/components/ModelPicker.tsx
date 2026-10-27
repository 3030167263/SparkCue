import { useEffect, useId, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { fallbackCatalog, MODEL_PURPOSE_LABELS, purposeModel, type ModelCatalog, type ModelPurpose, type ModelRef } from '../../../shared/modelCatalog'
import type { ProviderProfile } from '../../../shared/types'
import { GlassSelect } from './GlassSelect'
import { useAppStore } from '../store/appStore'
import { navigateSparkCue } from '../services/navigation'
import { currentPromptConfiguration, effectivePromptSnapshot } from '../../../shared/promptConfiguration'

export function ModelPicker({ label, value, providers, onChange, fixedProvider = false, description }: {
  label: string; value: ModelRef; providers: ProviderProfile[]; onChange(value: ModelRef): void; fixedProvider?: boolean; description?: string
}): JSX.Element {
  const id = useId()
  const provider = providers.find((item) => item.id === value.providerId)
  const [catalog, setCatalog] = useState<ModelCatalog>()
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sequence = useRef(0)
  useEffect(() => {
    const seq = ++sequence.current
    setSearch(''); setBusy(false); setError(''); setCatalog(undefined)
    if (!provider) return
    void window.interviewApi.models.catalog(provider.id).then((result) => { if (seq === sequence.current) setCatalog(result) }, () => { if (seq === sequence.current) setCatalog(fallbackCatalog(provider)) })
    return () => { sequence.current += 1 }
  }, [provider?.id, provider?.endpoint, provider?.hasApiKey])
  useEffect(() => {
    const changed = (event: Event): void => {
      const next = (event as CustomEvent<ModelCatalog>).detail
      if (next.providerId === value.providerId) setCatalog(next)
    }
    window.addEventListener('model-catalog-updated', changed)
    return () => window.removeEventListener('model-catalog-updated', changed)
  }, [value.providerId])
  const refresh = async (): Promise<void> => {
    if (!provider) return
    const seq = ++sequence.current
    setBusy(true); setError('')
    try {
      // Wait for current endpoint/config writes before main-process discovery.
      await useAppStore.getState().persist(true)
      const result = await window.interviewApi.models.refresh(provider.id)
      window.dispatchEvent(new CustomEvent('model-catalog-updated', { detail: result }))
      if (seq === sequence.current) setCatalog(result)
    } catch { if (seq === sequence.current) setError('目录读取或保存失败；当前模型不变，可稍后刷新。') }
    finally { if (seq === sequence.current) setBusy(false) }
  }
  const directory = catalog ?? (provider ? fallbackCatalog(provider) : undefined)
  const matching = (directory?.models ?? []).filter((item) => `${item.id} ${item.name}`.toLowerCase().includes(search.toLowerCase()))
  const items = matching.some((item) => item.id === value.modelId) ? matching : [{ id: value.modelId, name: `${value.modelId}（目录未列出 · 待验证）` }, ...matching]
  return <div className="model-picker" role="group" aria-label={label} aria-describedby={`${id}-help`}>
    <strong>{label}</strong>
    {description && <p className="model-purpose-description">{description}</p>}
    {!fixedProvider && <GlassSelect label="厂商" ariaLabel={`${label}厂商`} value={value.providerId} options={providers.map((item) => ({ value: item.id, label: `${item.name}${!item.enabled ? ' · 未启用' : ''}` }))} onChange={(providerId) => {
      const next = providers.find((item) => item.id === providerId)
      if (next) onChange({ providerId, modelId: next.connectionModel ?? next.model })
    }} />}
    <div className="model-picker-directory">
      <input aria-label={`${label}搜索模型`} value={search} placeholder="搜索模型名称（不修改当前选择）" onChange={(event) => setSearch(event.target.value)} />
      <button type="button" className="secondary-button" onClick={() => void refresh()} disabled={busy} aria-label={`${label}刷新目录`}><RefreshCw size={14} className={busy ? 'spin' : ''} />{busy ? '获取中' : '刷新目录'}</button>
    </div>
    <GlassSelect label="模型" ariaLabel={label} title={value.modelId} value={value.modelId} options={items.map((item) => ({ value: item.id, label: item.name }))} onChange={(modelId) => onChange({ ...value, modelId })} />
    <small id={`${id}-help`} role="status">{error || directory?.message} {directory?.source === 'remote' ? '来源：厂商目录' : directory?.source === 'history' ? '来源：历史目录 · 待验证' : directory?.source === 'local' ? '' : '来源：内置/旧配置 · 待验证'}{directory?.fetchedAt ? ` · ${new Date(directory.fetchedAt).toLocaleString()}` : ''}</small>
    {provider && !provider.enabled && <button type="button" className="text-button" onClick={() => navigateSparkCue('settings', 'model')}>此厂商未启用，前往模型连接启用（仍可编辑选择）</button>}
    {provider?.kind !== 'mock' && !provider?.hasApiKey && <button type="button" className="text-button" onClick={() => navigateSparkCue('settings', 'model')}>未配置密钥，前往模型连接（仍可选择，调用前需配置）</button>}
  </div>
}

export function PurposeModelPicker({ purpose }: { purpose: ModelPurpose }): JSX.Element {
  const providers = useAppStore((state) => state.providers)
  const settings = useAppStore((state) => state.settings)
  const [status, setStatus] = useState('')
  const [unsaved, setUnsaved] = useState<{ value: ModelRef }>()
  const [saveFailed, setSaveFailed] = useState(false)
  const ref = purposeModel({ settings, providers }, purpose)
  const save = async (value: ModelRef | undefined): Promise<void> => {
    setSaveFailed(false)
    if (value) setUnsaved({ value })
    const store = useAppStore.getState()
    if ((purpose === 'answer' || purpose === 'preparation') && value && store.promptWorkspace) {
      setStatus('正在保存…')
      try {
        const workspace = store.promptWorkspace
        const snapshot = effectivePromptSnapshot(workspace)
        if (purpose === 'answer') snapshot.model = { ...snapshot.model, providerId: value.providerId, model: value.modelId }
        else if (snapshot.naturalAnswer) snapshot.naturalAnswer.preparationModel = { ...snapshot.naturalAnswer.preparationModel, providerId: value.providerId, model: value.modelId }
        else {
          store.setSettings({ modelBindings: { ...store.settings.modelBindings, preparation: value } })
          await store.persist(true); setUnsaved(undefined); setStatus('已保存，下次请求使用'); return
        }
        const result = await window.interviewApi.prompts.configure({ schemeId: workspace.currentSchemeId, baseRevision: currentPromptConfiguration(workspace)?.id, snapshot })
        useAppStore.setState({ promptWorkspace: result.workspace, settings: result.settings })
        setUnsaved(undefined)
        setStatus('已生效，下次请求使用')
      } catch { setSaveFailed(true); setStatus('保存失败，选择仍保留，实际请求仍用已保存设置；请重试。') }
      return
    }
    const bindings = store.settings.modelBindings ?? {}
    store.setSettings({ ...(purpose === 'answer' && value ? { activeProviderId: value.providerId } : {}), modelBindings: purpose === 'answer' || purpose === 'preparation'
      ? { ...bindings, [purpose]: value }
      : { ...bindings, overrides: { ...bindings.overrides, [purpose]: value } } })
    setStatus('正在保存…')
    try { await store.persist(true); setUnsaved(undefined); setStatus('已保存，下次请求使用') }
    catch { setSaveFailed(true); setStatus('保存失败，选择仍保留在页面，请重试') }
  }
  return <div className="purpose-model-picker"><ModelPicker label={MODEL_PURPOSE_LABELS[purpose]} description={purpose === 'preparation' ? '分析公司、简历、JD 和补充材料，预测本轮问题并整理答题方向。在面试准备工作台点击“开始准备”才启动。选择模型只保存设置，不会自行发起准备。其他准备功能默认跟随此模型，单独选择的功能除外。它不是语音识别模型，也不直接生成面试中的当前答案。' : purpose === 'materials' ? '分析补充材料与岗位的关联、可能考察方向和待核实信息。点击“应用材料并准备”才启动；选择模型或刷新目录不会发起分析。' : undefined} providers={providers} value={unsaved?.value ?? ref} onChange={(value) => void save(value)} />
    {saveFailed && <button className="text-button" onClick={() => void save(unsaved?.value)}>重试保存模型选择</button>}
    {purpose !== 'answer' && purpose !== 'preparation' && <button type="button" className="text-button" onClick={() => void save(undefined)}>跟随{['prompt-test', 'preparation-change', 'preparation-grade'].includes(purpose) ? '面试回答' : '面试准备'}模型</button>}
    <small role="status">{status || '配置用于下一次请求，不打断当前任务。'}</small></div>
}
