import { describe, expect, it } from 'vitest'
import { inferDocumentType } from '../src/shared/documentTypeInference'

describe('document type inference', () => {
  it('keeps project material separate even when its disclaimer mentions a resume', () => {
    expect(inferDocumentType('project-material.md', '# 客户服务智能体项目资料\n本文件与验收简历保持一致。\n## 项目背景\n客户服务问题。')).toBe('project')
    expect(inferDocumentType('验收项目资料.md', '所有事实均与简历保持一致。')).toBe('project')
  })

  it('uses meaningful headings when the filename is not informative', () => {
    expect(inferDocumentType('file.md', '# 语音项目\n## 项目背景\n研发过程')).toBe('project')
    expect(inferDocumentType('file.md', '## 任职要求\n熟悉用户研究。')).toBe('job-description')
    expect(inferDocumentType('file.md', '## 教育经历\n示例大学')).toBe('resume')
  })

  it('recognizes explicit CV, JD and portfolio filenames', () => {
    expect(inferDocumentType('candidate_cv_v2.pdf', '项目经历')).toBe('resume')
    expect(inferDocumentType('AI-Product-JD.pdf', '职位信息')).toBe('job-description')
    expect(inferDocumentType('portfolio.pdf', '项目样例')).toBe('portfolio')
  })
})
