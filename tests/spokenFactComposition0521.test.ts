import { describe, it, expect } from 'vitest'
import { spokenFactUnits } from '../src/shared/spokenFacts'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import { SpokenFactComposer } from '../src/shared/spokenFactComposition'
import type { GenerateAnswerRequest } from '../src/shared/types'

const source = '项目：星舟（简称 SC）\n我维护8条用例。\n我核对6份反馈。\n团队完成试点。\n经理决定范围。\n我没有主导上线。\n项目：星海\n我维护9条用例。'
const input: GenerateAnswerRequest = { requestId: 'composition', providerId: 'mock', question: '请做个自我介绍。', role: '产品经理', stage: 'final', groundingLevel: 5, answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [], candidateContext: { sourceDocumentIds: ['cv'], facts: [source] } }
const units = spokenFactUnits(input).units
const first = units.find(unit => unit.baseText === '我维护8条用例')!
const second = units.find(unit => unit.baseText === '我核对6份反馈')!
const other = units.find(unit => unit.baseText === '我维护9条用例')!
const fact = (id: string) => `<<<F:${id}>>>`
const decode = (raw: string) => { const decoder = new SpeechStreamDecoder(input, 'facts-first-inference', 4); const text = decoder.push(raw) + decoder.finish().text; return { text, support: decoder.finish().support } }
const expected = '在星舟项目中，我维护8条用例，核对6份反馈。\n'

describe('source-backed fact composition, not sentence similarity', () => {
  it('emits the first verified atom immediately, before the next packet or end', () => {
    const stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
    expect(stream.push(fact(first.id))).toBe(first.text)
    expect(stream.push(fact(second.id))).toBe('，核对6份反馈')
    expect(stream.finish().text).toBe('。\n')
    expect(stream.finish().text).toBe('')
  })
  it('combines only selected atoms while preserving separate raw source spans', () => {
    const result = decode(fact(first.id) + fact(second.id))
    expect(result.text).toBe(expected)
    expect(result.support.sourceCheck?.factCompositions).toEqual([{ eventId: first.eventScope!.id, partId: 'q1', actor: '我', factIds: [first.id, second.id], text: expected.trim() }])
    for (const unit of result.support.sourceCheck!.used) expect(source.slice(unit.start, unit.end)).toBe(unit.quote)
    expect(result.support.sourceCheck?.used.map(unit => unit.text)).toEqual([first.text, second.text])
  })
  it('closes the fact sentence before a general explanation and auxiliary JSON', () => {
    const result = decode(fact(first.id) + fact(second.id) + '<<<G>>>我会先明确核验范围。\n<<<SPARKCUE_SUPPORT_V1>>>{}')
    expect(result.text).toBe(expected + '我会先明确核验范围。\n')
    expect(result.text).not.toContain('<<<')
  })
  it('does not merge different source events even when their action words match', () => {
    expect(decode(fact(first.id) + fact(other.id)).text).toBe(first.text + '。\n' + other.text + '。\n')
  })
  it('does not turn team or manager assertions into the candidate actions', () => {
    const team = units.find(unit => unit.baseText === '团队完成试点')!
    const manager = units.find(unit => unit.baseText === '经理决定范围')!
    expect(decode(fact(first.id) + fact(team.id) + fact(manager.id)).text).toBe(first.text + '。\n' + team.text + '。\n' + manager.text + '。\n')
  })
  it('does not turn a possessive or relative-clause subject into the candidate', () => {
    for (const assertion of ['我爸负责会议记录', '我的主管决定上线', '我负责的团队完成试点', '我参与过的团队完成试点', '我累计提交的缺陷单已经关闭']) {
      const composer = new SpokenFactComposer()
      const unit = { ...first, id: 'S99', baseText: assertion, text: `在星舟项目中，${assertion}` }
      expect(composer.write(unit, 'q1') + composer.write(second, 'q1') + composer.close()).toBe(unit.text + '。\n' + second.text + '。\n')
      expect(composer.composed()).toEqual([])
    }
  })
  it('does not merge across separate task parts', () => {
    const composer = new SpokenFactComposer()
    const result = composer.write(first, 'q1') + composer.write(second, 'q2') + composer.close()
    expect(result).toBe(first.text + '。\n' + second.text + '。\n')
    expect(composer.composed()).toEqual([])
  })
  it('preserves explicit negation rather than making a positive contribution', () => {
    const negative = units.find(unit => unit.baseText === '我没有主导上线')!
    const result = decode(fact(first.id) + fact(negative.id))
    expect(result.text).toContain('没有主导上线')
    expect(result.text).not.toContain('我主导上线')
    expect(result.support.sourceCheck?.used.map(unit => unit.id)).toEqual([first.id, negative.id])
    expect(result.support.sourceCheck?.used[1].quote).toBe('我没有主导上线')
  })
  it('waits for a real source action after a location or ordinal fragment', () => {
    const result = decode('在SC项目里。\n' + fact(first.id) + '\n二是。\n' + fact(second.id))
    expect(result.text).toBe(expected)
    expect(result.support.sourceCheck?.rejected).toEqual([])
  })
  it('never relocates an action to an unknown or different preceding project', () => {
    const result = decode('在新星舟项目里。\n' + fact(first.id))
    expect(result.text).toBe(first.text + '。\n')
    expect(result.text).not.toContain('新星舟')
    expect(result.support.sourceCheck?.rejected[0].text).toContain('新星舟')
  })
  it('does not emit a dangling ordinal or location at the end', () => {
    for (const raw of ['二是。', '在星舟项目里。']) {
      const result = decode(raw)
      expect(result.text).toBe('')
      expect(result.support.sourceCheck?.rejected).toHaveLength(1)
    }
  })
  it('still rejects changed numbers, actions and negations in free text', () => {
    for (const raw of ['在星舟项目中，我维护80条用例。', '在星舟项目中，我主导规则开发。', '在星舟项目中，我没有维护8条用例。']) expect(decode(raw).text, raw).toBe('')
  })
  it('is invariant to every packet boundary, including presentation and metadata', () => {
    const raw = '在星舟项目里。\n' + fact(first.id) + '\n二是。\n' + fact(second.id) + '\n<<<SPARKCUE_SUPPORT_V1>>>{}'
    for (let index = 0; index <= raw.length; index++) {
      const stream = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
      expect(stream.push(raw.slice(0, index)) + stream.push(raw.slice(index)) + stream.finish().text).toBe(expected)
    }
  })
  it('does not build an arbitrarily long sentence from many source atoms', () => {
    const composer = new SpokenFactComposer()
    const result = [first, second, first, second].map((unit, index) => composer.write({ ...unit, id: `S${index + 1}` }, 'q1')).join('') + composer.close()
    expect(result.split('。').filter(part => part.trim())).toHaveLength(2)
    expect(composer.composed()[0].factIds).toHaveLength(3)
  })
})
