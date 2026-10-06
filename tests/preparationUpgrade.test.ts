import { describe, expect, it } from 'vitest'
import { extractLocalCapabilityCards, validateCapabilityCard, capabilitySegments, confirmCapabilityCard } from '../src/shared/capabilityCards'
import { parseJobAnalysis } from '../src/main/services/jobAnalysis'
import { confirmedPreparationFacts, createUserPreparationTask, createPreparationArtifact, completePreparationTask, generatePreparationTasks } from '../src/shared/preparationTasks'
import { cardFromModelCandidate, parseModelCapabilityCandidate } from '../src/main/services/capabilityExtraction'
import { parseDocumentStructure } from '../src/shared/documentStructure'
import { fingerprintContent } from '../src/shared/documentIdentity'
import { createInterviewProject } from '../src/shared/interviewProjects'
import { generateJobCapabilityMatrix, recalculateJobCapabilityMatrix } from '../src/shared/jobCapabilityMatrix'
import type { KnowledgeDocument } from '../src/shared/types'

export function preparationFixture(resumeText = '负责客户接待和售后维护，处理 30 个投诉，将处理时长缩短 20%。', jdText = '岗位要求：\n熟悉客户维护；具有投诉处理经验\n岗位职责：\n负责客户服务；组织售后培训') {
  const document = (id: string, type: KnowledgeDocument['type'], content: string): KnowledgeDocument => ({ id, rootId: id, shortId: id, version: 1, name: id, type, content, contentHash: fingerprintContent(content), createdAt: 1, metadata: { structure: parseDocumentStructure(content, type), ...(type === 'job-description' ? { jobDescription: { companyName: '测试公司', jobTitle: '客户服务', jobRequirements: jdText } } : {}) } })
  return createInterviewProject([document('cv', 'resume', `${resumeText}\n以上文字仅为合成测试资料，不包含任何实际用户的信息。`), document('jd', 'job-description', jdText)], { companyName: '测试公司', targetRole: '客户服务', round: '初试', primaryResumeId: 'cv', jobDescriptionId: 'jd', supplementaryResumeIds: [], workMaterialIds: [] }, 1)
}

describe('B方案资料格式容错', () => {
  it('extracts unlabelled resume experience but not an education-only paragraph', () => {
    const project = preparationFixture()
    const cards = extractLocalCapabilityCards(project)
    expect(cards.length).toBeGreaterThan(0)
    expect(cards.every((card) => card.status === 'pending')).toBe(true)
    expect(validateCapabilityCard(cards[0], [project.snapshots[0].primaryResume])).toEqual([])
    expect(extractLocalCapabilityCards(preparationFixture('教育背景\n2020年毕业于某大学。'))).toHaveLength(0)
  })
  it.each(['\n', '\r\n'])('preserves JD source spans with %j and same-line semicolon items', (newline) => {
    const project = preparationFixture(undefined, ['岗位要求：熟悉客户维护；具有投诉处理经验', '岗位职责：负责客户服务；组织售后培训'].join(newline))
    const matrix = generateJobCapabilityMatrix(project, [])
    expect(matrix.filter((row) => row.sourceLevel === 'jd-explicit')).toHaveLength(2)
    expect(matrix.filter((row) => row.sourceLevel === 'jd-inferred')).toHaveLength(2)
    for (const row of matrix.filter((row) => row.sourceAnchor)) expect(project.snapshots[0].jobDescription.content.slice(row.sourceAnchor!.range.start, row.sourceAnchor!.range.end)).toBe(row.sourceAnchor!.quote)
  })
  it('can recover a missed raw block with AI without accepting invented facts', () => {
    const text = '推进客户服务流程，满意度提高至95%。'
    const project = preparationFixture(text)
    const document = project.snapshots[0].primaryResume
    const candidate = parseModelCapabilityCandidate(JSON.stringify({ name: '服务流程', roles: [], actions: [{ text: '推进客户服务流程', quote: text }], results: [{ text: '满意度提高至95%', quote: text }], metrics: [], tools: [], unknowns: [], capabilityDirections: ['服务质量'], questionTypes: ['个人贡献'] }), text)
    const block = capabilitySegments(document)[0] ?? { title: '服务经历', text, start: 0, end: text.length, pages: [] }
    const card = cardFromModelCandidate(project, document, block, candidate)!
    expect(card.confirmedResults.some((fact) => fact.originalText === '满意度提高至95%' && fact.status === 'pending')).toBe(true)
    expect(validateCapabilityCard(card, [document])).toEqual([])
    expect(() => parseModelCapabilityCandidate(JSON.stringify({ ...candidate, roles: [{ text: '管理100人', quote: text }] }), text)).toThrow()
  })
})

