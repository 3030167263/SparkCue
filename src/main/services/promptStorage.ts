import { app } from 'electron'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  createPromptWorkspaceFromState,
  sanitizePromptWorkspace,
  upgradePromptWorkspaceDefaults,
  validatePromptWorkspace
} from '../../shared/promptWorkspace'
import type { PromptWorkspace } from '../../shared/types'
import { loadState } from './storage'

const promptWorkspacePath = (): string => path.join(app.getPath('userData'), 'prompt-workspace.json')

async function ensureUserData(): Promise<void> {
  await mkdir(app.getPath('userData'), { recursive: true })
}

async function atomicWrite(filePath: string, content: string): Promise<void> {
  await ensureUserData()
  const temporaryPath = `${filePath}.${process.pid}.tmp`
  await writeFile(temporaryPath, content, 'utf8')
  await rename(temporaryPath, filePath)
}

async function createMigratedWorkspace(): Promise<PromptWorkspace> {
  return createPromptWorkspaceFromState(await loadState())
}

async function preserveInvalidWorkspace(filePath: string): Promise<void> {
  const timestamp = new Date().toISOString().replace(/[:.]/gu, '-')
  try {
    await rename(filePath, `${filePath}.corrupt-${timestamp}.json`)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') console.error('Unable to preserve invalid Prompt workspace:', error)
  }
}

export async function savePromptWorkspace(workspace: PromptWorkspace): Promise<void> {
  const sanitized = sanitizePromptWorkspace(workspace)
  const issues = validatePromptWorkspace(sanitized)
  if (issues.length > 0) {
    throw new Error(`Prompt 工作区校验失败：${issues.join('；')}`)
  }
  sanitized.updatedAt = Date.now()
  await atomicWrite(promptWorkspacePath(), JSON.stringify(sanitized, null, 2))
}

export async function loadPromptWorkspace(): Promise<PromptWorkspace> {
  const filePath = promptWorkspacePath()
  try {
    const workspace = sanitizePromptWorkspace(JSON.parse(await readFile(filePath, 'utf8')) as PromptWorkspace)
    // Normalize additive workspace preferences before validation so a valid
    // Phase 8 file is upgraded in place instead of being mistaken for a
    // corrupt file and rebuilt from the legacy state.
    const upgraded = upgradePromptWorkspaceDefaults(workspace)
    const issues = validatePromptWorkspace(upgraded.workspace)
    if (issues.length > 0) throw new Error(issues.join('；'))
    if (upgraded.changed) await savePromptWorkspace(upgraded.workspace)
    return upgraded.workspace
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') {
      console.error('Prompt workspace is invalid; preserving it before migration:', error)
      await preserveInvalidWorkspace(filePath)
    }
    const workspace = await createMigratedWorkspace()
    await savePromptWorkspace(workspace)
    return workspace
  }
}

export async function ensurePromptWorkspace(): Promise<void> {
  await loadPromptWorkspace()
}
