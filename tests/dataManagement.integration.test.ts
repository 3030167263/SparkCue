import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import type { QuestionBankEntry } from '../src/shared/questionBank'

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
    const { localQuestionBank } = await import('../src/main/services/questionBankStorage')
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
    const preparation = await import('../src/main/services/preparationWorkbench')
    const { DEFAULT_PREPARATION_OPTIONS } = await import('../src/shared/preparationWorkbench')
    const preparationDraft = { id: 'saved-preparation', company: '合成公司', role: '产品经理', round: '业务面', primaryResumeId: 'resume-1', jobDescriptionId: 'jd-1', materialIds: [] }
    await preparation.savePreparationDraft(preparationDraft, { ...DEFAULT_PREPARATION_OPTIONS })
    const now = Date.now()
    const { runAiOperation, listAiTasks } = await import('../src/main/services/aiTasks')
    await runAiOperation('job-analysis', async () => ({ capabilities: [{ text: '诊断记录中的私人内容' }] }), 'delete-audit-fixture')
    await writeFile(path.join(runtime.userData, 'material-preparations.json'), JSON.stringify([{ id: 'delete-material-fixture', analyses: [{ quote: '私人材料缓存' }] }]))
    for (const name of ['ai-tasks.json.corrupt-fixture.json', 'material-preparations.json.corrupt-fixture.json', 'preparation-workbench.json.corrupt-fixture.json', 'unrelated-user-file.json']) await writeFile(path.join(runtime.userData, name), '保留范围测试')
    const bankEntry: QuestionBankEntry = { id: 'bank-saved', text: '请说明一段真实经历中的个人贡献。', questionType: 'behavioral', direction: '本人行动', dimensionLabels: ['本人行动'], scope: 'general', company: '', role: '', origins: [{ kind: 'manual', company: '', role: '' }], favorite: true, createdAt: now, updatedAt: now }
    await localQuestionBank().add([bankEntry])

    const exported = await management.exportFullDataBackup({} as never)
    expect(exported.ok).toBe(true)
    const backupText = await readFile(runtime.savePath, 'utf8')
    expect(backupText).not.toContain('never-export-this-secret')
    expect(backupText).not.toContain('encrypted:never-export-this-secret')
    expect(JSON.parse(backupText).questionBank.entries[0].favorite).toBe(true)
    expect(JSON.parse(backupText).preparationWorkspace.drafts[0]).toEqual(preparationDraft)

    const deleted = await management.deleteAllBusinessData()
    expect(deleted.ok).toBe(true)
    expect((await storage.loadState()).documents).toHaveLength(0)
    expect((await prompts.loadPromptWorkspace()).mode).toBe('basic')
    expect(await storage.hasSecret('deepseek')).toBe(true)
    expect((await localQuestionBank().load()).entries).toEqual([])
    expect(await listAiTasks()).toEqual([])
    expect(JSON.parse(await readFile(path.join(runtime.userData, 'material-preparations.json'), 'utf8'))).toEqual([])
    expect((await preparation.loadPreparationWorkbench()).drafts).toEqual([])
    for (const name of ['ai-tasks.json.corrupt-fixture.json', 'material-preparations.json.corrupt-fixture.json', 'preparation-workbench.json.corrupt-fixture.json']) await expect(readFile(path.join(runtime.userData, name), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(path.join(runtime.userData, 'unrelated-user-file.json'), 'utf8')).toBe('保留范围测试')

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
    expect((await localQuestionBank().load()).entries[0]?.id).toBe('bank-saved')
    expect((await localQuestionBank().load()).entries[0]?.favorite).toBe(true)
    expect((await preparation.loadPreparationWorkbench()).drafts[0]).toEqual(preparationDraft)

    // Old archives cannot silently erase a bank they never contained.
    const legacy = JSON.parse(backupText)
    delete legacy.questionBank; delete legacy.manifest.questionBankSchemaVersion
    delete legacy.manifest.counts.questionBankEntries; delete legacy.manifest.counts.questionGenerationBatches
    await writeFile(runtime.openPath, JSON.stringify(legacy), 'utf8')
    const legacyImport = await management.importFullDataBackup({} as never)
    expect(legacyImport.message).toContain('题库保持不变')
    expect((await localQuestionBank().load()).entries[0]?.id).toBe('bank-saved')
  })
  it('题库恢复写入失败回滚状态与Prompt，不把部分恢复称为成功', async () => {
    const storage = await import('../src/main/services/storage')
    const prompts = await import('../src/main/services/promptStorage')
    const management = await import('../src/main/services/dataManagement')
    const { localQuestionBank } = await import('../src/main/services/questionBankStorage')
    const exportedState = structuredClone(createDefaultState()); exportedState.settings.customInstructions = 'archive'
    await storage.saveState(exportedState)
    await prompts.savePromptWorkspace(createPromptWorkspaceFromState(exportedState))
    await management.exportFullDataBackup({} as never)
    const current = await storage.loadState(); current.settings.customInstructions = 'current'
    await storage.saveState(current)
    const workspace = await prompts.loadPromptWorkspace(); workspace.mode = 'advanced'; await prompts.savePromptWorkspace(workspace)
    const repo = localQuestionBank(), failure = vi.spyOn(repo, 'replaceForRecovery').mockRejectedValueOnce(new Error('synthetic bank restore failure'))
    try {
      await expect(management.importFullDataBackup({} as never)).rejects.toThrow('synthetic bank restore failure')
      expect((await storage.loadState()).settings.customInstructions).toBe('current')
      expect((await prompts.loadPromptWorkspace()).mode).toBe('advanced')
    } finally { failure.mockRestore() }
  })
})
