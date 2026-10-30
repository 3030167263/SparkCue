import { describe, expect, it } from 'vitest'
import { spokenFactUnits, spokenFactRegistry } from '../src/shared/spokenFacts'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import type { GenerateAnswerRequest } from '../src/shared/types'
import { analyzeInterviewBinding } from '../src/shared/interviewBinding'
import { spokenEventScopes } from '../src/shared/spokenEvents'

const request: GenerateAnswerRequest = { requestId: 'event-scope', providerId: 'mock', question: '星舟项目当时你本人做了什么？', role: '产品经理', stage: 'final', language: 'zh', groundingLevel: 5, answerLength: 'standard', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [],
  candidateContext: { sourceDocumentIds: ['cv'], facts: [] } }
const build = (text: string, question = request.question) => ({ ...request, question, candidateContext: { ...request.candidateContext!, facts: [text] } })
const content = '项目：星舟\n我维护8条用例。\n\n我核对6份反馈。\n项目：星海\n我协调3次联调。'
const jobContent = '岗位职责\n负责用户需求分析、功能验收与反馈整理，并与研发团队协作推进产品交付。'

describe('explicit source event boundaries', () => {
  const flat = '项目经历  演示：https://example.invalid/demo  星舟智能计划 · 测试成员 2026.06 – 至今 • 我维护8条用例。 • 我核对6份反馈。  星海检索项目 · 产品成员 2025.06 – 2025.09 • 我协调3次联调。  教育背景  乙大学 · 数学 2023.09 – 2027.06'
  it('recognizes dated PDF headers without requiring physical newlines', () => {
    const scopes = spokenEventScopes('fact:1', flat)
    expect(scopes.map(scope => scope.title)).toEqual(['星舟智能计划', '星海检索项目'])
    for (const scope of scopes) expect(flat.slice(scope.anchorStart, scope.anchorEnd)).toBe(scope.anchorQuote)
    expect(spokenFactUnits(build(flat, '星舟智能计划中你本人做了什么？')).units.map(unit => unit.baseText)).toEqual(['我在星舟智能计划担任测试成员', '我维护8条用例', '我核对6份反馈'])
    expect(spokenFactUnits(build(flat, '星海检索项目中你本人做了什么？')).units.map(unit => unit.baseText)).toEqual(['我在星海检索项目担任产品成员', '我协调3次联调'])
  })
  it('does not mistake a dated sentence for an event title or absorb education', () => {
    expect(spokenEventScopes('fact:1', '我在2026.06 – 至今负责测试。')).toEqual([])
    const scopes = spokenEventScopes('fact:1', flat)
    expect(flat.slice(scopes[1].start, scopes[1].end)).not.toContain('教育背景')
  })
  it('keeps subsequent sentences under an explicit project title until the next title', () => {
    const units = spokenFactUnits(build(content)).units
    expect(units.map(unit => unit.baseText ?? unit.text)).toEqual(['我维护8条用例', '我核对6份反馈'])
    for (const unit of units) expect(content.slice(unit.start, unit.end)).toBe(unit.quote)
  })
  it('does not transfer a different inline event through the same semicolon block', () => {
    const text = '在星舟项目中，我维护8条用例；在星海项目中，我协调3次联调。'
    expect(spokenFactUnits(build(text)).units.map(unit => unit.baseText ?? unit.text)).toEqual(['我维护8条用例'])
  })
  it('uses only a source-declared alias to select a project', () => {
    const text = '项目：星舟（简称 SC）\n我维护8条用例。\n我核对6份反馈。\n项目：星海\n我协调3次联调。'
    expect(spokenFactUnits(build(text, 'SC项目当时你本人做了什么？')).units.map(unit => unit.baseText ?? unit.text)).toEqual(['我维护8条用例', '我核对6份反馈'])
  })
  it('keeps digits and parenthesized qualifiers inside a project name or alias', () => {
    const text = '项目：星舟（阶段一）\n我维护8条用例。\n项目：星舟（阶段二）\n我协调3次联调。'
    expect(spokenFactUnits(build(text, '星舟（阶段二）项目当时你本人做了什么？')).units.map(unit => unit.baseText ?? unit.text)).toEqual(['我协调3次联调'])
    const alias = '项目：星舟（简称 SC 1）\n我维护8条用例。'
    expect(spokenFactUnits(build(alias, 'SC项目当时你本人做了什么？')).units).toEqual([])
    expect(spokenFactUnits(build(alias, 'SC 1项目当时你本人做了什么？')).units.map(unit => unit.baseText ?? unit.text)).toEqual(['我维护8条用例'])
  })
  it('separates explicit inline events after a comma without inventing a common event', () => {
    const text = '在星舟项目中，我维护8条用例，而在星海项目中，我协调3次联调。'
    expect(spokenFactUnits(build(text)).units.map(unit => unit.baseText ?? unit.text)).toEqual(['我维护8条用例'])
  })
  it('does not invent an alias from a name-like token in a description', () => {
    const text = '项目：星舟\n项目使用SC模块；我维护8条用例。\n项目：星海\n我协调3次联调。'
    expect(spokenFactUnits(build(text, 'SC项目当时你本人做了什么？')).units).toEqual([])
  })
  it('does not discard a second occurrence belonging to a different project', () => {
    const text = '项目：星舟\n我维护8条用例。\n项目：星海\n我维护8条用例。'
    const units = spokenFactUnits(build(text, '星海项目当时你本人做了什么？')).units
    expect(units.map(unit => unit.baseText ?? unit.text)).toEqual(['我维护8条用例'])
    expect(units[0].start).toBe(text.lastIndexOf('我维护8条用例'))
  })
  it('retains both explicitly requested projects without reading titles as personal actions', () => {
    const units = spokenFactUnits(build(content, '星舟项目和星海项目，你当时分别做了什么？')).units
    expect(units.map(unit => unit.baseText ?? unit.text)).toEqual(['我维护8条用例', '我核对6份反馈', '我协调3次联调'])
    expect(spokenFactRegistry(build(content, '请做个自我介绍。'))).not.toContain('] 项目：')
  })
  it('preserves scalar facts independently from event titles', () => {
    const input = build('我目前月薪8000元。\n' + content, '你目前月薪是多少？')
    expect(spokenFactUnits(input).units.map(unit => unit.baseText ?? unit.text)).toEqual(['我目前月薪8000元'])
  })
  it('does not display a title or isolated event preposition as a complete spoken fact', () => {
    const input = build('项目：星舟\n在星舟项目中，我维护8条用例。', '请做个自我介绍。')
    const units = spokenFactUnits(input).units
    expect(units.map(unit => unit.baseText ?? unit.text)).toEqual(['我维护8条用例'])
    const stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
    expect(stream.push(`<<<F:${units[0].id}>>>`) + stream.finish().text).toBe('在星舟项目中，我维护8条用例。\n')
  })
  it('preserves event headings in the actual pre-interview scan instead of flattening them', () => {
    const resume = { id: 'cv', name: '合成简历', type: 'resume' as const, createdAt: 1, content: '姓名：许棠\n项目经历\n' + content }
    const jd = { id: 'jd', name: '合成岗位', type: 'job-description' as const, createdAt: 1, content: jobContent, metadata: { jobDescription: { companyName: '合成公司', jobTitle: '产品经理', jobRequirements: '' } } }
    const result = analyzeInterviewBinding([resume, jd], { primaryResumeId: 'cv', jobDescriptionId: 'jd', supplementaryResumeIds: [], status: 'not-started' })
    expect(result.validation.ok, result.validation.issues.join('；')).toBe(true)
    const analysis = result.binding.analysis!
    expect(analysis.candidateFacts.some(fact => fact.includes('项目：星舟\n我维护'))).toBe(true)
    const input = { ...request, candidateContext: { sourceDocumentIds: ['cv'], facts: analysis.candidateFacts } }
    expect(spokenFactUnits(input).units.map(unit => unit.baseText ?? unit.text)).toEqual(['我维护8条用例', '我核对6份反馈'])
  })
  it('does not cut off a final fact at the old 420-character scan boundary', () => {
    const facts = '项目：星舟\n' + Array.from({ length: 28 }, (_, i) => `我复核第${i + 1}项需求对应的验收记录。`).join('\n') + '\n我维护8条用例。'
    const resume = { id: 'cv', name: '合成简历', type: 'resume' as const, createdAt: 1, content: '项目经历\n' + facts }
    const jd = { id: 'jd', name: '合成岗位', type: 'job-description' as const, createdAt: 1, content: jobContent, metadata: { jobDescription: { companyName: '合成公司', jobRequirements: '' } } }
    const analysis = analyzeInterviewBinding([resume, jd], { primaryResumeId: 'cv', jobDescriptionId: 'jd', supplementaryResumeIds: [], status: 'not-started' }).binding.analysis!
    expect(analysis.candidateFacts.join('\n')).toContain('我维护8条用例。')
    expect(spokenFactUnits({ ...request, candidateContext: { sourceDocumentIds: ['cv'], facts: analysis.candidateFacts } }).units.map(unit => unit.baseText ?? unit.text)).toContain('我维护8条用例')
  })
  it('ends a project at the next explicit resume section instead of moving education into it', () => {
    const text = '项目：星舟\n我维护8条用例。\n教育背景\n我在乙大学学习数学。'
    expect(spokenFactUnits(build(text)).units.map(unit => unit.baseText ?? unit.text)).toEqual(['我维护8条用例'])
  })
  it('supports a source-declared single-letter project without matching a longer token', () => {
    const text = '项目：A\n我维护8条用例。\n项目：B\n我协调3次联调。'
    expect(spokenFactUnits(build(text, 'B项目当时你本人做了什么？')).units.map(unit => unit.baseText ?? unit.text)).toEqual(['我协调3次联调'])
    expect(spokenFactUnits(build(text, 'BB项目当时你本人做了什么？')).units).toEqual([])
  })
  it('makes project context readable while retaining both original source locations', () => {
    const input = build(content), unit = spokenFactUnits(input).units[0]
    expect(unit.text).toBe('在星舟项目中，我维护8条用例')
    expect(content.slice(unit.start, unit.end)).toBe(unit.quote)
    expect(content.slice(unit.eventScope!.anchorStart, unit.eventScope!.anchorEnd)).toBe(unit.eventScope!.anchorQuote)
    const stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
    expect(stream.push('我维护了8条用例。') + stream.finish().text).toBe('在星舟项目中，我维护8条用例。\n')
  })
  it('does not approve a different project, responsibility, number or negation as surface grammar', () => {
    for (const raw of ['在星海项目中，我维护8条用例。', '在星舟项目中，我主导用例开发。', '在星舟项目中，我维护80条用例。', '在星舟项目中，我没有维护8条用例。']) {
      const stream = new SpeechStreamDecoder(build(content), 'facts-first-inference', 4)
      expect(stream.push(raw) + stream.finish().text).toBe('')
    }
  })
  it('chooses the eligible occurrence of the same action for the selected answer part', () => {
    const text = '项目：星舟\n我维护8条用例。\n项目：星海\n我维护8条用例。'
    const input = build(text, '星舟项目当时你做了什么？星海项目当时你做了什么？')
    const stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
    const answer = stream.push('<<<T:q2>>>我维护8条用例。') + stream.finish().text
    expect(answer).toBe('在星海项目中，我维护8条用例。\n')
    expect(stream.finish().support.sourceCheck?.used[0].start).toBe(text.lastIndexOf('我维护8条用例'))
  })
  it('keeps independently supported action clauses inside their stated event', () => {
    const stream = new SpeechStreamDecoder(build(content), 'facts-first-inference', 4)
    expect(stream.push('在星舟项目中，我维护了8条用例，也核对6份反馈。') + stream.finish().text).toBe('在星舟项目中，我维护8条用例。\n在星舟项目中，我核对6份反馈。\n')
  })
  it('scopes a named project even when the prompt has no past-tense cue', () => {
    expect(spokenFactUnits(build(content, '讲讲星舟项目。')).units.map(unit => unit.baseText)).toEqual(['我维护8条用例', '我核对6份反馈'])
    const text = '项目：星舟\n我维护8条用例。\n项目：星海\n我维护12条用例。'
    expect(spokenFactUnits(build(text, '星海项目一共维护了多少条用例？')).units.map(unit => unit.baseText)).toEqual(['我维护12条用例'])
  })
  it('does not inherit a preceding event across a sensitive or overlong project title', () => {
    for (const title of ['sk-synthetic-event-title-1234567890', '长'.repeat(81)]) {
      const input = build(`项目：星舟\n我维护8条用例。\n项目：${title}\n我协调3次联调。`)
      expect(spokenFactUnits(input).units.map(unit => unit.baseText ?? unit.text)).toEqual(['我维护8条用例'])
      expect(spokenFactRegistry({ ...input, question: '请做个自我介绍。' })).not.toContain('sk-synthetic')
      expect(spokenFactRegistry({ ...input, question: '请做个自我介绍。' })).not.toContain('] 项目：')
    }
  })
})
