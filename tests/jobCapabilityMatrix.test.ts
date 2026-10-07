import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { confirmCapabilityCard, extractLocalCapabilityCards, rejectCapabilityCard } from '../src/shared/capabilityCards'
import { fingerprintContent } from '../src/shared/documentIdentity'
import { parseDocumentStructure } from '../src/shared/documentStructure'
import { createInterviewProject } from '../src/shared/interviewProjects'
import { evidenceFor, explainJobEvidence, generateJobCapabilityMatrix, GENERAL_JOB_CAPABILITIES, recalculateJobCapabilityMatrix } from '../src/shared/jobCapabilityMatrix'
import type { CapabilityCard, InterviewProject, KnowledgeDocument } from '../src/shared/types'

const FIXTURE_DIR = resolve(process.cwd(), 'docs/p0/fixtures')
const NOW = 1_800_000_000_000

function fixtureText(name: string): string {
  return readFileSync(resolve(FIXTURE_DIR, name), 'utf8')
}

function document(id: string, type: KnowledgeDocument['type'], name: string, content: string): KnowledgeDocument {
  return {
    id, rootId: id, shortId: `${type === 'resume' ? 'CV' : type === 'job-description' ? 'JD' : 'MAT'}-P0`, version: 1,
    name, type, content, contentHash: fingerprintContent(content), createdAt: NOW,
    metadata: {
      ...(type === 'job-description' ? { jobDescription: { companyName: '星云智研', jobTitle: 'AI 产品经理', jobRequirements: content } } : {}),
      structure: parseDocumentStructure(content, type, NOW)
    }
  }
}

function fixture(): { project: InterviewProject; cards: CapabilityCard[] } {
  const documents = [
    document('resume-p0', 'resume', '林晓验收简历', fixtureText('resume.md')),
    document('jd-p0', 'job-description', 'AI 产品经理 JD', fixtureText('job-description.md')),
    document('material-p0', 'project', '客户服务智能体项目资料', fixtureText('project-material.md'))
  ]
  const project = createInterviewProject(documents, {
    companyName: '星云智研', targetRole: 'AI 产品经理', round: '一面', primaryResumeId: 'resume-p0',
    supplementaryResumeIds: [], jobDescriptionId: 'jd-p0', workMaterialIds: ['material-p0']
  }, NOW)
  return { project, cards: extractLocalCapabilityCards(project, NOW + 1_000) }
}

