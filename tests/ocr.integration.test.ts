import { execFile } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const runLocalIntegration = process.env.RUN_LOCAL_OCR_INTEGRATION === '1' ? it : it.skip
const execFileAsync = promisify(execFile)
const appData = process.env.APPDATA ?? 'C:\\Users\\ccq\\AppData\\Roaming'
const fixtureRoot = path.join(process.cwd(), 'work', `ocr-integration-${process.pid}`, 'fixtures')
const scannedFixture = path.join(fixtureRoot, 'ocr-fixture-scanned.pdf')
const mixedFixture = path.join(fixtureRoot, 'ocr-fixture-mixed.pdf')

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => name === 'appData'
      ? (process.env.APPDATA ?? 'C:\\Users\\ccq\\AppData\\Roaming')
      : `${process.cwd()}\\work\\ocr-integration-${process.pid}`,
    getAppPath: () => process.cwd(),
    isPackaged: false
  },
  dialog: { showOpenDialog: vi.fn() }
}))

import { DocumentService } from '../src/main/services/documents'
import { OcrManager } from '../src/main/services/ocrManager'
import type { OcrProgress } from '../src/shared/types'

describe('local OCR document integration', () => {
  beforeAll(async () => {
    if (process.env.RUN_LOCAL_OCR_INTEGRATION !== '1') return
    await mkdir(fixtureRoot, { recursive: true })
    const python = path.join(appData, 'InterviewCopilot', 'engines', 'ocr', 'ocr-venv', 'Scripts', 'python.exe')
    await execFileAsync(python, [path.join(process.cwd(), 'scripts', 'create-ocr-fixture.py'), fixtureRoot])
    await execFileAsync(process.execPath, [
      path.join(process.cwd(), 'scripts', 'create-mixed-pdf-fixture.mjs'),
      path.join(fixtureRoot, 'ocr-fixture.jpg'),
      mixedFixture
    ])
  }, 30_000)

  afterAll(async () => {
    await rm(path.join(process.cwd(), 'work', `ocr-integration-${process.pid}`), { recursive: true, force: true })
  })

  runLocalIntegration('recognizes a scanned PDF and reuses the page cache', async () => {
    const progress: OcrProgress[] = []
    const manager = new OcrManager(() => undefined)
    expect((await manager.status()).installed).toBe(true)
    const service = new DocumentService(manager, (event) => progress.push(event))
    const first = await service.ingestFile(scannedFixture)
    expect(first.document.content).toContain('[第 1 页]')
    expect(first.document.content).toContain('实时语音面试助手')
    expect(first.document.content).toContain('low-latency ASR pipeline')
    expect(first.document.extraction).toMatchObject({ method: 'ocr', pageCount: 1, ocrPages: [1], cachedPages: [] })
    expect(first.document.extraction?.averageConfidence).toBeGreaterThan(0.9)

    const second = await service.ingestFile(scannedFixture)
    expect(second.document.content).toBe(first.document.content)
    expect(second.document.extraction).toMatchObject({ method: 'ocr', cachedPages: [1], failedPages: [] })
    expect(progress.some((event) => event.stage === 'ocr')).toBe(true)
    expect(progress.some((event) => event.stage === 'cache')).toBe(true)
  }, 90_000)

  runLocalIntegration('keeps native PDF pages and OCRs only scanned pages', async () => {
    const progress: OcrProgress[] = []
    const manager = new OcrManager(() => undefined)
    const service = new DocumentService(manager, (event) => progress.push(event))
    const result = await service.ingestFile(mixedFixture)
    expect(result.document.extraction).toMatchObject({
      method: 'mixed', pageCount: 2, ocrPages: [2], cachedPages: [], failedPages: []
    })
    expect(result.document.content).toContain('[第 1 页]')
    expect(result.document.content).toContain('Native text extraction should handle this page.')
    expect(result.document.content).toContain('[第 2 页]')
    expect(result.document.content).toContain('实时语音面试助手')
    expect(progress.some((event) => event.stage === 'native-text' && event.current === 1 && event.total === 2)).toBe(true)
    expect(progress.some((event) => event.stage === 'ocr')).toBe(true)
  }, 90_000)
})
