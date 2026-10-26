import { describe, expect, it } from 'vitest'
import { DEFAULT_ROLE_PREPARATION_INSTRUCTIONS, mockRoleBrief, parseRolePreparation, roleBriefContext, rolePreparationSettings } from '../src/shared/rolePreparation'
import { naturalPreparationPrompt, parseNaturalPreparation, preparationExcerpt } from '../src/shared/naturalPreparation'
import type { KnowledgeDocument } from '../src/shared/types'

const documents: KnowledgeDocument[] = [
  { id: 'cv', name: '简历', type: 'resume', content: '在旧公司负责产品用户访谈与需求分析。', createdAt: 1 },
  { id: 'jd', name: '目标JD', type: 'job-description', content: '目标公司招聘产品经理，需要用户调研与跨团队协作能力。', createdAt: 1 },
  { id: 'web', name: '目标公司官网', type: 'other', content: '我们重视用户体验，通过跨部门协作交付可靠产品。', createdAt: 1 }
]
const source = (id: string) => ({ documentId: id, quote: documents.find((doc) => doc.id === id)!.content })
const valid = () => ({ ...mockRoleBrief(), company: [{ text: '官网强调可靠交付，不能据此确认真实工作强度。', sources: [source('web')] }], competencies: [{ text: '本岗需要能做用户调研。', sources: [source('jd')] }], matches: [{ text: '已有访谈经历可以回应调研要求。', sources: [source('jd'), source('cv')] }] })

describe('source-backed role preparation', () => {
  it('keeps analysis visibly separate from quoted evidence and priorities explicit', () => {
    const brief = parseRolePreparation(valid(), documents)
    expect(brief.matches[0].sources).toMatchObject([source('jd'), source('cv')])
    expect(brief.matches[0].sources.every((item) => item.match === 'exact')).toBe(true)
    const text = roleBriefContext(brief)
    expect(text).toContain('待核实分析')
    expect(text).toContain('当前明确问题与实际对话优先')
    expect(text).toContain(documents[0].content)
    expect(DEFAULT_ROLE_PREPARATION_INSTRUCTIONS).toContain('当前明确问题 > 实际对话 > JD > 公司背景')
  })
  it('rejects invented sources, previous-employer substitution and ungrounded candidate matches', () => {
    expect(() => parseRolePreparation({ ...valid(), company: [{ text: '目标公司与旧公司一样', sources: [source('cv')] }] }, documents)).toThrow('旧公司')
    expect(() => parseRolePreparation({ ...valid(), matches: [{ text: '我一定匹配', sources: [source('jd')] }] }, documents)).toThrow('简历')
    expect(() => parseRolePreparation({ ...valid(), competencies: [{ text: '这就是岗位要求', sources: [source('web')] }] }, documents)).toThrow('JD')
    expect(() => parseRolePreparation({ ...valid(), culture: [{ text: '强加班文化', sources: [{ documentId: 'web', quote: '此处没有提供的加班要求' }] }] }, documents)).toThrow('实际发送')
    expect(() => parseRolePreparation({ ...valid(), conflicts: [{ text: '有冲突', sources: [source('jd')] }] }, documents)).toThrow('两处')
  })
  it('bounds shape and does not fall back to a fabricated profile when data is missing', () => {
    expect(() => parseRolePreparation({}, documents)).toThrow()
    expect(() => parseRolePreparation({ ...valid(), unknowns: ['x'.repeat(201)] }, documents)).toThrow()
    expect(() => parseRolePreparation({ ...valid(), culture: Array(4).fill(valid().company[0]) }, documents)).toThrow()
    expect(parseRolePreparation(mockRoleBrief(), documents).culture).toEqual([])
    expect(() => rolePreparationSettings({ enabled: true, instructions: '' })).toThrow()
    expect(rolePreparationSettings({ enabled: false, instructions: '' }).enabled).toBe(false)
  })
  it('discloses every partial excerpt and refuses evidence outside the sent range', () => {
    const longDocs = documents.map((doc) => ({ ...doc, content: doc.content.repeat(800) }))
    const sent = preparationExcerpt(longDocs)
    expect(sent.documents.reduce((total, doc) => total + doc.content.length, 0)).toBe(30000)
    expect(sent.coverage.every((item) => item.sentCharacters < item.totalCharacters)).toBe(true)
    expect(naturalPreparationPrompt(longDocs, '产品经理')).toContain('其余未分析，不得声称读完')
    longDocs[2].content += '这句话仅存在于超出发送范围的末尾'
    const outside = { ...valid(), company: [{ text: '末尾依据', sources: [{ documentId: 'web', quote: '这句话仅存在于超出发送范围的末尾' }] }] }
    expect(() => parseRolePreparation(outside, preparationExcerpt(longDocs).documents)).toThrow('实际发送')
  })
  it('preserves legacy parsing but requires the brief when explicitly enabled', () => {
    const old = JSON.stringify({ facts: [], directions: [] })
    expect(parseNaturalPreparation(old, documents)).toEqual({ facts: [], directions: [] })
    expect(() => parseNaturalPreparation(old, documents, true)).toThrow('roleBrief')
    const payload = JSON.stringify({ facts: [], directions: [], roleBrief: valid() })
    expect(parseNaturalPreparation(payload, documents, true).roleBrief?.matches).toHaveLength(1)
    expect(naturalPreparationPrompt(documents, '产品经理', '用户原规则', '用户岗位规则')).toContain('用户岗位规则')
  })
})
