import { assessDocument } from './documentReview'
import { fingerprintContent } from './documentIdentity'
import { structureForDocument } from './documentStructure'
import type {
  DocumentSessionSnapshot,
  InterviewBinding,
  InterviewBindingSnapshot,
  InterviewContextAnalysis,
  KnowledgeDocument
} from './types'

export interface BindingValidation {
  ok: boolean
  issues: string[]
  primaryResume?: KnowledgeDocument
  supplementaryResumes: KnowledgeDocument[]
  jobDescription?: KnowledgeDocument
}

function nonEmpty(value: string | undefined): boolean {
  return Boolean(value?.trim())
}

export function createDocumentSessionSnapshot(document: KnowledgeDocument): DocumentSessionSnapshot {
  return {
    id: document.id,
    rootId: document.rootId || document.id,
    shortId: document.shortId || document.id,
    version: document.version || 1,
    name: document.name,
    type: document.type,
    contentHash: document.contentHash || '',
    content: document.content,
    metadata: document.metadata
  }
}

/** Validates the exact resume/JD pairing before an interview can start. */
export function validateInterviewBinding(documents: KnowledgeDocument[], binding: InterviewBinding): BindingValidation {
  const issues: string[] = []
  const byId = new Map(documents.map((document) => [document.id, document]))
  const primaryResume = byId.get(binding.primaryResumeId)
  const jobDescription = byId.get(binding.jobDescriptionId)
  const supplementaryIds = [...new Set(binding.supplementaryResumeIds)].filter((id) => id !== binding.primaryResumeId)
  const supplementaryResumes = supplementaryIds.map((id) => byId.get(id)).filter((document): document is KnowledgeDocument => Boolean(document))

  if (!primaryResume) issues.push('请选择一份主简历。')
  else if (primaryResume.type !== 'resume') issues.push('主简历必须绑定一份“简历”类型资料。')
  else if (assessDocument(primaryResume).readiness === 'needs-review') issues.push(`主简历 ${primaryResume.shortId || primaryResume.name} 未提取到足够可读内容。`)

  if (supplementaryResumes.length !== supplementaryIds.length) issues.push('有补充简历已不在资料库中，请重新选择。')
  if (supplementaryResumes.some((document) => document.type !== 'resume')) issues.push('补充资料只能选择“简历”类型。')
  if (supplementaryResumes.some((document) => assessDocument(document).readiness === 'needs-review')) issues.push('至少一份补充简历未提取到足够可读内容。')

  if (!jobDescription) issues.push('请选择一份 JD。')
  else if (jobDescription.type !== 'job-description') issues.push('JD 必须绑定一份“职位描述”类型资料。')
  else {
    if (assessDocument(jobDescription).readiness === 'needs-review') issues.push(`JD ${jobDescription.shortId || jobDescription.name} 未提取到足够可读内容。`)
    if (!nonEmpty(jobDescription.metadata?.jobDescription?.companyName)) issues.push('请先在 JD 详情补充公司名称。')
  }

  return { ok: issues.length === 0, issues, primaryResume, supplementaryResumes, jobDescription }
}

export function createBindingSnapshot(validation: BindingValidation, capturedAt = Date.now(), materials: KnowledgeDocument[] = []): InterviewBindingSnapshot {
  if (!validation.ok || !validation.primaryResume || !validation.jobDescription) {
    throw new Error('绑定资料尚未通过校验，不能创建面试快照。')
  }
  return {
    ...(materials.length ? { supplementaryMaterials: materials.filter((item) => !['resume', 'job-description'].includes(item.type)).map(createDocumentSessionSnapshot) } : {}),
    primaryResume: createDocumentSessionSnapshot(validation.primaryResume),
    supplementaryResumes: validation.supplementaryResumes.map(createDocumentSessionSnapshot),
    jobDescription: createDocumentSessionSnapshot(validation.jobDescription),
    capturedAt
  }
}

export function bindingDocumentIds(binding: InterviewBinding): string[] {
  return [...new Set([binding.primaryResumeId, ...binding.supplementaryResumeIds, binding.jobDescriptionId, ...(binding.supplementaryMaterialIds ?? [])])]
}

