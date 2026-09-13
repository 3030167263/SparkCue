import { describe, expect, it, vi } from 'vitest'
import path from 'node:path'

vi.mock('electron', () => ({
  app: {
    getPath: () => 'C:\\interview-copilot-test-userdata',
    getAppPath: () => process.cwd(),
    isPackaged: false
  },
  dialog: { showOpenDialog: vi.fn() }
}))

import { composePageContent, DocumentService, normalizeExtractedText, pageNeedsOcr } from '../src/main/services/documents'

describe('document OCR routing', () => {
  it('only routes pages with too little native text to OCR', () => {
    expect(pageNeedsOcr('')).toBe(true)
    expect(pageNeedsOcr('封面')).toBe(true)
    expect(pageNeedsOcr('姓名：测试用户。工作经历：负责实时语音产品的设计、开发与性能优化。')).toBe(false)
    expect(pageNeedsOcr('Senior product manager with five years of platform experience.')).toBe(false)
  })

  it('preserves page boundaries and normalizes extracted whitespace', () => {
    expect(normalizeExtractedText('第一行  \n\n\n第二行\u0000')).toBe('第一行\n\n第二行')
    expect(composePageContent([
      { pageNumber: 1, text: '简历首页' },
      { pageNumber: 2, text: '' },
      { pageNumber: 3, text: '项目经历' }
    ])).toBe('[第 1 页]\n简历首页\n\n[第 3 页]\n项目经历')
  })

  it('reports original source availability without depending on preview text', async () => {
    const service = new DocumentService({} as never, () => undefined)
    await expect(service.sourceStatus(path.join(process.cwd(), 'package.json'))).resolves.toMatchObject({ state: 'available' })
    await expect(service.sourceStatus(path.join(process.cwd(), 'work', 'missing-original-file.pdf'))).resolves.toMatchObject({ state: 'missing' })
    await expect(service.sourceStatus()).resolves.toMatchObject({ state: 'untracked' })
  })
})
