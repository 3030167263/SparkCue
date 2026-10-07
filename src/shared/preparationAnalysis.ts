import { parseDocumentStructure } from './documentStructure'
import { isUsableSourceStatement, sourceAnalysisText } from './sourceQuality'
import type { DocumentSessionSnapshot, DocumentSectionKind, SourceAnchor } from './types'

/** Exact spans shared by local JD analysis and optional semantic analysis. Never
 * turn normalized OCR text or a model paraphrase into an original source quote. */
export function jdSectionLines(document: DocumentSessionSnapshot, kind: DocumentSectionKind): Array<{ text: string; start: number }> {
  const blocks = parseDocumentStructure(document.content, 'job-description').blocks.filter((block) => block.kind === kind)
  const result: Array<{ text: string; start: number }> = []
  for (const block of blocks) {
    const raw = sourceAnalysisText(document.content.slice(block.sourceStart, block.sourceEnd))
    // Remove only the heading, retaining any text after a colon on the same line.
    const heading = raw.match(/^\s*(?:#{1,4}\s*)?(?:任职要求|岗位要求|职位要求|资格要求|我们希望你|岗位职责|职位职责|工作职责|职责描述|你将负责|qualifications?|requirements?|responsibilities)\s*[:：]?\s*/iu)
    const body = raw.slice(heading?.[0].length ?? 0)
    const base = block.sourceStart + (heading?.[0].length ?? 0)
    for (const match of body.matchAll(/[^\r\n；;]+/gu)) {
      const text = match[0].replace(/^\s*(?:[-*•](?=\s)|\d+[.、)])\s*/u, '').trim()
      if (!isUsableSourceStatement(text) || /^\[第\s*\d+\s*页\]$/u.test(text)) continue
      result.push({ text, start: base + (match.index ?? 0) + match[0].indexOf(text) })
    }
  }
  return result
}

export function exactSourceAnchor(document: DocumentSessionSnapshot, quote: string, preferredStart = 0): SourceAnchor | undefined {
  if (!quote.trim()) return undefined
  const local = document.content.indexOf(quote, preferredStart)
  const start = local >= 0 ? local : document.content.indexOf(quote)
  if (start < 0) return undefined
  const page = [...document.content.slice(0, start).matchAll(/\[第\s*(\d+)\s*页\]/gu)].at(-1)?.[1]
  return { documentId: document.id, documentRootId: document.rootId, documentName: document.name, documentVersion: document.version, contentHash: document.contentHash, range: { start, end: start + quote.length }, quote, ...(page ? { page: Number(page) } : {}) }
}
