import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'

const runtime = vi.hoisted(() => ({
  userData: '',
  savePath: '',
  openPath: ''
}))

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => name === 'documents' ? runtime.userData : runtime.userData,
    getVersion: () => '0.5.5'
  },
  BrowserWindow: class {},
  dialog: {
    showSaveDialog: async () => ({ canceled: false, filePath: runtime.savePath }),
    showOpenDialog: async () => ({ canceled: false, filePaths: [runtime.openPath] })
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(`encrypted:${value}`, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8').replace(/^encrypted:/u, '')
  }
}))

describe('full local backup lifecycle', () => {
  it('allows an already-redacted endpoint without exporting its credential', async () => {
    const storage = await import('../src/main/services/storage')
    const management = await import('../src/main/services/dataManagement')
    const state = createDefaultState()
    const synthetic = `sk-${'synthetic_only_'.repeat(3)}`
    state.providers[0].endpoint = `https://example.invalid/v1?api_key=${synthetic}&region=cn`
    await storage.saveState(state)
    const exported = await management.exportFullDataBackup({} as never)
    expect(exported.ok).toBe(true)
    const text = await readFile(runtime.savePath, 'utf8')
    expect(text).not.toContain(synthetic)
    expect(text).toContain('region=cn')
    expect((await storage.loadState()).providers[0].endpoint).toContain(synthetic)
  })
  it('refuses a plaintext credential-bearing restore archive instead of silently breaking source hashes', async () => {
    const storage = await import('../src/main/services/storage')
    const management = await import('../src/main/services/dataManagement')
    const state = createDefaultState()
    const synthetic = `sk-${'synthetic_only_'.repeat(3)}`
    state.documents.push({ id: 'synthetic-source', name: '合成资料', type: 'resume', content: synthetic, createdAt: 10 })
    await storage.saveState(state)
    const result = await management.exportFullDataBackup({} as never)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('凭据')
    await expect(readFile(runtime.savePath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await storage.loadState()).documents[0].content).toBe(synthetic)
  })
  beforeEach(async () => {
    runtime.userData = await mkdtemp(path.join(tmpdir(), 'sparkcue-data-management-'))
    runtime.savePath = path.join(runtime.userData, 'export.sparkcue.json')
    runtime.openPath = runtime.savePath
  })

  afterEach(async () => {
    await rm(runtime.userData, { recursive: true, force: true })
  })

  it('exports, clears and imports every current business object without touching secrets', async () => {
    const storage = await import('../src/main/services/storage')
    const prompts = await import('../src/main/services/promptStorage')
    const management = await import('../src/main/services/dataManagement')
    const state = createDefaultState()
    state.settings.customInstructions = 'keep-this-setting'
    state.documents.push({ id: 'resume-1', name: 'resume.md', type: 'resume', content: '真实资料', createdAt: 10 })
    state.sessions.push({ id: 'session-1', title: '产品面试', targetRole: '产品经理', documentIds: ['resume-1'], transcripts: [], answers: [], startedAt: 20 })
    state.userProfile.manualNotes = ['保留画像备注']
    const workspace = createPromptWorkspaceFromState(state, 30)
    workspace.mode = 'advanced'

    await storage.saveState(state)
    await prompts.savePromptWorkspace(workspace)
    await storage.setSecret('deepseek', 'never-export-this-secret')

    const exported = await management.exportFullDataBackup({} as never)
    expect(exported.ok).toBe(true)
    const backupText = await readFile(runtime.savePath, 'utf8')
    expect(backupText).not.toContain('never-export-this-secret')
    expect(backupText).not.toContain('encrypted:never-export-this-secret')

    const deleted = await management.deleteAllBusinessData()
    expect(deleted.ok).toBe(true)
    expect((await storage.loadState()).documents).toHaveLength(0)
    expect((await prompts.loadPromptWorkspace()).mode).toBe('basic')
    expect(await storage.hasSecret('deepseek')).toBe(true)

    const imported = await management.importFullDataBackup({} as never)
    expect(imported.ok).toBe(true)
    const restoredState = await storage.loadState()
    const restoredWorkspace = await prompts.loadPromptWorkspace()
    expect(restoredState.settings.customInstructions).toBe('keep-this-setting')
    expect(restoredState.documents[0]?.id).toBe('resume-1')
    expect(restoredState.sessions[0]?.id).toBe('session-1')
    expect(restoredState.userProfile.manualNotes).toEqual(['保留画像备注'])
    expect(restoredWorkspace.currentSchemeId).toBe(workspace.currentSchemeId)
    expect(restoredWorkspace.mode).toBe('advanced')
    expect(await storage.hasSecret('deepseek')).toBe(true)
  })
})
