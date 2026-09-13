import { describe, expect, it } from 'vitest'
import { createEmptyUserProfile, refreshUserProfile, restoreUserProfileRevision, setUserProfileManualNotes } from '../src/shared/userProfile'
import type { KnowledgeDocument } from '../src/shared/types'

const resume: KnowledgeDocument = {
  id: 'resume-1', rootId: 'resume-1', version: 1, shortId: 'CV-20260904-A1B2C3', contentHash: 'hash', name: '产品简历.pdf', type: 'resume', createdAt: 1,
  content: '专业技能\n用户研究、需求分析、数据分析\n\n工作经历\n示例公司｜产品经理\n负责需求拆解、跨团队协作与版本复盘。\n\n项目经历\n实时语音产品优化项目。'
}

describe('local user profile', () => {
  it('creates source-traceable facts from resume text and keeps review updates disabled by default', () => {
    const initial = createEmptyUserProfile()
    const profile = refreshUserProfile(initial, [resume], [], 'resume', 100)
    expect(profile.autoUpdateFromResumes).toBe(true)
    expect(profile.autoUpdateFromReviews).toBe(false)
    expect(profile.documentedFacts.length).toBeGreaterThan(1)
    expect(profile.documentedFacts.every((fact) => fact.sourceShortId === resume.shortId)).toBe(true)
    expect(profile.inferences[0]?.text).toContain('本地简历版本')
    expect(profile.trainingSignals).toEqual([])
  })

  it('preserves manual notes and can restore a prior profile snapshot', () => {
    const first = refreshUserProfile(createEmptyUserProfile(), [resume], [], 'resume', 100)
    const edited = setUserProfileManualNotes(first, ['不把学生项目写成正式工作经历。'], 200)
    const restored = restoreUserProfileRevision(edited, first.revision, 300)
    expect(restored?.revision).toBeGreaterThan(edited.revision)
    expect(restored?.manualNotes).toEqual([])
  })
})
