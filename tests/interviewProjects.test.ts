import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { createInterviewProject, createProjectSessionSnapshot, rebindInterviewProject, refreshProjectAvailability, validateInterviewProject, type InterviewProjectDraft } from '../src/shared/interviewProjects'
import { fingerprintContent } from '../src/shared/documentIdentity'
import { parseDocumentStructure } from '../src/shared/documentStructure'
import type { KnowledgeDocument } from '../src/shared/types'
import { migratePersistedState } from '../src/main/services/storage'

function document(id: string, type: KnowledgeDocument['type'], name: string, content: string, version = 1): KnowledgeDocument {
  return {
    id,
    rootId: id.split('-v')[0],
    shortId: `${type === 'resume' ? 'CV' : type === 'job-description' ? 'JD' : 'MAT'}-${id}`,
    version,
    name,
    type,
    content,
    contentHash: fingerprintContent(content),
    createdAt: 1_700_000_000_000 + version,
    metadata: {
      ...(type === 'job-description' ? { jobDescription: { companyName: '', jobTitle: '产品经理', jobRequirements: '负责 AI 产品规划、需求分析与数据验证。' } } : {}),
      structure: parseDocumentStructure(content, type, 1_700_000_000_000 + version)
    }
  }
}

const resumeText = `姓名：陈明\n求职意向：AI 产品经理\n\n项目经历\n智能体共创计划：负责需求拆解、测试用例与反馈闭环，累计提交 6 个有效缺陷。\n\n实习经历\n在星河科技参与后台产品优化，将表单成功率从 50% 提升至 95%。\n\n教育经历\n应急管理大学，汉语言文学。`
const jdText = `岗位名称：产品经理\n\n岗位职责\n负责 AI 产品需求调研、方案设计、迭代验证与跨团队协作。\n\n任职要求\n熟悉 RAG、Agent、数据分析与敏捷迭代，具备清晰沟通能力。`
const projectText = `项目背景\n针对多步表单中断问题进行回放与归因。\n\n执行方法\n建立埋点、访谈、异常分类和发布回滚流程。\n\n事实边界\n资料中没有的结果不得由模型补写为真实结果。`

function fixtures(): KnowledgeDocument[] {
  return [
    document('resume-v1', 'resume', '陈明简历 V1', resumeText),
    document('resume-v2', 'resume', '陈明简历 V2', `${resumeText}\n专业技能\nPrompt 评测、Badcase 归因。`, 2),
    document('jd-v1', 'job-description', '产品经理 JD', jdText),
    document('jd-v2', 'job-description', '高级产品经理 JD', `${jdText}\n加分项\n有智能体评测经验。`, 2),
    document('project-v1', 'project', '表单转化优化项目', projectText)
  ]
}

function draft(overrides: Partial<InterviewProjectDraft> = {}): InterviewProjectDraft {
  return {
    companyName: '星河科技',
    targetRole: 'AI 产品经理',
    round: '一面',
    primaryResumeId: 'resume-v1',
    supplementaryResumeIds: [],
    jobDescriptionId: 'jd-v1',
    workMaterialIds: ['project-v1'],
    ...overrides
  }
}

