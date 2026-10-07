import { describe, expect, it } from 'vitest'
import { answerDraftScope, restoreAnswerDraft, saveAnswerDraft, validateAnswerDraft } from '../src/shared/answerDraft'
import { cancelPracticeSession, createPracticeSession, recordPracticeResponse, startPracticeSession } from '../src/shared/practice'
import { beginSimulationAnswer, cancelSimulationSession, createSimulationSession, pauseSimulationSession, prepareSimulationSession,
  recoverSimulationSession, resumeSimulationSession, skipSimulationQuestion, startSimulationSession, submitSimulationAnswer, validateSimulationSession } from '../src/shared/simulationRuntime'
import type { AnswerDraftContent, PracticePlan } from '../src/shared/types'
import { runtimePlan, RUNTIME_NOW as NOW } from './fixtures/simulationRuntime'
import { createDefaultState } from '../src/shared/defaults'
import { createDataBackup, parseDataBackup, serializeDataBackup } from '../src/shared/dataBackup'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'

const content: AnswerDraftContent = { text: '我负责需求拆解。\n随后逐项核验上线结果，提升 20%。', partialText: '', inputMode: 'manual', voiceRecorded: false, requiresReview: false }
const practicePlan: PracticePlan = {
  id: 'plan-draft', projectId: 'project-draft', projectSnapshotId: 'snapshot-draft', primaryDirection: '协作',
  recommendedCardIds: [], confirmedCardIds: [], questionCount: 3, answerLength: 'standard', usePreviousWeakQuestions: false,
  previousWeakDimensions: [], createdAt: NOW,
  questions: [1, 2, 3].map((order) => ({ id: `q-${order}`, order, text: '说明一次协作经历', mainDirection: '协作',
    sources: [{ type: 'general-intent', sourceId: 'collaboration', label: '通用协作', detail: '限定通用意图' }], capabilityCardIds: [], evaluationDimensions: ['行动'] }))
}
const directed = () => startPracticeSession(createPracticeSession(practicePlan, NOW), NOW + 10)
const simulation = () => beginSimulationAnswer(startSimulationSession(prepareSimulationSession(
  createSimulationSession(runtimePlan(), {}, NOW), NOW + 10), NOW + 20), NOW + 30)

