import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { currentPromptConfiguration, effectivePromptSnapshot, migratePromptConfiguration, revisePromptConfiguration } from '../src/shared/promptConfiguration'
import { upgradeIntentConfiguration } from '../src/shared/intentConfigurationUpgrade'
import { installNaturalAnswerScheme, legacyNaturalDefaultSnapshot, naturalDefaultSnapshot, NATURAL_SCHEME_ID, SPEECH_SUPPORT_DELIMITER } from '../src/shared/prompts/naturalAnswerPrompts'
import { assemblePrompt } from '../src/shared/promptAssembler'
import { parseSpeechSupport, SpeechStreamDecoder } from '../src/shared/speechAnswer'
import type { GenerateAnswerRequest } from '../src/shared/types'
import { FACT_FIRST_RULES, FACT_FIRST_RULES_V1, INTENT_RULES, INTENT_RULES_V1, INTENT_SUPPORT_RULES, INTENT_LEVEL_DELIVERY } from '../src/shared/prompts/intentAnswerStrategy'

const model = { providerId: 'mock', model: 'demo-interview-model', temperature: .25, maxOutputTokens: 900 }
const question = '我听下来这更像团队的结果，你个人那部分。'
const request: GenerateAnswerRequest = { requestId: 'intent', providerId: 'mock', question, role: '产品经理', stage: 'final', answerLength: 'brief', groundingLevel: 1,
  transcriptContext: '', evidence: [{ documentId: 'cv', documentName: '简历', documentType: 'resume', quote: '负责产品需求拆解与验证，并整理用户反馈。', score: 1 }], customInstructions: '', language: 'zh', framework: 'direct' }
function oldWorkspace() {
  const installed = installNaturalAnswerScheme(createPromptWorkspaceFromState(createDefaultState(), 1), model, undefined, 2)
  installed.currentSchemeId = NATURAL_SCHEME_ID
  installed.versions.at(-1)!.snapshot = legacyNaturalDefaultSnapshot(model)
  return migratePromptConfiguration(installed, 3).workspace
}

