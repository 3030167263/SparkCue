import { describe, expect, it } from 'vitest'
import { analyzeActionRequest, matchesRequestedCandidateContent } from '../src/shared/actionRequest'
import { spokenFactUnits } from '../src/shared/spokenFacts'
import { buildSpokenTaskContract } from '../src/shared/spokenTask'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { installNaturalAnswerScheme, NATURAL_SCHEME_ID } from '../src/shared/prompts/naturalAnswerPrompts'
import { assemblePrompt } from '../src/shared/promptAssembler'
import { spokenFactSyntax } from '../src/shared/spokenFactSyntax'
import type { GenerateAnswerRequest } from '../src/shared/types'

const input: GenerateAnswerRequest = { requestId: 'r10-personal-content', providerId: 'mock', question: '', role: '售后产品经理', groundingLevel: 6,
  stage: 'final', answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [],
  candidateContext: { sourceDocumentIds: ['cv'], facts: ['项目经历 沄桥设备返修项目（简称 YQ） · 流程助理 2025.02 – 2025.06 • 我核验31份派工单。 • 我记录8项交付差异。 • 团队完成试运行。 • 售后主管决定发布顺序。\n项目：朗岑\n我维护16条核对用例。'] } }
const bodies = (request: GenerateAnswerRequest) => {
  const units = spokenFactUnits(request).units, ids = new Set(buildSpokenTaskContract(request, 'facts-first-inference', units).parts.flatMap(part => part.factIds))
  return units.filter(unit => ids.has(unit.id)).map(unit => unit.baseText ?? unit.text)
}

