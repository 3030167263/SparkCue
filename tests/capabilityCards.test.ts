import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  compactCapabilityPayload,
  confirmCapabilityCard,
  extractLocalCapabilityCards,
  reconcileCardsWithDocumentRevision,
  rejectCapabilityCard,
  selectCapabilityCards,
  validateCapabilityCard
} from '../src/shared/capabilityCards'
import { fingerprintContent } from '../src/shared/documentIdentity'
import { parseDocumentStructure } from '../src/shared/documentStructure'
import { createInterviewProject } from '../src/shared/interviewProjects'
import type { CapabilityCard, DocumentSessionSnapshot, InterviewProject, KnowledgeDocument } from '../src/shared/types'

const FIXTURE_DIR = resolve(process.cwd(), 'docs/p0/fixtures')

function fixtureText(name: string): string {
  return readFileSync(resolve(FIXTURE_DIR, name), 'utf8')
}

function document(id: string, type: KnowledgeDocument['type'], name: string, content: string): KnowledgeDocument {
  return {
    id,
    rootId: id,
    shortId: `${type === 'resume' ? 'CV' : type === 'job-description' ? 'JD' : 'MAT'}-P0`,
    version: 1,
    name,
    type,
    content,
    contentHash: fingerprintContent(content),
    createdAt: 1_800_000_000_000,
    metadata: {
      ...(type === 'job-description' ? { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: content } } : {}),
      structure: parseDocumentStructure(content, type, 1_800_000_000_000)
    }
  }
}

function fixture(): { project: InterviewProject; documents: KnowledgeDocument[]; snapshots: DocumentSessionSnapshot[]; cards: CapabilityCard[]; sourceLength: number } {
  const resume = fixtureText('resume.md')
  const jd = fixtureText('job-description.md')
  const material = fixtureText('project-material.md')
  const documents = [
    document('resume-p0', 'resume', '林晓验收简历', resume),
    document('jd-p0', 'job-description', 'AI 产品经理 JD', jd),
    document('material-p0', 'project', '客户服务智能体项目资料', material)
  ]
  const project = createInterviewProject(documents, {
    companyName: '星云智研',
    targetRole: 'AI 产品经理',
    round: '一面',
    primaryResumeId: 'resume-p0',
    supplementaryResumeIds: [],
    jobDescriptionId: 'jd-p0',
    workMaterialIds: ['material-p0']
  }, 1_800_000_000_000)
  const snapshot = project.snapshots[0]
  return {
    project,
    documents,
    snapshots: [snapshot.primaryResume, ...snapshot.supplementaryResumes, ...snapshot.workMaterials],
    cards: extractLocalCapabilityCards(project, 1_800_000_001_000),
    sourceLength: resume.length + material.length
  }
}

function everyFact(card: CapabilityCard) {
  return [
    ...card.confirmedRoles,
    ...card.pendingRoles,
    ...card.confirmedActions,
    ...card.confirmedResults,
    ...card.confirmedMetrics,
    ...card.toolsAndMethods,
    ...(card.timeInfo ? [card.timeInfo] : []),
    ...(card.teamInfo ? [card.teamInfo] : [])
  ]
}

describe('project capability cards', () => {
  it('extracts the fixed P0 facts with exact source anchors and no invented confirmed fact', () => {
    const { cards, snapshots } = fixture()
    const serialized = cards.flatMap(everyFact).map((item) => item.originalText).join('\n')
    for (const expected of ['产品负责人', '协调 8 人', '访谈 26 名', '42 个意图', '50% 提升到 78%', '下降 32%']) {
      expect(serialized).toContain(expected)
    }
    expect(cards.some((card) => card.name.includes('招聘助手检索优化') && card.pendingRoles.length > 0)).toBe(true)
    expect(cards.some((card) => card.unknowns.some((item) => item.includes('正式角色名称')))).toBe(true)
    const actionOnly = cards.find((card) => card.name.includes('多轮对话实验'))
    expect(actionOnly?.confirmedActions.length).toBeGreaterThan(0)
    expect(actionOnly?.confirmedResults).toEqual([])
    for (const card of cards) {
      expect(validateCapabilityCard(card, snapshots)).toEqual([])
      for (const fact of everyFact(card)) expect(fact.source.quote).toContain(fact.originalText)
    }
  })

  it('is deterministic and preserves explicit confirm, edit and reject decisions', () => {
    const source = fixture()
    const first = source.cards
    const second = extractLocalCapabilityCards(source.project, 1_800_000_001_000)
    expect(second).toEqual(first)
    const editedFact = everyFact(first[0])[0]
    const confirmed = confirmCapabilityCard(first[0], { [editedFact.id]: '用户确认后的事实表述' }, 1_800_000_002_000)
    expect(everyFact(confirmed)[0]).toMatchObject({ originalText: editedFact.originalText, confirmedText: '用户确认后的事实表述' })
    expect(['confirmed', 'partial']).toContain(confirmed.status)
    const rejected = rejectCapabilityCard(first[1], 1_800_000_003_000)
    expect(rejected.status).toBe('rejected')
    expect(everyFact(rejected).every((item) => item.status === 'rejected')).toBe(true)
  })

  it('remaps unchanged source quotes to a new revision and marks removed quotes stale', () => {
    const { documents, cards } = fixture()
    const source = documents[0]
    const confirmed = cards.map((card) => confirmCapabilityCard(card))
    const unchangedRevision = { ...source, id: 'resume-p0-v2', version: 2, contentHash: fingerprintContent(source.content) }
    const remapped = reconcileCardsWithDocumentRevision(confirmed, unchangedRevision, 1_800_000_004_000)
    const resumeFact = remapped.flatMap(everyFact).find((item) => item.source.documentRootId === source.id)
    expect(resumeFact?.source.documentId).toBe('resume-p0-v2')
    const removedRevision = { ...unchangedRevision, id: 'resume-p0-v3', version: 3, content: '# 已替换内容', contentHash: fingerprintContent('# 已替换内容') }
    const stale = reconcileCardsWithDocumentRevision(remapped, removedRevision, 1_800_000_005_000)
    expect(stale.some((card) => card.status === 'source-stale')).toBe(true)
  })

  it('selects at most four relevant confirmed cards and sends a compact fact payload', () => {
    const { cards, sourceLength } = fixture()
    const confirmed = cards.map((card) => confirmCapabilityCard(card))
    const selected = selectCapabilityCards(confirmed, confirmed[0].projectId, '如何做用户访谈、意图拆解并推动团队交付？', 4)
    expect(selected.length).toBeGreaterThanOrEqual(2)
    expect(selected.length).toBeLessThanOrEqual(4)
    expect(selected[0].capabilityDirections).toEqual(expect.arrayContaining(['用户研究']))
    const payload = selected.map(compactCapabilityPayload).join('\n')
    expect(payload.length).toBeLessThan(sourceLength)
    expect(payload).toContain('访谈 26 名')
    expect(selectCapabilityCards(confirmed.map((item) => ({ ...item, projectId: 'other' })), confirmed[0].projectId, '访谈', 4)).toEqual([])
  })
})
