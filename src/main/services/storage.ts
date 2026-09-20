import { app, safeStorage } from 'electron'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createDefaultState } from '../../shared/defaults'
import { fingerprintContent, formatDocumentShortId } from '../../shared/documentIdentity'
import { inferJobDescriptionMetadata, structureForDocument } from '../../shared/documentStructure'
import { createEmptyUserProfile, refreshUserProfile } from '../../shared/userProfile'
import { normalizeProviderProfile } from '../../shared/providerNormalization'
import type { KnowledgeDocument, PersistedState, ProviderProfile } from '../../shared/types'

const statePath = (): string => path.join(app.getPath('userData'), 'interview-state.json')
const secretPath = (): string => path.join(app.getPath('userData'), 'provider-secrets.json')

const LEGACY_MODELS: Record<string, Set<string>> = {
  deepseek: new Set(['deepseek-chat', 'deepseek-reasoner']),
  openai: new Set(['gpt-4.1-mini']),
  zhipu: new Set(['glm-4-flash']),
  qwen: new Set(['qwen-plus']),
  minimax: new Set(['MiniMax-Text-01']),
  kimi: new Set(['moonshot-v1-8k']),
  claude: new Set(['claude-3-5-haiku-latest']),
  gemini: new Set(['gemini-2.0-flash'])
}

const LEGACY_ENDPOINTS: Record<string, Set<string>> = {
  minimax: new Set(['https://api.minimax.chat/v1/text/chatcompletion_v2'])
}

function migrateProviders(stored: ProviderProfile[] | undefined, defaults: ProviderProfile[]): ProviderProfile[] {
  if (!stored?.length) return defaults
  const storedById = new Map(stored.map((provider) => [provider.id, provider]))
  const known = defaults.map((fallback) => {
    const provider = storedById.get(fallback.id)
    if (!provider) return fallback
    const normalized = normalizeProviderProfile(provider)
    return {
      ...fallback,
      ...normalized.provider,
      model: LEGACY_MODELS[provider.id]?.has(normalized.provider.model) ? fallback.model : normalized.provider.model,
      endpoint: LEGACY_ENDPOINTS[provider.id]?.has(normalized.provider.endpoint) ? fallback.endpoint : normalized.provider.endpoint
    }
  })
  const custom = stored.filter((provider) => !defaults.some((fallback) => fallback.id === provider.id))
  return [...known, ...custom]
}

function migrateDocuments(stored: KnowledgeDocument[] | undefined): KnowledgeDocument[] {
  const usedShortIds = new Set<string>()
  return (stored ?? []).map((document, index) => {
    const createdAt = Number.isFinite(document.createdAt) ? document.createdAt : Date.now() + index
    const structure = structureForDocument(document.content || '', document.type, document.metadata?.structure)
    const baseShortId = document.shortId || formatDocumentShortId(document.type, createdAt, document.id || `legacy${index}`)
    let shortId = baseShortId
    let suffix = 2
    while (usedShortIds.has(shortId)) {
      shortId = `${baseShortId}-${suffix}`
      suffix += 1
    }
    usedShortIds.add(shortId)
    return {
      ...document,
      createdAt,
      rootId: document.rootId || document.id,
      version: Math.max(1, document.version || 1),
      shortId,
      contentHash: document.contentHash || fingerprintContent(document.content || ''),
      metadata: {
        ...document.metadata,
        ...(document.type === 'job-description'
          ? { jobDescription: inferJobDescriptionMetadata(document.name, document.content || '', document.metadata?.jobDescription, structure) }
          : {}),
        structure
      }
    }
  })
}

async function ensureUserData(): Promise<void> {
  await mkdir(app.getPath('userData'), { recursive: true })
}

async function atomicWrite(filePath: string, content: string): Promise<void> {
  await ensureUserData()
  const temporary = `${filePath}.tmp`
  await writeFile(temporary, content, 'utf8')
  await rename(temporary, filePath)
}

export async function loadState(): Promise<PersistedState> {
  const defaults = createDefaultState()
  try {
    const stored = JSON.parse(await readFile(statePath(), 'utf8')) as Partial<PersistedState>
    const providers = migrateProviders(stored.providers, defaults.providers)
    const documents = migrateDocuments(stored.documents)
    const sessions = stored.sessions ?? []
    const baseProfile = { ...createEmptyUserProfile(), ...stored.userProfile, revisions: stored.userProfile?.revisions ?? [] }
    const userProfile = stored.userProfile ? baseProfile : documents.some((document) => document.type === 'resume')
      ? refreshUserProfile(baseProfile, documents, sessions, 'resume')
      : baseProfile
    const keyStatus = await Promise.all(providers.map(async (provider) => ({
      ...provider,
      hasApiKey: await hasSecret(provider.id)
    })))
    return {
      settings: {
        ...defaults.settings,
        ...stored.settings,
        asr: { ...defaults.settings.asr, ...stored.settings?.asr }
      },
      providers: keyStatus,
      documents,
      importFeedback: stored.importFeedback ?? [],
      sessions,
      userProfile
    }
  } catch {
    return defaults
  }
}

export async function saveState(state: PersistedState): Promise<void> {
  const sanitized: PersistedState = {
    ...state,
    providers: state.providers.map(({ hasApiKey: _hasApiKey, ...provider }) => provider)
  }
  await atomicWrite(statePath(), JSON.stringify(sanitized, null, 2))
}

async function loadSecretMap(): Promise<Record<string, string>> {
  try {
    return JSON.parse(await readFile(secretPath(), 'utf8')) as Record<string, string>
  } catch {
    return {}
  }
}

export async function setSecret(providerId: string, value: string): Promise<void> {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('当前 Windows 环境无法使用系统安全存储。')
  }
  const secrets = await loadSecretMap()
  secrets[providerId] = safeStorage.encryptString(value).toString('base64')
  await atomicWrite(secretPath(), JSON.stringify(secrets, null, 2))
}

export async function getSecret(providerId: string): Promise<string> {
  const secrets = await loadSecretMap()
  const encoded = secrets[providerId]
  if (!encoded) return ''
  if (!safeStorage.isEncryptionAvailable()) return ''
  try {
    return safeStorage.decryptString(Buffer.from(encoded, 'base64'))
  } catch {
    return ''
  }
}

export async function hasSecret(providerId: string): Promise<boolean> {
  // A ciphertext can survive an app or Windows migration while no longer
  // being decryptable by safeStorage. Only report a key as configured when it
  // can actually be used; otherwise the UI would promise a working provider
  // and every request would fail with a misleading "missing API Key" error.
  return Boolean(await getSecret(providerId))
}

export async function removeSecret(providerId: string): Promise<void> {
  const secrets = await loadSecretMap()
  delete secrets[providerId]
  await atomicWrite(secretPath(), JSON.stringify(secrets, null, 2))
}
