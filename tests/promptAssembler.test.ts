import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { assemblePrompt } from '../src/shared/promptAssembler'
import { updateGroundingPromptDraft, updatePromptModuleDraft } from '../src/shared/promptEditing'
import { createPromptScheme } from '../src/shared/promptSchemes'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import type { GenerateAnswerRequest, GroundingLevel } from '../src/shared/types'

function fixture(): { workspace: ReturnType<typeof createPromptWorkspaceFromState>; request: GenerateAnswerRequest } {
  const state = createDefaultState()
  const workspace = createPromptWorkspaceFromState(state, 100)
  const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)!
  return {
    workspace,
    request: {
      requestId: 'preview',
      providerId: 'mock',
      stage: 'final',
      interactionMode: 'question',
      dialogueAct: 'follow-up',
      question: '具体说说你是如何推动这个项目的。',
      role: '产品经理',
      answerLength: 'standard',
      groundingLevel: 4,
      transcriptContext: '面试官先询问了项目背景。',
      evidence: [{ documentId: 'cv', documentName: '简历.pdf', quote: '负责智能体产品内测。', score: 0.9 }],
      candidateContext: { name: '陈昌强', facts: ['项目经历：负责智能体产品内测。'], sourceDocumentIds: ['cv'] },
      customInstructions: '这条旧状态不应绕过发布版本进入正式请求。',
      language: 'zh',
      framework: 'star',
      promptScheme: { schemeId: scheme.id, versionId: scheme.activeVersionId }
    }
  }
}

