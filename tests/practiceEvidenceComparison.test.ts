import { describe, expect, it } from 'vitest'
import { completePracticeSession, createPracticePlan, createPracticeSession, recordPracticeResponse, startPracticeSession, validatePracticePlan } from '../src/shared/practice'
import { compareDirectedPractices, selectPreviousDirectedComparison } from '../src/shared/practiceComparison'
import { capturePracticeCards, compactPracticeCardSnapshot, comparePracticeCardSnapshots, validatePracticeCardSnapshot } from '../src/shared/practiceCardSnapshot'
import { createDefaultState } from '../src/shared/defaults'
import { createPromptWorkspaceFromState } from '../src/shared/promptWorkspace'
import { createDataBackup, parseDataBackup, serializeDataBackup } from '../src/shared/dataBackup'
import type { CapabilityCard, CapabilityFact, InterviewProject, PracticeSession } from '../src/shared/types'

const NOW = 1_900_000_000_000
const project: InterviewProject = {
  id: 'compare-project', name: '比较验收', companyName: '合成公司', targetRole: '产品经理', round: '专业面',
  binding: { primaryResumeId: 'cv', supplementaryResumeIds: [], jobDescriptionId: 'jd', status: 'ready' },
  workMaterialIds: [], status: 'ready', issues: [], currentSnapshotId: 'compare-snapshot', snapshots: [],
  links: { capabilityCardIds: [], jobMatrixIds: [], preparationTaskIds: [], practiceSessionIds: [], simulationPlanIds: [], simulationSessionIds: [], formalSessionIds: [] },
  createdAt: NOW, updatedAt: NOW
}
function fact(id = 'role-one', status: CapabilityFact['status'] = 'pending'): CapabilityFact {
  return { id, kind: 'role', status, originalText: '我负责需求分析', source: { documentId: 'cv', documentRootId: 'cv', documentName: '合成简历',
    documentVersion: 1, contentHash: 'hash-cv', range: { start: 0, end: 7 }, quote: '我负责需求分析' } }
}
function card(): CapabilityCard {
  return { id: 'card-one', projectId: project.id, projectSnapshotId: project.currentSnapshotId, name: '需求分析', status: 'partial',
    confirmedRoles: [], pendingRoles: [fact()], confirmedActions: [], confirmedResults: [], confirmedMetrics: [], toolsAndMethods: [],
    unknowns: ['结果未确认'], capabilityDirections: ['需求分析'], questionTypes: [], sourceAnchors: [fact().source], completeness: 20,
    extractionSource: 'local-rules', extractionWarnings: [], createdAt: NOW, updatedAt: NOW }
}
function run(start: number, answer: string, cards: CapabilityCard[] = [card()], previousSessions: PracticeSession[] = [], direction = '需求分析') {
  const plan = createPracticePlan({ project, primaryDirection: direction, cards, capabilities: [], confirmedCardIds: ['card-one'],
    questionCount: 3, answerLength: 'standard', usePreviousWeakQuestions: true, previousSessions }, start)
  let session = startPracticeSession(createPracticeSession(plan, start + 1), start + 2)
  for (let index = 0; index < 3; index++) session = recordPracticeResponse(session, { actualAnswer: answer, inputMode: 'manual', durationMs: 2_000 }, start + 3_000 * (index + 1))
  return completePracticeSession({ session, project, existingTasks: [] }, start + 10_000)
}

