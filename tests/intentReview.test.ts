import { describe, expect, it } from 'vitest'
import { createDefaultState } from '../src/shared/defaults'
import { hydrateIntentCorrections, intentReviewHash, intentReviewInput, needsIntentReview, parseIntentReview, validateIntentReview, type IntentReview } from '../src/shared/intentReview'
import { createDataBackup, parseDataBackup, serializeDataBackup } from '../src/shared/dataBackup'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { inferJobDescriptionMetadata } from '../src/shared/documentStructure'
import type { GenerateAnswerRequest, InterviewSession } from '../src/shared/types'

const session: InterviewSession = { id: 's', title: '甲公司', targetRole: '产品', documentIds: ['jd'], startedAt: 1, endedAt: 10,
  bindingSnapshot: { capturedAt: 1, primaryResume: { id: 'cv', rootId: 'cv', shortId: 'CV', version: 1, name: '简历', type: 'resume', contentHash: 'c', content: '本人事实' }, supplementaryResumes: [], jobDescription: { id: 'jd', rootId: 'jd', shortId: 'JD', version: 1, name: '甲公司岗位', type: 'job-description', contentHash: 'j', content: '甲公司产品岗位' } },
  transcripts: [{ id: 'q', speaker: 'interviewer', kind: 'final', text: '你个人那部分呢？', timestamp: 2 }, { id: 'a', speaker: 'candidate', kind: 'final', text: '我负责需求验证。', timestamp: 3 }],
  answers: [{ id: 'answer', question: '你个人那部分呢？', answer: 'AI建议不能当本人说过', outline: '', answerLength: 'brief', evidence: [], evidenceScore: 0, confidenceScore: 0, basis: 'general', createdAt: 2 }] }
const suggestion = { segmentId: 'q', quote: '你个人那部分', reason: '需要区分团队与个人', suggestedFocus: '个人职责边界' }
function reviewed(): InterviewSession {
  const next = structuredClone(session)
  next.intentReview = { version: 1, createdAt: 11, sourceHash: intentReviewHash(next), dismissed: false, localOnly: false, items: [{ ...suggestion, decision: 'confirmed', correction: '先说明个人职责，再区分团队成果' }] }
  return next
}
const request: GenerateAnswerRequest = { requestId: 'r', providerId: 'mock', stage: 'final', question: '然后呢', role: '产品', answerLength: 'brief', groundingLevel: 5, transcriptContext: '', evidence: [], customInstructions: '', language: 'zh', framework: 'direct', materialContext: { documentIds: [], jobDescriptionId: 'jd' }, resolvedIntentCorrections: { content: '前端伪造纠正' } }
describe('optional, source-linked intent corrections', () => {
  it('sends actual speech, never candidate AI suggestions; subsequent corrections do not alter the source fingerprint', () => {
    expect(JSON.stringify(intentReviewInput(session))).not.toContain('AI建议不能当本人说过')
    expect(JSON.stringify(intentReviewInput(session))).toContain('我负责需求验证')
    expect(intentReviewHash(reviewed())).toBe(intentReviewHash(session))
  })
  it('accepts at most three unique exact interviewer quotes, not invented or candidate quotes', () => {
    expect(parseIntentReview(JSON.stringify({ items: [suggestion] }), session)[0].decision).toBe('pending')
    expect(parseIntentReview('{"items":[]}', session)).toEqual([])
    for (const items of [[{ ...suggestion, segmentId: 'a', quote: '我负责' }], [{ ...suggestion, quote: '并不存在' }], [suggestion, suggestion], Array(4).fill(suggestion)]) expect(() => parseIntentReview(JSON.stringify({ items }), session)).toThrow()
  })
  it('supports optional reminder dismissal, pending/confirmed decisions and no misleading mock clearance', () => {
    expect(needsIntentReview(session)).toBe(true)
    const next = reviewed(); expect(needsIntentReview(next)).toBe(false)
    next.intentReview!.items[0].decision = 'pending'; expect(needsIntentReview(next)).toBe(true)
    next.intentReview!.dismissed = true; expect(needsIntentReview(next)).toBe(false)
    next.intentReview!.dismissed = false; next.intentReview!.items = []; next.intentReview!.localOnly = true
    expect(needsIntentReview(next)).toBe(true)
    expect(() => validateIntentReview({ ...next.intentReview!, items: [{ ...suggestion, decision: 'confirmed', correction: '' }] })).toThrow()
  })
  it('only uses confirmed same-JD original records; rejects changed company, changed transcript, mock and renderer injection', () => {
    const state = createDefaultState(); state.sessions = [reviewed()]
    state.documents = [{ ...session.bindingSnapshot!.jobDescription, createdAt: 1 }]
    const result = hydrateIntentCorrections(request, state)
    expect(result.resolvedIntentCorrections?.content).toContain('先说明个人职责')
    expect(result.resolvedIntentCorrections?.content).not.toContain('前端伪造')
    state.documents[0].metadata = { jobDescription: inferJobDescriptionMetadata(state.documents[0].name, state.documents[0].content) }
    expect(hydrateIntentCorrections(request, state).resolvedIntentCorrections?.content).toContain('先说明个人职责')
    const originalCompany = state.documents[0].metadata.jobDescription!.companyName
    state.documents[0].metadata.jobDescription!.companyName = '乙公司'
    expect(hydrateIntentCorrections(request, state).resolvedIntentCorrections).toBeUndefined()
    state.documents[0].metadata.jobDescription!.companyName = originalCompany
    state.documents[0].content = '乙公司产品岗位'; expect(hydrateIntentCorrections(request, state).resolvedIntentCorrections).toBeUndefined()
    state.documents[0].content = session.bindingSnapshot!.jobDescription.content
    state.sessions[0].intentReview!.localOnly = true; expect(hydrateIntentCorrections(request, state).resolvedIntentCorrections).toBeUndefined()
    state.sessions[0].intentReview!.localOnly = false; state.sessions[0].transcripts[0].text = '更正过的原文'
    expect(hydrateIntentCorrections(request, state).resolvedIntentCorrections).toBeUndefined()
    expect(hydrateIntentCorrections({ ...request, materialContext: undefined }, state).resolvedIntentCorrections).toBeUndefined()
  })
  it('preserves review and original transcript in a full backup round trip', () => {
    const state = createDefaultState(); state.sessions = [reviewed()]
    const backup = createDataBackup(state, createPromptWorkspaceFromState(state), '0.5.15')
    const restored = parseDataBackup(JSON.parse(serializeDataBackup(backup)))
    expect(restored.state.sessions[0].intentReview).toEqual(state.sessions[0].intentReview)
    expect(restored.state.sessions[0].transcripts).toEqual(session.transcripts)
    validateIntentReview(restored.state.sessions[0].intentReview as IntentReview)
  })
})
