import { describe, expect, it } from 'vitest'
import { assessAnswerDimension, createAnswerDimensionRubric, validateAnswerDimensionRubric, type RecordedAnswerEvidence } from '../src/shared/answerEvaluation'
import type { AnswerCriterionCandidate, AnswerDimensionRubric } from '../src/shared/types'

const NOW = 1_800_000_000_000
const rubric = () => createAnswerDimensionRubric({ dimensionId: 'role-clarity', label: '角色清晰度' })
const main: RecordedAnswerEvidence = {
  id: 'main', questionId: 'question', kind: 'main', inputMode: 'manual', voiceRecorded: false,
  actualAnswer: '我负责需求分析，具体整理了用户反馈。'
}
const followUp: RecordedAnswerEvidence = {
  id: 'follow-up', questionId: 'question', kind: 'follow-up', inputMode: 'manual', voiceRecorded: false,
  actualAnswer: '研发同事负责上线，我没有开发权限；整体增长是团队成果，不能全部归功于我。'
}
function candidates(status: AnswerCriterionCandidate['status'] = 'fulfilled'): AnswerCriterionCandidate[] {
  return rubric().criteria.map((criterion, index) => ({
    criterionId: criterion.id, status,
    evidence: status === 'not-observed' ? [] : [{ answerTurnId: index < 2 ? main.id : followUp.id, quote: index < 2 ? '我负责需求分析' : '整体增长是团队成果，不能全部归功于我' }],
    reason: '本题实际回答描述了该观察项。', improvement: status === 'fulfilled' ? '' : `补充：${criterion.description}`
  }))
}
function assess(items = candidates(), turns = [main, followUp], source: 'model' | 'local-unassessed' = 'model') {
  return assessAnswerDimension({ questionId: 'question', rubric: rubric(), turns, candidates: items, source, now: NOW })
}