describe('R10 personal content follows the same explicit actor and requested facet', () => {
  it.each(['YQ这次你本人做了哪些工作？', '你个人在沄桥设备返修项目里做了哪些工作？', 'YQ你亲手做了哪些？', '你自己在YQ做过哪些事情？', 'YQ里您本人承担过什么？'])('keeps the explicitly owned actions without team/manager substitution: %s', question => {
    expect(analyzeActionRequest(question)).toMatchObject({ actor: 'candidate', time: 'past', asksActions: true, personalOnly: true, asksRole: false })
    expect(bodies({ ...input, question })).toEqual(['我核验31份派工单', '我记录8项交付差异'])
  })
  it('keeps a requested role and both actions, rather than treating personal as action-only', () => {
    const request = { ...input, question: 'YQ中你本人是什么身份，实际做了哪些工作？' }
    expect(analyzeActionRequest(request.question)).toMatchObject({ personalOnly: true, asksRole: true })
    const units = spokenFactUnits(request).units
    expect(units).toHaveLength(3)
    expect(units[0].text).toContain('担任流程助理')
    expect(units.slice(1).map(unit => unit.baseText)).toEqual(['我核验31份派工单', '我记录8项交付差异'])
    const stream = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
    const text = units.map(unit => stream.push(`<<<F:${unit.id}>>>`)).join('') + stream.finish().text
    expect(text).toContain('担任流程助理')
    expect(text).toContain('核验31份派工单')
    expect(text).toContain('记录8项交付差异')
    expect(stream.finish().support.sourceCheck?.used).toHaveLength(3)
    expect(stream.finish().support.sourceCheck?.rejected).toEqual([])
  })
  it.each(['YQ不必讲身份，你本人实际做了什么？', 'YQ除了职位，你本人做了什么？', 'YQ不要讲角色，你个人做了哪些工作？'])('does not restore a role the user explicitly excluded: %s', question => {
    expect(analyzeActionRequest(question).asksRole).toBe(false)
    expect(bodies({ ...input, question })).toEqual(['我核验31份派工单', '我记录8项交付差异'])
  })
  it.each(['YQ你和售后主管各自做了什么？', 'YQ团队与你本人分别做了哪些？'])('preserves explicitly requested multiple actors: %s', question => {
    const task = analyzeActionRequest(question)
    expect(task).toMatchObject({ actor: 'multiple', personalOnly: false })
    expect(bodies({ ...input, question })).toContain('售后主管决定发布顺序')
  })
  it.each(['如果工作交给你本人，你会做什么？', '你以后亲自负责时，会怎样安排？'])('does not make a future assignment into personal past: %s', question => {
    expect(analyzeActionRequest(question)).toMatchObject({ time: 'future', personalOnly: false })
  })
  it('does not treat an unrelated use of 个人 as an exclusive candidate actor', () => {
    expect(analyzeActionRequest('你做了什么，个人用户怎么评价？').personalOnly).toBe(false)
  })
  it('does not infer an event for an unanchored personal-part follow-up', () => {
    expect(bodies({ ...input, question: '你本人做的部分，单独说清楚。' })).toEqual([])
  })
  it('keeps source positions and raw text unchanged', () => {
    const request = { ...input, question: 'YQ里你本人做了哪些工作？' }
    const original = request.candidateContext!.facts[0]
    for (const unit of spokenFactUnits(request).units) expect(original.slice(unit.start, unit.end)).toBe(unit.quote)
    expect(request.candidateContext!.facts[0]).toBe(original)
  })
  it('verifies a role prefix as context without forcing it into an action-only answer', () => {
    const request = { ...input, question: 'YQ中你本人做了哪些工作？' }, units = spokenFactUnits(request).units
    expect(units.some(unit => unit.text.includes('担任流程助理'))).toBe(true)
    const stream = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
    const text = stream.push('我在沄桥设备返修项目担任流程助理，主要做的是核验31份派工单，并记录8项交付差异。') + stream.finish().text
    expect(text).toContain('核验31份派工单，记录8项交付差异')
    expect(text).not.toContain('担任')
    expect(stream.finish().support.sourceCheck?.used).toHaveLength(2)
    expect(stream.finish().support.sourceCheck?.rejected).toEqual([])
  })
  it('sends the same action-only contract as the decoder instead of keeping it local', () => {
    const state = createDefaultState(), workspace = installNaturalAnswerScheme(createPromptWorkspaceFromState(state, 1), { providerId: 'mock', model: 'demo-interview-model', temperature: .25, maxOutputTokens: 900 })
    workspace.currentSchemeId = NATURAL_SCHEME_ID
    const request = { ...input, question: 'YQ中你本人做了哪些工作？' }, units = spokenFactUnits(request).units
    const assembly = assemblePrompt(workspace, request), contract = buildSpokenTaskContract(request, 'facts-first-inference', units)
    expect(assembly.spokenTaskContract).toEqual(contract)
    const module = assembly.modules.find(module => module.id === 'runtime-spoken-task-contract')!
    expect(module.included).toBe(true)
    expect(assembly.messages.some(message => message.content.includes(module.content))).toBe(true)
    const role = units.find(unit => unit.text.includes('担任流程助理'))!
    expect(contract.parts[0].factIds).not.toContain(role.id)
    expect(contract.parts[0].factIds).toHaveLength(2)
  })
  it('normalizes only an alias decoration from the same original role header', () => {
    const units = spokenFactUnits({ ...input, question: 'YQ中你本人是什么身份，做了哪些工作？' }).units
    const role = units.find(unit => unit.text.includes('担任流程助理'))!
    expect(spokenFactSyntax(role)).toMatchObject({ kind: 'candidate-role', role: '流程助理', location: '沄桥设备返修项目' })
    expect(spokenFactSyntax({ ...role, baseText: role.baseText!.replace('YQ', 'WRONG') })).toBeUndefined()
  })
  it('uses the same personal-role facet in a multipart inherited-event contract', () => {
    const request = { ...input, question: 'YQ项目由谁决定发布顺序？你个人在这个项目里是什么身份，具体做了哪些工作？' }
    const units = spokenFactUnits(request).units, contract = buildSpokenTaskContract(request, 'facts-first-inference', units)
    const ids = new Set(contract.parts[1].factIds)
    const selected = units.filter(unit => ids.has(unit.id))
    expect(selected.some(unit => unit.text.includes('担任流程助理'))).toBe(true)
    expect(selected.some(unit => unit.text.includes('核验31份'))).toBe(true)
    expect(selected.some(unit => unit.text.includes('售后主管') || unit.text.includes('团队完成'))).toBe(false)
  })
  it('preserves the action-only behavior of old trace objects without the new facet', () => {
    const action = analyzeActionRequest('你本人做了哪些工作？')
    delete action.asksRole
    expect(matchesRequestedCandidateContent('我在YQ担任流程助理', action)).toBe(false)
    expect(matchesRequestedCandidateContent('我核验31份派工单', action)).toBe(true)
    expect(matchesRequestedCandidateContent('团队完成试运行', action)).toBe(false)
  })
})