describe('intent strategy and safe, immutable configuration upgrade', () => {
  it('upgrades untouched v1 rules once without changing versions, model or disabled state', () => {
    const old = upgradeIntentConfiguration(oldWorkspace(), 4).workspace
    old.intentUpgradeVersion = 1
    const snapshot = currentPromptConfiguration(old)!.snapshot
    snapshot.naturalAnswer!.intentPolicyVersion = 1
    Object.assign(snapshot.modules.find((item) => item.id === 'interviewer-intent')!, { content: INTENT_RULES_V1, enabled: false })
    snapshot.modules.find((item) => item.id === 'fact-supplement')!.content = FACT_FIRST_RULES_V1
    const before = structuredClone(old)
    const upgraded = upgradeIntentConfiguration(old, 5).workspace
    const next = effectivePromptSnapshot(upgraded)
    expect(old).toEqual(before)
    expect(upgraded.versions).toEqual(before.versions)
    expect(upgraded.configuration!.revisions.slice(0, -1)).toEqual(before.configuration!.revisions)
    expect(next.modules.find((item) => item.id === 'interviewer-intent')).toMatchObject({ content: INTENT_RULES, enabled: false })
    expect(next.modules.find((item) => item.id === 'fact-supplement')?.content).toBe(FACT_FIRST_RULES)
    expect(next.naturalAnswer?.intentPolicyVersion).toBe(5)
    expect(next.model).toEqual(snapshot.model)
    expect(next.groundingPrompts).toEqual(snapshot.groundingPrompts)
    expect(upgradeIntentConfiguration(upgraded, 6).changed).toBe(false)
  })
  it('does not resurrect a v1 deleted intent or replace a user-authored fact rule', () => {
    const old = upgradeIntentConfiguration(oldWorkspace(), 4).workspace
    old.intentUpgradeVersion = 1
    const snapshot = currentPromptConfiguration(old)!.snapshot
    snapshot.naturalAnswer!.intentPolicyVersion = 1
    snapshot.modules = snapshot.modules.filter((item) => item.id !== 'interviewer-intent')
    Object.assign(snapshot.modules.find((item) => item.id === 'fact-supplement')!, { content: FACT_FIRST_RULES_V1, origin: 'user-custom' })
    const next = effectivePromptSnapshot(upgradeIntentConfiguration(old, 5).workspace)
    expect(next.modules.some((item) => item.id === 'interviewer-intent')).toBe(false)
    expect(next.modules.find((item) => item.id === 'fact-supplement')?.content).toBe(FACT_FIRST_RULES_V1)
  })
  it('uses distinct observable level instructions while preserving legacy defaults', () => {
    const current = naturalDefaultSnapshot(model)
    const historical = legacyNaturalDefaultSnapshot(model)
    expect(new Set(Object.values(INTENT_LEVEL_DELIVERY)).size).toBe(10)
    for (const preset of Object.values(current.groundingPrompts)) {
      expect(preset.description).toBe(INTENT_LEVEL_DELIVERY[preset.level])
      expect(preset.prompt).toContain(preset.description)
      expect(preset.prompt).toContain('窄追问、事实核验和闲聊')
      expect(preset.prompt).not.toBe(historical.groundingPrompts[preset.level].prompt)
    }
    expect(current.groundingPrompts[1].description).toContain('一个')
    expect(current.groundingPrompts[7].description).toContain('两条实质不同')
    expect(current.groundingPrompts[10].description).toContain('隐含前提')
  })
  it('distinguishes unconfirmed habits from future methods and requires the support tail', () => {
    expect(FACT_FIRST_RULES).toContain('不能证明本人没有参与')
    expect(FACT_FIRST_RULES).toContain('过去经过题有缺口时，不自动改成未来方案')
    expect(INTENT_SUPPORT_RULES).toContain('仍必须输出辅助区')
  })
  it('adds one revision, preserves originals and current scheme, and never re-upgrades a restored revision', () => {
    const old = oldWorkspace(), before = structuredClone(old)
    const result = upgradeIntentConfiguration(old, 10)
    expect(old).toEqual(before)
    expect(result.workspace.versions).toEqual(old.versions)
    expect(result.workspace.currentSchemeId).toBe(old.currentSchemeId)
    expect(result.workspace.configuration!.revisions.slice(0, old.configuration!.revisions.length)).toEqual(old.configuration!.revisions)
    expect(effectivePromptSnapshot(result.workspace).naturalAnswer?.supplementPolicy).toBe('facts-first-inference')
    expect(currentPromptConfiguration(result.workspace)?.notes).toContain('0.5.16')
    expect(upgradeIntentConfiguration(result.workspace, 11)).toEqual({ workspace: result.workspace, changed: false })
    const restored = revisePromptConfiguration(result.workspace, { schemeId: old.currentSchemeId, snapshot: effectivePromptSnapshot(old), notes: '主动恢复旧版' }, 12)
    expect(upgradeIntentConfiguration(restored).workspace).toEqual(restored)
  })
  it('preserves customized and disabled rules, deleted old modules, models and all ten custom prompts', () => {
    const old = oldWorkspace(), revision = currentPromptConfiguration(old)!
    revision.snapshot.modules.find((item) => item.id === 'fact-supplement')!.content = '我的自定义事实规则'
    revision.snapshot.modules.find((item) => item.id === 'chat-behavior')!.enabled = false
    revision.snapshot.modules = revision.snapshot.modules.filter((item) => item.id !== 'question-behavior')
    for (const preset of Object.values(revision.snapshot.groundingPrompts)) preset.prompt = `自定义档位${preset.level}`
    revision.snapshot.naturalAnswer!.supplementPolicy = 'facts-only'
    const next = effectivePromptSnapshot(upgradeIntentConfiguration(old).workspace)
    expect(next.modules.find((item) => item.id === 'fact-supplement')?.content).toBe('我的自定义事实规则')
    expect(next.modules.find((item) => item.id === 'chat-behavior')?.enabled).toBe(false)
    expect(next.modules.find((item) => item.id === 'question-behavior')).toBeUndefined()
    expect(next.groundingPrompts).toEqual(revision.snapshot.groundingPrompts)
    expect(next.model).toEqual(revision.snapshot.model)
    expect(next.naturalAnswer?.supplementPolicy).toBe('facts-only')
  })
  it('keeps intent visible/editable in chat and question, leaves deleted intent unsent, and separates inference from level', () => {
    const upgraded = upgradeIntentConfiguration(oldWorkspace()).workspace
    const meanings = []
    for (let level = 1; level <= 10; level++) {
      const assembly = assemblePrompt(upgraded, { ...request, groundingLevel: level as GenerateAnswerRequest['groundingLevel'], interactionMode: level % 2 ? 'chat' : 'question' })
      expect(assembly.modules.find((item) => item.id === 'interviewer-intent')).toMatchObject({ included: true, editable: true })
      expect(assembly.modules.find((item) => item.id === 'runtime-output')?.content).toContain('不补造已经发生')
      meanings.push(assembly.modules.find((item) => item.id === `grounding-level-${level}`)!.content)
    }
    expect(new Set(meanings).size).toBe(10)
    const snapshot = effectivePromptSnapshot(upgraded); snapshot.modules = snapshot.modules.filter((item) => item.id !== 'interviewer-intent')
    const changed = revisePromptConfiguration(upgraded, { schemeId: upgraded.currentSchemeId, snapshot })
    expect(assemblePrompt(changed, request).modules.find((item) => item.id === 'interviewer-intent')?.included).toBe(false)
    expect(naturalDefaultSnapshot(model).naturalAnswer?.supplementPolicy).toBe('facts-first-inference')
  })
  it('parses a concise sourced interpretation only after prose and never displays auxiliary JSON as speech', () => {
    const intent = { act: 'challenge', focus: '区分个人贡献与团队结果', questionQuote: '你个人那部分' }
    const raw = JSON.stringify({ citations: [1], supplements: [], intent })
    const decoder = new SpeechStreamDecoder(request, 'facts-first-inference')
    expect(decoder.push('我个人负责的是需求拆解和验证。')).toContain('我个人负责')
    expect(decoder.push(SPEECH_SUPPORT_DELIMITER + raw)).not.toContain('intent')
    expect(decoder.finish().support.intent).toEqual(intent)
    expect(parseSpeechSupport(JSON.stringify({ citations: [], supplements: [], intent: { ...intent, questionQuote: '不存在的语气证据' } }), request).intent).toBeUndefined()
  })
  it('does not validate newly invented past actions under method-only permission', () => {
    const supplement = { text: '我会先把问题归类，再确定验证顺序。', anchor: '负责产品需求拆解与验证', kind: 'method', reason: '结合已知职责给出未来方案' }
    const valid = parseSpeechSupport(JSON.stringify({ citations: [1], supplements: [supplement] }), request, 'facts-first-inference')
    expect(valid.status).toBe('complete'); expect(valid.supplements[0].kind).toBe('method')
    const invalid = parseSpeechSupport(JSON.stringify({ citations: [1], supplements: [{ ...supplement, kind: 'action', text: '我当时带领团队重做了系统。' }] }), request, 'facts-first-inference')
    expect(invalid.status).toBe('invalid'); expect(invalid.supplements).toHaveLength(0)
  })
})
