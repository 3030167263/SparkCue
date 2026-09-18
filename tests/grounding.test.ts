import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { groundingGuidance } from '../src/shared/grounding'
import { mockGroundingLead } from '../src/main/services/llm'
import { assemblePrompt } from '../src/shared/promptAssembler'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import type { GenerateAnswerRequest, GroundingLevel } from '../src/shared/types'

const request: GenerateAnswerRequest = {
  requestId: 'grounding', providerId: 'mock', stage: 'final', interactionMode: 'question', question: '介绍一次项目经历。', role: '产品经理', answerLength: 'brief', groundingLevel: 4,
  transcriptContext: '', evidence: [], customInstructions: '', language: 'zh', framework: 'direct'
}

function fixture(): { workspace: ReturnType<typeof createPromptWorkspaceFromState>; request: GenerateAnswerRequest } {
  const state = createDefaultState()
  const workspace = createPromptWorkspaceFromState(state, 100)
  const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)!
  return { workspace, request: { ...request, promptScheme: { schemeId: scheme.id, versionId: scheme.activeVersionId } } }
}

describe('grounding level', () => {
  it('maps ten levels to distinct, safe response contracts', () => {
    expect(groundingGuidance(1).policy).toBe('evidence-required')
    expect(groundingGuidance(4).policy).toBe('evidence-priority')
    expect(groundingGuidance(10)).toMatchObject({ policy: 'generic-marked', needsWarning: true })
    const guidance = Array.from({ length: 10 }, (_, index) => groundingGuidance((index + 1) as GroundingLevel))
    expect(new Set(guidance.map((item) => item.label)).size).toBe(10)
    expect(new Set(guidance.map((item) => item.answerDirective)).size).toBe(10)
  })

  it('activates the full ten-level templates through the Phase 7 assembler', () => {
    const { workspace, request: formalRequest } = fixture()
    const prompts = Array.from({ length: 10 }, (_, index) => {
      const assembly = assemblePrompt(workspace, { ...formalRequest, groundingLevel: (index + 1) as GroundingLevel })
      return assembly.modules.find((item) => item.id === `grounding-level-${index + 1}`)?.content ?? ''
    })
    expect(new Set(prompts).size).toBe(10)
    expect(prompts[0]).toContain('# 回答原则')
    expect(prompts[0]).toContain('## 资料使用')
    expect(prompts[0]).toContain('资料不足')
    expect(prompts[9]).toContain('开放度只扩大思路，不扩大个人事实')
    expect(prompts.every((prompt) => prompt.includes('## 输出要求'))).toBe(true)
  })

  it('keeps every grounding rule in the system message rather than runtime evidence', () => {
    const { workspace, request: formalRequest } = fixture()
    const assembly = assemblePrompt(workspace, { ...formalRequest, groundingLevel: 10 })
    expect(assembly.messages[0].content).toContain('最大开放度')
    expect(assembly.messages[0].content).toContain('假设')
    expect(assembly.messages[1].content).not.toContain('# 回答原则')
  })

  it('derives demo leads from shared level metadata instead of a second copy', () => {
    const leads = Array.from({ length: 10 }, (_, index) => mockGroundingLead({
      ...request,
      groundingLevel: (index + 1) as GroundingLevel
    }))
    expect(new Set(leads).size).toBe(10)
    expect(leads[0]).toContain('完全资料约束')
    expect(leads[4]).toContain('平衡模式')
    expect(leads[9]).toContain('最大开放度')
  })
})
