import { describe, expect, it } from 'vitest'
import { DEFAULT_PREPARATION_OPTIONS, PreparationModuleDecoder, preparationWorkbenchPrompt, preparationModuleRecovery, preparationPracticeContext, preparationResumeFacts, preparationRunContext, validatePreparationModule, validatePreparationOptions, validatePreparationWorkspace, type PreparationRun, type PreparationWorkspace } from '../src/shared/preparationWorkbench'
import { preparationAnchors } from '../src/shared/preparationSources'
const docs = [{ id: 'cv', name: '简历', type: 'resume' as const, content: '负责用户访谈与方案验证。', createdAt: 1 }, { id: 'jd', name: 'JD', type: 'job-description' as const, content: '负责用户研究与需求判断。', createdAt: 1 }]
const anchors = preparationAnchors(docs)
describe('preparation workbench contracts', () => {
  it('deduplicates original context without dropping analysis and selects only bound-resume facts', () => {
    const run = { draft: { primaryResumeId: 'cv', company: '合成公司', role: '产品经理', round: '业务面' }, anchors, modules: { round: { id: 'round', phase: 'ready', items: [{ text: '准备访谈方法', sourceIds: ['D1S1'] }] }, directions: { id: 'directions', phase: 'ready', items: [{ text: '解释验证证据', sourceIds: ['D1S1'] }] } }, search: { results: [] } } as unknown as PreparationRun
    const context = preparationRunContext(run)
    expect(context).toContain('准备访谈方法'); expect(context).toContain('解释验证证据')
    expect(context.match(/\[原文 简历 D1S1\]/gu)).toHaveLength(1)
    const facts = preparationResumeFacts(run, '如何负责用户访谈？')
    expect(facts).toHaveLength(1); expect(facts[0]).toContain('负责用户访谈与方案验证')
    expect(facts[0]).not.toContain('岗位需要')
  })
  it('shows remedies for the actual module failure rather than listing unrelated failures', () => {
    expect(preparationModuleRecovery('能力与核心素质必须引用本场JD。').join('')).toContain('每一条')
    expect(preparationModuleRecovery('资料缺口把分析写成了个人经历断言。').join('')).toContain('资料没写不等于没有经历')
    expect(preparationModuleRecovery('引用了未发送的原文编号').join('')).toContain('最多8个')
    expect(preparationModuleRecovery('预计问题存在重复题干').join('')).toContain('不同场景')
    expect(preparationModuleRecovery('预计问题应为6题').join('')).toContain('题量')
    expect(preparationModuleRecovery('直接引语不在所引片段中，请引用准确编号').join('')).toContain('原话')
    expect(preparationModuleRecovery('不要评价未知事实').join('')).toContain('尚未展示')
  })
  it('decodes arbitrary chunk boundaries, escaped braces and root objects', () => {
    const decoder = new PreparationModuleDecoder(), content = '{"module":"gaps","items":[{"text":"缺少{数字}，\\\"待补\\\"","sourceIds":[]}]}\n{"module":"company","items":[]}'
    const rows: unknown[] = []; for (const c of content) rows.push(...decoder.feed(c))
    expect(rows).toHaveLength(2); expect(decoder.incomplete).toBe(false)
    expect(new PreparationModuleDecoder().feed('{"modules":[{"module":"company","items":[]}]}')).toHaveLength(1)
    const incomplete = new PreparationModuleDecoder(); expect(incomplete.feed('{"module":"company"')).toEqual([]); expect(incomplete.incomplete).toBe(true)
  })
  it('accepts the two common one-question JSON shapes without changing other module decoding', () => {
    const row = { question: '如果需求和反馈不一致，你会怎样核验？', intent: '判断方法', followUps: [] }
    expect(new PreparationModuleDecoder(true).feed(JSON.stringify(row))).toEqual([{ module: 'questions', questions: [row] }])
    expect(new PreparationModuleDecoder(true).feed(JSON.stringify({ questions: [row] }))).toEqual([{ module: 'questions', items: [row] }])
    expect(new PreparationModuleDecoder().feed(JSON.stringify(row))).toEqual([])
  })
  it('limits practice context to the chosen question and marks omitted sources', () => {
    const q = { id: 'Q1', question: '如何整理访谈结果？', text: '岗位需要调研。', intent: '判断方法', dimension: '用户研究', sourceIds: ['D1S1', 'D2S1'], followUps: [] }
    const run = { draft: { company: '公司', role: '产品', round: '业务面' }, anchors: [{ ...anchors[0], id: 'D1S1', quote: '内容'.repeat(3000) }, anchors[1]], modules: { questions: { questions: [q, { ...q, id: 'Q2', question: '另一道无关题目' }] } } } as unknown as PreparationRun
    const context = preparationPracticeContext(run, q.question)
    expect(context).toContain(q.question); expect(context).not.toContain('另一道无关题目')
    expect(context).toContain('本题依据发送1/2条'); expect(context).toContain('其他预测与完整资料仍保存在本地')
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
  it('rejects unsupported direct quotations and missing-evidence judgments', () => {
    const sources = preparationAnchors([{ id: 'jd', name: 'JD', type: 'job-description', content: '目标公司招聘产品经理。', createdAt: 1 }, { id: 'web', name: '公开网页', type: 'other', content: '扁平管理\n高新技术企业', createdAt: 1 }])
    expect(() => validatePreparationModule({ module: 'company', items: [{ text: '公开网站称“高新技术企业”。', sourceIds: ['D2S1'] }] }, sources, 3)).toThrow('准确编号')
    expect(validatePreparationModule({ module: 'company', items: [{ text: '公开网站称“高新技术企业”，仅为来源主张。', sourceIds: ['D2S2'] }] }, sources, 3).phase).toBe('ready')
    expect(validatePreparationModule({ module: 'company', items: [{ text: '公开背景可用于准备“为什么关注这家公司”的回答。', sourceIds: ['D2S1'] }] }, sources, 3).phase).toBe('ready')
    expect(validatePreparationModule({ module: 'company', items: [{ text: '“公开网页”中的介绍仅为来源主张。', sourceIds: ['D2S1'] }] }, sources, 3).phase).toBe('ready')
    for (const text of ['根因未确定，说明异常核查闭环缺失。', '简历未展示过程，异常复盘方法不完整。']) expect(() => validatePreparationModule({ module: 'gaps', items: [{ text, sourceIds: [] }] }, sources, 3)).toThrow('未知事实')
    expect(validatePreparationModule({ module: 'gaps', items: [{ text: '材料中的方法记录不完整，需补充核实，不表示能力不足。', sourceIds: [] }] }, sources, 3).phase).toBe('ready')
  })
  it('restores historical records without retroactively applying new business rules', () => {
    const workspace = { schemaVersion: 1, options: DEFAULT_PREPARATION_OPTIONS, drafts: [], runs: [{ id: 'legacy-result', draft: {}, anchors, modules: { gaps: { id: 'gaps', phase: 'ready', items: [{ text: '异常复盘方法不完整。', sourceIds: [] }] } }, search: { results: [] } }] } as unknown as PreparationWorkspace
    expect(() => validatePreparationWorkspace(workspace)).not.toThrow()
    expect(() => validatePreparationModule({ module: 'gaps', items: workspace.runs[0].modules.gaps!.items }, anchors, 3)).toThrow('未知事实')
  })
})