describe('B方案岗位需求与个人证据隔离', () => {
  it('keeps personalised definitions and only source-backed in-project fact links', () => {
    const project = preparationFixture()
    const cards = extractLocalCapabilityCards(project).map((card) => confirmCapabilityCard(card, {}))
    const row = { name: '客户维护', definition: '维护客户关系并处理投诉', sourceLevel: 'jd-explicit', quote: '熟悉客户维护', importance: 'high', observationCriteria: ['说明本人处理的客户问题'], questionDirections: ['投诉处理'], links: [{ cardId: cards[0].id, factIds: [cards[0].confirmedActions[0].id, 'invented-fact'], reason: '有实际售后维护行动' }, { cardId: 'other-project', factIds: ['foreign'], reason: '错误关联' }] }
    const matrix = parseJobAnalysis(JSON.stringify([row]), project, cards)
    expect(matrix[0].definition).toBe(row.definition)
    expect(matrix[0].links).toHaveLength(1)
    expect(matrix[0].links[0].factIds).toEqual([cards[0].confirmedActions[0].id])
    expect(recalculateJobCapabilityMatrix(matrix, cards)[0].links).toEqual(matrix[0].links)
    expect(() => parseJobAnalysis(JSON.stringify([{ ...row, quote: '必须有100万元业绩' }]), project, cards)).toThrow('无法定位')
    expect(parseJobAnalysis(JSON.stringify([row]), project, [])[0].evidenceStrength).toBe('gap')
  })
  it('changing resumes changes evidence, not JD requirements; changing JD changes directions', () => {
    const project = preparationFixture()
    const withCards = generateJobCapabilityMatrix(project, extractLocalCapabilityCards(project))
    expect(withCards.map((row) => row.name)).toEqual(generateJobCapabilityMatrix(project, []).map((row) => row.name))
    const engineering = generateJobCapabilityMatrix(preparationFixture(undefined, '岗位要求：熟悉Java开发及系统架构设计\n岗位职责：负责订单系统开发与维护'), [])
    expect(engineering.filter((row) => row.sourceLevel !== 'general-framework').map((row) => row.name)).not.toEqual(withCards.filter((row) => row.sourceLevel !== 'general-framework').map((row) => row.name))
    expect(engineering.every((row) => row.definition && row.observationCriteria?.length)).toBe(true)
  })
})

describe('B方案准备任务事实边界', () => {
  it('ordinary notes never enter answers and explicit confirmed supplements stay in the same project snapshot', () => {
    const project = preparationFixture()
    const task = createUserPreparationTask({ project, title: '核实售后经历', type: 'fact-completion', reason: '补齐本人行动', completionCriteria: '保存本人核实结果' })
    const artifact = createPreparationArtifact({ title: '真实补充', type: 'fact-confirmation', content: '我核实了实际处理的售后记录。' })
    const result = completePreparationTask({ taskId: task.id, artifact, tasks: [task], cards: [], matrix: [] })
    expect(confirmedPreparationFacts(project, result.tasks)).toEqual([])
    const verified = completePreparationTask({ taskId: task.id, artifact: { ...artifact, useAsPersonalFact: true }, tasks: [task], cards: [], matrix: [] })
    expect(confirmedPreparationFacts(project, verified.tasks)[0]).toContain(task.title)
    expect(confirmedPreparationFacts({ ...project, id: 'other-project' }, verified.tasks)).toEqual([])
    expect(confirmedPreparationFacts({ ...project, currentSnapshotId: 'new-snapshot' }, verified.tasks)).toEqual([])
    expect(generatePreparationTasks(project, [], [], verified.tasks)[0].artifact?.useAsPersonalFact).toBe(true)
    expect(() => completePreparationTask({ taskId: task.id, artifact: { ...artifact, type: 'no-information', useAsPersonalFact: true }, tasks: [task], cards: [], matrix: [] })).toThrow('只有本人')
  })
})
