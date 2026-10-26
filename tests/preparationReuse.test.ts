import { expect, it } from 'vitest'
import { preparationAnchors } from '../src/shared/preparationSources'
import { reusePreparationModules } from '../src/shared/preparationReuse'
import { DEFAULT_PREPARATION_OPTIONS, type PreparationRun } from '../src/shared/preparationWorkbench'
const endpoint = 'https://example.invalid/chat/completions'
function run(): PreparationRun {
  const anchors = preparationAnchors([{ id: 'cv', name: '简历', type: 'resume', content: '本人整理访谈记录。', createdAt: 1 }, { id: 'jd', name: 'JD', type: 'job-description', content: '本公司招聘产品经理。', createdAt: 1 }])
  return { id: 'previous', signature: 'same-input', draft: { id: 'draft', company: '本公司', role: '产品经理', round: '业务面', primaryResumeId: 'cv', jobDescriptionId: 'jd', materialIds: [] }, model: { providerId: 'custom', modelId: 'same-model' }, options: { ...DEFAULT_PREPARATION_OPTIONS, questionCount: 3 }, phase: 'partial', anchors, coverage: anchors.map((row) => ({ documentId: row.documentId, name: row.documentName, sentCharacters: row.end, totalCharacters: row.end })), search: { phase: 'empty', query: 'query', message: '', results: [] }, modules: { company: { id: 'company', phase: 'ready', items: [{ text: '本场招聘产品经理。', sourceIds: ['D2S1'] }], updatedAt: 1 }, capabilities: { id: 'capabilities', phase: 'ready', items: [{ text: '建议核对需求判断能力。', sourceIds: ['D2S1'] }], updatedAt: 1 } }, requests: [{ endpoint, body: {}, providerId: 'custom', providerKind: 'openai-compatible', model: 'same-model' }], calls: 2, errors: [], message: '', createdAt: 1, updatedAt: 1, timing: {} }
}
const next = (previous: PreparationRun): PreparationRun => ({ ...structuredClone(previous), id: 'next', modules: {}, phase: 'preparing', calls: 0 })
it('reuses valid modules for a partial retry, remaps sources, and retains the historical original', () => {
  const previous = run(), current = next(previous), snapshot = JSON.stringify(previous)
  current.anchors[1].id = 'D8S1'
  expect(reusePreparationModules(previous, current, endpoint)).toEqual(['company', 'capabilities'])
  expect(current.modules.company!.items[0].sourceIds).toEqual(['D8S1'])
  expect(current.reusedFromRunId).toBe('previous'); expect(JSON.stringify(previous)).toBe(snapshot)
})
it('recomputes stricter-rule failures rather than preserving old invalid analysis', () => {
  const previous = run(), current = next(previous)
  previous.modules.gaps = { id: 'gaps', phase: 'ready', items: [{ text: '异常复盘方法不完整。', sourceIds: [] }], updatedAt: 1 }
  expect(reusePreparationModules(previous, current, endpoint)).not.toContain('gaps')
})
it('reuses only company analysis when candidate facts or round change', () => {
  const previous = run(); previous.phase = 'complete'
  for (const change of ['resume', 'round']) {
    const current = next(previous); current.signature = 'changed'
    if (change === 'resume') current.anchors[0].quote = '本人核对验收报告。'
    else current.draft.round = 'HR面'
    expect(reusePreparationModules(previous, current, endpoint)).toEqual(['company'])
  }
})
it('reuses non-question modules for a question-count-only change', () => {
  const previous = run(), current = next(previous); previous.phase = 'complete'; current.signature = 'changed'; current.options.questionCount = 6
  expect(reusePreparationModules(previous, current, endpoint)).toEqual(['company', 'capabilities'])
})
it('does not reuse changed sources, model, instructions, endpoint, or a forced complete refresh', () => {
  const previous = run(); previous.phase = 'complete'
  const edits = [(row: PreparationRun) => { row.anchors[1].quote = '全新岗位要求。' }, (row: PreparationRun) => { row.model.modelId = 'other' }, (row: PreparationRun) => { row.options.instructions = '新规则' }, (row: PreparationRun) => { row.search.results = [{ id: 'web-new', title: '新增公司信息', url: 'https://example.invalid', content: '新内容', nature: 'third-party', retrievedAt: 1, contentAvailable: true }] }]
  for (const edit of edits) { const current = next(previous); current.signature = 'changed'; edit(current); expect(reusePreparationModules(previous, current, endpoint)).toEqual([]) }
  expect(reusePreparationModules(previous, next(previous), 'https://other.invalid/chat')).toEqual([])
  expect(reusePreparationModules(previous, next(previous), endpoint)).toEqual([])
})