function compactCandidates(text: string, max = 8): string[] {
  const seen = new Set<string>()
  return text
    .split(/[\n,，、；;|/]/u)
    .map((item) => item.replace(/^[-•*\d.\s]+/u, '').trim())
    .filter((item) => item.length >= 2 && item.length <= 34)
    .filter((item) => !/^(?:工作经历|项目经历|任职要求|岗位职责|专业技能|技能)$/u.test(item))
    .filter((item) => {
      const key = item.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, max)
}

function normalizeFact(text: string): string {
  return text.replace(/\s+/gu, ' ').replace(/^[\-•*\d.\s]+/u, '').trim()
}

/**
 * Extracts a name only when the resume explicitly labels it or places it
 * immediately before a conventional personal-information heading. This keeps
 * the model from guessing a name from a company, school or project title.
 */
function extractCandidateName(resumeText: string): string | undefined {
  const labeled = resumeText.match(/(?:^|[\n\r])\s*(?:姓名|名字|name)\s*[：:]\s*([A-Za-z][A-Za-z .'-]{1,48}|[\u4e00-\u9fff·]{2,8})/imu)
  if (labeled?.[1]) return labeled[1].trim()
  const heading = resumeText.slice(0, 320).match(/^\s*([\u4e00-\u9fff·]{2,8})(?=\s*(?:个人信息|求职意向|联系方式|手机(?:号码)?|邮箱))/u)
  return heading?.[1]?.trim()
}

/** Preserves source wording while compacting each structured resume section for low-latency prompts. */
function candidateFactsFromBlocks(
  blocks: Array<{ document: KnowledgeDocument; block: ReturnType<typeof structureForDocument>['blocks'][number] }>
): string[] {
  const preferredKinds = ['overview', 'work', 'internship', 'projects', 'education', 'skills', 'other']
  const seen = new Set<string>()
  const facts: string[] = []
  for (const kind of preferredKinds) {
    for (const { document, block } of blocks.filter((item) => item.block.kind === kind)) {
      const source = normalizeFact(block.text)
      if (!source) continue
      const fact = `${document.shortId || document.name} · ${block.title || '资料'}：${source.slice(0, 420)}`
      const key = fact.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      facts.push(fact)
      if (facts.length >= 16) return facts
    }
  }
  return facts
}

/** Builds a transparent, local structured index; it never turns missing text into a candidate fact. */
export function analyzeInterviewBinding(documents: KnowledgeDocument[], binding: InterviewBinding, readyAt = Date.now()): { binding: InterviewBinding; validation: BindingValidation } {
  const validation = validateInterviewBinding(documents, binding)
  if (!validation.ok || !validation.primaryResume || !validation.jobDescription) {
    return { binding: { ...binding, status: 'blocked', issues: validation.issues, analysis: undefined }, validation }
  }
  const resumes = [validation.primaryResume, ...validation.supplementaryResumes]
  const jd = validation.jobDescription
  const resumeBlocks = resumes.flatMap((document) => structureForDocument(document.content, document.type, document.metadata?.structure).blocks.map((block) => ({ document, block })))
  const jdBlocks = structureForDocument(jd.content, jd.type, jd.metadata?.structure).blocks
  const resumeSkills = compactCandidates(resumeBlocks.filter(({ block }) => block.kind === 'skills').map(({ block }) => block.text).join('\n'))
  const resumeProjects = compactCandidates(resumeBlocks.filter(({ block }) => block.kind === 'projects').map(({ block }) => block.text).join('\n'))
  const resumeHighlights = compactCandidates(resumeBlocks.filter(({ block }) => ['work', 'internship', 'overview'].includes(block.kind)).map(({ block }) => block.text).join('\n'), 6)
  const candidateName = resumes.map((document) => extractCandidateName(document.content)).find((value): value is string => Boolean(value))
  const candidateFacts = candidateFactsFromBlocks(resumeBlocks)
  const jobKeywords = compactCandidates([
    jd.metadata?.jobDescription?.jobRequirements || '',
    ...jdBlocks.filter((block) => ['requirements', 'responsibilities', 'bonus'].includes(block.kind)).map((block) => block.text)
  ].join('\n'))
  const pendingItems = [
    ...resumeBlocks.filter(({ block }) => block.needsReview).map(({ document, block }) => `${document.shortId || document.name}：${block.title}`),
    ...jdBlocks.filter((block) => block.needsReview).map((block) => `${jd.shortId || jd.name}：${block.title}`)
  ]
  const sourceFingerprint = fingerprintContent([...resumes, jd].map((document) => `${document.id}:${document.contentHash || fingerprintContent(document.content)}`).sort().join('|'))
  const analysis: InterviewContextAnalysis = {
    engine: 'local-structured-v1',
    sourceFingerprint,
    readyAt,
    candidateName,
    candidateFacts,
    resumeSkills,
    resumeProjects,
    resumeHighlights,
    jobCompany: jd.metadata?.jobDescription?.companyName || '',
    jobTitle: jd.metadata?.jobDescription?.jobTitle,
    jobKeywords,
    pendingItems,
    notes: [
      `已索引 ${resumes.length} 份简历与 1 份 JD。`,
      candidateName ? `已从主简历识别候选人姓名：${candidateName}。` : '未在简历中找到明确标注的候选人姓名，回答不会编造姓名。',
      `已准备 ${candidateFacts.length} 条简历事实，回答将优先使用这些本地资料。`,
      pendingItems.length ? `${pendingItems.length} 处原文未能可靠分类，已保留待确认。` : '所有区块均来自已识别标题。',
      '“准备就绪”仅表示资料解析和索引完成，不代表其中的经历已被外部核实。'
    ]
  }
  return { binding: { ...binding, status: 'ready', analyzedAt: readyAt, issues: [], analysis }, validation }
}

/** Users may paste a short code, use a select menu, or still search by file name. */
export function findDocumentByReference(documents: KnowledgeDocument[], reference: string): KnowledgeDocument | undefined {
  const normalized = reference.trim().toLowerCase()
  if (!normalized) return undefined
  return documents.find((document) => [document.id, document.shortId, document.name].some((candidate) => candidate?.toLowerCase() === normalized))
}
