import { describe, expect, it } from 'vitest'
import { DEFAULT_PREPARATION_OPTIONS, PreparationModuleDecoder, preparationWorkbenchPrompt, preparationModuleRecovery, validatePreparationModule, validatePreparationOptions } from '../src/shared/preparationWorkbench'
import { preparationAnchors } from '../src/shared/preparationSources'
const docs = [{ id: 'cv', name: '简历', type: 'resume' as const, content: '负责用户访谈与方案验证。', createdAt: 1 }, { id: 'jd', name: 'JD', type: 'job-description' as const, content: '负责用户研究与需求判断。', createdAt: 1 }]
const anchors = preparationAnchors(docs)
describe('preparation workbench contracts', () => {
  it('shows remedies for the actual module failure rather than listing unrelated failures', () => {
    expect(preparationModuleRecovery('能力与核心素质必须引用本场JD。').join('')).toContain('每一条')
    expect(preparationModuleRecovery('资料缺口把分析写成了个人经历断言。').join('')).toContain('资料没写不等于没有经历')
    expect(preparationModuleRecovery('引用了未发送的原文编号').join('')).toContain('最多8个')
    expect(preparationModuleRecovery('预计问题存在重复题干').join('')).toContain('不同场景')
    expect(preparationModuleRecovery('预计问题应为6题').join('')).toContain('题量')
  })
  it('decodes arbitrary chunk boundaries, escaped braces and root objects', () => {
    const decoder = new PreparationModuleDecoder(), content = '{"module":"gaps","items":[{"text":"缺少{数字}，\\\"待补\\\"","sourceIds":[]}]}\n{"module":"company","items":[]}'
    const rows: unknown[] = []; for (const c of content) rows.push(...decoder.feed(c))
    expect(rows).toHaveLength(2); expect(decoder.incomplete).toBe(false)
    expect(new PreparationModuleDecoder().feed('{"modules":[{"module":"company","items":[]}]}')).toHaveLength(1)
    const incomplete = new PreparationModuleDecoder(); expect(incomplete.feed('{"module":"company"')).toEqual([]); expect(incomplete.incomplete).toBe(true)
  })
  it('validates sources and keeps company evidence separate from resume employers', () => {
    expect(() => validatePreparationModule({ module: 'company', items: [{ text: '目标公司的文化', sourceIds: ['D1S1'] }] }, anchors, 3)).toThrow('旧公司')
    expect(() => validatePreparationModule({ module: 'capabilities', items: [{ text: '需要调研能力', sourceIds: ['D1S1'] }] }, anchors, 3)).toThrow('JD')
    expect(() => validatePreparationModule({ module: 'capabilities', items: [{ text: '需要调研能力', sourceIds: ['invented'] }] }, anchors, 3)).toThrow('未发送')
    expect(validatePreparationModule({ module: 'capabilities', items: [{ text: '需要调研能力', sourceIds: ['d2s1'] }] }, anchors, 3).items[0].sourceIds).toEqual(['D2S1'])
  })
  it('requires complete nonduplicated questions with the requested count', () => {
    const row = (n: number) => ({ question: ['如何从用户访谈中发现值得解决的问题？', '如果业务方要求与你的调研结论冲突，你会如何取舍？', '上线后用哪些信号验证方案是否有效？'][n - 1], text: '该岗位要求访谈能力。', dimension: '用户研究', intent: '判断行动依据', followUps: ['当时如何验证？'], sourceIds: ['D2S1'] })
    expect(validatePreparationModule({ module: 'questions', questions: [row(1), row(2), row(3)] }, anchors, 3).questions).toHaveLength(3)
    expect(() => validatePreparationModule({ module: 'questions', questions: [row(1), row(1), row(2)] }, anchors, 3)).toThrow('重复')
    expect(() => validatePreparationModule({ module: 'questions', questions: [row(1)] }, anchors, 3)).toThrow('3题')
  })
  it('rejects analysis that invents personal actions or turns missing material into lack of experience', () => {
    for (const text of ['我主导了这个项目并提升了成功率。', '候选人曾经负责团队全部决策。', '候选人没有相关经验。']) expect(() => validatePreparationModule({ module: 'directions', items: [{ text, sourceIds: ['D1S1'] }] }, anchors, 3)).toThrow('个人经历断言')
    expect(validatePreparationModule({ module: 'gaps', items: [{ text: '资料未提供团队分工，建议补充。', sourceIds: [] }] }, anchors, 3).phase).toBe('ready')
  })
  it('accepts literal sourced negative facts and safety rules without accepting invented facts', () => {
    const known = preparationAnchors([{ id: 'cv', name: '本人简历', type: 'resume', content: '本人没有参与性能方案设计。', createdAt: 1 }])
    expect(validatePreparationModule({ module: 'directions', items: [{ text: '没有参与性能方案设计，建议核对本人行动边界。', sourceIds: ['D1S1'] }] }, known, 3).phase).toBe('ready')
    expect(validatePreparationModule({ module: 'directions', items: [{ text: '不要说“我主导了整个项目”，应区分团队成果。', sourceIds: [] }] }, known, 3).phase).toBe('ready')
    expect(() => validatePreparationModule({ module: 'directions', items: [{ text: '不要说“我主导了整个项目”。候选人曾经负责全部决策。', sourceIds: [] }] }, known, 3)).toThrow('个人经历断言')
    expect(() => validatePreparationModule({ module: 'directions', items: [{ text: '没有参与性能方案落地，建议核对。', sourceIds: ['D1S1'] }] }, known, 3)).toThrow('个人经历断言')
    expect(() => validatePreparationModule({ module: 'gaps', items: [{ text: '其他岗位要求五年经验，候选人存在明显匹配缺口。', sourceIds: [] }] }, known, 3)).toThrow('其他岗位要求')
  })
  it('defaults to independent low effort and provider output defaults', () => {
    expect(validatePreparationOptions()).toMatchObject({ effort: 'low', outputMode: 'provider-default' })
    expect(() => validatePreparationOptions({ questionCount: 0 })).toThrow()
    const prompt = preparationWorkbenchPrompt({ id: 'test', company: '目标公司', role: '产品经理', round: 'HR面', primaryResumeId: 'cv', jobDescriptionId: 'jd', materialIds: [] }, DEFAULT_PREPARATION_OPTIONS, anchors, [], { phase: 'empty', query: '目标公司', results: [], message: '未找到' })
    expect(prompt).toContain('HR面'); expect(prompt).toContain('[D1S1]'); expect(prompt).toContain('不能使用简历中的旧雇主')
  })
})
