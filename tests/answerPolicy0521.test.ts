import { describe, expect, it } from 'vitest'
import { answerDeliveryRule, classifyAnswerTask, effectiveAnswerPolicy } from '../src/shared/answerPolicy'
import { spokenFactUnits } from '../src/shared/spokenFacts'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import { sourceQuotePolicy } from '../src/shared/sourceQuoteProtocol'
import { SPEECH_SUPPORT_DELIMITER } from '../src/shared/prompts/naturalAnswerPrompts'
import type { GenerateAnswerRequest, GroundingLevel } from '../src/shared/types'

const request: GenerateAnswerRequest = { requestId: 'regression-0521', providerId: 'mock', question: '你如何理解skill过多且难以保持准确调用的情况？',
  role: 'AI产品经理', stage: 'final', answerLength: 'standard', groundingLevel: 2, transcriptContext: '', customInstructions: '', language: 'zh', framework: 'direct',
  candidateContext: { name: '林舟', sourceDocumentIds: ['cv'], facts: ['[第 1 页] 林舟 个人信息 姓名：林舟 邮箱：test@example.org 手机号码：13800000000。', '甲公司 · 产品实习生 2025.06 – 2025.09 • 调研30位用户；协助产品设计。', '团队完成系统升级；林舟提供12条用例。'] }, evidence: [] }
const tail = SPEECH_SUPPORT_DELIMITER + JSON.stringify({ intent: { act: 'question', focus: '理解问题', questionQuote: '如何理解' } })
function decode(raw: string, overrides: Partial<GenerateAnswerRequest> = {}, mode: 'facts-only' | 'facts-first-inference' = 'facts-first-inference') {
  const decoder = new SpeechStreamDecoder({ ...request, ...overrides }, mode, 4)
  const text = decoder.push(raw) + decoder.finish().text
  return { text, decoder }
}

