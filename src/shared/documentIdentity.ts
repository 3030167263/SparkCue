import type { KnowledgeDocumentType } from './types'

const PREFIX: Record<KnowledgeDocumentType, string> = {
  resume: 'CV',
  'job-description': 'JD',
  project: 'PRJ',
  portfolio: 'PF',
  other: 'DOC'
}

function datePart(timestamp: number): string {
  const value = new Date(timestamp)
  const pad = (part: number): string => String(part).padStart(2, '0')
  return `${value.getFullYear()}${pad(value.getMonth() + 1)}${pad(value.getDate())}`
}

/** Keeps the UI-facing identifier short while the UUID remains the authoritative unique identifier. */
export function formatDocumentShortId(type: KnowledgeDocumentType, timestamp: number, entropy: string): string {
  const suffix = entropy.replace(/[^a-z0-9]/giu, '').slice(0, 6).toUpperCase().padEnd(4, '0')
  return `${PREFIX[type]}-${datePart(timestamp)}-${suffix}`
}

export function documentPrefix(type: KnowledgeDocumentType): string {
  return PREFIX[type]
}

/** A renderer-safe content fingerprint for version snapshots. It is an integrity marker, not encryption. */
export function fingerprintContent(content: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < content.length; index += 1) {
    hash ^= content.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`
}
