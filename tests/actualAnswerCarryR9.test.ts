import { describe, expect, it } from 'vitest'
import { spokenFactUnits } from '../src/shared/spokenFacts'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import type { GenerateAnswerRequest } from '../src/shared/types'

const question = '先把你自己干的部分单独说清楚。'
function input(answer = '团队完成轮换。我核验24条交接规则，记录5项盘点差异。', asked = '栖湾试点中团队和你各自做了什么？'): GenerateAnswerRequest {
  return { requestId: 'r9-actual-answer', providerId: 'mock', question, role: '履约产品经理', groundingLevel: 5,
    stage: 'final', answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [],
    candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：棠序\n我维护12条测试规则。\n项目：荷汀\n我核对9份报表。'] },
    actualDialogue: { sessionId: 'r9', capturedAt: 4, turns: [
      { id: 'q', speaker: 'interviewer', label: '面试官', text: asked, timestamp: 1 },
      { id: 'a', speaker: 'candidate', label: '我', text: answer, timestamp: 2 },
      { id: 'followup', speaker: 'interviewer', label: '面试官', text: question, timestamp: 3 }
    ] } }
}

describe('R9 actual-answer follow-up ownership', () => {
  it('carries only real personal actions, retaining raw quotes and no inferred event', () => {
    const request = input(), result = spokenFactUnits(request)
    expect(result.units.map(unit => unit.text)).toEqual(['我核验24条交接规则', '我记录5项盘点差异'])
    expect(result.scopeReason).toContain('本人实际回答')
    for (const unit of result.units) {
      expect(unit.sourceId).toBe('turn:a')
      expect(request.actualDialogue!.turns[1].text.slice(unit.start, unit.end)).toBe(unit.quote)
      expect(unit.eventScope).toBeUndefined()
    }
    expect(result.units[1].quote).toBe('记录5项盘点差异')
    const stream = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
    const body = result.units.map(unit => stream.push(`<<<F:${unit.id}>>>\n`)).join('') + stream.finish().text
    expect(body).toContain('我核验24条交接规则')
    expect(body).toContain('我记录5项盘点差异')
    expect(body).not.toContain('栖湾')
    expect(stream.finish().support.sourceCheck?.rejected).toEqual([])
  })
  it('also works when the current interviewer turn is not yet in context', () => {
    const request = input()
    request.actualDialogue!.turns.pop()
    expect(spokenFactUnits(request).units.map(unit => unit.sourceId)).toEqual(['turn:a', 'turn:a'])
  })
  it.each(['维护12条测试规则。', '团队维护12条测试规则，记录5项差异。', '同事维护12条测试规则，记录5项差异。', '我会维护12条测试规则，记录5项差异。', '如果我维护12条测试规则，记录5项差异。'])('does not assign an unknown, other, or hypothetical actor: %s', answer => {
    const result = spokenFactUnits(input(answer))
    expect(result.units.filter(unit => unit.sourceId === 'turn:a' && /^我/u.test(unit.text))).toEqual([])
  })
  it.each(['我核验24条交接规则。记录5项盘点差异。', '我核验24条交接规则；记录5项盘点差异。', '我核验24条交接规则，同事记录5项差异，维护3条规则。'])('ends omitted-subject ownership at sentence/actor changes: %s', answer => {
    const personal = spokenFactUnits(input(answer)).units.filter(unit => unit.sourceId === 'turn:a' && /^我/u.test(unit.text))
    expect(personal.map(unit => unit.text)).toEqual(['我核验24条交接规则'])
  })
  it('does not bind an explicit new event to the previous answer', () => {
    const request = { ...input(), question: '荷汀项目你自己干的部分呢？' }
    const units = spokenFactUnits(request).units
    expect(units.map(unit => unit.text)).toEqual(['在荷汀项目中，我核对9份报表'])
  })
  it('does not supply actual past actions as an answer to a hypothetical prior question', () => {
    const request = input('我核验24条交接规则，记录5项差异。', '如果你来负责新试点，你和团队会各自怎么做？')
    expect(spokenFactUnits(request).scopeReason).not.toContain('紧邻的本人实际回答')
  })
  it('does not skip a later unrelated interviewer turn to take an older answer', () => {
    const request = input()
    request.actualDialogue!.turns.splice(2, 0, { id: 'other', speaker: 'interviewer', label: '面试官', text: '我先介绍一下公司的办公安排。', timestamp: 2.5 })
    expect(spokenFactUnits(request).scopeReason).not.toContain('紧邻的本人实际回答')
  })
  it('does not reuse AI drafts as actual speech', () => {
    const request = input('目前还没有其他信息。')
    request.priorAnswer = '我核验24条交接规则，记录5项差异。'
    expect(spokenFactUnits(request).units.some(unit => unit.text.includes('24条'))).toBe(false)
  })
})
