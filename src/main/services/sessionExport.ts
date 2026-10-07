import { app, dialog, type BrowserWindow } from 'electron'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { formatSessionMarkdown, formatSessionText } from '../../shared/sessionReview'
import { redactCredentialText } from '../../shared/sourceQuality'
import type { InterviewSession, SessionExportResult } from '../../shared/types'

export function safeSessionFileName(title: string): string {
  const normalized = redactCredentialText(title)
    .replace(/[<>:"/\\|?*\u0000-\u001F]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/[. ]+$/gu, '')
  return (normalized || '面试记录').slice(0, 80)
}

export async function exportSession(
  window: BrowserWindow,
  session: InterviewSession,
  format: 'markdown' | 'text'
): Promise<SessionExportResult> {
  if (format !== 'markdown' && format !== 'text') {
    throw new Error('不支持的导出格式')
  }
  const extension = format === 'markdown' ? 'md' : 'txt'
  const result = await dialog.showSaveDialog(window, {
    title: format === 'markdown' ? '导出 Markdown 面试记录' : '导出 TXT 面试记录',
    defaultPath: path.join(app.getPath('documents'), `${safeSessionFileName(session.title)}.${extension}`),
    filters: [{
      name: format === 'markdown' ? 'Markdown 文档' : '文本文件',
      extensions: [extension]
    }]
  })
  if (result.canceled || !result.filePath) return { canceled: true }
  const content = format === 'markdown' ? formatSessionMarkdown(session) : formatSessionText(session)
  await writeFile(result.filePath, redactCredentialText(content), 'utf8')
  return { canceled: false, path: result.filePath }
}