describe('0.5.21 task, spoken sources and stream regressions', () => {
  it('does not let 你 close knowledge or method channels at any level', () => {
    for (let i = 1; i <= 10; i++) for (const question of [request.question, request.question.replace('你', ''), '你怎么看skill路由不准确？', '如果skill太多，你会怎么处理？']) {
      const policy = effectiveAnswerPolicy({ ...request, question, groundingLevel: i as GroundingLevel })
      expect(policy.allowKnowledge).toBe(true); expect(policy.allowMethods).toBe(true)
      expect(effectiveAnswerPolicy({ ...request, question }, 'facts-only').allowKnowledge).toBe(false)
    }
  })
  it.each([
    ['先简单做个自我介绍。', 'introduction'], ['你当时负责哪些工作？', 'experience'], ['你如何理解工具调用？', 'concept'],
    ['你怎么看工作中的不确定性？', 'opinion'], ['如果出现调用错误你会怎么处理？', 'scenario'], ['你目前薪资是多少？', 'personal-fact'],
    ['我们这里比较看重沟通。', 'chat']
  ])('classifies %s as %s', (question, kind) => expect(classifyAnswerTask({ ...request, question, interactionMode: 'chat' }).kind).toBe(kind))
  it('keeps mixed-question history sourced without closing its knowledge section', () => {
    const policy = effectiveAnswerPolicy({ ...request, question: '你过去做过哪些评测，你如何理解评测的作用？' })
    expect(policy.mixed).toBe(true); expect(policy.allowKnowledge).toBe(true)
  })
  it('inherits the actual interviewer question and its scope, never an AI draft', () => {
    const prior = '如果出现调用错误，你会怎么处理？只给第一步。'
    const input = { ...request, question: '重新回答', actualDialogue: { sessionId: 's', capturedAt: 3, turns: [
      { id: 'q', speaker: 'interviewer' as const, label: '面试官', text: prior, timestamp: 1 },
      { id: 'a', speaker: 'candidate' as const, label: '我', text: '我会先查日志。', timestamp: 2 }
    ] } }
    expect(effectiveAnswerPolicy(input).question).toBe(prior)
    expect(sourceQuotePolicy({ ...input, groundingLevel: 10 }, 'facts-first-inference').slots).toEqual(['action'])
  })
  it('provides distinct task-aware behavior at all ten levels', () => {
    for (const [question, interactionMode] of [['做个自我介绍', 'question'], [request.question, 'question'], ['我们很看重沟通。', 'chat']] as const) {
      const rules = Array.from({ length: 10 }, (_, i) => answerDeliveryRule(effectiveAnswerPolicy({ ...request, question, interactionMode, groundingLevel: i + 1 as GroundingLevel })))
      expect(new Set(rules).size).toBe(10)
    }
  })
  it('compiles readable facts without page headers, contacts or role escalation', () => {
    const units = spokenFactUnits(request).units
    expect(units.map(unit => unit.text)).toContain('在甲公司中，我调研30位用户')
    expect(units.map(unit => unit.text)).toContain('在甲公司中，我协助产品设计')
    expect(units.map(unit => unit.text)).toContain('我在甲公司担任产品实习生')
    expect(units.map(unit => unit.text)).toContain('团队完成系统升级')
    expect(units.map(unit => unit.text)).toContain('我叫林舟')
    expect(units.map(unit => unit.text).join('')).not.toMatch(/第\s*1\s*页|13800000000|example.org|主导/)
    for (const unit of units.filter(unit => unit.sourceId.startsWith('fact:'))) {
      const source = request.candidateContext!.facts[Number(unit.sourceId.slice(5)) - 1]
      expect(source.slice(unit.start, unit.end)).toBe(unit.quote)
    }
  })
  it('accepts safe plain knowledge without depending on G or newline, and streams per sentence', () => {
    const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
    expect(decoder.push('我的结论是先缩小可选范围。')).toContain('先缩小可选范围')
    expect(decoder.push('检索模块完成了候选召回，再交给生成模块。')).toContain('候选召回')
    expect(decoder.push('我会先把技能按任务分组。')).toContain('按任务分组')
    expect(decoder.push('如果让我处理，我会先看工具边界。')).toContain('我会先看工具边界')
    expect(decoder.push('如果我来做，会先看工具适用条件。')).toContain('工具适用条件')
    expect(decoder.finish().support.sourceCheck?.rejected).toEqual([])
  })
  it('preserves ordinary viewpoints and hypothetical handoffs without treating them as personal history', () => {
    for (const text of ['我的看法是工具边界需要先说清楚。', '我对这个问题的理解是候选范围过大。', '我把这个问题理解为边界不清。', '我是这样理解的：关键是工具区分度。', '如果换成我来做，我会先核对工具说明。']) {
      const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
      expect(decoder.push(text)).toBe(text + '\n')
      expect(decoder.finish().support.sourceCheck?.rejected).toEqual([])
    }
  })
  it('does not let viewpoint wording approve an embedded unknown personal action', () => {
    for (const text of ['我的看法是我以前主导过预算谈判。', '我对自己主导预算谈判的理解是要先明确目标。', '我把自己负责整体交付看作核心经验。', '如果换成我来做，我会用以前主导的项目经验。']) {
      const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
      expect(decoder.push(text)).toBe('')
      expect(decoder.finish().support.sourceCheck?.rejected).toHaveLength(1)
    }
  })
  it('keeps every packet boundary equivalent and hides all control and auxiliary text', () => {
    const fact = spokenFactUnits(request).units.find(unit => unit.text === '我提供12条用例')!
    const raw = `<<<F:${fact.id}>>>\n<<<G>>>我会先缩小候选范围。再用误调用样本验证。${tail}`
    const expected = decode(raw).text
    for (let boundary = 1; boundary < raw.length; boundary++) {
      const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
      const visible = decoder.push(raw.slice(0, boundary)) + decoder.push(raw.slice(boundary)) + decoder.finish().text
      expect(visible).toBe(expected)
      expect(visible).not.toMatch(/<<<|intent|questionQuote/)
    }
  })
  it('rejects changed numbers, roles, negation and invented history while retaining safe methods', () => {
    for (const text of ['我提供120条用例。', '我主导产品设计。', '我没有参与升级。', '我以前协调了开发。', '我习惯先录音。', '我会Python。', '提升了95%的成功率。', '林舟主导了上线。', 'I managed the rollout.']) {
      const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
      expect(decoder.push(text + '我会先核对候选范围。')).toBe('我会先核对候选范围。\n')
      expect(decoder.finish().support.sourceCheck?.rejected).toHaveLength(1)
    }
  })
  it('permits grammar-level fact phrasing and keeps sources available separately', () => {
    const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
    const first = decoder.push('我主要协助产品设计。')
    expect(first).toBe('在甲公司中，我协助产品设计')
    const finished = decoder.finish()
    expect(first + finished.text).toBe('在甲公司中，我协助产品设计。\n')
    const support = finished.support
    expect(support.sourceCheck?.used[0].quote).toBe('协助产品设计')
    expect(support.effectiveAnswerPolicy?.kind).toBe('concept')
  })
  it('checks a combined personal sentence clause by clause without losing known facts', () => {
    const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
    const output = decoder.push('我叫林舟，在甲公司做过产品实习生，我调研了30位用户，我主导了预算谈判。')
    expect(output).toContain('我叫林舟')
    expect(output).toContain('我在甲公司担任产品实习生')
    expect(output).toContain('我在甲公司担任产品实习生，调研30位用户')
    expect(output).not.toContain('主导')
    const check = decoder.finish().support.sourceCheck!
    expect(check.rejected).toHaveLength(1)
    expect(check.used.some(unit => unit.quote.includes('调研30位用户'))).toBe(true)
    expect(check.factCompositions?.[0].factIds).toHaveLength(2)
  })
  it('buffers a connector until a verified sentence and separates hypothetical future gaps', () => {
    const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
    expect(decoder.push('另外\n')).toBe('')
    expect(decoder.push('我也协助产品设计。')).toBe('另外，在甲公司中，我协助产品设计')
    expect(decoder.push('<<<SPARKCUE_NEEDS_INPUT_V1>>>如果面试官继续追问，可补充真实评测经历。')).toBe('。\n')
    const support = decoder.finish().support
    expect(support.needsInput).toEqual([])
    expect(support.optionalPreparation).toHaveLength(1)
  })
  it('removes presentation labels without discarding useful knowledge or changing decimal numbers', () => {
    expect(decode('结论：**工具边界**比数量更关键。').text).toBe('工具边界比数量更关键。\n')
    expect(decode('1.5倍的候选量不等于1.5倍的命中率。').text).toContain('1.5倍')
  })
  it('streams a complete sourced clause without waiting for the long sentence to finish', () => {
    const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
    expect(decoder.push('我叫林舟，')).toBe('我叫林舟。\n')
    expect(decoder.push('我主导了整个项目。')).toBe('')
    expect(decoder.finish().support.sourceCheck?.rejected).toHaveLength(1)
  })
  it('does not mix operation hints into candidate speech or ask for experience on a pure method question', () => {
    const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
    expect(decoder.push('根据你的简历，建议你讲工具调用。')).toBe('')
    expect(decoder.push('我会先缩小可选范围。')).toContain('我会先')
    expect(decoder.finish().support.needsInput).toEqual([])
    expect(decode('工具说明应包含适用条件。', {}, 'facts-only').text).toBe('')
    expect(decode('工具选择应先缩小候选范围。', { candidateContext: undefined, evidence: [] }).text).toContain('先缩小候选范围')
  })
})
