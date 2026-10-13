import type { ProviderProfile } from './types'

const OFFICIAL_DEEPSEEK_BASES = new Set([
  'https://api.deepseek.com',
  'https://api.deepseek.com/v1'
])

const DEEPSEEK_MODEL_ALIASES: Record<string, string> = {
  'deepseek-v4': 'deepseek-v4-flash'
}

export interface ProviderNormalization {
  provider: ProviderProfile
  changes: string[]
}

/**
 * Normalizes only known official DeepSeek shorthand values. Custom gateways are
 * deliberately left untouched so users retain control of their own endpoint.
 */
export function normalizeProviderProfile(provider: ProviderProfile): ProviderNormalization {
  if (provider.id !== 'deepseek') return { provider, changes: [] }

  const changes: string[] = []
  const trimmedEndpoint = provider.endpoint.trim().replace(/\/+$/u, '')
  const endpoint = OFFICIAL_DEEPSEEK_BASES.has(trimmedEndpoint)
    ? 'https://api.deepseek.com/chat/completions'
    : provider.endpoint.trim()
  if (endpoint !== provider.endpoint) changes.push('API 地址已补全为 /chat/completions')

  const modelAlias = DEEPSEEK_MODEL_ALIASES[provider.model.trim().toLowerCase()]
  const model = modelAlias ?? provider.model.trim()
  if (modelAlias) changes.push(`模型名 ${provider.model.trim()} 已改为 ${modelAlias}`)

  return { provider: { ...provider, endpoint, model }, changes }
}

export function deepSeekConfigurationHint(provider: ProviderProfile): string | null {
  if (provider.id !== 'deepseek') return null
  return 'DeepSeek 官方接口需填写 https://api.deepseek.com/chat/completions；实时可选 deepseek-flash（旧 deepseek-v4-flash 名称仍兼容），后台准备可单独配置 deepseek-v4-pro。'
}
