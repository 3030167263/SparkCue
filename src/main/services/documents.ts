import { app, dialog, shell } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import mammoth from 'mammoth'
import { assessDocument } from '../../shared/documentReview'
import { fingerprintContent, formatDocumentShortId } from '../../shared/documentIdentity'
import { inferJobDescriptionMetadata, parseDocumentStructure } from '../../shared/documentStructure'
import type { DocumentImportFeedback, DocumentOpenResult, DocumentSourceStatus, IngestResult, KnowledgeDocument, OcrProgress } from '../../shared/types'
import { OcrManager } from './ocrManager'

const OCR_CACHE_VERSION = 'p1-ppocrv5-mobile-v1'
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff'])
const makeId = (): string => randomUUID()

interface NativePdfPage {
  pageNumber: number
  text: string
  requiresOcr: boolean
}

interface OcrCache {
  version: string
  fileHash: string
  pages: Record<string, { text: string; confidence: number }>
}

interface OcrCollection {
  pages: Map<number, { text: string; confidence: number }>
  cachedPages: number[]
  failedPages: number[]
}

function inferType(name: string, content: string): KnowledgeDocument['type'] {
  const normalized = `${name}\n${content.slice(0, 1000)}`.toLowerCase()
  if (/简历|resume|教育经历|工作经历/.test(normalized)) return 'resume'
  if (/职位描述|岗位职责|任职要求|job description/.test(normalized)) return 'job-description'
  if (/项目|project/.test(normalized)) return 'project'
  if (/作品集|portfolio/.test(normalized)) return 'portfolio'
  return 'other'
}

export function normalizeExtractedText(text: string): string {
  return text
    .replace(/\u0000/gu, '')
    .replace(/[ \t]+\n/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
}

export function pageNeedsOcr(text: string): boolean {
  const meaningful = normalizeExtractedText(text).match(/[\p{L}\p{N}]/gu)?.length ?? 0
  return meaningful < 20
}

export function composePageContent(pages: Array<{ pageNumber: number; text: string }>): string {
  return pages
    .filter((page) => normalizeExtractedText(page.text))
    .map((page) => `[第 ${page.pageNumber} 页]\n${normalizeExtractedText(page.text)}`)
    .join('\n\n')
}

async function extractPdfNative(filePath: string): Promise<NativePdfPage[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const bytes = new Uint8Array(await readFile(filePath))
  const document = await pdfjs.getDocument({ data: bytes }).promise
  const pages: NativePdfPage[] = []
  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber)
      const content = await page.getTextContent()
      const text = normalizeExtractedText(content.items.map((item) => ('str' in item ? item.str : '')).join(' '))
      pages.push({ pageNumber, text, requiresOcr: pageNeedsOcr(text) })
    }
  } finally {
    await document.destroy()
  }
  return pages
}

async function extractTextFile(filePath: string): Promise<string> {
  const extension = path.extname(filePath).toLowerCase()
  if (extension === '.docx') return normalizeExtractedText((await mammoth.extractRawText({ path: filePath })).value)
  return normalizeExtractedText(await readFile(filePath, 'utf8'))
}

export class DocumentService {
  constructor(
    private readonly ocr: OcrManager,
    private readonly emitProgress: (progress: OcrProgress) => void
  ) {}

  async pickAndIngest(): Promise<IngestResult> {
    const selection = await dialog.showOpenDialog({
      title: '导入面试资料',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '支持的资料', extensions: ['pdf', 'docx', 'txt', 'md', 'markdown', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff'] }
      ]
    })
    if (selection.canceled) return { documents: [], errors: [], warnings: [], importFeedback: [] }

    const documents: KnowledgeDocument[] = []
    const errors: IngestResult['errors'] = []
    const warnings: IngestResult['warnings'] = []
    const importFeedback: DocumentImportFeedback[] = []
    for (const filePath of selection.filePaths) {
      const fileName = path.basename(filePath)
      this.progress(fileName, 'detecting', 0, 1, '正在检测资料类型和可提取文字…')
      try {
        const result = await this.ingestFile(filePath)
        documents.push(result.document)
        warnings.push(...result.warnings)
        importFeedback.push(this.successFeedback(result.document, result.warnings))
        this.progress(fileName, 'complete', 1, 1, result.document.extraction?.method === 'native' ? '文字提取完成' : '本地 OCR 识别完成')
      } catch (error) {
        const message = error instanceof Error ? error.message : '读取失败'
        errors.push({ path: filePath, message })
        importFeedback.push({
          id: makeId(),
          fileName,
          status: 'error',
          summary: '导入失败，AI 不会读取这份资料。',
          details: [message, '请检查文件是否可访问，或重新选择文件后再试。'],
          createdAt: Date.now()
        })
        this.progress(fileName, 'error', 1, 1, message)
      }
    }
    return { documents, errors, warnings, importFeedback }
  }