describe('answer grading foundation (semantic observations, not keyword scores)', () => {
  it('stores an independent complete rubric, not a company hiring standard', () => {
    const value = rubric()
    expect(validateAnswerDimensionRubric(value)).toEqual([])
    expect(value.source).toBe('practice-reference')
    expect(value.criteria.filter((item) => item.tier === 'core')).toHaveLength(3)
    expect(value.levels.map((item) => item.level)).toEqual(['insufficient', 'emerging', 'basic', 'proficient', 'strong'])
    expect(value.criteria.find((item) => item.tier === 'advanced')?.description).toContain('归因边界')
  })
  it('gives every supported general dimension distinct concrete criteria', () => {
    const ids = ['relevance', 'role-clarity', 'action-specificity', 'result-evidence', 'decision-reasoning', 'collaboration', 'reflection', 'fact-consistency', 'expression-quality']
    const values = ids.map((id) => createAnswerDimensionRubric({ dimensionId: id, label: id }))
    expect(values.every((value) => validateAnswerDimensionRubric(value).length === 0)).toBe(true)
    expect(new Set(values.map((value) => value.criteria.map((item) => item.description).join('|'))).size).toBe(ids.length)
  })
  it('keeps compound result/reflection standards rather than matching only results', () => {
    const value = createAnswerDimensionRubric({ dimensionId: '结果与反思', label: '结果与反思' })
    expect(value.criteria.map((item) => item.description).join('|')).toMatch(/原因.*改进/u)
    expect(value.definition).toContain('不以出现一个数字')
  })
  it('uses locked professional criteria and adds an explicit advanced boundary', () => {
    const value = createAnswerDimensionRubric({ dimensionId: 'professional-x', label: '岗位专业：需求分析', definition: '识别问题并验证需求', observationCriteria: ['验证需求', '识别约束', '验证需求'] })
    expect(value.definition).toBe('识别问题并验证需求')
    expect(value.criteria.filter((item) => item.tier === 'core').map((item) => item.description)).toEqual(['验证需求', '识别约束'])
    expect(value.criteria.at(-1)?.description).toContain('限制与验证方式')
  })
  it('does not create a single-item professional rubric with no level distinction', () => {
    expect(createAnswerDimensionRubric({ dimensionId: 'x', label: '自定义', observationCriteria: ['说明经验'] }).criteria.filter((item) => item.tier === 'core')).toHaveLength(2)
  })
  it('does not share mutable standards between questions', () => {
    const before = rubric(); before.criteria[0].description = '局部修改'
    expect(rubric().criteria[0].description).not.toBe('局部修改')
  })
  it('merges main and follow-up evidence without losing the exact turn source', () => {
    const value = assess()
    expect(value.level).toBe('strong')
    expect(value.answerTurnIds).toEqual(['main', 'follow-up'])
    expect(value.criteria[2].evidence[0].answerTurnId).toBe('follow-up')
    expect(value.createdAt).toBe(NOW)
  })
  it.each([
    ['partial', 'emerging'], ['fulfilled', 'strong'], ['not-observed', 'insufficient']
  ] as const)('derives %s observations into %s, never accepting a model-assigned score', (status, level) => {
    expect(assess(candidates(status)).level).toBe(level)
  })
  it('distinguishes one fulfilled core from all cores and an advanced explanation', () => {
    const items = candidates('not-observed')
    items[0] = candidates()[0]
    expect(assess(items).level).toBe('basic')
    items[1] = candidates()[1]; items[2] = candidates()[2]
    expect(assess(items).level).toBe('proficient')
    items[3] = candidates()[3]
    expect(assess(items).level).toBe('strong')
  })
  it('does not give a grade from keyword matches or long answers in local/Mock mode', () => {
    const value = assess(candidates(), [{ ...main, actualAnswer: '我负责，结果提升90%。'.repeat(100) }], 'local-unassessed')
    expect(value.level).toBe('insufficient')
    expect(value.reason).toContain('不等于质量等级')
    expect(value.criteria.every((item) => item.evidence.length === 0)).toBe(true)
  })
  it('does not award a grade without an actual submitted answer', () => {
    expect(assess(candidates(), []).level).toBe('insufficient')
    expect(assess(candidates(), [{ ...main, actualAnswer: '' }]).level).toBe('insufficient')
  })
  it('excludes unconfirmed voice text from evidence', () => {
    const value = assess(candidates(), [main, { ...followUp, inputMode: 'voice', voiceRecorded: false }])
    expect(value.level).toBe('basic')
    expect(value.answerTurnIds).toEqual(['main'])
    expect(value.criteria[2].quoteValid).toBe(false)
  })
  it('includes committed voice text just like manual input', () => {
    expect(assess(candidates(), [main, { ...followUp, inputMode: 'voice', voiceRecorded: true }]).level).toBe('strong')
  })
  it('rejects quotes taken only from cards or AI reference answers', () => {
    const items = candidates().map((item) => ({ ...item, evidence: [{ answerTurnId: main.id, quote: '我让收入翻倍' }] }))
    const value = assess(items)
    expect(value.level).toBe('insufficient')
    expect(value.criteria.every((item) => !item.quoteValid && item.evidence.length === 0)).toBe(true)
  })
  it('does not accept a quote assigned to the wrong turn even if present elsewhere', () => {
    const items = candidates(); items[0].evidence = [{ answerTurnId: followUp.id, quote: '我负责需求分析' }]
    expect(assess(items).criteria[0].quoteValid).toBe(false)
  })
  it('does not accept cross-turn stitched quotations', () => {
    const items = candidates(); items[0].evidence = [{ answerTurnId: main.id, quote: `${main.actualAnswer}\n${followUp.actualAnswer}` }]
    expect(assess(items).criteria[0].quoteValid).toBe(false)
  })
  it('does not grade an unresolved factual difference just by picking best coverage', () => {
    const items = candidates(); items[2].status = 'requires-review'; items[2].reason = '贡献归因尚需核实'; items[2].improvement = '请澄清本人贡献边界'
    const value = assess(items)
    expect(value.level).toBe('insufficient')
    expect(value.reason).toContain('先澄清事实')
    expect(value.improvements).toContain('请澄清本人贡献边界')
  })
  it('missing observations prevent an incomplete payload receiving a top grade', () => {
    expect(assess(candidates().slice(0, 1)).level).toBe('basic')
    expect(assess([]).level).toBe('insufficient')
  })
  it('does not persist unknown model fields or accept a claimed top grade', () => {
    const items = candidates('partial').map((item) => ({ ...item, level: 'strong', apiKey: 'not-a-real-secret', evidence: item.evidence.map((evidence) => ({ ...evidence, password: 'not-a-real-password' })) }))
    const value = assess(items)
    expect(value.level).toBe('emerging')
    expect(JSON.stringify(value)).not.toMatch(/apiKey|password|not-a-real/u)
  })
  it('keeps an actionable suggestion when the model leaves an incomplete item blank', () => {
    const items = candidates('partial').map((item) => ({ ...item, improvement: '' }))
    expect(assess(items).improvements).toHaveLength(rubric().criteria.length)
  })
  it('rejects unknown and duplicate observation IDs', () => {
    expect(() => assess([{ ...candidates()[0], criterionId: 'foreign' }])).toThrow(/未知/u)
    expect(() => assess([candidates()[0], candidates()[0]])).toThrow(/重复/u)
  })
  it('rejects cross-question or duplicate answer IDs', () => {
    expect(() => assess(candidates(), [{ ...main, questionId: 'foreign' }])).toThrow(/不属于/u)
    expect(() => assess(candidates(), [main, main])).toThrow(/重复/u)
  })
  it('rejects invalid semantic statuses, empty reasons and unbounded quotes', () => {
    expect(() => assess([{ ...candidates()[0], status: '优秀' as never }])).toThrow(/格式/u)
    expect(() => assess([{ ...candidates()[0], reason: '' }])).toThrow(/格式/u)
    expect(() => assess([{ ...candidates()[0], evidence: Array(5).fill(candidates()[0].evidence[0]) }])).toThrow(/格式/u)
  })
  it('rejects malformed, duplicate, missing-tier and incomplete-level rubrics', () => {
    const value = rubric()
    expect(validateAnswerDimensionRubric({ ...value, label: 1 } as unknown as AnswerDimensionRubric)).not.toEqual([])
    expect(validateAnswerDimensionRubric({ ...value, criteria: [value.criteria[0], value.criteria[0]] })).not.toEqual([])
    expect(validateAnswerDimensionRubric({ ...value, criteria: value.criteria.filter((item) => item.tier === 'core') })).not.toEqual([])
    expect(validateAnswerDimensionRubric({ ...value, levels: value.levels.slice(1) })).not.toEqual([])
    expect(validateAnswerDimensionRubric({ ...value, criteria: [null] } as unknown as AnswerDimensionRubric)).not.toEqual([])
    expect(validateAnswerDimensionRubric({ ...value, levels: [null, ...value.levels.slice(1)] } as unknown as AnswerDimensionRubric)).not.toEqual([])
  })
  it('keeps assessments and evidence independent from mutable request objects', () => {
    const items = candidates(); const standard = rubric()
    const value = assessAnswerDimension({ questionId: 'question', rubric: standard, turns: [main, followUp], candidates: items, source: 'model', now: NOW })
    items[0].evidence[0].quote = '修改'; standard.criteria[0].description = '修改'
    expect(value.criteria[0].evidence[0].quote).not.toBe('修改')
    expect(value.rubric.criteria[0].description).not.toBe('修改')
  })
})