describe('immutable practice card evidence', () => {
  it('deep-copies text, status and original source anchors instead of retaining live references', () => {
    const live = card()
    const snapshot = capturePracticeCards(project.id, project.currentSnapshotId, [live.id], [live], NOW)
    live.pendingRoles[0].status = 'confirmed'
    live.pendingRoles[0].source.quote = '后来修改的内容'
    expect(snapshot.cards[0].facts[0]).toMatchObject({ status: 'pending', source: { quote: '我负责需求分析' } })
  })
  it('does not capture a card from an older project binding as current evidence', () => {
    const stale = card()
    stale.projectSnapshotId = 'previous-binding'
    const snapshot = capturePracticeCards(project.id, project.currentSnapshotId, [stale.id], [stale], NOW)
    expect(snapshot.cards).toEqual([])
    expect(snapshot.missingCardIds).toEqual([stale.id])
  })
  it('shows newly added fields and confirmed fields separately with both original sources', () => {
    const before = card()
    const after = card()
    after.pendingRoles[0].status = 'confirmed'
    after.confirmedActions.push({ ...fact('action-two', 'confirmed'), kind: 'action' })
    const left = capturePracticeCards(project.id, project.currentSnapshotId, [before.id], [before], NOW)
    const right = capturePracticeCards(project.id, project.currentSnapshotId, [after.id], [after], NOW + 100)
    expect(comparePracticeCardSnapshots(left, right, [before.id], [after.id]).changes).toMatchObject([
      { factId: 'role-one', change: 'confirmed', previous: { status: 'pending' }, current: { status: 'confirmed' } },
      { factId: 'action-two', change: 'added', current: { source: { documentVersion: 1 } } }
    ])
  })
  it('does not treat changed selection or missing legacy snapshots as new personal facts', () => {
    const left = capturePracticeCards(project.id, project.currentSnapshotId, [], [], NOW)
    const right = capturePracticeCards(project.id, project.currentSnapshotId, ['card-one'], [card()], NOW + 100)
    expect(comparePracticeCardSnapshots(left, right, [], ['card-one'])).toMatchObject({ changes: [], unavailableCardIds: ['card-one'] })
    expect(comparePracticeCardSnapshots(undefined, right, [], ['card-one'])).toMatchObject({ status: 'unrecorded', changes: [] })
  })
  it('distinguishes wording edits and revoked confirmation from completion', () => {
    const before = card()
    before.pendingRoles[0].status = 'confirmed'
    const after = structuredClone(before)
    after.pendingRoles[0].confirmedText = '我负责真实用户需求分析'
    const snapshot = (value: CapabilityCard) => capturePracticeCards(project.id, project.currentSnapshotId, [value.id], [value], NOW)
    expect(comparePracticeCardSnapshots(snapshot(before), snapshot(after), [before.id], [after.id]).changes[0].change).toBe('edited')
    after.pendingRoles[0].confirmedText = undefined
    after.pendingRoles[0].status = 'source-stale'
    expect(comparePracticeCardSnapshots(snapshot(before), snapshot(after), [before.id], [after.id]).changes[0].change).toBe('status-changed')
  })
  it('rejects duplicate fields, cross-project identity and missing source details', () => {
    for (const mutate of [(s: ReturnType<typeof capturePracticeCards>) => { s.projectId = 'other' },
      (s: ReturnType<typeof capturePracticeCards>) => { s.cards[0].facts.push(s.cards[0].facts[0]) },
      (s: ReturnType<typeof capturePracticeCards>) => { s.cards[0].facts[0].source.contentHash = '' },
      (s: ReturnType<typeof capturePracticeCards>) => { s.missingCardIds.push('unselected') }]) {
      const value = capturePracticeCards(project.id, project.currentSnapshotId, ['card-one'], [card()], NOW)
      mutate(value)
      expect(validatePracticeCardSnapshot(value, project.id, project.currentSnapshotId, ['card-one']).length).toBeGreaterThan(0)
    }
  })
  it('records source changes without depending on JSON property order', () => {
    const before = capturePracticeCards(project.id, project.currentSnapshotId, ['card-one'], [card()], NOW)
    const after = structuredClone(before)
    after.cards[0].facts[0].source = { ...Object.fromEntries(Object.entries(after.cards[0].facts[0].source).reverse()) } as CapabilityFact['source']
    expect(comparePracticeCardSnapshots(before, after, ['card-one'], ['card-one']).changes).toEqual([])
    after.cards[0].facts[0].source.documentVersion = 2
    expect(comparePracticeCardSnapshots(before, after, ['card-one'], ['card-one']).changes[0].change).toBe('source-changed')
  })
  it('retains evidence across plan/session copy and full backup round-trip', () => {
    const completed = run(NOW, '暂时没有更多信息。').session
    const before = structuredClone(completed.plan.cardSnapshot)
    const state = createDefaultState()
    state.practiceSessions = [completed]
    const restored = parseDataBackup(JSON.parse(serializeDataBackup(createDataBackup(state, createPromptWorkspaceFromState(state), '0.5.5'))))
    expect(restored.state.practiceSessions[0].plan.cardSnapshot).toEqual(before)
    expect(validatePracticePlan(restored.state.practiceSessions[0].plan)).toEqual([])
  })
  it('renders saved context without newly edited live facts and labels unconfirmed facts', () => {
    const live = card()
    const saved = capturePracticeCards(project.id, project.currentSnapshotId, [live.id], [live], NOW)
    live.pendingRoles[0].confirmedText = '未经当时确认的后来内容'
    const payload = compactPracticeCardSnapshot(saved, [live.id]).join('\n')
    expect(payload).toContain('待确认：我负责需求分析')
    expect(payload).not.toContain('后来内容')
  })
})

