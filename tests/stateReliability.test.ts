import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DurableJsonStore, type DurableWriteStage } from '../src/main/services/durableJsonStore'
import { createDefaultState, PERSISTED_STATE_SCHEMA_VERSION } from '../src/shared/defaults'
import { createDataBackup, parseDataBackup, serializeDataBackup } from '../src/shared/dataBackup'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'

interface SequenceState {
  schemaVersion: number
  value: number
}

const runtime = vi.hoisted(() => ({ userData: '', encryptionAvailable: true }))

vi.mock('electron', () => ({
  app: { getPath: () => runtime.userData },
  safeStorage: {
    isEncryptionAvailable: () => runtime.encryptionAvailable,
    encryptString: (value: string) => Buffer.from(`encrypted:${value}`, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8').replace(/^encrypted:/u, '')
  }
}))

function sequenceStore(root: string, failAt?: () => DurableWriteStage | undefined): DurableJsonStore<SequenceState> {
  return new DurableJsonStore<SequenceState>({
    filePath: path.join(root, 'state.json'),
    backupDirectory: path.join(root, 'backups'),
    backupPrefix: 'state',
    normalize(raw) {
      if (!raw || typeof raw !== 'object' || Number((raw as SequenceState).schemaVersion) !== 1 || !Number.isFinite((raw as SequenceState).value)) {
        throw new Error('invalid sequence state')
      }
      return { value: raw as SequenceState, schemaVersion: 1, sourceVersion: 1, migrated: false }
    },
    serialize: (value) => JSON.stringify(value),
    onWriteStage: failAt ? (stage) => {
      if (failAt() === stage) throw new Error(`injected ${stage}`)
    } : undefined
  })
}

describe('durable state repository', () => {
  it('preserves a user-selected legacy model instead of silently replacing it on upgrade', async () => {
    const { migratePersistedState } = await import('../src/main/services/storage')
    const state = createDefaultState()
    state.providers.find((provider) => provider.id === 'deepseek')!.model = 'deepseek-chat'
    expect(migratePersistedState(state).state.providers.find((provider) => provider.id === 'deepseek')!.model).toBe('deepseek-chat')
  })
  let root = ''

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'sparkcue-state-'))
    runtime.userData = root
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('serializes 100 rapid updates across 10 rounds and keeps the last state', async () => {
    const store = sequenceStore(root)
    await store.save({ schemaVersion: 1, value: -1 })
    let expected = -1
    for (let round = 0; round < 10; round += 1) {
      const writes: Array<Promise<void>> = []
      for (let index = 0; index < 100; index += 1) {
        expected = round * 100 + index
        writes.push(store.save({ schemaVersion: 1, value: expected }))
      }
      await Promise.all(writes)
      expect((await store.load())?.value.value).toBe(expected)
    }
    expect((await store.listBackups())).toHaveLength(3)
  // 1,000 durable writes each flush both the state and backup to disk. Keep
  // the same workload/assertions, allowing slow Windows storage to finish.
  }, 180_000)

  it.each<DurableWriteStage>(['after-temp-write', 'before-rename'])(
    'keeps the last complete state when %s fails',
    async (stage) => {
      let failure: DurableWriteStage | undefined
      const store = sequenceStore(root, () => failure)
      await store.save({ schemaVersion: 1, value: 1 })
      failure = stage
      await expect(store.save({ schemaVersion: 1, value: 2 })).rejects.toThrow(`injected ${stage}`)
      failure = undefined
      expect((await store.load())?.value.value).toBe(1)
    }
  )

  it('treats an after-rename exception as a complete new state on restart', async () => {
    let failure: DurableWriteStage | undefined
    const store = sequenceStore(root, () => failure)
    await store.save({ schemaVersion: 1, value: 1 })
    failure = 'after-rename'
    await expect(store.save({ schemaVersion: 1, value: 2 })).rejects.toThrow('injected after-rename')
    const restarted = sequenceStore(root)
    expect((await restarted.load())?.value.value).toBe(2)
  })

  it('preserves corrupt JSON, leaves the original untouched, and restores a valid backup', async () => {
    const store = sequenceStore(root)
    await store.save({ schemaVersion: 1, value: 1 })
    await store.save({ schemaVersion: 1, value: 2 })
    await writeFile(path.join(root, 'state.json'), '{broken-json', 'utf8')
    await expect(store.load()).rejects.toThrow('本地数据无法安全加载')
    expect(await readFile(path.join(root, 'state.json'), 'utf8')).toBe('{broken-json')
    const recoveryCopies = (await readdir(root)).filter((name) => name.includes('.corrupt-'))
    expect(recoveryCopies).toHaveLength(1)
    expect(await store.listBackups()).toHaveLength(1)
    expect((await store.restoreLatest()).value).toBe(1)
  })
})

