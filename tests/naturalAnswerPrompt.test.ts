import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { installNaturalAnswerScheme, NATURAL_SCHEME_ID, SPEECH_SUPPORT_DELIMITER } from '../src/shared/prompts/naturalAnswerPrompts'
import { assemblePrompt } from '../src/shared/promptAssembler'
import { SpeechStreamDecoder, parseSpeechSupport, firstMeaningfulSpeechSentence } from '../src/shared/speechAnswer'
import { preparePromptExecution } from '../src/main/services/promptRuntime'
import type { GenerateAnswerRequest } from '../src/shared/types'

const state = createDefaultState()
const model = { providerId: 'mock', model: 'demo-interview-model', temperature: .25, maxOutputTokens: 900 }
const workspace = installNaturalAnswerScheme(createPromptWorkspaceFromState(state, 1), model, undefined, 2)
workspace.currentSchemeId = NATURAL_SCHEME_ID
const request: GenerateAnswerRequest = { requestId: 'natural-test', providerId: 'mock', stage: 'final', question: '你具体做了什么？', role: '产品经理', answerLength: 'standard', groundingLevel: 1,
  transcriptContext: '面试官：你刚才说完成了产品测试。', evidence: [{ documentId: 'cv', documentName: '简历', documentType: 'resume', quote: '负责产品需求拆解与验证，并整理用户反馈。', score: 1 }],
  candidateContext: { name: '测试人', facts: ['负责产品需求拆解与验证，并整理用户反馈。'], sourceDocumentIds: ['cv'] }, customInstructions: '', language: 'zh', framework: 'star' }
const metadata = JSON.stringify({ citations: [1], supplements: [{ text: '我先把用户反馈按问题类型归类。', anchor: '负责产品需求拆解与验证', kind: 'action', reason: '在已确定产品验证职责内补充候选步骤。' }] })

