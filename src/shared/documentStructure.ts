import type { DocumentSectionKind, DocumentStructuredBlock, DocumentStructure, JobDescriptionMetadata, KnowledgeDocumentType } from './types'

type SectionDefinition = { kind: DocumentSectionKind; label: string; matcher: RegExp; inlineMatcher: RegExp }

const RESUME_SECTIONS: SectionDefinition[] = [
  { kind: 'overview', label: '个人概览', matcher: /个人(?:简介|信息|概况)|求职意向|自我评价|profile|summary/iu, inlineMatcher: /个人(?:简介|信息|概况)|求职意向|自我评价|profile|summary/iu },
  { kind: 'skills', label: '技能与能力', matcher: /专业技能|技能(?:清单|特长)?|技术栈|核心能力|skills?/iu, inlineMatcher: /专业技能|技能(?:清单|特长)|技术栈|核心能力|skills?/iu },
  { kind: 'work', label: '工作经历', matcher: /工作(?:经历|经验)|职业经历|任职经历|employment|experience/iu, inlineMatcher: /工作(?:经历|经验)|职业经历|任职经历|employment|experience/iu },
  { kind: 'internship', label: '实习经历', matcher: /实习(?:经历|经验)|internship/iu, inlineMatcher: /实习(?:经历|经验)|internship/iu },
  { kind: 'projects', label: '项目经历', matcher: /项目(?:经历|经验|介绍)?|代表项目|projects?/iu, inlineMatcher: /项目(?:经历|经验|介绍)|代表项目|projects?/iu },
  { kind: 'education', label: '教育经历', matcher: /教育(?:经历|背景)?|学历|毕业院校|education/iu, inlineMatcher: /教育(?:经历|背景)|学历|毕业院校|education/iu },
  { kind: 'awards', label: '奖项与证书', matcher: /奖项|荣誉|证书|资格|awards?|certif/iu, inlineMatcher: /奖项|荣誉|证书|资格|awards?|certif/iu }
]

const JD_SECTIONS: SectionDefinition[] = [
  { kind: 'company', label: '公司与岗位背景', matcher: /公司(?:简介|信息|背景)?|关于我们|company/iu, inlineMatcher: /公司(?:简介|信息|背景)|关于我们|company/iu },
  { kind: 'responsibilities', label: '岗位职责', matcher: /岗位职责|职位职责|工作职责|职责描述|你将负责|responsibilities/iu, inlineMatcher: /岗位职责|职位职责|工作职责|职责描述|你将负责|responsibilities/iu },
  { kind: 'requirements', label: '任职要求', matcher: /任职要求|岗位要求|职位要求|资格要求|我们希望你|qualifications?|requirements?/iu, inlineMatcher: /任职要求|岗位要求|职位要求|资格要求|我们希望你|qualifications?|requirements?/iu },
  { kind: 'bonus', label: '加分项', matcher: /加分项|优先条件|优先考虑|nice to have|preferred/iu, inlineMatcher: /加分项|优先条件|优先考虑|nice to have|preferred/iu },
  { kind: 'role', label: '岗位概览', matcher: /岗位(?:名称|概述|介绍|信息)?|职位(?:名称|概述|介绍)?|job(?: description| overview)?/iu, inlineMatcher: /岗位(?:名称|概述|介绍)|职位(?:名称|概述|介绍)|job(?: description| overview)?/iu }
]

function pageAt(content: string, position: number): number[] {
  const before = content.slice(0, position)
  const matches = [...before.matchAll(/\[第\s*(\d+)\s*页\]/gu)]
  const latest = matches.at(-1)?.[1]
  return latest ? [Number(latest)] : []
}