  async ingestFile(filePath: string): Promise<{ document: KnowledgeDocument; warnings: IngestResult['warnings'] }> {
    const extension = path.extname(filePath).toLowerCase()
    if (extension === '.pdf') return this.ingestPdf(filePath)
    if (IMAGE_EXTENSIONS.has(extension)) return this.ingestImage(filePath)
    const content = await extractTextFile(filePath)
    if (!content) throw new Error('没有提取到可用文字')
    this.progress(path.basename(filePath), 'native-text', 1, 1, '已直接提取文档文字')
    return {
      document: this.makeDocument(filePath, content, {
        method: 'native', pageCount: 1, ocrPages: [], cachedPages: [], failedPages: []
      }),
      warnings: []
    }
  }

  async sourceStatus(filePath?: string): Promise<DocumentSourceStatus> {
    if (!filePath) return { state: 'untracked', message: '这份历史资料没有保存原始文件位置，但已保存的提取文字仍可查看。' }
    try {
      const source = await stat(filePath)
      if (!source.isFile()) return { state: 'missing', message: '原始位置不再是可打开的文件，但已保存的提取文字不受影响。' }
      return { state: 'available', message: '原始文件仍可用，可以用系统默认程序打开。' }
    } catch {
      return { state: 'missing', message: '原始文件已移动、删除或当前无法访问，但已保存的提取文字仍可查看。' }
    }
  }

  async openOriginal(filePath?: string): Promise<DocumentOpenResult> {
    const status = await this.sourceStatus(filePath)
    if (status.state !== 'available' || !filePath) return { opened: false, message: status.message }
    const failure = await shell.openPath(filePath)
    if (failure) return { opened: false, message: `无法打开原始文件：${failure}` }
    return { opened: true, message: '已使用系统默认程序打开原始文件。' }
  }

  private async ingestPdf(filePath: string): Promise<{ document: KnowledgeDocument; warnings: IngestResult['warnings'] }> {
    const fileName = path.basename(filePath)
    const nativePages = await extractPdfNative(filePath)
    const requestedPages = nativePages.filter((page) => page.requiresOcr).map((page) => page.pageNumber)
    this.progress(fileName, 'native-text', nativePages.length - requestedPages.length, nativePages.length, requestedPages.length
      ? `检测到 ${requestedPages.length} 页缺少可选中文字，将使用本地 OCR`
      : '全部页面均已提取到可选中文字')
    const warnings: IngestResult['warnings'] = []
    const ocr = requestedPages.length
      ? await this.collectOcr(filePath, requestedPages).catch((error) => {
          warnings.push({ path: filePath, message: error instanceof Error ? error.message : 'OCR 运行失败', pages: requestedPages })
          return { pages: new Map(), cachedPages: [], failedPages: requestedPages } satisfies OcrCollection
        })
      : { pages: new Map(), cachedPages: [], failedPages: [] } satisfies OcrCollection

    const successfulOcrPages = requestedPages.filter((page) => ocr.pages.has(page))
    const composed = composePageContent(nativePages.map((page) => ({
      pageNumber: page.pageNumber,
      text: page.requiresOcr ? (ocr.pages.get(page.pageNumber)?.text ?? page.text) : page.text
    })))
    if (!composed) {
      if (requestedPages.length && !(await this.ocr.status()).installed) throw new Error('该 PDF 没有可选中文字，请先点击“准备本地 OCR”后重新导入')
      if (warnings.length) throw new Error(warnings.map((item) => item.message).join('；'))
      throw new Error('没有从 PDF 中提取或识别到可用文字')
    }
    if (ocr.failedPages.length && !warnings.some((item) => item.pages)) {
      warnings.push({ path: filePath, message: `有 ${ocr.failedPages.length} 页未识别到文字`, pages: ocr.failedPages })
    }
    const confidences = [...ocr.pages.values()].map((page) => page.confidence)
    return {
      document: this.makeDocument(filePath, composed, {
        method: successfulOcrPages.length === 0
          ? 'native'
          : successfulOcrPages.length === nativePages.length ? 'ocr' : 'mixed',
        pageCount: nativePages.length,
        ocrPages: successfulOcrPages,
        cachedPages: ocr.cachedPages,
        failedPages: ocr.failedPages,
        ...(confidences.length ? { averageConfidence: confidences.reduce((sum, value) => sum + value, 0) / confidences.length, engine: 'PP-OCRv5-mobile' as const } : {})
      }),
      warnings
    }
  }

  private async ingestImage(filePath: string): Promise<{ document: KnowledgeDocument; warnings: IngestResult['warnings'] }> {
    const ocr = await this.collectOcr(filePath, [1])
    const page = ocr.pages.get(1)
    if (!page?.text) throw new Error('没有从图片中识别到可用文字')
    return {
      document: this.makeDocument(filePath, composePageContent([{ pageNumber: 1, text: page.text }]), {
        method: 'ocr', pageCount: 1, ocrPages: [1], cachedPages: ocr.cachedPages,
        failedPages: ocr.failedPages, averageConfidence: page.confidence, engine: 'PP-OCRv5-mobile'
      }),
      warnings: []
    }
  }

