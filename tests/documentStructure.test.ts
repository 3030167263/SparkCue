import { describe, expect, it } from 'vitest'
import { inferJobDescriptionMetadata, parseDocumentStructure, structureForDocument } from '../src/shared/documentStructure'

describe('document intelligent structure', () => {
  it('groups a resume by explicit source headings and keeps pages traceable', () => {
    const structure = parseDocumentStructure('[第 1 页]\n个人简介\n产品经理，专注用户研究。\n\n工作经历\n示例公司｜产品经理\n负责需求拆解。\n\n[第 2 页]\n项目经历\n语音产品优化项目。', 'resume', 123)
    expect(structure.classifier).toBe('local-rules')
    expect(structure.blocks.map((block) => block.kind)).toEqual(expect.arrayContaining(['overview', 'work', 'projects']))
    expect(structure.blocks.find((block) => block.kind === 'projects')?.sourcePages).toEqual([2])
    expect(structure.blocks.find((block) => block.kind === 'work')?.needsReview).toBe(false)
  })

  it('does not invent a category when an imported document has no reliable heading', () => {
    const structure = parseDocumentStructure('我做过若干项目，也愿意持续学习和协作。', 'resume', 123)
    expect(structure.blocks).toHaveLength(1)
    expect(structure.blocks[0]).toMatchObject({ kind: 'pending', needsReview: true })
  })

  it('keeps a PDF-extracted one-line resume in distinct ATS-style sections', () => {
    const structure = parseDocumentStructure('[第 1 页] 测试候选人 个人信息 求职方向：产品经理 专业技能 用户研究、数据分析 项目经历 语音面试助手：负责需求拆解与上线验证 实习经历 示例科技公司：协助产品迭代 教育经历 示例大学', 'resume', 123)
    expect(structure.schemaVersion).toBe(2)
    expect(structure.blocks.map((block) => block.kind)).toEqual(['overview', 'skills', 'projects', 'internship', 'education'])
    expect(structure.blocks.find((block) => block.kind === 'projects')).toMatchObject({ title: '项目经历', needsReview: false })
    expect(structure.blocks.find((block) => block.kind === 'internship')?.text).toContain('示例科技公司')
  })

  it('separates JD responsibilities, requirements and bonus items', () => {
    const structure = parseDocumentStructure('岗位职责\n负责产品策略。\n任职要求\n熟悉数据分析。\n加分项\n有 AI 产品经验。', 'job-description', 123)
    expect(structure.blocks.map((block) => block.kind)).toEqual(expect.arrayContaining(['responsibilities', 'requirements', 'bonus']))
  })

  it('rebuilds an old fallback structure when a photo document becomes a JD', () => {
    const content = '[第 1 页]\n岗位职责\n负责产品策略与跨团队交付。\n\n任职要求\n具备用户研究与数据分析能力。'
    const structure = structureForDocument(content, 'job-description', {
      schemaVersion: 2,
      generatedAt: 123,
      classifier: 'local-rules',
      blocks: [{ id: 'pending-0-0', kind: 'pending', title: '待确认内容', text: content, sourceStart: 0, sourceEnd: content.length, sourcePages: [1], confidence: 0.3, needsReview: true }]
    })
    expect(structure.blocks.map((block) => block.kind)).toEqual(expect.arrayContaining(['responsibilities', 'requirements']))
    expect(structure.blocks.some((block) => block.kind === 'pending')).toBe(false)
  })

  it('fills editable JD metadata from local section labels and filename hints', () => {
    const content = '[第 1 页]\n公司信息\n示例智面科技\n\n岗位名称\nAI 产品经理\n\n岗位职责\n负责本地 OCR 资料导入、产品策略与跨团队协作。\n\n任职要求\n具备用户研究、数据分析和项目交付能力。'
    const metadata = inferJobDescriptionMetadata('示例智面科技-AI 产品经理 JD.png', content)
    expect(metadata).toMatchObject({
      companyName: '示例智面科技',
      jobTitle: 'AI 产品经理',
      responsibilities: '负责本地 OCR 资料导入、产品策略与跨团队协作。',
      jobRequirements: '具备用户研究、数据分析和项目交付能力。',
      source: 'local-structured-v2'
    })
  })

  it('classifies OCR JD fragments without depending on every standard heading', () => {
    const content = '[第 1 页]\n公司名称\n11\n\n岗位名称\n产品经理\n\n岗位职责\n负责围绕用户需求设计并推进产品迭代。\n注重细节，具备针对用户需求设计出优秀产品的洞察。\n拥有良好的沟通和协作能力。\n\n补充说明\n面试流程以正式通知为准。'
    const metadata = inferJobDescriptionMetadata('屏幕截图 2026-09-05.png', content)
    expect(metadata.companyName).toBe('')
    expect(metadata.jobTitle).toBe('产品经理')
    expect(metadata.responsibilities).toContain('负责围绕用户需求')
    expect(metadata.jobRequirements).toContain('具备针对用户需求')
    expect(metadata.jobRequirements).toContain('拥有良好的沟通')
    expect(metadata.other).toContain('11')
    expect(metadata.other).toContain('面试流程以正式通知为准')
  })

  it('reclassifies stale local JD results instead of retaining a bad OCR company name', () => {
    const content = '公司名称\n11\n\n岗位名称\n产品经理\n\n岗位职责\n负责需求分析与交付。\n具备用户研究能力。'
    const metadata = inferJobDescriptionMetadata('截图 JD.png', content, {
      companyName: '11', jobRequirements: '', responsibilities: '负责需求分析与交付。具备用户研究能力。', source: 'local-structured-v1'
    })
    expect(metadata).toMatchObject({ companyName: '', jobTitle: '产品经理', source: 'local-structured-v2' })
    expect(metadata.jobRequirements).toContain('具备用户研究能力')
    expect(metadata.other).toContain('11')
  })

  it('does not overwrite a user-edited JD field during later local migration', () => {
    const metadata = inferJobDescriptionMetadata('示例科技-产品经理 JD.pdf', '岗位职责\n负责产品策略。\n任职要求\n熟悉数据分析。', {
      companyName: '', jobRequirements: '', responsibilities: '', source: 'user-edited'
    })
    expect(metadata).toMatchObject({ companyName: '', jobRequirements: '', responsibilities: '', source: 'user-edited' })
  })
})
