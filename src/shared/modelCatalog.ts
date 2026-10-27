import type { PersistedState, ProviderProfile } from './types'

export interface ModelRef { providerId: string; modelId: string }
export type ModelPurpose = 'answer' | 'preparation' | 'preparation-change' | 'preparation-grade' | 'capabilities' | 'job-analysis' | 'questions' | 'simulation' | 'practice' | 'speech-style' | 'prompt-test' | 'materials' | 'prompt-design' | 'intent-review'
export const MODEL_PURPOSE_LABELS: Record<ModelPurpose, string> = {
  answer: '面试回答模型', preparation: '资料整理模型（后台准备）', 'preparation-change': '换题模型', 'preparation-grade': '试答评分模型', capabilities: '能力识别', 'job-analysis': 'JD 深度分析',
  questions: '结构化出题', simulation: '模拟追问与评价', practice: '练习点评', 'speech-style': '表达学习',
  'prompt-test': 'Prompt 测试', materials: '补充材料准备', 'prompt-design': 'AI 写规则模型', 'intent-review': '复盘意图核对'
}
export interface ModelBindings {
  answer?: ModelRef
  preparation?: ModelRef
  overrides?: Partial<Record<Exclude<ModelPurpose, 'answer' | 'preparation'>, ModelRef>>
}
export interface CatalogModel { id: string; name: string; maxOutputTokens?: number; maxInputTokens?: number }
export interface ModelCatalog {
  providerId: string
  models: CatalogModel[]
  source: 'remote' | 'history' | 'builtin' | 'local'
  status: 'listed' | 'pending' | 'local'
  fetchedAt?: number
  endpoint: string
  message: string
}

export function modelRefKey(ref: ModelRef): string { return JSON.stringify([ref.providerId, ref.modelId]) }

export function purposeModel(state: Pick<PersistedState, 'providers' | 'settings'>, purpose: ModelPurpose): ModelRef {
  const bindings = state.settings.modelBindings
  const explicit = purpose === 'answer' || purpose === 'preparation' ? bindings?.[purpose] : bindings?.overrides?.[purpose]
  const inherited = ['prompt-test', 'preparation-change', 'preparation-grade'].includes(purpose) ? bindings?.answer : bindings?.preparation
  const provider = state.providers.find((item) => item.id === state.settings.activeProviderId) ?? state.providers[0]
  return explicit ?? (purpose === 'answer' ? undefined : inherited) ?? { providerId: provider.id, modelId: provider.model }
}

export function providerForModel(state: Pick<PersistedState, 'providers' | 'settings'>, purpose: ModelPurpose, override?: ModelRef): ProviderProfile {
  const ref = override ?? purposeModel(state, purpose)
  const provider = state.providers.find((item) => item.id === ref.providerId)
  if (!provider) throw new Error('所选厂商已不存在，请重新选择模型。')
  if (!provider.enabled) throw new Error(`当前模型不可用：${provider.name} 已停用，请选择已启用模型或在模型连接中启用。`)
  if (!ref.modelId.trim()) throw new Error('请先选择模型。')
  return { ...provider, model: ref.modelId.trim() }
}

export function fallbackCatalog(provider: ProviderProfile, previous?: ModelCatalog, message = '尚未获取目录；模型待验证。'): ModelCatalog {
  const ids = [...new Set([...(previous?.models.map((item) => item.id) ?? []), provider.connectionModel, provider.model].filter((id): id is string => Boolean(id?.trim())))]
  const local = provider.kind === 'mock'
  return {
    providerId: provider.id, models: ids.map((id) => ({ id, name: id })), endpoint: provider.endpoint,
    source: local ? 'local' : previous?.models.length ? 'history' : 'builtin', status: local ? 'local' : 'pending',
    fetchedAt: previous?.fetchedAt, message: local ? '本地演示，不调用云端。' : message
  }
}
