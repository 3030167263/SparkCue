import { readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { InterviewSession } from '../src/shared/types'

const mocks = vi.hoisted(() => ({ showSaveDialog: vi.fn() }))
vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  dialog: { showSaveDialog: mocks.showSaveDialog }
}))

import { exportSession } from '../src/main/services/sessionExport'

const outputPath = path.join(os.tmpdir(), `interview-copilot-export-${process.pid}.md`)
const session: InterviewSession = {
  id: 'export',
  title: '测试面试',
  targetRole: '测试岗位',
  documentIds: [],
  transcripts: [],
  answers: [],
  startedAt: Date.now(),
  endedAt: Date.now()
}

afterEach(async () => {
  await rm(outputPath, { force: true })
  mocks.showSaveDialog.mockReset()
})

describe('session export service', () => {
  it.each(['markdown', 'text'] as const)('masks credentials in %s exports without rewriting history', async (format) => {
    const synthetic = `sk-${'synthetic_only_'.repeat(3)}`
    const original = { ...session, title: `测试面试 ${synthetic}` }
    mocks.showSaveDialog.mockResolvedValue({ canceled: false, filePath: outputPath })
    await exportSession({} as BrowserWindow, original, format)
    expect(await readFile(outputPath, 'utf8')).not.toContain(synthetic)
    expect(mocks.showSaveDialog.mock.calls[0][1].defaultPath).not.toContain(synthetic)
    expect(original.title).toContain(synthetic)
  })
  it('writes the selected Markdown file as UTF-8', async () => {
    mocks.showSaveDialog.mockResolvedValue({ canceled: false, filePath: outputPath })
    const result = await exportSession({} as BrowserWindow, session, 'markdown')
    expect(result).toEqual({ canceled: false, path: outputPath })
    expect(await readFile(outputPath, 'utf8')).toContain('# 测试面试')
  })

  it('does not write when the save dialog is canceled', async () => {
    mocks.showSaveDialog.mockResolvedValue({ canceled: true })
    await expect(exportSession({} as BrowserWindow, session, 'text')).resolves.toEqual({ canceled: true })
  })

  it('rejects unsupported export formats before opening the save dialog', async () => {
    await expect(
      exportSession({} as BrowserWindow, session, 'html' as never)
    ).rejects.toThrow('不支持的导出格式')
    expect(mocks.showSaveDialog).not.toHaveBeenCalled()
  })
})
