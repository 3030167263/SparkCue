import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { createAnswerDimensionRubric } from '../src/shared/answerEvaluation'
import { answerEvaluationContextKey, confirmedEvaluationCardContext, parseAnswerQualityObservations, practiceAnswerEvidence, validateAnswerEvaluationTrace, validatePracticeAnswerEvaluation } from '../src/shared/answerEvaluationContext'
import { createPracticePlan, createPracticeSession, recordPracticeResponse, startPracticeSession, cancelPracticeSession } from '../src/shared/practice'
import { applySimulationEvaluation, beginSimulationAnswer, createSimulationSession, prepareSimulationSession, startSimulationSession, submitSimulationAnswer, validateSimulationSession, failSimulationEvaluation, retrySimulationEvaluation, retrySimulationFailureSave } from '../src/shared/simulationRuntime'
import { answerEvaluationReply, recordPracticeEvaluationFailure, unwrapAnswerEvaluationReply, answerEvaluationFailureFromError } from '../src/shared/answerEvaluationFailure'
import { coverageCandidate, runtimePlan, RUNTIME_NOW as NOW } from './fixtures/simulationRuntime'
import type { AnswerDimensionRubric, InterviewProject, PersistedState, PracticeCardSnapshot, ProviderProfile, SimulationSession, StructuredModelRequestTrace } from '../src/shared/types'

const runtime = vi.hoisted(() => ({ state: undefined as PersistedState | undefined, secret: undefined as string | undefined }))
vi.mock('../src/main/services/storage', () => ({ loadState: async () => structuredClone(runtime.state), getSecret: async () => runtime.secret }))
import { evaluateSimulationAnswer, parseSimulationEvaluationPayload } from '../src/main/services/simulationEvaluation'
import { coachPracticeQuestion, parsePracticeAiCoachPayload } from '../src/main/services/practiceCoach'
import { prepareStructuredModelRequest, requestStructuredModel } from '../src/main/services/structuredModel'

const MAIN = '我负责需求分析，整理了用户反馈，并说明具体问题。'
const FOLLOW = '研发同事负责上线，我没有开发权限；整体结果是团队成果，不能全部归功于我。'
const provider: ProviderProfile = { id: 'unit-grade', name: '合成协议模型', kind: 'openai-compatible', endpoint: 'https://fixture.invalid/v1/chat/completions', model: 'unit-grader', enabled: true, temperature: .25, maxOutputTokens: 900 }
const project = { id: 'p', currentSnapshotId: 's', companyName: '合成公司', targetRole: '产品经理', links: { practiceSessionIds: [], preparationTaskIds: [] } } as unknown as InterviewProject

