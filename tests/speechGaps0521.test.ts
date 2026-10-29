import { describe, expect, it } from 'vitest'
import { effectiveAnswerPolicy } from '../src/shared/answerPolicy'
import { SpeechStreamDecoder, NEEDS_INPUT_TOKEN } from '../src/shared/speechAnswer'
import { speechGaps } from '../src/shared/speechGaps'
import type { GenerateAnswerRequest } from '../src/shared/types'

describe('auxiliary gaps follow the actual task and permissions', () => {
  it('separates a historical later step from a hypothetical later step', () => {
    expect(effectiveAnswerPolicy({ question: '评审后来怎样重新安排，具体协调过程是什么？' }).kind).toBe('experience')
    expect(effectiveAnswerPolicy({ question: '如果后来发现标准不一致，你会怎样处理？' }).kind).toBe('scenario')
  })
  it.each(['你如何理解故障定位？', '如果出现返工你会如何处理？', '请做个自我介绍。', '我们团队比较重视沟通。'])('does not require past experience for %s', question => {
    const task = effectiveAnswerPolicy({ question, interactionMode: 'chat' })
    expect(speechGaps('本人是否做过该项工作、具体步骤和结果。', task, 1)).toEqual({ needsInput: [], optionalPreparation: ['本人是否做过该项工作、具体步骤和结果。'] })
  })
  it('preserves an unknown personal fact and an explicitly asked historical process', () => {
    expect(speechGaps('当前月薪金额。', effectiveAnswerPolicy({ question: '你目前月薪是多少？' }), 0).needsInput).toEqual(['当前月薪金额。'])
    expect(speechGaps('访谈的提纲和具体提问过程。', effectiveAnswerPolicy({ question: '你当时是怎样做用户访谈的？' }), 1).gapType).toBe('personal-fact')
    expect(speechGaps('如果当前薪资分税前税后，请补充对应金额。', effectiveAnswerPolicy({ question: '你目前月薪是多少？' }), 0).gapType).toBe('personal-fact')
  })
  it('does not ask for more responsibilities after a supported answer to the requested scope', () => {
    const task = effectiveAnswerPolicy({ question: '当时评审为什么延期，你做了什么？' })
    expect(speechGaps('后来是否重新安排，以及是否还有其他协调工作。', task, 2).needsInput).toEqual([])
    expect(speechGaps('后来是否重新安排，以及具体协调过程。', effectiveAnswerPolicy({ question: '评审后来怎样重新安排，具体协调过程是什么？' }), 1).needsInput).not.toEqual([])
  })
  it('uses a knowledge-permission hint rather than demanding personal experience', () => {
    const task = effectiveAnswerPolicy({ question: '解释一下路由算法。' }, 'facts-only')
    const result = speechGaps('本人有没有实现算法的经历。', task, 0)
    expect(result.gapType).toBe('permission')
    expect(result.needsInput.join('')).toContain('开启通用知识与方法')
    expect(result.needsInput.join('')).not.toContain('本人有没有')
  })
  it('can explain a closed knowledge permission without a model-provided gap', () => {
    const decoder = new SpeechStreamDecoder({ question: '解释一下路由算法。', evidence: [] }, 'facts-only', 4)
    expect(decoder.currentNeedsInput()).toContain('开启通用知识与方法')
    expect(decoder.finish().support.gapType).toBe('permission')
  })
  it('applies the same gap classification before completion and in the saved support', () => {
    const input = { question: '你如何理解故障定位？', groundingLevel: 6, evidence: [] } as unknown as GenerateAnswerRequest
    const decoder = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
    decoder.push('节点边界不清会增加排查难度。' + NEEDS_INPUT_TOKEN + '本人是否做过故障排查。')
    expect(decoder.currentNeedsInput()).toBe('')
    const support = decoder.finish().support
    expect(support.needsInput).toEqual([])
    expect(support.optionalPreparation).toEqual(['本人是否做过故障排查。'])
  })
})
