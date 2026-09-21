import { assessDocument } from './documentReview'
import { analyzeInterviewBinding, createDocumentSessionSnapshot } from './interviewBinding'
import type {
  InterviewBinding,
  InterviewProject,
  InterviewProjectDocumentSnapshot,
  InterviewProjectSessionSnapshot,
  KnowledgeDocument
} from './types'

export interface InterviewProjectDraft {
  name?: string
  companyName: string
  targetRole: string
  round: string
  interviewDate?: number
  primaryResumeId: string
  supplementaryResumeIds: string[]
  jobDescriptionId: string
  workMaterialIds: string[]
}

export interface ProjectValidation {
  ok: boolean
  issues: string[]
  primaryResume?: KnowledgeDocument
  supplementaryResumes: KnowledgeDocument[]
  jobDescription?: KnowledgeDocument
  workMaterials: KnowledgeDocument[]
}

function unique(values: string[], exclude = ''): string[] {
  return [...new Set(values.filter((value) => value && value !== exclude))]
}

export function projectDocumentIds(project: InterviewProject): string[] {
  return unique([
    project.binding.primaryResumeId,
    ...project.binding.supplementaryResumeIds,
    project.binding.jobDescriptionId,
    ...project.workMaterialIds
  ])
}

export function validateInterviewProject(documents: KnowledgeDocument[], draft: InterviewProjectDraft | InterviewProject): ProjectValidation {
  const issues: string[] = []
  const byId = new Map(documents.map((document) => [document.id, document]))
  const binding = 'binding' in draft ? draft.binding : {
    primaryResumeId: draft.primaryResumeId,
    supplementaryResumeIds: draft.supplementaryResumeIds,
    jobDescriptionId: draft.jobDescriptionId
  }
  const materialIds = 'binding' in draft ? draft.workMaterialIds : draft.workMaterialIds
  const companyName = draft.companyName.trim()
  const primaryResume = byId.get(binding.primaryResumeId)
  const jobDescription = byId.get(binding.jobDescriptionId)
  const supplementaryIds = unique(binding.supplementaryResumeIds, binding.primaryResumeId)
  const supplementaryResumes = supplementaryIds.map((id) => byId.get(id)).filter((item): item is KnowledgeDocument => Boolean(item))
  const uniqueMaterialIds = unique(materialIds)
  const workMaterials = uniqueMaterialIds.map((id) => byId.get(id)).filter((item): item is KnowledgeDocument => Boolean(item))

  if (!companyName) issues.push('请填写公司名称。')
  if (!primaryResume) issues.push('请选择一份主简历。')
  else if (primaryResume.type !== 'resume') issues.push('主简历必须是“简历”类型资料。')
  else if (assessDocument(primaryResume).readiness === 'needs-review') issues.push(`主简历 ${primaryResume.shortId || primaryResume.name} 没有足够可读内容。`)
  if (supplementaryResumes.length !== supplementaryIds.length) issues.push('有补充简历已不在资料库中。')
  if (supplementaryResumes.some((item) => item.type !== 'resume')) issues.push('补充简历只能选择“简历”类型。')
  if (supplementaryResumes.some((item) => assessDocument(item).readiness === 'needs-review')) issues.push('至少一份补充简历没有足够可读内容。')
  if (!jobDescription) issues.push('请选择一份 JD。')
  else if (jobDescription.type !== 'job-description') issues.push('JD 必须是“职位描述”类型资料。')
  else if (assessDocument(jobDescription).readiness === 'needs-review') issues.push(`JD ${jobDescription.shortId || jobDescription.name} 没有足够可读内容。`)
  if (workMaterials.length !== uniqueMaterialIds.length) issues.push('有项目或作品资料已不在资料库中。')
  if (workMaterials.some((item) => !['project', 'portfolio', 'other'].includes(item.type))) issues.push('项目/作品资料类型不正确。')
  if (workMaterials.some((item) => assessDocument(item).readiness === 'needs-review')) issues.push('至少一份项目或作品资料没有足够可读内容。')

  return { ok: issues.length === 0, issues, primaryResume, supplementaryResumes, jobDescription, workMaterials }
}

function createProjectSnapshot(validation: ProjectValidation, revision: number, reason: InterviewProjectDocumentSnapshot['reason'], capturedAt: number): InterviewProjectDocumentSnapshot {
  if (!validation.ok || !validation.primaryResume || !validation.jobDescription) throw new Error('项目资料未通过校验，无法创建版本快照。')
  return {
    id: globalThis.crypto?.randomUUID?.() ?? `${capturedAt}-${Math.random().toString(36).slice(2, 9)}`,
    revision,
    reason,
    primaryResume: createDocumentSessionSnapshot(validation.primaryResume),
    supplementaryResumes: validation.supplementaryResumes.map(createDocumentSessionSnapshot),
    jobDescription: createDocumentSessionSnapshot(validation.jobDescription),
    workMaterials: validation.workMaterials.map(createDocumentSessionSnapshot),
    capturedAt
  }
}