describe('deterministic project job-capability matrix', () => {
  it('explains absent, unlinked and related-unconfirmed material independently per requirement', () => {
    const { project, cards } = fixture()
    const matrix = generateJobCapabilityMatrix(project, cards)
    const linked = matrix.find((row) => row.links.length)!
    expect(explainJobEvidence({ ...linked, links: [] }, [], project.currentSnapshotId).state).toBe('unorganized')
    expect(explainJobEvidence({ ...linked, links: [] }, cards, project.currentSnapshotId).state).toBe('unlinked')
    const unrelatedConfirmed = { ...confirmCapabilityCard(cards[0], {}), id: 'unrelated-confirmed-card' }
    expect(explainJobEvidence(linked, [...cards, unrelatedConfirmed], project.currentSnapshotId).state).toBe('unconfirmed')
  })

  it('does not use outdated, rejected or foreign-project linked facts as current evidence', () => {
    const { project, cards } = fixture()
    const linked = generateJobCapabilityMatrix(project, cards).find((row) => row.links.length)!
    expect(explainJobEvidence(linked, cards, 'new-snapshot').state).toBe('unavailable')
    expect(explainJobEvidence(linked, cards.map((card) => ({ ...card, status: 'source-stale' })), project.currentSnapshotId).state).toBe('unavailable')
    expect(explainJobEvidence(linked, cards.map((card) => ({ ...card, status: 'rejected' })), project.currentSnapshotId).state).toBe('unavailable')
    expect(explainJobEvidence(linked, cards.map((card) => ({ ...card, projectId: 'other-project' })), project.currentSnapshotId).state).toBe('unavailable')
  })

  it('describes a confirmed role-only link as weak, not unconfirmed, without borrowing unrelated achievements', () => {
    const { project, cards } = fixture()
    const confirmed = cards.map((card) => confirmCapabilityCard(card, {}))
    const card = confirmed.find((item) => item.confirmedRoles.length)!
    expect(card).toBeDefined()
    const row = { ...generateJobCapabilityMatrix(project, confirmed)[0], links: [{ cardId: card.id, factIds: [card.confirmedRoles[0].id], reason: '仅岗位角色' }] }
    expect(evidenceFor(row.links, confirmed).strength).toBe('weak')
    expect(explainJobEvidence(row, confirmed, project.currentSnapshotId).state).toBe('weak')
  })
  it('keeps JD explicit, JD inferred and the exact eight general directions separate and traceable', () => {
    const { project, cards } = fixture()
    const matrix = generateJobCapabilityMatrix(project, cards, NOW + 2_000)
    const explicit = matrix.filter((item) => item.sourceLevel === 'jd-explicit')
    const inferred = matrix.filter((item) => item.sourceLevel === 'jd-inferred')
    const general = matrix.filter((item) => item.sourceLevel === 'general-framework')

    expect(explicit.map((item) => item.name)).toEqual([
      'AI 产品或企业软件经验', '用户研究与需求方案设计', '跨团队项目推进', '大模型应用方法', '数据分析与指标验证'
    ])
    expect(explicit.every((item) => item.sourceLabel === 'JD 明确要求' && item.sourceAnchor)).toBe(true)
    expect(inferred).toHaveLength(4)
    expect(inferred.every((item) => item.sourceLabel === '根据职责推断' && item.sourceAnchor)).toBe(true)
    expect(general.map((item) => item.name)).toEqual([...GENERAL_JOB_CAPABILITIES])
    expect(general.every((item) => item.sourceLabel === '通用岗位能力框架' && !item.sourceAnchor)).toBe(true)

    const jd = project.snapshots[0].jobDescription
    for (const item of [...explicit, ...inferred]) {
      expect(jd.content.slice(item.sourceAnchor!.range.start, item.sourceAnchor!.range.end)).toBe(item.sourceAnchor!.quote)
    }
  })

  it('produces identical source levels, links and evidence states in ten repeated analyses', () => {
    const { project, cards } = fixture()
    const expected = generateJobCapabilityMatrix(project, cards, NOW + 2_000)
    for (let run = 0; run < 10; run += 1) {
      expect(generateJobCapabilityMatrix(project, cards, NOW + 2_000)).toEqual(expected)
    }
  })

  it('uses only the five named evidence states and never emits an opaque match score', () => {
    const { project, cards } = fixture()
    const pending = generateJobCapabilityMatrix(project, cards, NOW + 2_000)
    for (const item of pending) {
      expect(['strong', 'medium', 'weak', 'gap', 'pending']).toContain(item.evidenceStrength)
      expect('score' in item).toBe(false)
      expect('percentage' in item).toBe(false)
      expect('matchPercent' in item).toBe(false)
    }
  })

  it('marks strong only when a linked confirmed card has a personal action and confirmable result', () => {
    const { project, cards } = fixture()
    const confirmed = cards.map((card) => confirmCapabilityCard(card, {}, NOW + 2_000))
    const matrix = generateJobCapabilityMatrix(project, confirmed, NOW + 3_000)
    const byId = new Map(confirmed.map((card) => [card.id, card]))
    const strong = matrix.filter((item) => item.evidenceStrength === 'strong')
    expect(strong.length).toBeGreaterThan(0)
    for (const item of strong) {
      expect(item.links.some((link) => {
        const card = byId.get(link.cardId)
        return card?.confirmedActions.some((fact) => fact.status === 'confirmed') && card.confirmedResults.some((fact) => fact.status === 'confirmed')
      })).toBe(true)
    }
    const withoutResults = confirmed.map((card) => ({ ...card, confirmedResults: card.confirmedResults.map((fact) => ({ ...fact, status: 'pending' as const })) }))
    expect(generateJobCapabilityMatrix(project, withoutResults, NOW + 4_000).some((item) => item.evidenceStrength === 'strong')).toBe(false)
  })

  it('recalculates every affected link immediately after rejection or source staleness', () => {
    const { project, cards } = fixture()
    const confirmed = cards.map((card) => confirmCapabilityCard(card, {}, NOW + 2_000))
    const matrix = generateJobCapabilityMatrix(project, confirmed, NOW + 3_000)
    const linked = matrix.find((item) => item.links.length > 0)!
    const affectedId = linked.links[0].cardId
    const rejected = confirmed.map((card) => card.id === affectedId ? rejectCapabilityCard(card, NOW + 4_000) : card)
    const afterReject = recalculateJobCapabilityMatrix(matrix, rejected, NOW + 4_000)
    expect(afterReject.find((item) => item.id === linked.id)?.links.some((link) => link.cardId === affectedId)).toBe(false)
    const stale = confirmed.map((card) => card.id === affectedId ? { ...card, status: 'source-stale' as const } : card)
    const afterStale = recalculateJobCapabilityMatrix(matrix, stale, NOW + 5_000)
    const staleRows = afterStale.filter((item) => item.links.some((link) => link.cardId === affectedId))
    expect(staleRows.every((item) => item.evidenceStrength === 'pending' || item.links.some((link) => link.cardId !== affectedId))).toBe(true)
  })

  it('supports explainable many-to-many links with concrete linked facts', () => {
    const { project, cards } = fixture()
    const confirmed = cards.map((card) => confirmCapabilityCard(card, {}, NOW + 2_000))
    const matrix = generateJobCapabilityMatrix(project, confirmed, NOW + 3_000)
    const counts = new Map<string, number>()
    for (const item of matrix) for (const link of item.links) {
      counts.set(link.cardId, (counts.get(link.cardId) ?? 0) + 1)
      expect(link.reason.trim()).not.toBe('')
      expect(link.factIds.length).toBeGreaterThan(0)
    }
    expect([...counts.values()].some((count) => count > 1)).toBe(true)
    expect(matrix.some((item) => item.links.length > 1)).toBe(true)
  })
})
