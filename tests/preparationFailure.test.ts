import { describe, expect, it } from 'vitest'
import { preparationSource, preparationFailureGuide, preparationIssueGuide, PreparationResultError } from '../src/shared/preparationFailure'
import { parseRolePreparation, mockRoleBrief } from '../src/shared/rolePreparation'
const documents = [{ id: 'cv', name: '测试简历', type: 'resume' as const, content: '负责需求访谈，\n整理用户反馈。', createdAt: 1 },
  { id: 'jd', name: '测试岗位', type: 'job-description' as const, content: '岗位需要用户研究能力。', createdAt: 1 }]
describe('preparation failure diagnosis without relaxing evidence', () => {
  it.each([
    [{ documentId: 'missing', quote: '负责需求访谈' }, 'unknown-document'],
    [{ documentId: 'jd', quote: '岗位需要用户研究能力。' }, 'document-type'],
    [{ documentId: 'cv', quote: 123 }, 'quote-format'],
    [{ documentId: 'cv', quote: '林小舟' }, 'quote-short'],
    [{ documentId: 'cv', quote: '长'.repeat(601) }, 'quote-long'],
    [{ documentId: 'cv', quote: '亲自推动并落地需求' }, 'quote-mismatch']
  ])('identifies the exact source rejection %j', (input, reason) => {
    try { preparationSource(input, documents, '第1条事实引用', 600, ['resume']); expect.fail('invalid source accepted') }
    catch (error) { expect(error).toBeInstanceOf(PreparationResultError); expect((error as PreparationResultError).issue).toMatchObject({ field: '第1条事实引用', reason }); expect((error as PreparationResultError).code).toBe('invalid-source') }
  })
  it('explains whitespace differences but does not accept a normalized quote', () => {
    expect(preparationSource({ documentId: 'cv', quote: documents[0].content }, documents, '引用', 600).quote).toBe(documents[0].content)
    try { preparationSource({ documentId: 'cv', quote: '负责需求访谈，整理用户反馈。' }, documents, '引用', 600); expect.fail('normalized source accepted') }
    catch (error) { expect((error as PreparationResultError).issue).toMatchObject({ documentName: '测试简历', reason: 'quote-mismatch', explanation: expect.stringContaining('空格和换行') }) }
  })
  it('locates role-brief evidence instead of labelling every failure a resume problem', () => {
    try { parseRolePreparation({ ...mockRoleBrief(), culture: [{ text: '候选解释', sources: [{ documentId: 'jd', quote: '模型自己改写的文化描述' }] }] }, documents); expect.fail('invented source accepted') }
    catch (error) { expect((error as PreparationResultError).issue?.field).toBe('文化线索第1项第1条引用') }
  })
  it('has different actionable guidance for source, output, connection and stale inputs', () => {
    expect(preparationFailureGuide('invalid-source').explanation).toContain('不等于你的简历有问题')
    expect(preparationFailureGuide('output-limit').steps.join('')).toContain('输出上限')
    expect(preparationFailureGuide('authentication').steps.join('')).toContain('Key')
    expect(preparationFailureGuide('stale-input').title).toContain('变化')
  })
  it('provides only the remedy for this specific failed source rule', () => {
    const guide = preparationIssueGuide({ field: '文化线索', reason: 'source-scope', explanation: '不能使用旧公司作为目标公司文化' })
    expect(guide.steps.join('')).toContain('目标公司')
    expect(guide.steps.join('')).not.toContain('至少两处')
    expect(guide.steps.join('')).not.toContain('输出上限')
    const short = preparationIssueGuide({ field: '第1条引用', reason: 'quote-short', explanation: '引用太短' })
    expect(short.steps.join('')).toContain('至少6个字')
    expect(short.steps.join('')).not.toContain('额度')
  })
})
