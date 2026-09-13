import type { DocumentAssessment, KnowledgeDocument } from './types'

export interface DocumentTextMatch {
  start: number
  end: number
}

function meaningfulCharacterCount(content: string): number {
  return content.match(/[\p{L}\p{N}]/gu)?.length ?? 0
}

export function documentPreviewExcerpt(content: string, maxLength = 150): string {
  const normalized = content
    .replace(/\[第\s+\d+\s+页\]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
  if (normalized.length <= maxLength) return normalized
  return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`
}

function normalizedTextWithSourceMap(content: string): { text: string; source: number[] } {
  const characters: string[] = []
  const source: number[] = []
  for (let index = 0; index < content.length; index += 1) {
    const character = content[index]
    if (/\s|[，。！？、；：,.!?;:()（）\[\]【】]/u.test(character)) {
      continue
    }
    characters.push(character.toLocaleLowerCase())
    source.push(index)
  }
  return { text: characters.join(''), source }
}

function normalizeSearchQuery(query: string): string {
  return query.replace(/[\s，。！？、；：,.!?;:()（）\[\]【】]/gu, '').toLocaleLowerCase()
}

export function findDocumentTextMatches(content: string, query: string, limit = 80): DocumentTextMatch[] {
  const normalizedQuery = normalizeSearchQuery(query)
  if (!normalizedQuery) return []
  const normalized = normalizedTextWithSourceMap(content)
  const matches: DocumentTextMatch[] = []
  let from = 0
  while (matches.length < limit) {
    const start = normalized.text.indexOf(normalizedQuery, from)
    if (start < 0) break
    const endNormalized = start + normalizedQuery.length - 1
    const sourceStart = normalized.source[start]
    const sourceEnd = normalized.source[endNormalized]
    if (sourceStart === undefined || sourceEnd === undefined) break
    matches.push({ start: sourceStart, end: sourceEnd + 1 })
    from = start + Math.max(1, normalizedQuery.length)
  }
  return matches
}

export function assessDocument(document: Pick<KnowledgeDocument, 'content' | 'extraction'>): DocumentAssessment {
  const content = document.content.trim()
  const extraction = document.extraction
  const reasons: string[] = []
  const meaningful = meaningfulCharacterCount(content)
  const replacementCharacters = (content.match(/�/gu) ?? []).length

  if (!content || meaningful < 20) {
    return {
      readiness: 'needs-review',
      label: '需要处理',
      summary: '提取文字过少，AI 可能无法可靠使用这份资料。',
      reasons: ['可用文字少于 20 个字符，请重新导入或准备本地 OCR 后再识别。']
    }
  }
  if (replacementCharacters >= 3) reasons.push('检测到较多乱码字符，建议核对原文件或重新导入。')
  if (extraction?.failedPages.length) reasons.push(`第 ${extraction.failedPages.join('、')} 页没有识别到可用文字。`)
  if (typeof extraction?.averageConfidence === 'number' && extraction.averageConfidence < 0.75) {
    reasons.push(`OCR 平均可信度为 ${Math.round(extraction.averageConfidence * 100)}%，建议核对识别文字。`)
  }
  if (meaningful < 180) reasons.push('资料文字较少，建议确认是否包含完整的关键信息。')

  if (reasons.length) {
    return {
      readiness: 'attention',
      label: '可能不完整',
      summary: '资料已保存并可被 AI 检索，建议先核对提取内容。',
      reasons
    }
  }
  return {
    readiness: 'ready',
    label: '可直接使用',
    summary: '资料已保存，AI 可基于这份本地文字进行检索。',
    reasons: []
  }
}
