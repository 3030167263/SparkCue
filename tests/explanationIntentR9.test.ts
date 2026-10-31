import { describe, expect, it } from 'vitest'
import { spokenFactUnits } from '../src/shared/spokenFacts'
import { buildSpokenTaskContract } from '../src/shared/spokenTask'
import { inspectSpokenPerspective } from '../src/shared/spokenPerspective'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import type { GenerateAnswerRequest, NaturalAnswerConfiguration } from '../src/shared/types'

const request: GenerateAnswerRequest = { requestId: 'r9-explanation', providerId: 'mock', question: '解释一下库存预占是什么意思。', role: '产品经理', groundingLevel: 5,
  stage: 'final', answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [],
  candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：棠序\n我核对9条交接记录。'] } }
function decode(text: string, input = request, policy: NaturalAnswerConfiguration['supplementPolicy'] = 'facts-first-inference') {
  const stream = new SpeechStreamDecoder(input, policy, 4), body = stream.push(text) + stream.finish().text
  return { body, support: stream.finish().support }
}

describe('R9 explanation scope and personal career intentions', () => {
  it('does not fill a knowledge-disabled concept answer with unrelated resume facts', () => {
    const policy = 'facts-only'
    const units = spokenFactUnits(request).units
    expect(units.length).toBeGreaterThan(0)
    expect(buildSpokenTaskContract(request, policy, units).parts[0].factIds).toEqual([])
    const result = decode(`<<<F:${units[0].id}>>>`, request, policy)
    expect(result.body).toBe('')
    expect(result.support.sourceCheck?.used).toEqual([])
    expect(result.support.sourceCheck?.rejected[0].category).toBe('scope')
    if (policy === 'facts-only') expect(result.support.gapType).toBe('permission')
  })
  it('allows a direct professional explanation when general knowledge is enabled', () => {
    const text = '库存预占是先为待处理订单保留一部分库存，避免同一库存被重复承诺。'
    expect(decode(text).body).toBe(text + '\n')
    expect(decode(text, request, 'facts-only').body).toBe('')
  })
  it.each(['结合简历经历解释一下库存预占。', '用棠序项目举例解释一下库存预占。', '解释一下棠序项目里库存预占的含义。'])('retains explicitly requested factual examples: %s', question => {
    const input = { ...request, question }, units = spokenFactUnits(input).units
    expect(buildSpokenTaskContract(input, 'facts-first-inference', units).parts[0].factIds).toContain(units[0].id)
  })
  it.each(['我也希望在贵司把这套方法用到完整链路。', '我希望加入贵公司。', '我期待有机会进入贵团队。', '我很愿意到贵部门工作。', '我也希望在这家公司继续发展。', '我比较希望在贵司继续发展。', '我并不希望加入贵公司。'])('requires a personal source for career intention: %s', text => {
    expect(inspectSpokenPerspective(text).requiresPersonalSource).toBe(true)
    expect(decode(text, { ...request, question: '请介绍一下你自己。' }).body).toBe('')
  })
  it.each(['我希望先把口径核对清楚，再决定处理路径。', '我愿意按你说的顺序展开。', '如果加入团队，我会先确认当前任务边界。', '我的理解是这里要先区分可售与占用。'])('keeps technical proposals and conversational cooperation: %s', text => {
    expect(inspectSpokenPerspective(text).requiresPersonalSource).toBe(false)
    expect(decode(text).body).toBe(text + '\n')
  })
  it('can use an actual stated career preference, preserving its source', () => {
    const text = '我希望加入贵公司'
    const input = { ...request, question: '请介绍一下你自己。', actualDialogue: { sessionId: 's', capturedAt: 2, turns: [{ id: 'wish', speaker: 'candidate' as const, label: '我', text: text + '。', timestamp: 1 }] } }
    const unit = spokenFactUnits(input).units.find(unit => unit.quote === text)!
    const result = decode(`<<<F:${unit.id}>>>`, input)
    expect(result.body).toBe(text + '。\n')
    expect(result.support.sourceCheck?.used[0].sourceId).toBe('turn:wish')
  })
})
