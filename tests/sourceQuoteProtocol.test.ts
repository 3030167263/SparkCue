import { describe, expect, it } from 'vitest'
import { sourceQuotePlanText, sourceQuotePolicy } from '../src/shared/sourceQuoteProtocol'
describe('source protection and task-specific plan structure', () => {
  it('does not let any expression level turn a past role question into future methods', () => {
    for (let level = 1; level <= 10; level++) {
      expect(sourceQuotePolicy({ question: '你当时怎样跟供应商谈条件的？', groundingLevel: level as 1 }, 'facts-first-inference')).toEqual({ slots: [], allowGeneral: false })
    }
  })
  it('uses distinct plan slots without weakening the fact-only switch or a first-step limit', () => {
    const texts = Array.from({ length: 10 }, (_, index) => sourceQuotePlanText({ question: '如果客户说知识库不好用，你会怎样解决？', groundingLevel: (index + 1) as 1 }, 'facts-first-inference'))
    expect(new Set(texts).size).toBe(10)
    expect(sourceQuotePolicy({ question: '你会怎么处理？只给第一步。', groundingLevel: 10 }, 'facts-first-inference').slots).toEqual(['action'])
    expect(sourceQuotePolicy({ question: '你会怎么处理？', groundingLevel: 10 }, 'facts-only').slots).toEqual([])
  })
  it('allows a general chat opinion but keeps an unknown personal fact sourced', () => {
    expect(sourceQuotePolicy({ question: '我们这里节奏很快，你怎么看？', interactionMode: 'chat', groundingLevel: 5 }, 'facts-first-inference').allowGeneral).toBe(true)
    expect(sourceQuotePolicy({ question: '目前月薪是多少？', interactionMode: 'chat', groundingLevel: 5 }, 'facts-first-inference').allowGeneral).toBe(false)
  })
})
