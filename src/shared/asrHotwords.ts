import type { InterviewContextAnalysis } from './types'

/**
 * FunASR can bias decoding toward terms that the user already supplied in the
 * bound resume and JD. This is deliberately a small, local-only vocabulary:
 * it improves names, products and technical terminology without trying to
 * alter ordinary spoken language or invent candidate facts.
 */
const MAX_HOTWORDS = 32
const GENERIC_TERMS = new Set([
  '工作经历', '项目经历', '岗位职责', '岗位要求', '任职要求', '专业技能', '个人信息',
  '自我介绍', '产品经理', '实习经历', '教育经历', '负责', '参与', '相关经验', '能力要求'
])

function clean(value: string): string {
  return value.replace(/\s+/gu, ' ').replace(/^[\-•*\d.\s]+/u, '').trim()
}

function eligible(value: string): boolean {
  const normalized = clean(value)
  if (normalized.length < 2 || normalized.length > 30) return false
  if (GENERIC_TERMS.has(normalized)) return false
  // Full sentences are poor hotwords and can bias the decoder in a way that
  // hurts, rather than helps, ordinary words.
  return !/[。！？!?；;]/u.test(normalized)
}

function addTerm(target: string[], seen: Set<string>, value: string): void {
  const normalized = clean(value)
  if (!eligible(normalized)) return
  const key = normalized.toLocaleLowerCase()
  if (seen.has(key)) return
  seen.add(key)
  target.push(normalized)
}

function addUsefulParts(target: string[], seen: Set<string>, value: string | undefined): void {
  if (!value) return
  const normalized = clean(value)
  addTerm(target, seen, normalized)
  // Technical English acronyms/names are often the most error-prone terms in
  // a Chinese interview. Keep their source spelling as individual hotwords.
  for (const term of normalized.match(/[A-Za-z][A-Za-z0-9+#._/-]{1,30}/gu) ?? []) addTerm(target, seen, term)
  for (const part of normalized.split(/[\n,，、|/：:]/u)) addTerm(target, seen, part)
}

/** Returns a bounded, de-duplicated vocabulary for one bound interview. */
export function buildAsrHotwordList(analysis: InterviewContextAnalysis | undefined): string[] {
  if (!analysis) return []
  const result: string[] = []
  const seen = new Set<string>()
  addUsefulParts(result, seen, analysis.candidateName)
  addUsefulParts(result, seen, analysis.jobCompany)
  addUsefulParts(result, seen, analysis.jobTitle)
  for (const term of [...analysis.resumeSkills, ...analysis.resumeProjects, ...analysis.jobKeywords]) {
    addUsefulParts(result, seen, term)
    if (result.length >= MAX_HOTWORDS) break
  }
  return result.slice(0, MAX_HOTWORDS)
}

/** The Python service and FunASR accept a whitespace-separated hotword value. */
export function serializeAsrHotwords(terms: string[]): string {
  return terms.map(clean).filter(eligible).join(' ')
}
