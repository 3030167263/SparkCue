import { describe, expect, it } from 'vitest'
import { analyzeActionRequest } from '../src/shared/actionRequest'
import { classifyAnswerTask, effectiveAnswerPolicy } from '../src/shared/answerPolicy'
import { spokenFactUnits } from '../src/shared/spokenFacts'
import { assemblePrompt } from '../src/shared/promptAssembler'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { installNaturalAnswerScheme, NATURAL_SCHEME_ID } from '../src/shared/prompts/naturalAnswerPrompts'
import type { GenerateAnswerRequest } from '../src/shared/types'

const input: GenerateAnswerRequest = { requestId: 'r9-responsibility', providerId: 'mock', question: '', role: '履约产品经理', groundingLevel: 6, stage: 'final', answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [], candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目：棠序服务（简称 TX）\n我核验23条盘点规则。\n我记录4项交接差异。\n团队完成灰度；主管决定范围。\n项目：荷汀\n我维护15条校验用例。'] } }

describe('R9 direct responsibilities retain actor and task scope', () => {
  it.each(['棠序服务那时你自己的事情，先给我讲清楚。', '棠序服务里您自己的工作，先讲清楚。', '棠序服务中你本人的任务。'])('treats an ordinary personal-work directive as sourced experience: %s', question => {
    expect(analyzeActionRequest(question)).toMatchObject({ asksActions: true, personalOnly: true, time: 'past' })
    expect(effectiveAnswerPolicy({ ...input, question }).allowKnowledge).toBe(false)
    expect(spokenFactUnits({ ...input, question }).units.map(unit => unit.baseText)).toEqual(['我核验23条盘点规则', '我记录4项交接差异'])
  })
  it('does not infer which event when the personal-work directive has no context', () => {
    expect(spokenFactUnits({ ...input, question: '你自己的事情，先给我讲清楚。' }).units).toEqual([])
  })
  it.each(['你自己的工作方法是什么？', '你自己的工作计划是什么？', '你自己的任务安排有什么建议？', '你如何理解你自己的工作？'])('does not convert a method or opinion into past experience: %s', question => {
    expect(analyzeActionRequest(question).personalOnly).toBe(false)
  })
  it('keeps an explicit hypothetical personal assignment prospective', () => {
    expect(analyzeActionRequest('假设你来负责，你自己的工作，怎么安排？')).toMatchObject({ time: 'future', personalOnly: false })
  })
  it.each(['TX核验这块，你实际负责的是哪一块？', 'TX里你主要承担的是哪一部分？', '棠序服务你负责哪几项？', '你在棠序服务负责哪些工作？', '棠序服务里你具体承担的内容是什么？', '你实际负责的是哪些工作？'])('recognizes the candidate responsibility without requiring 了/过: %s', question => {
    const action = analyzeActionRequest(question)
    expect(action).toMatchObject({ actor: 'candidate', time: 'past', asksActions: true, personalOnly: true })
    expect(classifyAnswerTask({ question }).kind).toBe('experience')
    expect(effectiveAnswerPolicy({ ...input, question }).allowMethods).toBe(false)
  })
  it('keeps the literal alias and only that event’s personal actions', () => {
    const request = { ...input, question: 'TX核验这块，你实际负责的是哪一块？' }
    const units = spokenFactUnits(request).units
    expect(units.map(unit => unit.baseText)).toEqual(['我核验23条盘点规则', '我记录4项交接差异'])
    expect(units.every(unit => unit.eventScope?.title === '棠序服务')).toBe(true)
    const state = createDefaultState()
    const workspace = installNaturalAnswerScheme(createPromptWorkspaceFromState(state, 1), { providerId: 'mock', model: 'demo-interview-model', temperature: .25, maxOutputTokens: 900 })
    workspace.currentSchemeId = NATURAL_SCHEME_ID
    const assembly = assemblePrompt(workspace, request)
    const registry = assembly.modules.find(module => module.id === 'runtime-verified-source-units')!.content
    expect(registry).toContain('核验23条盘点规则')
    expect(registry).not.toContain('团队完成灰度')
    expect(registry).not.toContain('主管决定范围')
    expect(registry).not.toContain('15条校验用例')
    expect(assembly.messages.some(message => message.content.includes(registry))).toBe(true)
  })
  it.each(['假设由你负责，你实际负责的是哪一块？', '如果接手棠序服务，你具体承担哪些工作？', '你以后具体承担的工作是什么？'])('retains an explicit future assignment: %s', question => {
    expect(analyzeActionRequest(question).time).toBe('future')
    expect(classifyAnswerTask({ question }).kind).toBe('scenario')
    expect(effectiveAnswerPolicy({ ...input, question }).allowMethods).toBe(true)
  })
  it.each(['你如何理解你负责的工作？', '你怎么理解自己负责的工作？', '你如何理解产品经理承担的内容？'])('does not turn a general understanding task into mandatory personal history: %s', question => {
    expect(analyzeActionRequest(question).time).not.toBe('past')
    expect(classifyAnswerTask({ question }).kind).toBe('concept')
  })
  it('keeps explicit past experience within a mixed understanding question', () => {
    expect(classifyAnswerTask({ question: '你过去负责过哪些工作，又如何理解这份工作？' })).toMatchObject({ kind: 'experience', mixed: true })
  })
  it('does not remove explicitly requested other actors', () => {
    const request = { ...input, question: '棠序服务里你和主管各自承担什么工作？' }
    expect(analyzeActionRequest(request.question).actor).toBe('multiple')
    expect(analyzeActionRequest(request.question).personalOnly).toBe(false)
    expect(spokenFactUnits(request).units.some(unit => (unit.baseText ?? unit.text).includes('主管决定范围'))).toBe(true)
  })
  it.each(['棠序服务你负责的角色是什么？', '你实际承担的职位是什么？'])('does not label a role/identity query as a personal action list: %s', question => {
    expect(analyzeActionRequest(question).personalOnly).toBe(false)
  })
  it('retains a literal legacy event as context without transferring team actions', () => {
    const request = { ...input, question: '你个人负责的那部分。', candidateContext: { sourceDocumentIds: ['cv'], facts: ['团队完成调拨上线；我核验23条盘点规则。', '我维护15条校验用例。'] }, actualDialogue: { sessionId: 's', capturedAt: 2, turns: [{ id: 'q', speaker: 'interviewer' as const, label: '面试官', text: '调拨上线时，你实际负责的工作是什么？', timestamp: 1 }] } }
    const units = spokenFactUnits(request).units
    expect(units.map(unit => unit.text)).toEqual(['我核验23条盘点规则'])
    expect(units.some(unit => unit.text.includes('15条'))).toBe(false)
  })
  it.each(['调拨+上线', '盘点(二期)上线', '台账[灰度]上线'])('treats punctuation in a legacy event label literally: %s', label => {
    const request = { ...input, question: '你个人负责的那部分。', candidateContext: { sourceDocumentIds: ['cv'], facts: [`团队完成${label}；我核验23条盘点规则。`] }, actualDialogue: { sessionId: 's', capturedAt: 2, turns: [{ id: 'q', speaker: 'interviewer' as const, label: '面试官', text: `当时${label}，你实际负责的工作是什么？`, timestamp: 1 }] } }
    expect(spokenFactUnits(request).units.map(unit => unit.text)).toEqual(['我核验23条盘点规则'])
  })
  it('does not treat a source label as a regular-expression wildcard', () => {
    const request = { ...input, question: '你个人负责的那部分。', candidateContext: { sourceDocumentIds: ['cv'], facts: ['团队完成调拨.上线；我核验23条盘点规则。'] }, actualDialogue: { sessionId: 's', capturedAt: 2, turns: [{ id: 'q', speaker: 'interviewer' as const, label: '面试官', text: '当时调拨X上线，你实际负责的工作是什么？', timestamp: 1 }] } }
    expect(spokenFactUnits(request).units).toEqual([])
  })
})
