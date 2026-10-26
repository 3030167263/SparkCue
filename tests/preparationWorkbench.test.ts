import { describe, expect, it } from 'vitest'
import { DEFAULT_PREPARATION_OPTIONS, PreparationModuleDecoder, preparationWorkbenchPrompt, validatePreparationModule, validatePreparationOptions } from '../src/shared/preparationWorkbench'
import { preparationAnchors } from '../src/shared/preparationSources'
const docs = [{ id: 'cv', name: '简历', type: 'resume' as const, content: '负责用户访谈与方案验证。', createdAt: 1 }, { id: 'jd', name: 'JD', type: 'job-description' as const, content: '负责用户研究与需求判断。', createdAt: 1 }]
const anchors = preparationAnchors(docs)
describe('preparation workbench contracts', () => {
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
    const row = (n: number) => ({ question: `请介绍第${n}次用户访谈如何得出需求？`, text: '该岗位要求访谈能力。', dimension: '用户研究', intent: '判断行动依据', followUps: ['当时如何验证？'], sourceIds: ['D2S1'] })
    expect(validatePreparationModule({ module: 'questions', questions: [row(1), row(2), row(3)] }, anchors, 3).questions).toHaveLength(3)
    expect(() => validatePreparationModule({ module: 'questions', questions: [row(1), row(1), row(2)] }, anchors, 3)).toThrow('重复')
    expect(() => validatePreparationModule({ module: 'questions', questions: [row(1)] }, anchors, 3)).toThrow('3题')
  })
  it('defaults to independent low effort and provider output defaults', () => {
    expect(validatePreparationOptions()).toMatchObject({ effort: 'low', outputMode: 'provider-default' })
    expect(() => validatePreparationOptions({ questionCount: 0 })).toThrow()
    const prompt = preparationWorkbenchPrompt({ id: 'test', company: '目标公司', role: '产品经理', round: 'HR面', primaryResumeId: 'cv', jobDescriptionId: 'jd', materialIds: [] }, DEFAULT_PREPARATION_OPTIONS, anchors, [], { phase: 'empty', query: '目标公司', results: [], message: '未找到' })
    expect(prompt).toContain('HR面'); expect(prompt).toContain('[D1S1]'); expect(prompt).toContain('不能使用简历中的旧雇主')
  })
})