  private async collectOcr(filePath: string, requestedPages: number[]): Promise<OcrCollection> {
    const fileName = path.basename(filePath)
    const bytes = await readFile(filePath)
    const fileHash = createHash('sha256').update(OCR_CACHE_VERSION).update(bytes).digest('hex')
    const cachePath = path.join(app.getPath('userData'), 'ocr-cache', `${fileHash}.json`)
    const cache = await this.readCache(cachePath, fileHash)
    const pages = new Map<number, { text: string; confidence: number }>()
    const cachedPages: number[] = []
    for (const pageNumber of requestedPages) {
      const cached = cache.pages[String(pageNumber)]
      if (!cached?.text) continue
      pages.set(pageNumber, cached)
      cachedPages.push(pageNumber)
    }
    if (cachedPages.length) this.progress(fileName, 'cache', cachedPages.length, requestedPages.length, `已复用 ${cachedPages.length} 页本地 OCR 缓存`)
    const missing = requestedPages.filter((pageNumber) => !pages.has(pageNumber))
    const failedPages: number[] = []
    if (missing.length) {
      const results = await this.ocr.recognize(filePath, missing, (result, current, total) => {
        this.progress(fileName, 'ocr', current, total, result.error ? `第 ${result.page} 页识别失败` : `正在识别第 ${result.page} 页`)
      })
      for (const result of results) {
        if (result.text) {
          const value = { text: result.text, confidence: result.confidence ?? 0 }
          pages.set(result.page, value)
          cache.pages[String(result.page)] = value
        } else {
          failedPages.push(result.page)
        }
      }
      for (const pageNumber of missing) {
        if (!results.some((result) => result.page === pageNumber)) failedPages.push(pageNumber)
      }
      await this.writeCache(cachePath, cache)
    }
    return { pages, cachedPages, failedPages: [...new Set(failedPages)].sort((left, right) => left - right) }
  }

  private async readCache(cachePath: string, fileHash: string): Promise<OcrCache> {
    try {
      const parsed = JSON.parse(await readFile(cachePath, 'utf8')) as OcrCache
      if (parsed.version === OCR_CACHE_VERSION && parsed.fileHash === fileHash && parsed.pages) return parsed
    } catch {
      // A missing or malformed cache is safely rebuilt.
    }
    return { version: OCR_CACHE_VERSION, fileHash, pages: {} }
  }

  private async writeCache(cachePath: string, cache: OcrCache): Promise<void> {
    await mkdir(path.dirname(cachePath), { recursive: true })
    const temporary = `${cachePath}.tmp`
    await writeFile(temporary, JSON.stringify(cache), 'utf8')
    await rename(temporary, cachePath)
  }

  private makeDocument(filePath: string, content: string, extraction: NonNullable<KnowledgeDocument['extraction']>): KnowledgeDocument {
    const name = path.basename(filePath)
    const createdAt = Date.now()
    const id = makeId()
    const type = inferType(name, content)
    const structure = parseDocumentStructure(content, type, createdAt)
    return {
      id,
      rootId: id,
      version: 1,
      shortId: formatDocumentShortId(type, createdAt, id),
      contentHash: fingerprintContent(content),
      name,
      type,
      content,
      path: filePath,
      createdAt,
      extraction,
      metadata: {
        ...(type === 'job-description' ? { jobDescription: inferJobDescriptionMetadata(name, content, undefined, structure) } : {}),
        structure
      }
    }
  }

  private successFeedback(document: KnowledgeDocument, warnings: IngestResult['warnings']): DocumentImportFeedback {
    const assessment = assessDocument(document)
    const matchingWarnings = warnings.filter((item) => item.path === document.path)
    const details = [
      `${document.extraction?.method === 'native' ? '原生文字' : document.extraction?.method === 'mixed' ? '原生文字 + OCR' : '本地 OCR'} · ${document.extraction?.pageCount ?? 1} 页 · ${document.content.length.toLocaleString()} 个字符`,
      ...assessment.reasons,
      ...matchingWarnings.map((item) => item.pages?.length ? `${item.message}（第 ${item.pages.join('、')} 页）` : item.message)
    ]
    const status = assessment.readiness === 'ready' && matchingWarnings.length === 0 ? 'success' : 'warning'
    return {
      id: makeId(),
      fileName: document.name,
      documentId: document.id,
      status,
      summary: status === 'success' ? '导入完成，AI 可以读取这份资料。' : assessment.summary,
      details,
      createdAt: Date.now()
    }
  }

  private progress(fileName: string, stage: OcrProgress['stage'], current: number, total: number, message: string): void {
    this.emitProgress({ fileName, stage, current, total, message })
  }
}
