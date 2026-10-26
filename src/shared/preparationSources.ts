import type { KnowledgeDocument } from './types'

export interface PreparationAnchor { id: string; documentId: string; version?: number; start: number; end: number; quote: string; type: KnowledgeDocument['type']; documentName: string }
export interface PreparationMatch { quote: string; start: number; end: number; match: 'exact' | 'format-compatible'; modelQuote: string }
const punctuation: Record<string, string> = { '，': ',', '：': ':', '；': ';', '（': '(', '）': ')', '“': '"', '”': '"', '‘': "'", '’': "'", '！': '!', '？': '?', '％': '%', '．': '.', '−': '-' }
function formatted(value: string): { text: string; positions: number[] } {
  let text = ''; const positions: number[] = []
  for (let i = 0; i < value.length; i++) {
    const character = value[i]
    if (/\s/u.test(character)) {
      let next = i + 1; while (next < value.length && /\s/u.test(value[next])) next++
      // A space separating English words or numbers is not cosmetic.
      if (/[A-Za-z0-9]/u.test(value[i - 1] ?? '') && /[A-Za-z0-9]/u.test(value[next] ?? '')) { text += ' '; positions.push(i) }
      i = next - 1; continue
    }
    text += punctuation[character] ?? character; positions.push(i)
  }
  return { text, positions }
}
export function matchPreparationQuote(original: string, quote: string): PreparationMatch | undefined {
  const intact = (start: number, end: number): boolean => {
    const before = original.slice(0, start), after = original.slice(end)
    const first = original[start] ?? '', last = original[end - 1] ?? ''
    if (/[A-Za-z0-9]/u.test(first) && /[A-Za-z0-9]$/u.test(before) || /[A-Za-z0-9]/u.test(last) && /^[A-Za-z0-9]/u.test(after)) return false
    if (/\d/u.test(first) && /[.．−-]$/u.test(before) || /\d/u.test(last) && /^(?:[%％]|[.．]\d)/u.test(after)) return false
    if (/(?:没有|从未|并未|并非|不曾|尚未|未|不|无)(?:独立|单独|直接|完全)?\s*$/u.test(before) && /^(?:负责|参与|主导|独立|完成|具备|实现|管理|设计|增长|提升|达到|获得|没有)/u.test(original.slice(start))) return false
    if (/\b(?:not|never|without|no)\s+(?:(?:directly|solely|independently)\s+)?$/iu.test(before)) return false
    return true
  }
  const exact = original.indexOf(quote)
  if (quote.trim().length >= 6 && exact >= 0) return intact(exact, exact + quote.length) ? { quote, start: exact, end: exact + quote.length, match: 'exact', modelQuote: quote } : undefined
  const source = formatted(original), target = formatted(quote).text
  if (target.length < 6) return undefined
  const index = source.text.indexOf(target)
  if (index < 0) return undefined
  const start = source.positions[index], end = source.positions[index + target.length - 1] + 1
  if (!intact(start, end)) return undefined
  return { quote: original.slice(start, end), start, end, match: 'format-compatible', modelQuote: quote }
}

/** Stable IDs point at actual source ranges; the model never needs to retype evidence. */
export function preparationAnchors(documents: KnowledgeDocument[]): PreparationAnchor[] {
  const result: PreparationAnchor[] = []
  documents.forEach((doc, docIndex) => {
    let segment = 0
    const pieces = doc.content.matchAll(/[^\n]+(?:\n|$)/gu)
    for (const piece of pieces) {
      const base = piece.index ?? 0
      for (let offset = 0; offset < piece[0].length; offset += 600) {
        const raw = piece[0].slice(offset, offset + 600), quote = raw.trim()
        if (!quote.length) continue
        const start = base + offset + raw.indexOf(quote)
        result.push({ id: `D${docIndex + 1}S${++segment}`, documentId: doc.id, documentName: doc.name, type: doc.type, version: doc.version, start, end: start + quote.length, quote })
      }
    }
  })
  return result
}