describe('unified Prompt assembler', () => {
  it('shows the practice reference task in the actual system messages without modifying scheme content', () => {
    const { workspace, request } = fixture(), before = JSON.stringify(workspace)
    const output = assemblePrompt(workspace, { ...request, requestId: 'preparation-practice-fixture', practiceReference: true })
    expect(output.modules.find((row) => row.id === 'runtime-practice-reference')).toMatchObject({ included: true, editable: false, category: 'output' })
    expect(output.modules.find((row) => row.id === 'runtime-practice-source-protocol')).toMatchObject({ included: true, category: 'output' })
    expect(output.modules.find((row) => row.id === 'runtime-verified-source-units')?.content).toContain('负责智能体产品内测')
    expect(output.messages.find((row) => row.role === 'system')?.content).toContain('补充方法另起一句')
    expect(JSON.stringify(workspace)).toBe(before)
    expect(assemblePrompt(workspace, request).modules.some((row) => row.id === 'runtime-practice-reference')).toBe(false)
  })
  it('sends transparent group rules and attributed context, honors empty overrides, and does not change scheme versions', () => {
    const { workspace, request } = fixture()
    const before = JSON.stringify(workspace)
    request.groupContext = { sessionId: 'g', mode: 'discussion', node: { kind: 'summary', segmentIds: ['t'], utteranceIds: ['u'], question: '总结一下。', triggeredAt: 10 }, rules: '区分观点，不捏造全组共识。', ruleSource: 'user-custom', context: '其他候选人：先考虑成本。\n本人实际发言：我建议小范围验证。' }
    const assembled = assemblePrompt(workspace, request)
    expect(assembled.modules.find((item) => item.id === 'group-behavior')).toMatchObject({ included: true, editable: true, origin: 'user-custom' })
    expect(assembled.messages.find((message) => message.role === 'system')?.content).toContain(request.groupContext.rules)
    expect(assembled.messages.find((message) => message.role === 'user')?.content).toContain('本人实际发言')
    request.groupContext.rules = ''
    expect(assemblePrompt(workspace, request).modules.find((item) => item.id === 'group-behavior')?.included).toBe(false)
    expect(JSON.stringify(workspace)).toBe(before)
  })
  it('uses ten distinct full grounding prompts', () => {
    const { workspace, request } = fixture()
    const contents = Array.from({ length: 10 }, (_, index) => {
      const assembly = assemblePrompt(workspace, { ...request, groundingLevel: (index + 1) as GroundingLevel })
      return assembly.modules.find((item) => item.id === `grounding-level-${index + 1}`)?.content
    })
    expect(new Set(contents).size).toBe(10)
    expect(contents[0]).toContain('## 资料使用')
    expect(contents[9]).toContain('## 资料使用')
  })

  it('sends only the rule matching question or chat mode while keeping excluded modules visible', () => {
    const { workspace, request } = fixture()
    const question = assemblePrompt(workspace, request)
    expect(question.modules.find((item) => item.id === 'question-behavior')).toMatchObject({ included: true })
    expect(question.modules.find((item) => item.id === 'chat-behavior')).toMatchObject({ included: false })
    expect(question.messages.map((item) => item.content).join('\n')).toContain('直接回应问题')
    expect(question.messages.map((item) => item.content).join('\n')).not.toContain('聊天表达建议')

    const chat = assemblePrompt(workspace, { ...request, interactionMode: 'chat', dialogueAct: 'chat' })
    expect(chat.modules.find((item) => item.id === 'question-behavior')).toMatchObject({ included: false })
    expect(chat.modules.find((item) => item.id === 'chat-behavior')).toMatchObject({ included: true })
    expect(chat.messages.map((item) => item.content).join('\n')).toContain('聊天表达建议')
    expect(chat.messages.map((item) => item.content).join('\n')).not.toContain('直接回应问题')
  })

  it('applies runtime language, length, structure and stage without mutating a published version', () => {
    const { workspace, request } = fixture()
    const assembly = assemblePrompt(workspace, {
      ...request,
      stage: 'outline',
      answerLength: 'brief',
      language: 'en',
      framework: 'direct'
    })
    const output = assembly.modules.find((item) => item.id === 'runtime-output')?.content ?? ''
    expect(output).toContain('英文')
    expect(output).toContain('回答骨架')
    expect(output).toContain('direct structure')
    expect(assembly.source.snapshot.answerLength).toBe('detailed')
  })

  it('keeps drafts isolated from formal requests and exposes them only in draft preview', () => {
    const base = fixture()
    let workspace = createPromptScheme(base.workspace, '草稿隔离测试', 200)
    const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)!
    workspace = updateGroundingPromptDraft(workspace, 4, '# 草稿专属规则\n只用于预览。', 300)
    const request = { ...base.request, promptScheme: { schemeId: scheme.id, versionId: scheme.activeVersionId } }
    const published = assemblePrompt(workspace, request, 'published')
    const draft = assemblePrompt(workspace, request, 'draft')
    expect(published.messages.map((item) => item.content).join('\n')).not.toContain('草稿专属规则')
    expect(draft.messages.map((item) => item.content).join('\n')).toContain('草稿专属规则')
    expect(published.source.versionSource).toBe('published')
    expect(draft.source.versionSource).toBe('draft')
  })

  it('does not send disabled or deleted modules and does not leak legacy customInstructions', () => {
    const base = fixture()
    let workspace = createPromptScheme(base.workspace, '模块启停测试', 200)
    workspace = updatePromptModuleDraft(workspace, 'citation-rules', { enabled: false }, 300)
    const scheme = workspace.schemes.find((item) => item.id === workspace.currentSchemeId)!
    const assembly = assemblePrompt(workspace, {
      ...base.request,
      promptScheme: { schemeId: scheme.id, versionId: scheme.activeVersionId }
    }, 'draft')
    const citation = assembly.modules.find((item) => item.id === 'citation-rules')
    expect(citation).toMatchObject({ included: false })
    const sent = assembly.messages.map((item) => item.content).join('\n')
    expect(sent).not.toContain('资料事实使用对应')
    expect(sent).not.toContain(base.request.customInstructions)
  })

  it('sends only the compact selected capability cards as a transparent runtime module', () => {
    const { workspace, request } = fixture()
    const assembly = assemblePrompt(workspace, {
      ...request,
      candidateContext: { name: '陈昌强', facts: [], sourceDocumentIds: ['cv'] },
      capabilityContext: [
        { cardId: 'card-1', name: '智能体项目', payload: '行动：访谈 26 名用户\n结果：解决率提升', sourceDocumentIds: ['cv'] },
        { cardId: 'card-2', name: '跨团队交付', payload: '行动：协调 8 人团队', sourceDocumentIds: ['cv'] }
      ]
    })
    const module = assembly.modules.find((item) => item.id === 'runtime-capability-cards')
    expect(module).toMatchObject({ included: true, inclusionReason: '已发送 2 张与本轮相关的能力卡片。' })
    expect(module?.content).toContain('访谈 26 名用户')
    expect(assembly.messages.map((item) => item.content).join('\n')).toContain('跨团队交付')
  })
})
