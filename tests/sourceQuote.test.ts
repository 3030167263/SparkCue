import { describe, expect, it } from 'vitest'
import { hasUnsourcedPersonalClaim, sourceQuoteUnits } from '../src/shared/sourceQuote'

const context = { question: '所以都是你负责的？', candidateContext: { name: '林舟', facts: ['团队完成了系统升级；林舟提供了12条用例。', '未提供上线收益。'], sourceDocumentIds: ['cv'] },
  evidence: [{ documentId: 'other-case', documentName: '他人案例', documentType: 'project' as const, quote: '我主导了系统升级。', score: 1 }] }
describe('source-quoted personal statements', () => {
  it('selects exact statements without inventing a role or a negative, and excludes other people’s cases', () => {
    const { units } = sourceQuoteUnits(context)
    expect(units.map((item) => item.text)).toEqual(['团队完成了系统升级', '我提供了12条用例', '我叫林舟'])
    expect(units.some((item) => item.text.includes('没有负责'))).toBe(false)
    for (const item of units.filter((item) => item.sourceId.startsWith('fact:'))) expect(context.candidateContext.facts[Number(item.sourceId.split(':')[1]) - 1].slice(item.start, item.end)).toBe(item.quote)
  })
  it('retains conditions and future scope instead of exposing a misleading half-sentence', () => {
    const facts = ['如果我负责上线，我会先核对范围。', '我没有参与此次谈判，也没有负责签约。']
    const units = sourceQuoteUnits({ ...context, candidateContext: { ...context.candidateContext, facts } }).units
    expect(units[0].text).toBe('如果我负责上线，我会先核对范围')
    expect(units.filter((item) => item.sourceId === 'fact:2').map((item) => item.text)).toEqual(['我没有参与此次谈判', '也没有负责签约'])
  })
  it('uses actual candidate turns but does not turn an interviewer’s presupposition into fact', () => {
    const units = sourceQuoteUnits({ ...context, actualDialogue: { sessionId: 'a', capturedAt: 2, turns: [
      { id: 'self', speaker: 'candidate', label: '我', text: '实际只有11次。', timestamp: 1 },
      { id: 'question', speaker: 'interviewer', label: '面试官', text: '整个项目都是你管理的。', timestamp: 2 }
    ] } }).units
    expect(units[0].text).toBe('实际只有11次')
    expect(units.some((item) => item.text.includes('整个项目'))).toBe(false)
    expect(sourceQuoteUnits({ ...context, question: '纠正一下，14是计划数，实际完成11次。请确认实际多少。' }).units.some(unit => unit.sourceId === 'current-explicit-correction')).toBe(false)
  })
  it('keeps written confirmations separate and reports omissions without truncating source statements', () => {
    const text = '本场用户于2026-10-24T01:00:00.000Z书面确认（并非语音转写）：当前月薪8000元。'
    const result = sourceQuoteUnits({ ...context, candidateContext: { ...context.candidateContext, facts: [text, '长'.repeat(601)] } })
    expect(result.units[0].text).toBe('当前月薪8000元')
    expect(text.slice(result.units[0].start, result.units[0].end)).toBe(result.units[0].quote)
    expect(result.omitted).toBe(1)
  })
  it('rejects personal assertions disguised as methods while permitting future methods', () => {
    for (const text of ['我会先列清单。', '如果权限不足，我会申请只读访问。', '我理解这种节奏需要及时沟通。', '我们会先核对反馈。', '这个我挺认同的，很多需求得先聊清楚。']) expect(hasUnsourcedPersonalClaim(text)).toBe(false)
    for (const text of ['我会先列清单，因为我以前主导过上线。', '这部分不是我负责的。', '我只负责了记录。', '我没有参与谈判。', '我在项目里也是先做需求访谈。', '我们项目里访谈过26人。', '我会先核对，以前在项目中推动了交付。', 'I previously managed the rollout.']) expect(hasUnsourcedPersonalClaim(text)).toBe(true)
  })
  it('does not offer unrelated career fragments as answers to a missing salary or address', () => {
    expect(sourceQuoteUnits({ ...context, question: '目前薪资是多少？' }).units).toEqual([])
    expect(sourceQuoteUnits({ ...context, question: '家庭住址具体在哪一片？' }).units).toEqual([])
    const known = sourceQuoteUnits({ ...context, question: '目前薪资是多少，期望多少？', candidateContext: { ...context.candidateContext, facts: ['目前月薪8000元，期望月薪10000元。'] } })
    expect(known.units.map((item) => item.text)).toEqual(['目前月薪8000元', '期望月薪10000元'])
  })
  it('does not reintroduce a credential from local source text after the request redacted it', () => {
    const secret = 'sk-synthetic-source-key-1234567890'
    const result = sourceQuoteUnits({ ...context, candidateContext: { ...context.candidateContext, facts: [`API Key: ${secret}`, '我整理过反馈。'] } })
    expect(JSON.stringify(result.units)).not.toContain(secret)
    expect(result.omitted).toBeGreaterThan(0)
  })
  it('removes generated document labels without losing the original source offset', () => {
    const source = 'CV-EXAMPLE · 项目经历：项目经历 负责需求验证，并整理反馈。'
    const result = sourceQuoteUnits({ ...context, candidateContext: { ...context.candidateContext, facts: [source] } })
    expect(result.units[0].text).toBe('负责需求验证')
    expect(source.slice(result.units[0].start, result.units[0].end)).toBe('负责需求验证')
    expect(result.units.some((item) => item.text.includes('CV-EXAMPLE'))).toBe(false)
  })
  it('does not turn a contrastive absence note into a readable personal fact', () => {
    const result = sourceQuoteUnits({ ...context, candidateContext: { ...context.candidateContext, facts: ['整理了反馈，但简历没有记录上线后的量化收益。'] } })
    expect(result.units.map((item) => item.text)).toEqual(['整理了反馈', '我叫林舟'])
  })
})
