import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { assemblePrompt } from '../src/shared/promptAssembler'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import type { GenerateAnswerRequest } from '../src/shared/types'

function fixture(customInstructions = ''): { workspace: ReturnType<typeof createPromptWorkspaceFromState>; request: GenerateAnswerRequest } {
  const state = createDefaultState()
  state.settings.customInstructions = customInstructions
  const workspace = createPromptWorkspaceFromState(state, 100)
  const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)!
  return {
    workspace,
    request: {
      requestId: 'test',
      providerId: 'mock',
      stage: 'final',
      interactionMode: 'question',
      question: 'Tell me about your most relevant project.',
      role: 'Product Manager',
      answerLength: 'standard',
      groundingLevel: 4,
      transcriptContext: '',
      evidence: [],
      customInstructions: 'This legacy request field must not bypass the published scheme.',
      language: 'en',
      framework: 'star',
      promptScheme: { schemeId: scheme.id, versionId: scheme.activeVersionId }
    }
  }
}

describe('modular LLM prompt', () => {
  it('contains published user instructions and runtime language/structure rules', () => {
    const { workspace, request } = fixture('Use concise product metrics when the evidence supports them.')
    const assembly = assemblePrompt(workspace, request)
    const prompt = assembly.messages.map((message) => message.content).join('\n')
    expect(prompt).toContain('Use concise product metrics when the evidence supports them.')
    expect(prompt).not.toContain(request.customInstructions)
    expect(prompt).toContain('使用自然、可口述的英文回答')
    expect(prompt).toContain('Use an explicit STAR structure')
    expect(assembly.messages[0].role).toBe('system')
    expect(assembly.messages[1].role).toBe('user')
  })

  it('numbers evidence and sends it only in the runtime user message', () => {
    const { workspace, request } = fixture()
    const assembly = assemblePrompt(workspace, {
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
    expect(assembly.messages[1].content).toContain('[资料1] [简历.pdf] 负责实时语音项目。')
    expect(assembly.messages[0].content).not.toContain('负责实时语音项目。')
  })

  it('injects pre-scanned resume facts without adding a name placeholder', () => {
    const { workspace, request } = fixture()
    const assembly = assemblePrompt(workspace, {
      ...request,
      question: '请做自我介绍',
      language: 'zh',
      candidateContext: {
        name: '陈昌强',
        facts: ['CV-TEST · 项目经历：负责实时语音产品的需求拆解和灰度验证。'],
        sourceDocumentIds: ['resume']
      }
    })
    expect(assembly.messages[1].content).toContain('候选人姓名：陈昌强')
    expect(assembly.messages[1].content).toContain('CV-TEST · 项目经历')
    expect(assembly.messages[1].content).not.toContain('某某某')
  })

  it('routes chat assistance through the chat module only', () => {
    const { workspace, request } = fixture()
    const assembly = assemblePrompt(workspace, {
      ...request,
      language: 'zh',
      question: '我们团队很重视跨部门协作。',
      interactionMode: 'chat',
      dialogueAct: 'chat',
      candidateContext: {
        name: '陈昌强',
        facts: ['CV-TEST · 项目经历：负责跨团队需求对齐。'],
        sourceDocumentIds: ['resume']
      }
    })
    const prompt = assembly.messages.map((message) => message.content).join('\n')
    expect(prompt).toContain('聊天表达建议')
    expect(prompt).not.toContain('直接回应问题')
    expect(prompt).toContain('跨团队需求对齐')
    expect(assembly.modules.find((item) => item.id === 'question-behavior')).toMatchObject({ included: false })
  })
})