function sectionFor(line: string, type: KnowledgeDocumentType): SectionDefinition | undefined {
  const normalized = line.replace(/^[#\d一二三四五六七八九十\s.、:：\-—]+/u, '').trim()
  if (!normalized || normalized.length > 38 || /[。；;!?！？]/u.test(normalized)) return undefined
  return (type === 'resume' ? RESUME_SECTIONS : type === 'job-description' ? JD_SECTIONS : []).find((definition) => definition.matcher.test(normalized))
}

function definitionsFor(type: KnowledgeDocumentType): SectionDefinition[] {
  return type === 'resume' ? RESUME_SECTIONS : type === 'job-description' ? JD_SECTIONS : []
}

type HeadingMatch = { start: number; definition: SectionDefinition }

/**
 * Some PDF/DOCX extractors collapse a whole page into one physical line.  We still recognise
 * section labels when they are separated from surrounding text, but deliberately require a
 * boundary so a sentence such as “我有项目经验” never becomes a made-up section heading.
 */
function isInlineHeadingBoundary(content: string, start: number, end: number): boolean {
  const before = content.slice(Math.max(0, start - 1), start)
  const after = content.slice(end, end + 1)
  const startsAtBoundary = start === 0 || /[\s\r\n#【\[（(]/u.test(before)
  const endsAtBoundary = end === content.length || /[\s:：\-—|/【\[（(]/u.test(after)
  return startsAtBoundary && endsAtBoundary
}

function inlineHeadings(content: string, type: KnowledgeDocumentType): HeadingMatch[] {
  const headings: HeadingMatch[] = []
  for (const definition of definitionsFor(type)) {
    const matcher = new RegExp(definition.inlineMatcher.source, 'giu')
    for (const match of content.matchAll(matcher)) {
      const start = match.index ?? 0
      const end = start + match[0].length
      if (isInlineHeadingBoundary(content, start, end)) headings.push({ start, definition })
    }
  }
  return headings
}

function explicitHeadings(content: string, type: KnowledgeDocumentType): HeadingMatch[] {
  const headings: HeadingMatch[] = []
  for (const match of content.matchAll(/[^\r\n]+/gu)) {
    const line = match[0]
    const definition = sectionFor(line, type)
    if (definition) headings.push({ start: match.index ?? 0, definition })
  }
  return headings
}

function headingMatches(content: string, type: KnowledgeDocumentType): HeadingMatch[] {
  const candidates = [...explicitHeadings(content, type), ...inlineHeadings(content, type)]
    .sort((left, right) => left.start - right.start)
  return candidates.filter((candidate, index) => {
    const prior = candidates[index - 1]
    return !prior || prior.start !== candidate.start
  })
}

function onlyPageMarkers(text: string): boolean {
  return text.replace(/\[第\s*\d+\s*页\]/gu, '').trim().length === 0
}

function fallback(type: KnowledgeDocumentType): Pick<DocumentStructuredBlock, 'kind' | 'title' | 'confidence' | 'needsReview'> {
  if (type === 'resume') return { kind: 'pending', title: '待确认内容', confidence: 0.35, needsReview: true }
  if (type === 'job-description') return { kind: 'other', title: '其他 JD 内容', confidence: 0.45, needsReview: true }
  return { kind: 'pending', title: '待确认内容', confidence: 0.3, needsReview: true }
}

function blockId(kind: DocumentSectionKind, start: number, ordinal: number): string {
  return `${kind}-${start}-${ordinal}`
}

/**
 * Uses headings already present in the imported text. It also supports page extractors that
 * collapse headings into one long line, while leaving truly unlabelled text as “待确认”.
 */
export function parseDocumentStructure(content: string, type: KnowledgeDocumentType, generatedAt = Date.now()): DocumentStructure {
  const blocks: DocumentStructuredBlock[] = []
  let ordinal = 0

  const pushBlock = (start: number, end: number, definition?: SectionDefinition): void => {
    const text = content.slice(start, end).trim()
    if (!text) return
    const details = definition
      ? { kind: definition.kind, title: definition.label, confidence: 0.88, needsReview: false }
      : fallback(type)
    blocks.push({
      id: blockId(details.kind, start, ordinal),
      ...details,
      text,
      sourceStart: start,
      sourceEnd: end,
      sourcePages: pageAt(content, start)
    })
    ordinal += 1
  }

  const headings = headingMatches(content, type)
  if (headings.length) {
    let activeStart = 0
    let activeDefinition = headings[0].definition
    if (headings[0].start > 0 && activeDefinition.kind !== 'overview' && !onlyPageMarkers(content.slice(0, headings[0].start))) {
      pushBlock(0, headings[0].start)
      activeStart = headings[0].start
    }
    for (const heading of headings.slice(1)) {
      if (heading.definition.kind === activeDefinition.kind) continue
      pushBlock(activeStart, heading.start, activeDefinition)
      activeStart = heading.start
      activeDefinition = heading.definition
    }
    pushBlock(activeStart, content.length, activeDefinition)
  }
  if (!blocks.length && content.trim()) {
    pushBlock(0, content.length)
  }
  return { schemaVersion: 2, generatedAt, classifier: 'local-rules', blocks }
}

export function structureForDocument(content: string, type: KnowledgeDocumentType, existing?: DocumentStructure): DocumentStructure {
  const allowedKinds = new Set([
    ...definitionsFor(type).map((definition) => definition.kind),
    fallback(type).kind
  ])
  const matchesDocumentType = existing?.blocks.every((block) => allowedKinds.has(block.kind)) ?? false
  // A document can have been recategorised after it was first imported.  In that case an
  // old persisted structure may still contain the former type's fallback category (for
  // example `pending` on a JD).  Rebuild it locally rather than silently filtering every
  // block out of the smart view.
  return existing?.schemaVersion === 2 && existing.blocks.length && matchesDocumentType
    ? existing
    : parseDocumentStructure(content, type)
}

const COMPANY_LABELS = ['公司名称', '招聘公司', '招聘单位', '公司信息', '公司简介', '企业名称', '关于我们', '公司']
const ROLE_LABELS = ['岗位名称', '职位名称', '招聘岗位', '职位信息', '岗位信息', '职位概述', '岗位概述', '职位', '岗位']
const RESPONSIBILITY_LABELS = ['岗位职责', '工作职责', '职责描述', '你将负责']
const REQUIREMENT_LABELS = ['任职要求', '岗位要求', '职位要求', '我们希望你']
const BONUS_LABELS = ['加分项', '优先条件', '优先考虑']
const DEPARTMENT_LABELS = ['所属部门', '部门']
const SENIORITY_LABELS = ['职级', '级别', '岗位级别']
const LOCATION_LABELS = ['工作地点', '工作城市', '办公地点', '地点']
const SALARY_LABELS = ['薪酬范围', '薪资范围', '薪资', '薪酬']

function expressionFor(labels: string[]): RegExp {
  return new RegExp(labels.join('|'), 'iu')
}

function compactMetadataText(value: string, maxLength = 4_000): string {
  return value
    .replace(/\[第\s*\d+\s*页\]/gu, '')
    .replace(/\r/gu, '')
    .replace(/[ \t]+\n/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
    .slice(0, maxLength)
}

function textAfterHeading(value: string, labels: string[]): string {
  const heading = expressionFor(labels)
  const withoutPageMarker = value.replace(/\[第\s*\d+\s*页\]/gu, '').trimStart()
  return compactMetadataText(withoutPageMarker.replace(new RegExp(`^\\s*(?:${heading.source})\\s*(?:[：:]\\s*)?`, 'iu'), ''))
}

function firstMeaningfulLine(value: string, maxLength = 120): string {
  const line = compactMetadataText(value, maxLength)
    .split(/\n/gu)
    .map((item) => item.trim())
    .find((item) => item.length > 0)
  return line?.slice(0, maxLength) ?? ''
}

function labelledValue(content: string, labels: string[], maxLength = 300): string {
  const label = expressionFor(labels)
  const lines = content.replace(/\[第\s*\d+\s*页\]/gu, '').split(/\r?\n/gu)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim()
    const inline = line.match(new RegExp(`^(?:${label.source})\\s*[：:]\\s*(.+)$`, 'iu'))?.[1]
    if (inline) return compactMetadataText(inline, maxLength)
    if (new RegExp(`^(?:${label.source})$`, 'iu').test(line)) {
      const next = lines.slice(index + 1).map((item) => item.trim()).find(Boolean)
      if (next) return compactMetadataText(next, maxLength)
    }
  }
  return ''
}

function fileNameHints(name: string): { companyName: string; jobTitle: string } {
  const base = name.replace(/\.[^.]+$/u, '').replace(/(?:\bJD\b|job\s*description|职位描述)/giu, '').trim()
  const parts = base.split(/[—–\-_｜|]+/u).map((item) => item.trim()).filter(Boolean)
  const roleIndex = parts.findIndex((item) => /(经理|工程师|设计师|分析师|专员|顾问|实习生|运营|开发|测试|产品|算法|销售|市场|人力|HR)/iu.test(item))
  const namedCompany = parts.find((item) => /(公司|集团|科技|网络|软件|智能|信息|咨询|银行|教育|传媒|医疗)/u.test(item)) ?? ''
  return {
    companyName: namedCompany || (roleIndex > 0 ? parts[0] : ''),
    jobTitle: roleIndex >= 0 ? parts[roleIndex] : ''
  }
}

function blockText(structure: DocumentStructure, kind: DocumentSectionKind, labels: string[]): string {
  return structure.blocks.filter((item) => item.kind === kind).map((block) => textAfterHeading(block.text, labels)).filter(Boolean).join('\n')
}

function fragments(value: string): string[] {
  const chunks = compactMetadataText(value)
    .split(/\n+|[•●▪◆■]/u)
    .flatMap((chunk) => chunk.match(/[^。；;]+[。；;]?/gu) ?? [chunk])
    .map((chunk) => chunk.replace(/^[-*\d.、)）\s]+/u, '').trim())
    .filter((chunk) => chunk.length >= 2)
  return chunks
}

function joinUnique(values: string[], maxLength = 4_000): string {
  const seen = new Set<string>()
  const unique = values.filter((value) => {
    const compact = value.replace(/[\s，,。；;：:、]/gu, '').toLowerCase()
    if (!compact || seen.has(compact)) return false
    seen.add(compact)
    return true
  })
  return compactMetadataText(unique.join('\n'), maxLength)
}

function isRequirementFragment(value: string): boolean {
  return /(?:任职|岗位|职位).{0,4}(?:要求|条件)|(?:具备|熟悉|了解|掌握|拥有).{0,32}|有.{0,18}(?:经验|能力|学历|技能)|(?:本科|硕士|学历|沟通能力|抗压|责任心|团队协作|优先)/iu.test(value)
}

function isResponsibilityFragment(value: string): boolean {
  return /^(?:负责|参与|推动|制定|搭建|优化|协同|完成|管理|执行|跟进|开展|支持|主导)/u.test(value)
}

function isBonusFragment(value: string): boolean {
  return /加分|优先|nice\s*to\s*have/iu.test(value)
}

function isOtherContextHeading(value: string): boolean {
  return /^(?:补充(?:说明|信息)?|其他(?:说明|信息|要求)?|备注|特别说明|温馨提示)$/u.test(value.trim())
}

type JdBuckets = { responsibilities: string[]; requirements: string[]; bonus: string[]; other: string[] }

function classifyFragment(value: string, buckets: JdBuckets, preferred?: keyof JdBuckets): void {
  if (!value) return
  if (preferred === 'bonus' || isBonusFragment(value)) {
    buckets.bonus.push(value)
  } else if (preferred === 'requirements' || (!isResponsibilityFragment(value) && isRequirementFragment(value))) {
    buckets.requirements.push(value)
  } else if (preferred === 'responsibilities' || isResponsibilityFragment(value)) {
    buckets.responsibilities.push(value)
  } else {
    buckets.other.push(value)
  }
}

function classifyJdText(structure: DocumentStructure): JdBuckets {
  const buckets: JdBuckets = { responsibilities: [], requirements: [], bonus: [], other: [] }
  for (const block of structure.blocks) {
    if (block.kind === 'company' || block.kind === 'role') continue
    const labels = block.kind === 'responsibilities' ? RESPONSIBILITY_LABELS
      : block.kind === 'requirements' ? REQUIREMENT_LABELS
        : block.kind === 'bonus' ? BONUS_LABELS : []
    const body = labels.length ? textAfterHeading(block.text, labels) : compactMetadataText(block.text)
    const preferred: keyof JdBuckets | undefined = block.kind === 'responsibilities' ? 'responsibilities'
      : block.kind === 'requirements' ? 'requirements'
        : block.kind === 'bonus' ? 'bonus' : undefined
    let fragmentPreference: keyof JdBuckets | undefined = preferred
    for (const fragment of fragments(body)) {
      // Some image OCR does not surface a secondary heading as a structural block.  Preserve
      // the following text as “其他项” instead of silently treating it as a responsibility.
      if (isOtherContextHeading(fragment)) {
        fragmentPreference = 'other'
        continue
      }
      // OCR sometimes places eligibility bullets directly below a "岗位职责" heading.
      // Requirement signals take precedence there so they land in the right editable field.
      classifyFragment(fragment, buckets, fragmentPreference === 'responsibilities' && isRequirementFragment(fragment) ? undefined : fragmentPreference)
    }
  }
  return buckets
}

function isPlausibleCompanyName(value: string): boolean {
  const normalized = compactMetadataText(value, 120)
  return normalized.length >= 2 && normalized.length <= 80 && /\p{L}/u.test(normalized) && !/^\d+$/u.test(normalized)
}

function isPlausibleJobTitle(value: string): boolean {
  const normalized = compactMetadataText(value, 120)
  return normalized.length >= 2 && normalized.length <= 80 && /\p{L}/u.test(normalized) && !/^\d+$/u.test(normalized)
}

/**
 * Derives editable JD binding fields only from labels and text already present in the local
 * document. Existing user-edited values are kept intact; this helper never fabricates facts.
 */
export function inferJobDescriptionMetadata(
  name: string,
  content: string,
  existing?: Partial<JobDescriptionMetadata>,
  suppliedStructure?: DocumentStructure
): JobDescriptionMetadata {
  const current = existing ?? {}
  if (current.source === 'user-edited') {
    return { companyName: current.companyName ?? '', jobRequirements: current.jobRequirements ?? '', ...current }
  }
  const structure = suppliedStructure ?? parseDocumentStructure(content, 'job-description')
  const retained = current.source && !current.source.startsWith('local-structured-') ? current : {}
  const hints = fileNameHints(name)
  const companyFromBlock = firstMeaningfulLine(blockText(structure, 'company', COMPANY_LABELS))
  const roleFromBlock = firstMeaningfulLine(blockText(structure, 'role', ROLE_LABELS))
  const buckets = classifyJdText(structure)
  const rawCompanyName = labelledValue(content, COMPANY_LABELS, 120) || companyFromBlock || hints.companyName
  const rawJobTitle = labelledValue(content, ROLE_LABELS, 120) || roleFromBlock || hints.jobTitle
  if (rawCompanyName && !isPlausibleCompanyName(rawCompanyName)) buckets.other.push(rawCompanyName)
  const companyName = retained.companyName?.trim() || (isPlausibleCompanyName(rawCompanyName) ? rawCompanyName : '')
  const jobTitle = retained.jobTitle?.trim() || (isPlausibleJobTitle(rawJobTitle) ? rawJobTitle : '')
  const responsibilities = joinUnique(buckets.responsibilities)
  const requirements = joinUnique(buckets.requirements)
  const bonus = joinUnique(buckets.bonus)
  const other = joinUnique(buckets.other)
  const jobRequirements = retained.jobRequirements?.trim() || requirements || labelledValue(content, REQUIREMENT_LABELS)
  const merged: JobDescriptionMetadata = {
    ...retained,
    companyName,
    jobRequirements,
    source: 'local-structured-v2'
  }
  if (!merged.jobTitle && jobTitle) merged.jobTitle = jobTitle
  if (!merged.responsibilities && responsibilities) merged.responsibilities = responsibilities
  if (!merged.bonus && bonus) merged.bonus = bonus
  if (!merged.other && other) merged.other = other
  if (!merged.department) merged.department = labelledValue(content, DEPARTMENT_LABELS, 120)
  if (!merged.seniority) merged.seniority = labelledValue(content, SENIORITY_LABELS, 120)
  if (!merged.location) merged.location = labelledValue(content, LOCATION_LABELS, 120)
  if (!merged.salary) merged.salary = labelledValue(content, SALARY_LABELS, 120)
  return merged
}

export const RESUME_SECTION_LABELS: Record<string, string> = {
  overview: '个人概览', skills: '技能与能力', work: '工作经历', internship: '实习经历', projects: '项目经历', education: '教育经历', awards: '奖项与证书', pending: '待确认内容'
}

export const JD_SECTION_LABELS: Record<string, string> = {
  company: '公司与岗位背景', role: '岗位概览', responsibilities: '岗位职责', requirements: '任职要求', bonus: '加分项', other: '其他 JD 内容'
}
