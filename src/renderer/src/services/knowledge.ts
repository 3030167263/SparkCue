import type { EvidenceItem, KnowledgeDocument } from '../../../shared/types'

const STOP_WORDS = new Set(['什么', '怎么', '为什么', '介绍', '一下', '可以', '请问', '这个', '那个', '以及', '关于'])
const ENGLISH_STOP_WORDS = new Set(['what', 'why', 'how', 'when', 'where', 'who', 'which', 'would', 'could', 'can', 'did', 'does', 'have', 'has', 'tell', 'about', 'your', 'you', 'the', 'and', 'with', 'from', 'that', 'this'])

export function extractKeywords(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[，。！？、；：,.!?;:()（）\[\]【】]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length >= 2 && !STOP_WORDS.has(word) && !ENGLISH_STOP_WORDS.has(word))
  const chinese = text.replace(/[^\u4e00-\u9fff]/g, '')
  const bigrams: string[] = []
  for (let index = 0; index < chinese.length - 1; index += 1) {
    const token = chinese.slice(index, index + 2)
    if (!STOP_WORDS.has(token)) bigrams.push(token)
  }
  return [...new Set([...words, ...bigrams])]
}

function bestExcerpt(content: string, keywords: string[], maxLength = 220): { text: string; hits: number } {
  const normalized = content.replace(/\s+/g, ' ').trim()
  if (!normalized) return { text: '', hits: 0 }
  const sentences = normalized.split(/(?<=[。！？.!?])\s*/).filter(Boolean)
  let best = sentences[0] ?? normalized
  let maxHits = -1
  for (const sentence of sentences) {
    const hits = keywords.reduce((count, keyword) => count + (sentence.toLowerCase().includes(keyword) ? 1 : 0), 0)
    if (hits > maxHits) {
      best = sentence
      maxHits = hits
    }
  }
  return { text: best.slice(0, maxLength), hits: Math.max(0, maxHits) }
}

export function rankEvidence(question: string, documents: KnowledgeDocument[], limit = 4): EvidenceItem[] {
  const keywords = extractKeywords(question)
  return documents
    .map((document) => {
      const excerpt = bestExcerpt(document.content, keywords)
      const typeBoost = document.type === 'resume' || document.type === 'project' ? 0.12 : 0
      const score = keywords.length && excerpt.hits > 0
        ? Math.min(1, excerpt.hits / Math.max(3, keywords.length * 0.35) + typeBoost)
        : 0
      return {
        documentId: document.id,
        documentName: document.name,
        documentType: document.type,
        quote: excerpt.text,
        score: Math.round(score * 100) / 100
      }
    })
    .filter((item) => item.quote && item.score > 0.05)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

export function scoreAnswerBasis(evidence: EvidenceItem[]): { evidenceScore: number; confidenceScore: number } {
  if (!evidence.length) return { evidenceScore: 0, confidenceScore: 35 }
  const average = evidence.reduce((sum, item) => sum + item.score, 0) / evidence.length
  const evidenceScore = Math.round(Math.min(100, 35 + average * 65))
  const confidenceScore = Math.round(Math.min(94, 45 + average * 48 + Math.min(10, evidence.length * 2)))
  return { evidenceScore, confidenceScore }
}
