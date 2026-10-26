import type { KnowledgeDocument } from './types'

export interface PreparationAnchor { id: string; documentId: string; version?: number; start: number; end: number; quote: string; type: KnowledgeDocument['type']; documentName: string }
export interface PreparationMatch { quote: string; start: number; end: number; match: 'exact' | 'format-compatible'; modelQuote: string }
const punctuation: Record<string, string> = { '，': ',', '：': ':', '；': ';', '（': '(', '）': ')', '“': '"', '”': '"', '‘': "'", '’': "'", '！': '!', '？': '?' }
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
  const exact = original.indexOf(quote)
  if (quote.trim().length >= 6 && exact >= 0) return { quote, start: exact, end: exact + quote.length, match: 'exact', modelQuote: quote }
  const source = formatted(original), target = formatted(quote).text
  if (target.length < 6) return undefined
  const index = source.text.indexOf(target)
  if (index < 0) return undefined
  const start = source.positions[index], end = source.positions[index + target.length - 1] + 1
  return { quote: original.slice(start, end), start, end, match: 'format-compatible', modelQuote: quote }
}

/** Stable IDs point at actual source ranges; the model never needs to retype evidence. */
export function preparationAnchors(documents: KnowledgeDocument[]): PreparationAnchor[] {
  const result: PreparationAnchor[] = []
  documents.forEach((doc, docIndex) => {
    const pieces = doc.content.matchAll(/[^\n]+(?:\n|$)/gu)
    for (const piece of pieces) {
      const base = piece.index ?? 0
      for (let offset = 0; offset < piece[0].length; offset += 600) {
        const raw = piece[0].slice(offset, offset + 600), quote = raw.trim()
        if (quote.length < 2) continue
        const start = base + offset + raw.indexOf(quote)
        result.push({ id: `D${docIndex + 1}S${result.filter((row) => row.documentId === doc.id).length + 1}`, documentId: doc.id, documentName: doc.name, type: doc.type, version: doc.version, start, end: start + quote.length, quote })
      }
    }
  })
  return result
}