function evaluating(): SimulationSession {
  const plan = runtimePlan()
  plan.questions.forEach((question) => { question.evaluationDimensions = question.evaluationDimensions.map((dimension) => ({ ...dimension, evaluationRubric: createAnswerDimensionRubric({ dimensionId: dimension.id, label: dimension.label }) })) })
  let session = startSimulationSession(prepareSimulationSession(createSimulationSession(plan, {}, NOW), NOW + 1), NOW + 2)
  session = beginSimulationAnswer(session, NOW + 3)
  session = submitSimulationAnswer(session, { actualAnswer: MAIN, inputMode: 'manual', voiceRecorded: false }, NOW + 4)
  session = applySimulationEvaluation(session, coverageCandidate(session, { 'role-clarity': 'missing', 'action-specificity': 'sufficient', 'result-evidence': 'sufficient' }), NOW + 5)
  session = beginSimulationAnswer(session, NOW + 6)
  return submitSimulationAnswer(session, { actualAnswer: FOLLOW, inputMode: 'manual', voiceRecorded: false }, NOW + 7)
}
function quality(rubrics: AnswerDimensionRubric[], turnId: string, quote: string, status = 'fulfilled') {
  return rubrics.map((rubric) => ({ dimensionId: rubric.dimensionId, criteria: rubric.criteria.map((criterion) => ({
    criterionId: criterion.id, status, evidence: [{ answerTurnId: turnId, quote }], reason: '合成测试观察，不代表真实模型质量。', improvement: status === 'fulfilled' ? '' : '补充具体依据'
  })) }))
}
function simulationPayload(session = runtime.state!.simulationSessions[0], status = 'fulfilled') {
  const question = session.planSnapshot.questions[session.currentQuestionIndex]
  const turns = session.questionRuns[session.currentQuestionIndex].answerTurns
  const turn = turns.at(-1)!
  return { dimensions: question.evaluationDimensions.map((dimension) => ({ dimensionId: dimension.id, coverage: 'sufficient', evidenceQuote: turn.actualAnswer, missingContent: '', followUpSuggestion: '', followUpIntent: '' })),
    newFacts: [], quality: quality(question.evaluationDimensions.flatMap((item) => item.evaluationRubric ? [item.evaluationRubric] : []), turn.id, turn.actualAnswer, status) }
}
function envelope(value: unknown, kind = provider.kind) {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return new Response(JSON.stringify(kind === 'anthropic' ? { content: [{ text }] } : kind === 'gemini' ? { candidates: [{ content: { parts: [{ text }] } }] } : { choices: [{ message: { content: text } }] }))
}
function directed() {
  const plan = createPracticePlan({ project, primaryDirection: '问题分析', cards: [], capabilities: [], questionCount: 3, answerLength: 'standard', usePreviousWeakQuestions: false, previousSessions: [] }, NOW)
  const session = cancelPracticeSession(recordPracticeResponse(startPracticeSession(createPracticeSession(plan, NOW + 1), NOW + 2), { actualAnswer: MAIN, followUpAnswer: FOLLOW, inputMode: 'manual' }, NOW + 3), NOW + 4)
  runtime.state!.practiceSessions = [session]
  return session
}
function directedPayload() {
  const session = runtime.state!.practiceSessions[0]
  const question = session.plan.questions[0]
  const turns = practiceAnswerEvidence(question, session.responses[0])
  return { strengths: [{ point: '说明了团队与本人工作的边界', evidenceQuote: FOLLOW }], improvements: [], quality: quality(question.evaluationRubrics!, turns.at(-1)!.id, FOLLOW) }
}
beforeEach(() => {
  runtime.secret = 'unit-fixture-only-key'
  runtime.state = structuredClone(createDefaultState())
  runtime.state.providers.push({ ...provider }); runtime.state.settings.activeProviderId = provider.id
  runtime.state.simulationSessions = [evaluating()]
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('failed evaluation transparency and immutable recovery', () => {
  const attempt = () => {
    const session = runtime.state!.simulationSessions[0]
    return answerEvaluationReply(() => evaluateSimulationAnswer({ sessionId: session.id, answerTurnId: session.questionRuns[0].answerTurns.at(-1)!.id }))
  }
  it('missing key preserves a prepared preview without claiming a model call', async () => {
    runtime.secret = undefined
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock)
    const reply = await attempt()
    expect(reply.ok).toBe(false)
    if (reply.ok) throw new Error('expected failure')
    expect(reply.failure.trace?.status).toBe('failed')
    expect(reply.failure.trace?.requests).toEqual([])
    expect(reply.failure.trace?.preview.messages[0].content).toContain(FOLLOW)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it.each(['http', 'network', 'format'] as const)('retains attempted %s requests without a successful candidate or leaked key', async (kind) => {
    const before = JSON.stringify(runtime.state)
    const fetchMock = vi.fn(async () => { if (kind === 'network') throw new Error('network unit-fixture-only-key')
      return kind === 'http' ? new Response('unit-fixture-only-key rejected', { status: 401 }) : envelope('not-json') })
    vi.stubGlobal('fetch', fetchMock)
    const reply = await attempt()
    if (reply.ok) throw new Error('expected failure')
    expect(reply.failure.trace?.requests).toHaveLength(kind === 'format' ? 2 : 1)
    expect(reply.failure.trace?.preview).toEqual(reply.failure.trace?.requests[0])
    expect(JSON.stringify(reply)).not.toContain('unit-fixture-only-key')
    expect(JSON.stringify(runtime.state)).toBe(before)
  })
  it('plain validation failure has no invented request and round-trips through the envelope', async () => {
    const reply = await answerEvaluationReply(() => evaluateSimulationAnswer({ sessionId: 'missing', answerTurnId: 'missing' }))
    if (reply.ok) throw new Error('expected failure')
    expect(reply.failure.trace).toBeUndefined()
    try { unwrapAnswerEvaluationReply(JSON.parse(JSON.stringify(reply))) } catch (error) {
      expect(answerEvaluationFailureFromError(error)).toEqual(reply.failure)
    }
  })
  it('simulation failure/retry preserves answers and successful observations; history validates after JSON restart', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('fixture', { status: 503 })))
    const reply = await attempt(); if (reply.ok) throw new Error('expected failure')
    const session = runtime.state!.simulationSessions[0], beforeRun = structuredClone(session.questionRuns[0])
    const failed = failSimulationEvaluation(session, reply.failure.message, 'model-failed', Date.now(), reply.failure)
    expect(failed.state).toBe('ERROR')
    expect(failed.questionRuns[0].answerTurns).toEqual(beforeRun.answerTurns)
    expect(failed.questionRuns[0].modelCandidates).toEqual(beforeRun.modelCandidates)
    expect(failed.questionRuns[0].qualityAssessments).toEqual(beforeRun.qualityAssessments)
    const restored = JSON.parse(JSON.stringify(failed))
    expect(validateSimulationSession(restored)).toEqual([])
    expect(retrySimulationEvaluation(restored).questionRuns[0].evaluationFailures).toEqual([reply.failure])
    const retried = retrySimulationEvaluation(restored)
    expect(failSimulationEvaluation(retried, reply.failure.message, 'model-failed', Date.now(), reply.failure).questionRuns[0].evaluationFailures).toHaveLength(1)
  })
  it('retrying simulation failure persistence merges current metadata and rejects changed answers or snapshots', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('fixture', { status: 503 })))
    const reply = await attempt(); if (reply.ok) throw new Error('expected failure')
    const session = runtime.state!.simulationSessions[0]
    const pending = failSimulationEvaluation(session, reply.failure.message, 'model-failed', NOW + 30, reply.failure)
    const latest = { ...session, updatedAt: NOW + 40, elapsedMs: 77 }
    const saved = retrySimulationFailureSave(latest, pending, NOW + 50)
    expect(saved.elapsedMs).toBe(77)
    expect(saved.questionRuns[0].evaluationFailures).toEqual([reply.failure])
    expect(saved.questionRuns[0].answerTurns).toEqual(session.questionRuns[0].answerTurns)
    for (const mutate of [
      (changed: SimulationSession) => { changed.questionRuns[0].answerTurns[0].actualAnswer += '更正' },
      (changed: SimulationSession) => { changed.planSnapshot.questions[0].question += '更正' },
      (changed: SimulationSession) => { changed.id = 'another-session' }
    ]) {
      const changed = structuredClone(latest); mutate(changed)
      expect(() => retrySimulationFailureSave(changed, pending)).toThrow(/变化/u)
    }
  })
  it('directed failure preserves an existing coach and caps history at five', async () => {
    const session = directed(), question = session.plan.questions[0]
    vi.stubGlobal('fetch', vi.fn(async () => envelope(directedPayload())))
    session.reviews[0].aiCoach = await coachPracticeQuestion({ sessionId: session.id, questionId: question.id })
    runtime.state!.practiceSessions = [structuredClone(session)]
    const oldCoach = structuredClone(session.reviews[0].aiCoach), oldResponses = structuredClone(session.responses)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('fixture', { status: 429 })))
    const reply = await answerEvaluationReply(() => coachPracticeQuestion({ sessionId: session.id, questionId: question.id }))
    if (reply.ok) throw new Error('expected failure')
    let failed = session
    for (let index = 0; index < 7; index++) failed = recordPracticeEvaluationFailure(failed, question.id, { ...reply.failure, createdAt: index })
    expect(failed.reviews[0].evaluationFailures).toHaveLength(5)
    expect(failed.reviews[0].evaluationFailures![0].createdAt).toBe(2)
    expect(failed.reviews[0].aiCoach).toEqual(oldCoach)
    expect(failed.responses).toEqual(oldResponses)
    const duplicate = recordPracticeEvaluationFailure(failed, question.id, failed.reviews[0].evaluationFailures!.at(-1)!)
    expect(duplicate.reviews[0].evaluationFailures).toEqual(failed.reviews[0].evaluationFailures)
    expect(validatePracticeAnswerEvaluation(JSON.parse(JSON.stringify(failed)))).toEqual([])
    const changed = structuredClone(failed); changed.responses[0].actualAnswer += '更正'
    expect(() => recordPracticeEvaluationFailure(changed, question.id, reply.failure)).toThrow(/过期/u)
  })
  it('rejects secret/extra fields, forged sources and failed traces attached to successful evaluations', async () => {
    const session = directed(), question = session.plan.questions[0]
    vi.stubGlobal('fetch', vi.fn(async () => new Response('fixture', { status: 500 })))
    const reply = await answerEvaluationReply(() => coachPracticeQuestion({ sessionId: session.id, questionId: question.id }))
    if (reply.ok) throw new Error('expected failure')
    for (const mutate of [
      (failure: typeof reply.failure) => { Object.assign(failure, { Authorization: 'fixture' }) },
      (failure: typeof reply.failure) => { failure.trace!.preview.providerRequest.body.password = 'fixture' },
      (failure: typeof reply.failure) => { failure.trace!.questionId = 'other' },
      (failure: typeof reply.failure) => { failure.trace!.status = 'model' }
    ]) {
      const failure = structuredClone(reply.failure); mutate(failure)
      expect(() => recordPracticeEvaluationFailure(session, question.id, failure)).toThrow()
    }
    expect(validateAnswerEvaluationTrace(reply.failure.trace, 'directed', question.id, question.text,
      practiceAnswerEvidence(question, session.responses[0]), question.evaluationRubrics!)).not.toEqual([])
  })
})

