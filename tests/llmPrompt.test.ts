import { describe, expect, it } from 'vitest'
import type { GenerateAnswerRequest } from '../src/shared/types'
import { buildPrompt } from '../src/main/services/llm'

const request: GenerateAnswerRequest = {
  requestId: 'test',
  providerId: 'mock',
  stage: 'final',
  question: 'Tell me about your most relevant project.',
  role: 'Product Manager',
  answerLength: 'standard',
  groundingLevel: 4,
  transcriptContext: '',
  evidence: [],
  customInstructions: 'Use the STAR structure.',
  language: 'en',
  framework: 'star'
}

describe('LLM prompt', () => {
  it('contains language-following and custom-instruction rules', () => {
    const prompt = buildPrompt(request)
    expect(prompt).toContain('Answer in natural spoken English')
    expect(prompt).toContain('Use the STAR structure.')
    expect(prompt).toContain('禁止编造')
    expect(prompt).toContain('explicit STAR structure')
    expect(prompt).toContain('不要输出任何 [资料N] 标记')
  })

  it('numbers evidence and requires matching inline citations', () => {
    const prompt = buildPrompt({
      ...request,
      language: 'zh',
      evidence: [{
        documentId: 'resume',
        documentName: '简历.pdf',
        documentType: 'resume',
        quote: '负责实时语音项目。',
        score: 0.9
      }]
    })
    expect(prompt).toContain('[资料1] [简历.pdf] 负责实时语音项目。')
    expect(prompt).toContain('句末添加 [资料N]')
  })

  it('injects pre-scanned bound resume facts and never asks the user to fill a name placeholder', () => {
    const prompt = buildPrompt({
      ...request,
      question: '请做自我介绍',
      language: 'zh',
      candidateContext: {
        name: '陈昌强',
        facts: ['CV-TEST · 项目经历：负责实时语音产品的需求拆解和灰度验证。'],
        sourceDocumentIds: ['resume']
      }
    })
    expect(prompt).toContain('候选人姓名已由绑定简历明确提供：陈昌强')
    expect(prompt).toContain('CV-TEST · 项目经历')
    expect(prompt).toContain('绝不能使用“某某某”')
  })
})