describe('unsubmitted answer drafts', () => {
  it('round-trips exact manual text without creating a completed response', () => {
    const session = directed()
    const saved = saveAnswerDraft(session, answerDraftScope(session)!, content, NOW + 50)
    const restored = JSON.parse(JSON.stringify(saved)) as typeof saved
    expect(restoreAnswerDraft(restored.answerDraft)).toEqual(content)
    expect(restored.responses).toEqual([])
    expect(validateAnswerDraft(restored)).toEqual([])
    expect(session.answerDraft).toBeUndefined()
  })
  it('restores voice and provisional text as manual input requiring review, not resumed audio', () => {
    const session = simulation()
    const saved = saveAnswerDraft(session, answerDraftScope(session)!, { ...content, inputMode: 'voice', voiceRecorded: true, partialText: '尚未确认的尾句' }, NOW + 50)
    expect(restoreAnswerDraft(saved.answerDraft)).toEqual({ ...content, text: `${content.text} 尚未确认的尾句`, requiresReview: true })
    expect(saved.questionRuns[0].answerTurns).toHaveLength(0)
  })
  it('blocks submitting a recovered draft until explicit review was saved', () => {
    const session = simulation()
    const pending = saveAnswerDraft(session, answerDraftScope(session)!, { ...content, requiresReview: true }, NOW + 50)
    const input = { actualAnswer: content.text, inputMode: 'manual' as const, voiceRecorded: false }
    expect(() => submitSimulationAnswer(pending, input, NOW + 60)).toThrow('核对')
    const confirmed = saveAnswerDraft(pending, answerDraftScope(pending)!, content, NOW + 70)
    expect(submitSimulationAnswer(confirmed, input, NOW + 80).answerDraft).toBeUndefined()
    const practice = directed()
    const p = saveAnswerDraft(practice, answerDraftScope(practice)!, { ...content, requiresReview: true }, NOW + 50)
    expect(() => recordPracticeResponse(p, input, NOW + 60)).toThrow('核对')
  })
  it('rejects a delayed save for a previous question or another session', () => {
    const session = directed()
    const scope = answerDraftScope(session)!
    const next = recordPracticeResponse(session, { actualAnswer: content.text, inputMode: 'manual' }, NOW + 50)
    expect(saveAnswerDraft(next, scope, content, NOW + 60)).toBe(next)
    const other = { ...session, id: 'other-session' }
    expect(saveAnswerDraft(other, scope, content, NOW + 60)).toBe(other)
  })
  it('separates a follow-up turn from the previous main-answer draft', () => {
    const session = simulation()
    const scope = answerDraftScope(session)!
    const evaluated = submitSimulationAnswer(session, { actualAnswer: content.text, inputMode: 'manual', voiceRecorded: false }, NOW + 50)
    const next = { ...evaluated, state: 'ANSWERING' as const }
    expect(answerDraftScope(next)).not.toBe(scope)
    expect(saveAnswerDraft(next, scope, content, NOW + 60)).toBe(next)
  })
  it('preserves current question, turn and text through pause and restart', () => {
    const session = simulation()
    const saved = saveAnswerDraft(session, answerDraftScope(session)!, content, NOW + 50)
    const paused = pauseSimulationSession(saved, NOW + 100)
    const recovered = recoverSimulationSession(JSON.parse(JSON.stringify(paused)), NOW + 1_000)
    const resumed = resumeSimulationSession(recovered, NOW + 2_000)
    expect(answerDraftScope(resumed)).toBe(answerDraftScope(saved))
    expect(resumed.answerDraft).toEqual(saved.answerDraft)
    expect(resumed.questionRuns[0].answerTurns).toHaveLength(0)
    expect(validateSimulationSession(resumed)).toEqual([])
  })
  it('persists empty edits so cleared text cannot reappear', () => {
    const session = directed()
    const saved = saveAnswerDraft(session, answerDraftScope(session)!, content, NOW + 50)
    const cleared = saveAnswerDraft(saved, answerDraftScope(saved)!, { ...content, text: '' }, NOW + 60)
    expect(restoreAnswerDraft(cleared.answerDraft).text).toBe('')
  })
  it('does not demand transcript review for cancelled startup with no captured text', () => {
    const session = directed()
    const saved = saveAnswerDraft(session, answerDraftScope(session)!, { ...content, text: '', inputMode: 'voice' }, NOW + 50)
    expect(restoreAnswerDraft(saved.answerDraft).requiresReview).toBe(false)
    expect(restoreAnswerDraft({ ...saved.answerDraft!, requiresReview: true }).requiresReview).toBe(true)
    expect(restoreAnswerDraft({ ...saved.answerDraft!, text: '真实语音文字' }).requiresReview).toBe(true)
  })
  it('round-trips both kinds of draft in the full backup without completing them', () => {
    const state = createDefaultState()
    const p = directed()
    const s = simulation()
    state.practiceSessions = [saveAnswerDraft(p, answerDraftScope(p)!, content, NOW + 50)]
    state.simulationPlans = [runtimePlan()]
    state.simulationSessions = [pauseSimulationSession(saveAnswerDraft(s, answerDraftScope(s)!, content, NOW + 50), NOW + 60)]
    const backup = createDataBackup(state, createPromptWorkspaceFromState(state), '0.5.5')
    const restored = parseDataBackup(JSON.parse(serializeDataBackup(backup))).state
    expect(restored.practiceSessions[0].answerDraft).toEqual(state.practiceSessions[0].answerDraft)
    expect(restored.simulationSessions[0].answerDraft).toEqual(state.simulationSessions[0].answerDraft)
    expect(restored.practiceSessions[0].responses).toEqual([])
    expect(restored.simulationSessions[0].questionRuns[0].answerTurns).toEqual([])
  })
  it('clears drafts on submit, skip or cancel and never converts them into actual answers', () => {
    const session = simulation()
    const saved = saveAnswerDraft(session, answerDraftScope(session)!, content, NOW + 50)
    for (const discarded of [skipSimulationQuestion(saved, NOW + 60), cancelSimulationSession(saved, NOW + 60)]) {
      expect(discarded.answerDraft).toBeUndefined()
      expect(discarded.questionRuns[0].answerTurns).toHaveLength(0)
    }
    const practice = directed()
    const p = saveAnswerDraft(practice, answerDraftScope(practice)!, content, NOW + 50)
    expect(recordPracticeResponse(p, { actualAnswer: content.text, inputMode: 'manual' }, NOW + 60).answerDraft).toBeUndefined()
    expect(cancelPracticeSession(p, NOW + 60).responses).toEqual([])
    expect(cancelPracticeSession(p, NOW + 60).answerDraft).toBeUndefined()
  })
  it('rejects malformed metadata without backfilling legacy sessions', () => {
    const session = simulation()
    expect(validateAnswerDraft(session)).toEqual([])
    expect(restoreAnswerDraft(undefined).text).toBe('')
    const saved = saveAnswerDraft(session, answerDraftScope(session)!, content, NOW + 50)
    for (const patch of [{ savedAt: NaN }, { savedAt: NOW + 100 }, { questionId: 'unknown' }, { turnIndex: -1 }, { text: null }]) {
      expect(validateAnswerDraft({ ...saved, answerDraft: { ...saved.answerDraft!, ...patch } } as typeof saved)).not.toEqual([])
    }
  })
})
