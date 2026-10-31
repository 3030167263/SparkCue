import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { installNaturalAnswerScheme, NATURAL_SCHEME_ID } from '../src/shared/prompts/naturalAnswerPrompts'
import { assemblePrompt } from '../src/shared/promptAssembler'
import { preparePromptExecution, buildProviderRequest } from '../src/main/services/promptRuntime'
import { EXPLANATION_SLOTS } from '../src/shared/spokenExplanation'
import { spokenTaskText } from '../src/shared/spokenTask'
import type { GenerateAnswerRequest, GroundingLevel, ProviderProfile } from '../src/shared/types'

const state = createDefaultState()
const model = { providerId: 'mock', model: 'demo-interview-model', temperature: .25, maxOutputTokens: 900 }
const workspace = installNaturalAnswerScheme(createPromptWorkspaceFromState(state, 1), model, undefined, 2)
workspace.currentSchemeId = NATURAL_SCHEME_ID
const input: GenerateAnswerRequest = { requestId: 'wiring-local', providerId: 'mock', question: '解释一下幂等处理是什么意思。', role: '产品经理', stage: 'final', groundingLevel: 1, answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [] }

describe('R8 sends the derived task through the actual request and trace', () => {
  it.each(Array.from({ length: 10 }, (_, i) => i + 1))('sends level %i single-explanation requirements, not only local decoder rules', level => {
    const request = { ...input, groundingLevel: level as GroundingLevel }
    const before = JSON.stringify(workspace)
    const preview = assemblePrompt(workspace, request)
    const execution = preparePromptExecution(workspace, state, request)
    const module = preview.modules.find(item => item.id === 'runtime-spoken-task-contract')!
    expect(module).toMatchObject({ included: true })
    expect(preview.spokenTaskContract?.parts[0].planSlots).toEqual(EXPLANATION_SLOTS[request.groundingLevel].map(([id]) => id))
    for (const [, description] of EXPLANATION_SLOTS[request.groundingLevel]) expect(module.content).toContain(description)
    expect(preview.messages.some(message => message.content.includes(module.content))).toBe(true)
    expect(module.content).toBe(spokenTaskText(preview.spokenTaskContract!))
    expect(execution.body.messages).toEqual(preview.messages)
    expect(execution.trace.messages).toEqual(preview.messages)
    expect(execution.trace.spokenTaskContract).toEqual(preview.spokenTaskContract)
    expect(execution.trace.providerRequest.body).toEqual(execution.body)
    expect(JSON.stringify(workspace)).toBe(before)
  })
  it('sends the same visible contract through each provider adapter', () => {
    const preview = assemblePrompt(workspace, input)
    const text = spokenTaskText(preview.spokenTaskContract!)
    for (const kind of ['openai-compatible', 'anthropic', 'gemini', 'mock'] as ProviderProfile['kind'][]) {
      const provider = { ...state.providers.find(item => item.id === 'mock')!, kind }
      const actual = buildProviderRequest(provider, input, preview.messages, true)
      expect(JSON.stringify(actual.body)).toContain(JSON.stringify(text).slice(1, -1))
    }
  })
  it('sends concrete conversational guidance without forcing a resume story or action plan', () => {
    const request = { ...input, question: '交接要留出回头的空间。', interactionMode: 'chat' as const }
    const execution = preparePromptExecution(workspace, state, request)
    const text = execution.trace.modules.find(item => item.id === 'runtime-spoken-task-contract')!.content
    expect(text).toContain('第一句给具体判断')
    expect(text).toContain('不要求每次提出执行方案')
    expect(text).toContain('未确认的喜好、动机、职责和成果不补写')
    expect(execution.trace.spokenTaskContract?.parts[0].kind).toBe('chat')
    expect(JSON.stringify(execution.body)).toContain(JSON.stringify(text).slice(1, -1))
  })
  it('keeps facts-only chat permission in the actual published request', () => {
    const local = structuredClone(workspace)
    local.versions.find(item => item.schemeId === NATURAL_SCHEME_ID)!.snapshot.naturalAnswer!.supplementPolicy = 'facts-only'
    const result = preparePromptExecution(local, state, { ...input, question: '交接要留出回头的空间。', interactionMode: 'chat' })
    const text = result.trace.modules.find(item => item.id === 'runtime-spoken-task-contract')!.content
    expect(text).toContain('不新增观点、方案或个人经历')
    expect(text).not.toContain('用G写自然短句')
  })
  it('keeps introduction selection guidance in the same preview and real request', () => {
    const request = { ...input, question: '请做个自我介绍。', candidateContext: { name: '周禾', sourceDocumentIds: ['cv'], facts: ['项目：松鹭\n我记录4项口径差异。'] } }
    const result = preparePromptExecution(workspace, state, request)
    const text = result.trace.modules.find(item => item.id === 'runtime-spoken-task-contract')!.content
    expect(text).toContain('上限不是必须凑足的数量')
    expect(text).toContain('围绕目标岗位最相关的任务')
    expect(result.trace.spokenTaskContract?.introduction).toBeDefined()
    expect(JSON.stringify(result.body)).toContain(JSON.stringify(text).slice(1, -1))
  })
})