describe('0.5.5 migration and secret-free backup', () => {
  beforeEach(async () => {
    runtime.userData = await mkdtemp(path.join(tmpdir(), 'sparkcue-migrate-'))
  })

  afterEach(async () => {
    await rm(runtime.userData, { recursive: true, force: true })
  })

  it('migrates an unversioned 0.5.5 state without losing known business fields', async () => {
    const legacy = createDefaultState() as unknown as Record<string, unknown>
    delete legacy.schemaVersion
    legacy.sessions = [{
      id: 'legacy-session', title: '旧面试', targetRole: '产品经理', documentIds: [], transcripts: [], answers: [], startedAt: 1
    }]
    await writeFile(path.join(runtime.userData, 'interview-state.json'), JSON.stringify(legacy), 'utf8')
    const { loadState } = await import('../src/main/services/storage')
    const migrated = await loadState()
    expect(migrated.schemaVersion).toBe(PERSISTED_STATE_SCHEMA_VERSION)
    expect(migrated.sessions[0]?.id).toBe('legacy-session')
    const onDisk = JSON.parse(await readFile(path.join(runtime.userData, 'interview-state.json'), 'utf8')) as { schemaVersion: number }
    expect(onDisk.schemaVersion).toBe(PERSISTED_STATE_SCHEMA_VERSION)
  })

  it('never replaces malformed main state with defaults and exposes recovery actions', async () => {
    const { getDataRecoveryState, loadState, saveState } = await import('../src/main/services/storage')
    const first = createDefaultState()
    first.settings.customInstructions = 'first-valid-state'
    await saveState(first)
    const second = createDefaultState()
    second.settings.customInstructions = 'second-valid-state'
    await saveState(second)
    await writeFile(path.join(runtime.userData, 'interview-state.json'), '{not-valid-json', 'utf8')
    await expect(loadState()).rejects.toThrow('本地数据无法安全加载')
    expect(await readFile(path.join(runtime.userData, 'interview-state.json'), 'utf8')).toBe('{not-valid-json')
    const status = await getDataRecoveryState()
    expect(status.status).toBe('recovery-required')
    expect(status.canRestore).toBe(true)
    expect(status.canExportCorrupt).toBe(true)
  })

  it('round-trips all current business objects while excluding key material', () => {
    const state = createDefaultState()
    state.documents.push({ id: 'doc-1', name: '简历', type: 'resume', content: '事实', createdAt: 1 })
    state.sessions.push({ id: 'session-1', title: '面试', targetRole: '产品经理', documentIds: ['doc-1'], transcripts: [], answers: [], startedAt: 2 })
    state.providers[1] = {
      ...state.providers[1],
      hasApiKey: true,
      endpoint: 'https://example.com/v1/chat?api_key=plain-secret-value'
    }
    const workspace = createPromptWorkspaceFromState(state, 3)
    const serialized = serializeDataBackup(createDataBackup(state, workspace, '0.5.5', 4))
    expect(serialized).not.toContain('plain-secret-value')
    expect(serialized).not.toContain('provider-secrets.json')
    const restored = parseDataBackup(JSON.parse(serialized) as unknown)
    expect(restored.state.documents[0]?.id).toBe('doc-1')
    expect(restored.state.sessions[0]?.id).toBe('session-1')
    expect(restored.promptWorkspace.currentSchemeId).toBe(workspace.currentSchemeId)
    expect(restored.promptWorkspace.versions).toHaveLength(workspace.versions.length)
  })

  it('defaults legacy capture settings on without losing data, and preserves an explicit off', async () => {
    const { migratePersistedState } = await import('../src/main/services/storage')
    const legacy = createDefaultState()
    delete (legacy.settings as Partial<typeof legacy.settings>).captureProtection
    legacy.documents.push({ id: 'legacy-resume', name: '简历', type: 'resume', content: '真实资料', createdAt: 1 })
    const migrated = migratePersistedState(legacy).state
    expect(migrated.settings.captureProtection).toBe(true)
    expect(migrated.documents[0].content).toBe('真实资料')
    migrated.settings.captureProtection = false
    expect(migratePersistedState(migrated).state.settings.captureProtection).toBe(false)
  })

  it('migrates UI themes without altering saved documents or other preferences', async () => {
    const { migratePersistedState } = await import('../src/main/services/storage')
    for (const uiTheme of [undefined, 'invalid', 'clear', 'dark', 'ink']) {
      const state = createDefaultState()
      state.settings.alwaysOnTop = false
      state.documents.push({ id: 'theme-resume', name: '简历', type: 'resume', content: '保存的资料', createdAt: 1 })
      const raw = { ...state, settings: { ...state.settings, uiTheme } }
      const migrated = migratePersistedState(raw).state
      expect(migrated.settings.uiTheme).toBe(uiTheme === 'dark' ? 'dark' : 'clear')
      expect(migrated.settings.alwaysOnTop).toBe(false)
      expect(migrated.documents[0].content).toBe('保存的资料')
      expect(migratePersistedState(migrated).state.settings.uiTheme).toBe(migrated.settings.uiTheme)
    }
  })

  it('applies capture settings only after successful writes and cleans subscriptions', async () => {
    const { saveState, onStateSaved } = await import('../src/main/services/storage')
    const received = vi.fn()
    const unsubscribe = onStateSaved(received)
    const state = createDefaultState()
    state.settings.captureProtection = false
    try {
      vi.spyOn(DurableJsonStore.prototype, 'save').mockRejectedValueOnce(new Error('disk failure'))
      await expect(saveState(state)).rejects.toThrow('disk failure')
      expect(received).not.toHaveBeenCalled()
      vi.restoreAllMocks()
      await saveState(state)
      expect(received.mock.calls[0][0].settings.captureProtection).toBe(false)
      expect(JSON.parse(await readFile(path.join(runtime.userData, 'interview-state.json'), 'utf8')).settings.captureProtection).toBe(false)
      unsubscribe()
      state.settings.captureProtection = true
      await saveState(state)
      expect(received).toHaveBeenCalledTimes(1)
    } finally { unsubscribe(); vi.restoreAllMocks() }
  })

  it('reapplies native settings on backup recovery and full-state replacement', async () => {
    const { saveState, onStateSaved, restoreLatestStateBackup, replaceStateForRecovery } = await import('../src/main/services/storage')
    const received = vi.fn(), unsubscribe = onStateSaved(received)
    try {
      const first = createDefaultState(); first.settings.captureProtection = false
      await saveState(first)
      const second = createDefaultState(); await saveState(second)
      const restored = await restoreLatestStateBackup()
      expect(restored.settings.captureProtection).toBe(false)
      expect(received.mock.lastCall?.[0].settings.captureProtection).toBe(false)
      await replaceStateForRecovery(second)
      expect(received.mock.lastCall?.[0].settings.captureProtection).toBe(true)
    } finally { unsubscribe() }
  })
})
