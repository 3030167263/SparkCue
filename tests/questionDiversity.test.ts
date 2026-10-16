import { describe, expect, it } from 'vitest'
import { findQuestionDuplicates, normalizeQuestion, questionTaskFingerprint } from '../src/shared/questionDiversity'
describe('question diversity beyond renamed assessment points', () => {
  it('normalizes punctuation, spaces, casing and equivalent question phrasing', () => {
    expect(normalizeQuestion(' 请你如何 分析需求？')).toBe(normalizeQuestion('请你怎样分析需求!'))
    expect(findQuestionDuplicates(['请你如何分析并验证用户需求？'], ['请你怎样分析并验证用户需求！'])).toHaveLength(1)
  })
  it('rejects the same template with only the assessment direction replaced', () => {
    const questions = ['请结合一段真实经历说明你在“需求分析”上的本人角色、行动与结果。', '请结合一段真实经历说明你在“跨团队协作”上的本人角色、行动与结果。']
    expect(questionTaskFingerprint(questions[0], ['需求分析', '跨团队协作'])).toBe(questionTaskFingerprint(questions[1], ['需求分析', '跨团队协作']))
    expect(findQuestionDuplicates(questions, [], ['需求分析', '跨团队协作'])[0]).toMatchObject({ index: 1, comparedIndex: 0 })
  })
  it('detects cross-batch templates but allows genuinely changed scenarios and tasks', () => {
    const old = '如果产品流失上升，你会怎样分析原因并安排下一步？'
    expect(findQuestionDuplicates(['如果产品流失上升，你会如何诊断原因并安排后续？'], [old])).toHaveLength(1)
    expect(findQuestionDuplicates(['预算只够支持一个用户群，请选择先服务谁，说明你放弃的收益及风险。', '请设计一项访谈，区分用户提出的需求与真实使用障碍，并说明样本招募方式。'], [old])).toHaveLength(0)
  })
  it('does not merge unrelated questions merely because both mention analysis', () => {
    expect(findQuestionDuplicates(['面对支付错误的客诉，请分析日志和交易链路并设计补偿机制。', '如何分析校园用户的社交动机，并选择适合访谈的受访者？'], [])).toHaveLength(0)
  })
})