describe('same-direction directed practice comparisons', () => {
  it('shows specific prior uncovered dimensions and current original questions/answers', () => {
    const previous = run(NOW, '暂时没有更多信息。')
    const current = run(NOW + 100_000, '我负责需求分析。我先访谈用户并逐条拆解，再与团队协作验证，结果按计划上线。如果重来，我会更早定义验收规则。', [card()], [previous.session])
    const comparison = compareDirectedPractices(previous.session, current.session, current.tasks)
    expect(comparison.directionComparisons[0]).toMatchObject({ previousAnswerDurationMs: 6_000, currentAnswerDurationMs: 6_000, previousFollowUpCount: 0, currentFollowUpCount: 0 })
    expect(comparison.directionComparisons[0].dimensions.length).toBeGreaterThan(0)
    expect(comparison.directionComparisons[0].dimensions.some((dimension) => dimension.currentAnswers.some((item) => item.actualAnswer.includes('我负责需求分析') && item.coverage === 'sufficient'))).toBe(true)
    expect(comparison.openTasks.every((task) => task.id && task.reason && task.questionIds.length)).toBe(true)
  })
  it('rejects unrelated directions, reversed chronology and edited reviews', () => {
    const before = run(NOW, '暂时没有更多信息。').session
    const after = run(NOW + 100_000, '暂时没有更多信息。').session
    expect(() => compareDirectedPractices(after, before, [])).toThrow(/早于/u)
    expect(() => compareDirectedPractices(before, run(NOW + 100_000, '我负责完成上线。', [], [], '沟通协作').session, [])).toThrow(/同主方向/u)
    after.reviews[0].coveredDimensions = after.plan.questions[0].evaluationDimensions
    after.reviews[0].uncoveredDimensions = []
    expect(() => compareDirectedPractices(before, after, [])).toThrow(/原始回答/u)
  })
  it('selects the actual prior same-direction record, not a newer unrelated record', () => {
    const before = run(NOW, '暂时没有更多信息。').session
    const other = run(NOW + 50_000, '我负责完成上线。', [], [], '沟通协作').session
    const after = run(NOW + 100_000, '我负责完成上线。').session
    expect(selectPreviousDirectedComparison(after, [other, before, after], [])?.previous.sessionId).toBe(before.id)
  })
  it('preserves missing timing and legacy follow-up counts as unknown, without mutating records', () => {
    const before = run(NOW, '暂时没有更多信息。').session
    before.responses.forEach((response) => { delete response.durationMs; delete response.followUpAsked })
    delete before.plan.cardSnapshot
    const after = run(NOW + 100_000, '我负责完成上线。').session
    const original = JSON.stringify([before, after])
    const comparison = compareDirectedPractices(before, after, [])
    expect(comparison.directionComparisons[0]).toMatchObject({ previousAnswerDurationMs: undefined, previousFollowUpCount: undefined })
    expect(comparison.cardChanges.status).toBe('unrecorded')
    expect(JSON.stringify([before, after])).toBe(original)
  })
  it('shows actual follow-up text when it supplies the coverage evidence', () => {
    const before = run(NOW, '暂时没有更多信息。').session
    const plan = createPracticePlan({ project, primaryDirection: '需求分析', cards: [card()], capabilities: [], confirmedCardIds: ['card-one'],
      questionCount: 3, answerLength: 'standard', usePreviousWeakQuestions: true, previousSessions: [before] }, NOW + 100_000)
    let current = startPracticeSession(createPracticeSession(plan, NOW + 100_001), NOW + 100_002)
    for (let index = 0; index < 3; index++) current = recordPracticeResponse(current, { actualAnswer: '暂时没有更多信息。', inputMode: 'manual',
      followUpAnswer: '我负责拆解需求，并推动团队验证，结果按期上线。' }, NOW + 101_000 + index * 1_000)
    current = completePracticeSession({ session: current, project, existingTasks: [] }, NOW + 105_000).session
    const comparison = compareDirectedPractices(before, current, [])
    expect(comparison.directionComparisons[0].currentFollowUpCount).toBe(3)
    expect(comparison.directionComparisons[0].dimensions.some((item) => item.currentAnswers.some((answer) => answer.coverage === 'sufficient'
      && answer.evidenceQuote.includes('追问实际回答：我负责拆解需求')))).toBe(true)
  })
})