describe('Interview Project aggregate root', () => {
  it('reports the exact missing company, primary resume and JD fields', () => {
    const validation = validateInterviewProject(fixtures(), draft({ companyName: '', primaryResumeId: '', jobDescriptionId: '' }))
    expect(validation.ok).toBe(false)
    expect(validation.issues).toEqual(expect.arrayContaining(['请填写公司名称。', '请选择一份主简历。', '请选择一份 JD。']))
  })

  it('creates an isolated ready project with exact immutable document versions', () => {
    const project = createInterviewProject(fixtures(), draft(), 1_800_000_000_000)
    expect(project.status).toBe('ready')
    expect(project.companyName).toBe('星河科技')
    expect(project.snapshots).toHaveLength(1)
    expect(project.snapshots[0].primaryResume.id).toBe('resume-v1')
    expect(project.snapshots[0].jobDescription.id).toBe('jd-v1')
    expect(project.snapshots[0].workMaterials.map((item) => item.id)).toEqual(['project-v1'])
    expect(project.binding.analysis?.jobCompany).toBe('星河科技')
    expect(project.links).toEqual({ capabilityCardIds: [], jobMatrixIds: [], preparationTaskIds: [], practiceSessionIds: [], simulationPlanIds: [], simulationSessionIds: [], formalSessionIds: [] })
  })

  it('creates a new snapshot on binding change and never mutates V1', () => {
    const source = createInterviewProject(fixtures(), draft(), 1_800_000_000_000)
    const updated = rebindInterviewProject(source, fixtures(), draft({ primaryResumeId: 'resume-v2', jobDescriptionId: 'jd-v2' }), 1_800_000_001_000)
    expect(updated.snapshots).toHaveLength(2)
    expect(updated.snapshots[0].primaryResume.id).toBe('resume-v1')
    expect(updated.snapshots[1].primaryResume.id).toBe('resume-v2')
    expect(updated.snapshots[1].jobDescription.id).toBe('jd-v2')
    expect(updated.currentSnapshotId).toBe(updated.snapshots[1].id)
  })

  it('blocks a project after a bound document disappears while retaining its snapshot', () => {
    const source = createInterviewProject(fixtures(), draft(), 1_800_000_000_000)
    const remaining = fixtures().filter((item) => item.id !== 'resume-v1')
    const blocked = refreshProjectAvailability(source, remaining)
    expect(blocked.status).toBe('blocked')
    expect(blocked.issues).toContain('请选择一份主简历。')
    expect(blocked.snapshots[0].primaryResume.content).toContain('智能体共创计划')
  })

  it('keeps two projects based on the same source documents isolated', () => {
    const first = createInterviewProject(fixtures(), draft({ companyName: '甲公司' }), 1_800_000_000_000)
    const second = createInterviewProject(fixtures(), draft({ companyName: '乙公司', round: '二面' }), 1_800_000_001_000)
    first.links.preparationTaskIds.push('task-a')
    expect(second.links.preparationTaskIds).toEqual([])
    expect(first.id).not.toBe(second.id)
    expect(first.currentSnapshotId).not.toBe(second.currentSnapshotId)
  })

  it('captures project identity and the current snapshot for a formal session', () => {
    const project = createInterviewProject(fixtures(), draft(), 1_800_000_000_000)
    const snapshot = createProjectSessionSnapshot(project, 1_800_000_002_000)
    expect(snapshot.projectId).toBe(project.id)
    expect(snapshot.documentSnapshot.id).toBe(project.currentSnapshotId)
    expect(snapshot.companyName).toBe('星河科技')
  })
})

describe('legacy to V4 migration', () => {
  it('preserves old sessions and documents without assigning a wrong project', () => {
    const old = createDefaultState()
    const raw = {
      ...old,
      schemaVersion: 2,
      projects: undefined,
      documents: fixtures(),
      sessions: [{ id: 'legacy', title: '旧面试', targetRole: '产品', documentIds: ['resume-v1'], transcripts: [], answers: [], startedAt: 1 }]
    }
    const migrated = migratePersistedState(raw)
    expect(migrated.state.schemaVersion).toBe(10)
    expect(migrated.state.projects).toEqual([])
    expect(migrated.state.sessions[0].projectId).toBeUndefined()
    expect(migrated.state.documents).toHaveLength(fixtures().length)
  })

  it('rechecks project availability on restart without deleting immutable snapshots', () => {
    const old = createDefaultState()
    const project = createInterviewProject(fixtures(), draft(), 1_800_000_000_000)
    const raw = {
      ...old,
      schemaVersion: 3,
      documents: fixtures().filter((item) => item.id !== 'resume-v1'),
      projects: [project]
    }
    const migrated = migratePersistedState(raw)
    expect(migrated.state.projects[0].status).toBe('blocked')
    expect(migrated.state.projects[0].issues).toContain('请选择一份主简历。')
    expect(migrated.state.projects[0].snapshots[0].primaryResume.content).toContain('智能体共创计划')
  })
})