describe('cumulative grading service and transparent model transport', () => {
  it.each(['openai-compatible', 'anthropic', 'gemini'] as const)('sends the same %s body saved in the trace; evidence includes both turns', async (kind) => {
    runtime.state!.providers.find((item) => item.id === provider.id)!.kind = kind
    const fetchMock = vi.fn(async (_url: unknown, _options: RequestInit) => envelope(simulationPayload(), kind)); vi.stubGlobal('fetch', fetchMock)
    const session = runtime.state!.simulationSessions[0]
    const result = await evaluateSimulationAnswer({ sessionId: session.id, answerTurnId: session.questionRuns[0].answerTurns.at(-1)!.id })
    const trace = result.candidate.evaluationTrace!
    expect(trace.requests).toHaveLength(1)
    expect(trace.preview).toEqual(trace.requests[0])
    expect(trace.requests[0].providerRequest.body).toEqual(JSON.parse(fetchMock.mock.calls[0][1].body as string))
    expect(trace.preview.messages[0].content).toContain(MAIN); expect(trace.preview.messages[0].content).toContain(FOLLOW)
    expect(trace.answerTurnIds).toHaveLength(2)
    expect(JSON.stringify(trace)).not.toContain('unit-fixture-only-key')
    const next = applySimulationEvaluation(session, result.candidate, NOW + 20)
    expect(next.questionRuns[0].qualityAssessments?.every((item) => item.level === 'strong')).toBe(true)
    expect(next.questionRuns[0].qualityAssessments?.[0].criteria[0].evidence[0].answerTurnId).toBe(session.questionRuns[0].answerTurns.at(-1)!.id)
    expect(JSON.parse(JSON.stringify(next)).questionRuns[0].modelCandidates.at(-1).evaluationTrace).toEqual(trace)
  })
  it('requires new quality fields and repairs malformed output only once', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(envelope({ dimensions: [], newFacts: [] })).mockResolvedValueOnce(envelope(simulationPayload()))
    vi.stubGlobal('fetch', fetchMock)
    const session = runtime.state!.simulationSessions[0]
    const result = await evaluateSimulationAnswer({ sessionId: session.id, answerTurnId: session.questionRuns[0].answerTurns.at(-1)!.id })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.candidate.evaluationTrace?.requests.map((item) => item.purpose)).toEqual(['模拟回答评估', '模拟回答评估 · 格式修正'])
  })
  it('does not repair authentication/network failures into another billable request', async () => {
    const fetchMock = vi.fn(async () => new Response('unit-fixture-only-key invalid', { status: 401 })); vi.stubGlobal('fetch', fetchMock)
    const session = runtime.state!.simulationSessions[0]
    await expect(evaluateSimulationAnswer({ sessionId: session.id, answerTurnId: session.questionRuns[0].answerTurns.at(-1)!.id })).rejects.toThrow(/401/u)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
  it('stops after the only format repair fails, without persisting a grade', async () => {
    const fetchMock = vi.fn(async () => envelope('not-json')); vi.stubGlobal('fetch', fetchMock)
    const session = runtime.state!.simulationSessions[0]
    await expect(evaluateSimulationAnswer({ sessionId: session.id, answerTurnId: session.questionRuns[0].answerTurns.at(-1)!.id })).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(runtime.state!.simulationSessions[0].questionRuns[0].qualityAssessments?.[0].source).toBe('local-unassessed')
  })
  it.each(['answer', 'cancelled'] as const)('rejects a late evaluation after %s changes', async (change) => {
    const payload = simulationPayload()
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (change === 'answer') runtime.state!.simulationSessions[0].questionRuns[0].answerTurns[0].actualAnswer += '更正'
      else runtime.state!.simulationSessions[0].state = 'CANCELLED'
      return envelope(payload)
    }))
    const session = runtime.state!.simulationSessions[0]
    await expect(evaluateSimulationAnswer({ sessionId: session.id, answerTurnId: session.questionRuns[0].answerTurns.at(-1)!.id })).rejects.toThrow(/过期评价/u)
  })
  it('freezes the selected model for in-flight evaluation; changes apply to the next request', async () => {
    const payload = simulationPayload()
    vi.stubGlobal('fetch', vi.fn(async () => {
      runtime.state!.providers.find((item) => item.id === provider.id)!.model = 'changed-model'
      return envelope(payload)
    }))
    const session = runtime.state!.simulationSessions[0]
    const result = await evaluateSimulationAnswer({ sessionId: session.id, answerTurnId: session.questionRuns[0].answerTurns.at(-1)!.id })
    expect(result.candidate.model).toBe(provider.model)
    expect(result.candidate.evaluationTrace?.preview.providerRequest.model).toBe(provider.model)
  })
  it('Mock never awards a quality grade or claims a model call', async () => {
    runtime.state!.settings.activeProviderId = 'mock'
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock)
    const session = runtime.state!.simulationSessions[0]
    const result = await evaluateSimulationAnswer({ sessionId: session.id, answerTurnId: session.questionRuns[0].answerTurns.at(-1)!.id })
    expect(result.candidate.evaluationTrace?.requests).toEqual([])
    expect(result.candidate.evaluationTrace?.status).toBe('local-unassessed')
    expect(applySimulationEvaluation(session, result.candidate).questionRuns[0].qualityAssessments?.every((item) => item.level === 'insufficient')).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('does not silently choose another provider when the selected one is disabled', async () => {
    runtime.state!.providers.find((item) => item.id === provider.id)!.enabled = false
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock)
    const session = runtime.state!.simulationSessions[0]
    await expect(evaluateSimulationAnswer({ sessionId: session.id, answerTurnId: session.questionRuns[0].answerTurns.at(-1)!.id })).rejects.toThrow(/已启用/u)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('old plans retain coverage evaluation without fabricating a new grading history', async () => {
    const session = runtime.state!.simulationSessions[0]
    session.planSnapshot.questions[0].evaluationDimensions.forEach((item) => { delete item.evaluationRubric })
    const payload = simulationPayload(); delete (payload as { quality?: unknown }).quality
    vi.stubGlobal('fetch', vi.fn(async () => envelope(payload)))
    const result = await evaluateSimulationAnswer({ sessionId: session.id, answerTurnId: session.questionRuns[0].answerTurns.at(-1)!.id })
    expect(result.candidate.qualityObservations).toBeUndefined()
    expect(result.candidate.evaluationTrace?.preview.messages[0].content).not.toContain('锁定等级标准 rubrics')
  })
  it('directed coaching now evaluates submitted main and follow-up rather than the old main-only review', async () => {
    const session = directed()
    const fetchMock = vi.fn(async (_url: unknown, _options: RequestInit) => envelope(directedPayload())); vi.stubGlobal('fetch', fetchMock)
    const result = await coachPracticeQuestion({ sessionId: session.id, questionId: session.plan.questions[0].id })
    expect(result.strengths[0].evidenceQuote).toBe(FOLLOW)
    expect(result.qualityAssessments?.every((item) => item.level === 'strong')).toBe(true)
    expect(result.evaluationTrace?.preview.messages[0].content).toContain(MAIN)
    expect(result.evaluationTrace?.preview.messages[0].content).toContain(FOLLOW)
    expect(result.evaluationTrace?.requests).toHaveLength(1)
    expect(result.evaluationTrace?.requests[0].providerRequest.body).toEqual(JSON.parse(fetchMock.mock.calls[0][1].body as string))
    expect(session.reviews[0].actualAnswer).toBe(MAIN) // Legacy comparison invariant retained.
  })
  it('does not return directed grades after the saved answer changes mid-request', async () => {
    const session = directed(); const payload = directedPayload()
    vi.stubGlobal('fetch', vi.fn(async () => { runtime.state!.practiceSessions[0].responses[0].followUpAnswer = '已更正'; return envelope(payload) }))
    await expect(coachPracticeQuestion({ sessionId: session.id, questionId: session.plan.questions[0].id })).rejects.toThrow(/过期建议/u)
  })
  it('does not accept a stitched coaching quote spanning two turns', () => {
    const session = directed(); const question = session.plan.questions[0]
    const turns = practiceAnswerEvidence(question, session.responses[0])
    expect(() => parsePracticeAiCoachPayload(JSON.stringify({ strengths: [{ point: '说明边界', evidenceQuote: `${MAIN}\n${FOLLOW}` }], improvements: [] }), `${MAIN}\n${FOLLOW}`, [], turns)).toThrow(/逐字证据/u)
  })
  it('bounds raw contexts without silently truncating and handles cancellation before sending', async () => {
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock)
    expect(() => prepareStructuredModelRequest(provider, 'x'.repeat(80_001), '测试评价')).toThrow(/未静默截断/u)
    await expect(requestStructuredModel(provider, 'fixture', 'test', '测试评价', 900, { signal: AbortSignal.abort() })).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('redacts endpoint query keys, exact secret echoes and unknown payload fields', async () => {
    const traces: StructuredModelRequestTrace[] = []
    const secret = 'unit-fixture-only-key'
    const fetchMock = vi.fn(async (_url: unknown, _options: RequestInit) => envelope(`ok ${secret}`)); vi.stubGlobal('fetch', fetchMock)
    const result = await requestStructuredModel({ ...provider, endpoint: `${provider.endpoint}?api_key=${secret}` }, secret, `context ${secret}`, '合成测试', 900, { onPrepared: (trace) => traces.push(trace) })
    expect(JSON.stringify(traces)).not.toContain(secret)
    expect(result).not.toContain(secret)
    expect(fetchMock.mock.calls[0][1].body).not.toContain(secret)
    const standard = createAnswerDimensionRubric({ dimensionId: 'role-clarity', label: '角色清晰度' })
    const rows = quality([standard], 't', MAIN).map((item) => ({ ...item, score: 100, apiKey: secret }))
    expect(JSON.stringify(parseAnswerQualityObservations(rows, [standard]))).not.toMatch(/apiKey|score|unit-fixture/u)
  })
  it('accepts old parser contracts but requires grading dimensions for new snapshots', () => {
    expect(parseSimulationEvaluationPayload('{"dimensions":[],"newFacts":[]}', [])).toEqual({ dimensions: [], newFacts: [] })
    const standard = createAnswerDimensionRubric({ dimensionId: 'role-clarity', label: '角色清晰度' })
    expect(() => parseSimulationEvaluationPayload('{"dimensions":[],"newFacts":[]}', [], [standard])).toThrow(/质量评价/u)
    expect(() => parseAnswerQualityObservations([{ dimensionId: 'foreign', criteria: [] }], [standard])).toThrow(/未知/u)
  })
  it('requires an explicit/legacy recorded follow-up and markers change with edits', () => {
    const session = directed(); const question = session.plan.questions[0]; const response = session.responses[0]
    const turns = practiceAnswerEvidence(question, response)
    expect(turns).toHaveLength(2)
    expect(practiceAnswerEvidence(question, { ...response, followUpAsked: false })).toHaveLength(1)
    expect(answerEvaluationContextKey(question.text, turns, question.evaluationRubrics!)).not.toBe(answerEvaluationContextKey(question.text, [{ ...turns[0], actualAnswer: '更正' }], question.evaluationRubrics!))
  })
  it('replaces a historical high grade when a follow-up withdraws or disputes the earlier claim', () => {
    const session = runtime.state!.simulationSessions[0]
    const run = session.questionRuns[0], question = session.planSnapshot.questions[0]
    const rubrics = question.evaluationDimensions.map((dimension) => dimension.evaluationRubric!)
    const candidate = { ...coverageCandidate(session, { 'role-clarity': 'missing' }), source: 'model' as const,
      answerContextKey: answerEvaluationContextKey(question.question, run.answerTurns, rubrics),
      qualityObservations: parseAnswerQualityObservations(quality(rubrics, run.answerTurns[0].id, MAIN).map((item, index) => index === 0 ? item : {
        ...item, criteria: item.criteria.map((criterion) => ({ ...criterion, status: 'partial', improvement: '继续说明具体行动与结果' }))
      }), rubrics) }
    const high = applySimulationEvaluation(session, candidate, NOW + 20)
    expect(high.questionRuns[0].qualityAssessments?.[0].level).toBe('strong')
    expect(high.state).toBe('FOLLOW_UP')
    const correction = submitSimulationAnswer(beginSimulationAnswer(high, NOW + 21), { actualAnswer: '更正：前面的结果不能全部归功于我，归因还需要核实。', inputMode: 'manual', voiceRecorded: false }, NOW + 22)
    const latestTurn = correction.questionRuns[0].answerTurns.at(-1)!
    const revised = { ...coverageCandidate(correction, { 'role-clarity': 'sufficient' }), source: 'model' as const,
      answerContextKey: answerEvaluationContextKey(question.question, correction.questionRuns[0].answerTurns, rubrics),
      qualityObservations: parseAnswerQualityObservations(quality(rubrics, latestTurn.id, latestTurn.actualAnswer, 'requires-review'), rubrics) }
    const next = applySimulationEvaluation(correction, revised, NOW + 23)
    expect(next.questionRuns[0].qualityAssessments?.every((item) => item.level === 'insufficient')).toBe(true)
    expect(next.questionRuns[0].qualityAssessments?.[0].answerTurnIds).toHaveLength(3)
    expect(validateSimulationSession(next)).toEqual([])
  })
  it('rejects stale observations and downgrades nonexistent quality quotes without confirming new facts', () => {
    const session = runtime.state!.simulationSessions[0], question = session.planSnapshot.questions[0], run = session.questionRuns[0]
    const rubrics = question.evaluationDimensions.map((dimension) => dimension.evaluationRubric!)
    const candidate = { ...coverageCandidate(session, { 'role-clarity': 'sufficient' }), source: 'model' as const,
      answerContextKey: 'stale', qualityObservations: parseAnswerQualityObservations(quality(rubrics, run.answerTurns.at(-1)!.id, '这不是用户实际说过的文字'), rubrics),
      newFacts: [{ statement: '团队成果归因仍需核实', evidenceQuote: FOLLOW }] }
    expect(() => applySimulationEvaluation(session, candidate)).toThrow(/不一致/u)
    candidate.answerContextKey = answerEvaluationContextKey(question.question, run.answerTurns, rubrics)
    const next = applySimulationEvaluation(session, candidate, NOW + 30)
    expect(next.questionRuns[0].qualityAssessments?.every((item) => item.level === 'insufficient' && item.criteria.every((criterion) => !criterion.quoteValid))).toBe(true)
    expect(next.pendingFacts.at(-1)?.status).toBe('pending-confirmation')
    expect(runtime.state!.capabilityCards).toHaveLength(0)
    expect(validateSimulationSession(next)).toEqual([])
  })
  it('validates saved directed grades and real trace before restart/import', async () => {
    const session = directed(); vi.stubGlobal('fetch', vi.fn(async () => envelope(directedPayload())))
    session.reviews[0].aiCoach = await coachPracticeQuestion({ sessionId: session.id, questionId: session.plan.questions[0].id })
    expect(validatePracticeAnswerEvaluation(JSON.parse(JSON.stringify(session)))).toEqual([])
    const forged = structuredClone(session)
    forged.reviews[0].aiCoach!.qualityAssessments![0].criteria[0].evidence[0].quote = '未说过的内容'
    expect(validatePracticeAnswerEvaluation(forged)).not.toEqual([])
    session.responses[0].followUpAnswer = '后来编辑的实际回答'
    expect(validatePracticeAnswerEvaluation(session)).not.toEqual([])
  })
  it.each(['grade', 'rubric', 'quote', 'trace-key', 'trace-credential'] as const)('rejects saved simulation %s corruption', async (change) => {
    vi.stubGlobal('fetch', vi.fn(async () => envelope(simulationPayload())))
    const session = runtime.state!.simulationSessions[0]
    const result = await evaluateSimulationAnswer({ sessionId: session.id, answerTurnId: session.questionRuns[0].answerTurns.at(-1)!.id })
    const next = applySimulationEvaluation(session, result.candidate, NOW + 30)
    expect(validateSimulationSession(JSON.parse(JSON.stringify(next)))).toEqual([])
    const assessment = next.questionRuns[0].qualityAssessments![0], trace = next.questionRuns[0].modelCandidates.at(-1)!.evaluationTrace!
    if (change === 'grade') assessment.level = 'basic'
    if (change === 'rubric') assessment.rubric.definition = '后来修改的标准'
    if (change === 'quote') assessment.criteria[0].evidence[0].quote = '未说过的内容'
    if (change === 'trace-key') trace.answerContextKey = 'stale'
    if (change === 'trace-credential') trace.requests[0].providerRequest.body.Authorization = 'credential-fixture'
    expect(validateSimulationSession(next)).not.toEqual([])
  })
  it('allows a previously saved main-turn grade while its follow-up is still awaiting evaluation', () => {
    const session = runtime.state!.simulationSessions[0], question = session.planSnapshot.questions[0]
    // The main-turn local assessment was saved before the newly submitted follow-up.
    expect(session.questionRuns[0].qualityAssessments?.[0].answerTurnIds).toHaveLength(1)
    expect(validateSimulationSession(session)).toEqual([])
    question.evaluationDimensions[0].evaluationRubric!.definition = '与保存等级不相同的标准'
    expect(validateSimulationSession(session)).not.toEqual([])
  })
  it('keeps old plans ungraded and does not substitute current cards for absent historical snapshots', () => {
    expect(confirmedEvaluationCardContext(undefined, ['card-one']).join('')).toContain('不使用当前已修改的资料')
    const legacy = createSimulationSession(runtimePlan(), {}, NOW)
    expect(validateSimulationSession(legacy)).toEqual([])
    expect(legacy.questionRuns[0].qualityAssessments).toBeUndefined()
  })
  it('accepts only confirmed fields of a locked partial card for consistency checks', () => {
    const anchor = (quote: string) => ({ documentId: 'd', documentRootId: 'd', contentHash: 'h', range: { start: 0, end: quote.length }, quote, documentName: '简历', documentVersion: 1 })
    const card: PracticeCardSnapshot['cards'][number] = { id: 'c', name: '项目', status: 'partial', updatedAt: NOW, unknowns: [], facts: [
      { id: 'f', kind: 'action', originalText: '本人核实的实际行动', status: 'confirmed', source: anchor('本人核实的实际行动') },
      { id: 'p', kind: 'action', originalText: '尚未核实的候选行动', status: 'pending', source: anchor('尚未核实的候选行动') }
    ] }
    const snapshot: PracticeCardSnapshot = { version: 1, projectId: 'p', projectSnapshotId: 's', capturedAt: NOW, cardIds: ['c'], missingCardIds: [], cards: [card] }
    const text = confirmedEvaluationCardContext(snapshot, ['c']).join('')
    expect(text).toContain('本人核实的实际行动'); expect(text).not.toContain('尚未核实的候选行动')
  })
  it('rejects request history that claims a model call while no actual request exists', async () => {
    runtime.state!.settings.activeProviderId = 'mock'
    const session = runtime.state!.simulationSessions[0], question = session.planSnapshot.questions[0]
    const result = await evaluateSimulationAnswer({ sessionId: session.id, answerTurnId: session.questionRuns[0].answerTurns.at(-1)!.id })
    const trace = result.candidate.evaluationTrace!
    expect(validateAnswerEvaluationTrace(trace, 'simulation', question.id, question.question, session.questionRuns[0].answerTurns, question.evaluationDimensions.map((item) => item.evaluationRubric!))).toEqual([])
    trace.status = 'model'
    expect(validateAnswerEvaluationTrace(trace, 'simulation', question.id, question.question, session.questionRuns[0].answerTurns, question.evaluationDimensions.map((item) => item.evaluationRubric!))).not.toEqual([])
  })
})
