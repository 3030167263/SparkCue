import { describe, expect, it } from 'vitest'
import { groundingGuidance } from '../src/shared/grounding'
import { buildPrompt, mockGroundingLead } from '../src/main/services/llm'
import type { GenerateAnswerRequest } from '../src/shared/types'

const request: GenerateAnswerRequest = {
  requestId: 'grounding', providerId: 'mock', stage: 'final', question: '介绍一次项目经历。', role: '产品经理', answerLength: 'brief', groundingLevel: 4,
  transcriptContext: '', evidence: [], customInstructions: '', language: 'zh', framework: 'direct'
}

describe('grounding level', () => {
  it('maps ten levels to distinct, safe response contracts', () => {
    expect(groundingGuidance(1).policy).toBe('evidence-required')
    expect(groundingGuidance(4).policy).toBe('evidence-priority')
    expect(groundingGuidance(10)).toMatchObject({ policy: 'generic-marked', needsWarning: true })
    const guidance = Array.from({ length: 10 }, (_, index) => groundingGuidance((index + 1) as GenerateAnswerRequest['groundingLevel']))
    expect(new Set(guidance.map((item) => item.label)).size).toBe(10)
    expect(new Set(guidance.map((item) => item.answerDirective)).size).toBe(10)
  })

  it('requires generic practice content to be visibly marked rather than fabricated', () => {
    const prompt = buildPrompt({ ...request, groundingLevel: 10 })
    expect(prompt).toContain('【通用参考】')
    expect(prompt).toContain('绝不能虚构')
    expect(buildPrompt({ ...request, groundingLevel: 1 })).toContain('资料中没有相关依据')
  })

  it('puts the exact level contract into the model prompt', () => {
    const prompts = Array.from({ length: 10 }, (_, index) => buildPrompt({ ...request, groundingLevel: (index + 1) as GenerateAnswerRequest['groundingLevel'] }))
    expect(new Set(prompts).size).toBe(10)
    expect(prompts[0]).toContain('完全资料约束')
    expect(prompts[9]).toContain('最大开放度')
  })

  it('derives demo leads from the shared level metadata instead of a second copy', () => {
    const leads = Array.from({ length: 10 }, (_, index) => mockGroundingLead({
      ...request,
      groundingLevel: (index + 1) as GenerateAnswerRequest['groundingLevel']
    }))
    expect(new Set(leads).size).toBe(10)
    expect(leads[0]).toContain('完全资料约束')
    expect(leads[4]).toContain('平衡模式')
    expect(leads[9]).toContain('最大开放度')
  })

  it('does not activate the full 0.5.5 templates before the Phase 7 assembler', () => {
    const compatibilityPrompt = buildPrompt({ ...request, groundingLevel: 10 })
    expect(compatibilityPrompt).not.toContain('## 资料使用')
    expect(compatibilityPrompt).not.toContain('开放度只扩大思路，不扩大个人事实')
    expect(compatibilityPrompt).toContain('本档回答合同')
  })
})