describe('natural prompt assembly, stream-first prose and transparent support', () => {
  it('keeps new intent controls in system, facts separate, and preserves the stable instruction prefix', () => {
    const first = assemblePrompt(workspace, request), other = assemblePrompt(workspace, { ...request, groundingLevel: 10, question: '还有别的方向吗？' })
    expect(first.messages).toHaveLength(3)
    expect(other.messages[1]).toEqual(first.messages[1])
    // Static instructions remain cacheable; the visible per-request response
    // frame now precedes the level section and legitimately differs by task.
    expect(other.messages[0].content.split('【本轮段落与校验规则】')[0]).toEqual(first.messages[0].content.split('【本轮段落与校验规则】')[0])
    expect(first.modules.find((item) => item.id === 'runtime-verified-response-frame')).toMatchObject({ included: true, category: 'output' })
    expect(first.messages[0].content).not.toContain(request.question)
    expect(other.messages[0].content).not.toContain('还有别的方向吗')
    expect(first.messages[0].content).toContain('正文不写S/T/A/R标签')
    expect(first.messages[0].content).toContain('具体执行')
    expect(other.messages[0].content).toContain('发散探索')
    expect(first.messages[2].content).not.toContain('具体执行')
    expect(first.messages[0].content).not.toContain(request.evidence[0].quote)
    expect(first.modules.find((item) => item.id === 'runtime-output')?.content).not.toContain('使用明确的 STAR')
  })
  it('isolates chat behavior, deleted modules and unpublished policies', () => {
    const chat = assemblePrompt(workspace, { ...request, interactionMode: 'chat' })
    expect(chat.modules.find((item) => item.id === 'question-behavior')?.included).toBe(false)
    expect(chat.modules.find((item) => item.id === 'chat-behavior')?.included).toBe(true)
    const local = structuredClone(workspace), scheme = local.schemes.find((item) => item.id === NATURAL_SCHEME_ID)!
    scheme.source = 'user-custom'
    const snapshot = structuredClone(local.versions.at(-1)!.snapshot)
    snapshot.naturalAnswer!.supplementPolicy = 'facts-only'
    snapshot.modules = snapshot.modules.filter((item) => item.id !== 'fact-supplement')
    scheme.draft = { baseVersionId: scheme.activeVersionId, updatedAt: 3, snapshot }
    expect(assemblePrompt(local, request).messages[0].content).toContain('事实优先，允许方法推演')
    const preview = assemblePrompt(local, request, 'draft')
    expect(preview.messages[0].content).toContain('仅已确认事实')
    expect(preview.modules.find((item) => item.id === 'fact-supplement')?.included).toBe(false)
  })
  it('keeps preview/provider trace exactly aligned with the actual request', () => {
    const prepared = preparePromptExecution(workspace, state, request)
    expect(prepared.body.messages).toEqual(assemblePrompt(workspace, request).messages)
    expect(prepared.trace.providerRequest.body).toEqual(prepared.body)
    expect(prepared.trace.levelMeaning).toBe('specificity')
    expect(prepared.trace.supplementPolicy).toBe('facts-first-inference')
  })
  it('streams prose before metadata, including every possible split through the delimiter', () => {
    const prose = '我负责产品验证，先把问题和目标明确下来。\n'
    for (let split = 1; split < SPEECH_SUPPORT_DELIMITER.length; split += 1) {
      const decoder = new SpeechStreamDecoder(request)
      expect(decoder.push(prose)).toBe(prose)
      let text = decoder.push(SPEECH_SUPPORT_DELIMITER.slice(0, split))
      text += decoder.push(SPEECH_SUPPORT_DELIMITER.slice(split) + metadata)
      const result = decoder.finish()
      expect(text).not.toContain('SPARKCUE')
      expect(text).not.toContain('citations')
      expect(result.answer).toBe(prose.trim())
      expect(result.support.status).toBe('complete')
      expect(result.support.supplements[0].status).toBe('pending-confirmation')
    }
  })
  it('handles byte-sized chunks and never shows the auxiliary section', () => {
    const decoder = new SpeechStreamDecoder(request)
    let visible = ''
    for (const character of '我负责产品需求拆解与验证。' + SPEECH_SUPPORT_DELIMITER + metadata) visible += decoder.push(character)
    expect(visible.trim()).toBe('我负责产品需求拆解与验证。')
    expect(decoder.finish().support.citations).toEqual([1])
  })
  it('accepts the observed real-provider end marker but rejects arbitrary trailing content', () => {
    expect(parseSpeechSupport(metadata + '\n<<<SPARKCUE_END>>>', request).status).toBe('complete')
    expect(parseSpeechSupport('```json\n' + metadata + '\n```\n<<<SPARKCUE_END>>>', request).status).toBe('complete')
    expect(parseSpeechSupport(metadata + '\nUnexpected advice', request).status).toBe('invalid')
    expect(parseSpeechSupport(metadata + '\n{}', request).status).toBe('invalid')
    expect(parseSpeechSupport(metadata + '\n<<<OTHER_END>>>', request).status).toBe('invalid')
  })
  it('keeps malformed/missing support explicitly unverified without losing spoken text', () => {
    for (const suffix of ['', SPEECH_SUPPORT_DELIMITER + '{bad', '<<<SPARKCUE_SUP']) {
      const decoder = new SpeechStreamDecoder(request)
      expect(decoder.push('我的思路是先确认目标。' + suffix)).not.toContain('<<<')
      const result = decoder.finish()
      expect(result.answer).toContain('先确认目标')
      expect(result.support.status).toBe('invalid')
      expect(result.support.warnings.length).toBeGreaterThan(0)
    }
  })
  it('rejects fake citations, unanchored/identity/number supplements and never mutates facts', () => {
    const before = structuredClone(request.candidateContext)
    const support = parseSpeechSupport(JSON.stringify({ citations: [99, '1'], supplements: [
      { text: '提升了百分之九十', anchor: '不存在的原文内容', kind: 'action', reason: '猜的' },
      { text: '提升了百分之九十', anchor: '负责产品需求拆解与验证', kind: 'qualitative-result', reason: '有锚点但数字没有来源' },
      { text: '担任某公司经理', anchor: '负责产品需求拆解与验证', kind: 'identity', reason: '猜的' }
    ] }), request)
    expect(support.status).toBe('invalid'); expect(support.citations).toEqual([]); expect(support.supplements).toEqual([])
    expect(request.candidateContext).toEqual(before)
  })
  it('does not turn a JD requirement into the candidate’s past action', () => {
    const support = parseSpeechSupport(metadata, { evidence: [{ ...request.evidence[0], documentType: 'job-description' }], candidateContext: undefined })
    expect(support.status).toBe('invalid'); expect(support.supplements).toEqual([])
  })
  it('does not mark disallowed supplements complete in facts-only mode', () => {
    const support = parseSpeechSupport(metadata, request, 'facts-only')
    expect(support.status).toBe('invalid'); expect(support.supplements).toEqual([])
    expect(support.warnings.join('')).toContain('仅允许已确认事实')
  })
  it('records a sentence candidate, not a token or empty acknowledgement', () => {
    expect(firstMeaningfulSpeechSentence('我负责产品测试')).toBe(false)
    expect(firstMeaningfulSpeechSentence('好的，谢谢你的这个问题。')).toBe(false)
    expect(firstMeaningfulSpeechSentence('我负责产品需求拆解和验证。')).toBe(true)
    expect(firstMeaningfulSpeechSentence('我叫测试人。\n我负责产品需求拆解和验证。')).toBe(true)
  })
})
