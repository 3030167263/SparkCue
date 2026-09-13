import { describe, expect, it } from 'vitest'
import { formatDocumentShortId, fingerprintContent } from '../src/shared/documentIdentity'
import { analyzeInterviewBinding, createBindingSnapshot, findDocumentByReference, validateInterviewBinding } from '../src/shared/interviewBinding'
import type { KnowledgeDocument } from '../src/shared/types'

const resume: KnowledgeDocument = {
  id: 'resume-v1', rootId: 'resume-v1', version: 1, shortId: 'CV-20260904-AB12CD', contentHash: 'resume-hash',
  name: '产品简历.pdf', type: 'resume', content: '姓名：陈昌强\n个人信息\n工作经历\n负责产品需求和项目交付，持续与研发、设计和运营团队协作推进版本上线，并基于用户反馈完成复盘与优化。\n项目经历\n负责实时语音产品的需求拆解、指标设计、灰度验证和交付复盘。', createdAt: 1
}
const jd: KnowledgeDocument = {
  id: 'jd-v1', rootId: 'jd-v1', version: 1, shortId: 'JD-20260904-EF34GH', contentHash: 'jd-hash',
  name: '产品经理 JD.pdf', type: 'job-description', content: '岗位职责\n负责产品策略、需求分析与协作交付，推动跨团队项目按节奏落地，并通过用户研究和数据分析持续改善产品体验。\n任职要求\n三年以上互联网产品经验，具备清晰的问题拆解、数据分析和协作沟通能力。', createdAt: 2,
  metadata: { jobDescription: { companyName: '示例公司', jobRequirements: '三年以上产品经验，具备需求分析与跨团队协作能力。', jobTitle: '产品经理' } }
}

describe('P3 interview binding', () => {
  it('creates human-readable type-prefixed short identifiers and a stable content fingerprint', () => {
    expect(formatDocumentShortId('resume', new Date('2026-09-04T08:00:00+08:00').getTime(), 'ab12-cd34')).toMatch(/^CV-20260904-AB12CD$/)
    expect(formatDocumentShortId('job-description', 1_725_000_000_000, 'ef34')).toMatch(/^JD-\d{8}-EF34$/)
    expect(fingerprintContent('简历正文')).toBe(fingerprintContent('简历正文'))
    expect(fingerprintContent('简历正文')).not.toBe(fingerprintContent('JD 正文'))
  })

  it('requires one usable resume, exactly one JD and the JD company name', () => {
    const good = validateInterviewBinding([resume, jd], {
      primaryResumeId: resume.id, supplementaryResumeIds: [], jobDescriptionId: jd.id, status: 'not-started'
    })
    expect(good.ok).toBe(true)

    const missingCompany = validateInterviewBinding([resume, { ...jd, metadata: { jobDescription: { companyName: '', jobRequirements: '' } } }], {
      primaryResumeId: resume.id, supplementaryResumeIds: [], jobDescriptionId: jd.id, status: 'not-started'
    })
    expect(missingCompany.ok).toBe(false)
    expect(missingCompany.issues.join(' ')).toContain('公司名称')

    const noRequirements = validateInterviewBinding([resume, { ...jd, metadata: { jobDescription: { companyName: '示例公司', jobRequirements: '' } } }], {
      primaryResumeId: resume.id, supplementaryResumeIds: [], jobDescriptionId: jd.id, status: 'not-started'
    })
    expect(noRequirements.ok).toBe(true)
  })

  it('captures immutable content and version information for the session', () => {
    const validation = validateInterviewBinding([resume, jd], {
      primaryResumeId: resume.id, supplementaryResumeIds: [], jobDescriptionId: jd.id, status: 'ready'
    })
    const snapshot = createBindingSnapshot(validation, 123)
    expect(snapshot.capturedAt).toBe(123)
    expect(snapshot.primaryResume).toMatchObject({ id: resume.id, shortId: resume.shortId, content: resume.content })
    expect(snapshot.jobDescription.metadata?.jobDescription?.companyName).toBe('示例公司')
    expect(findDocumentByReference([resume, jd], 'jd-20260904-ef34gh')).toBe(jd)
  })

  it('marks the pair ready only after a traceable local structured analysis', () => {
    const result = analyzeInterviewBinding([resume, jd], {
      primaryResumeId: resume.id, supplementaryResumeIds: [], jobDescriptionId: jd.id, status: 'not-started'
    }, 456)
    expect(result.binding.status).toBe('ready')
    expect(result.binding.analysis).toMatchObject({ engine: 'local-structured-v1', readyAt: 456, jobCompany: '示例公司' })
    expect(result.binding.analysis?.candidateName).toBe('陈昌强')
    expect(result.binding.analysis?.candidateFacts.join('\n')).toContain('项目经历')
    expect(result.binding.analysis?.notes.at(-1)).toContain('不代表其中的经历已被外部核实')
  })
})