function analysisDocuments(documents: KnowledgeDocument[], jobDescriptionId: string, companyName: string): KnowledgeDocument[] {
  return documents.map((document) => document.id !== jobDescriptionId ? document : {
    ...document,
    metadata: {
      ...document.metadata,
      jobDescription: {
        jobRequirements: document.metadata?.jobDescription?.jobRequirements || '',
        ...document.metadata?.jobDescription,
        companyName
      }
    }
  })
}

export function createInterviewProject(documents: KnowledgeDocument[], draft: InterviewProjectDraft, now = Date.now()): InterviewProject {
  const validation = validateInterviewProject(documents, draft)
  if (!validation.ok || !validation.primaryResume || !validation.jobDescription) throw new Error(validation.issues.join(' '))
  const id = globalThis.crypto?.randomUUID?.() ?? `${now}-${Math.random().toString(36).slice(2, 9)}`
  const bindingBase: InterviewBinding = {
    primaryResumeId: validation.primaryResume.id,
    supplementaryResumeIds: validation.supplementaryResumes.map((item) => item.id),
    jobDescriptionId: validation.jobDescription.id,
    status: 'not-started'
  }
  const analysis = analyzeInterviewBinding(analysisDocuments(documents, validation.jobDescription.id, draft.companyName.trim()), bindingBase, now).binding.analysis
  const binding: InterviewBinding = { ...bindingBase, status: 'ready', analyzedAt: now, issues: [], analysis }
  const snapshot = createProjectSnapshot(validation, 1, 'created', now)
  const targetRole = draft.targetRole.trim() || validation.jobDescription.metadata?.jobDescription?.jobTitle?.trim() || '待确认岗位'
  const companyName = draft.companyName.trim()
  const round = draft.round.trim() || '未指定轮次'
  return {
    id,
    name: draft.name?.trim() || `${companyName} · ${targetRole} · ${round}`,
    companyName,
    targetRole,
    round,
    interviewDate: draft.interviewDate,
    binding,
    workMaterialIds: validation.workMaterials.map((item) => item.id),
    status: 'ready',
    issues: [],
    currentSnapshotId: snapshot.id,
    snapshots: [snapshot],
    links: {
      capabilityCardIds: [],
      jobMatrixIds: [],
      preparationTaskIds: [],
      practiceSessionIds: [],
      simulationPlanIds: [],
      simulationSessionIds: [],
      formalSessionIds: []
    },
    createdAt: now,
    updatedAt: now
  }
}

export function rebindInterviewProject(project: InterviewProject, documents: KnowledgeDocument[], draft: InterviewProjectDraft, now = Date.now()): InterviewProject {
  const validation = validateInterviewProject(documents, draft)
  if (!validation.ok || !validation.primaryResume || !validation.jobDescription) throw new Error(validation.issues.join(' '))
  const revision = Math.max(0, ...project.snapshots.map((item) => item.revision)) + 1
  const snapshot = createProjectSnapshot(validation, revision, 'binding-changed', now)
  const analysisDocumentsValue = analysisDocuments(documents, validation.jobDescription.id, draft.companyName.trim())
  const analysis = analyzeInterviewBinding(analysisDocumentsValue, {
    primaryResumeId: validation.primaryResume.id,
    supplementaryResumeIds: validation.supplementaryResumes.map((item) => item.id),
    jobDescriptionId: validation.jobDescription.id,
    status: 'analyzing'
  }, now).binding.analysis
  return {
    ...project,
    name: draft.name?.trim() || project.name,
    companyName: draft.companyName.trim(),
    targetRole: draft.targetRole.trim() || validation.jobDescription.metadata?.jobDescription?.jobTitle?.trim() || '待确认岗位',
    round: draft.round.trim() || '未指定轮次',
    interviewDate: draft.interviewDate,
    binding: {
      primaryResumeId: validation.primaryResume.id,
      supplementaryResumeIds: validation.supplementaryResumes.map((item) => item.id),
      jobDescriptionId: validation.jobDescription.id,
      status: 'ready',
      analyzedAt: now,
      issues: [],
      analysis
    },
    workMaterialIds: validation.workMaterials.map((item) => item.id),
    status: 'ready',
    issues: [],
    currentSnapshotId: snapshot.id,
    snapshots: [...project.snapshots, snapshot],
    updatedAt: now
  }
}

export function refreshProjectAvailability(project: InterviewProject, documents: KnowledgeDocument[], now = Date.now()): InterviewProject {
  const validation = validateInterviewProject(documents, project)
  if (!validation.ok) {
    if (project.status === 'blocked' && JSON.stringify(project.issues) === JSON.stringify(validation.issues)) return project
    return { ...project, status: 'blocked', issues: validation.issues, updatedAt: now }
  }
  if (project.status !== 'blocked') return project
  return { ...project, status: 'ready', issues: [], updatedAt: now }
}

export function createProjectSessionSnapshot(project: InterviewProject, now = Date.now()): InterviewProjectSessionSnapshot {
  const documentSnapshot = project.snapshots.find((item) => item.id === project.currentSnapshotId)
  if (!documentSnapshot) throw new Error('项目当前资料快照不存在，请重新分析项目。')
  return {
    projectId: project.id,
    projectName: project.name,
    companyName: project.companyName,
    targetRole: project.targetRole,
    round: project.round,
    documentSnapshot,
    capturedAt: now
  }
}
