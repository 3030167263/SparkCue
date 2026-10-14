import { describe, expect, it } from 'vitest'
import { createSpeechStyleWorkspace, validateSpeechStyleWorkspace } from '../src/shared/speechStyle'
import { importSpeechHistory, previewSpeechHistory } from '../src/shared/speechHistory'
import type { InterviewSession } from '../src/shared/types'

const texts = [
  '我的想法是先把目标讲清楚，再让每个人说明自己的判断。对我来说，沟通不是谁说得多，而是大家有没有对下一步达成共识。所以我会先列出已确认的事情，再把还有分歧的地方单独放出来，逐个讨论。这样即使信息不完整，我们也能找到一个小范围的验证方法，先看反馈，而不是一直争论哪一个方案更好。',
  '我理解这个问题不能只看结果，也要回到当时的条件和判断。比如面对几个不同方案，我会先比较它们解决的核心问题，再看执行成本和风险。如果暂时没有足够证据，我更愿意明确写出假设，通过一个简单的动作去验证它，而不是直接把不确定的推测当成结论。这个过程也方便以后复盘时知道哪里需要调整。',
  '具体来说，我通常会先听一下对方真正关心的事情。其实很多时候双方并不是目标不同，而是看到的信息不一样。所以我会用自己的话复述一下对方的观点，确认理解没有偏差，然后再说我为什么有不同的判断。对我来说，最后能把下一步讲得清楚，比把自己的方案讲得很完整更重要。'
]
const history = (): InterviewSession[] => [{ id: 'history', title: '过去的面试', targetRole: '产品经理', startedAt: 1, endedAt: 2, asrMode: 'local-funasr', documentIds: [], answers: [], transcripts: texts.map((text, i) => ({ id: `t${i}`, text, speaker: 'candidate', kind: 'final', timestamp: i + 1 })) } as unknown as InterviewSession]
const select = (sessions = history()) => previewSpeechHistory(sessions, createSpeechStyleWorkspace(), ['history']).map((item) => ({ sessionId: item.sessionId, transcriptId: item.transcriptId, contentHash: item.contentHash, confirmSelf: true }))
describe('explicit historical speech learning', () => {
  it('allows old interviews without enabling future auto-learning and preserves original history', () => {
    const sessions = history(), source = JSON.stringify(sessions)
    const next = importSpeechHistory(createSpeechStyleWorkspace(), sessions, { selections: select(sessions), confirmedOwnExpression: true })
    validateSpeechStyleWorkspace(next)
    expect(next.samples).toHaveLength(3)
    expect(next.activeVersionId).toBeTruthy()
    expect(next.autoLearn).toBe(false)
    expect(next.samples.every((sample) => sample.identityConfirmedByUser)).toBe(true)
    expect(JSON.stringify(sessions)).toBe(source)
  })
  it('requires explicit confirmation for legacy identity and original expression', () => {
    const selections = select()
    expect(() => importSpeechHistory(createSpeechStyleWorkspace(), history(), { selections, confirmedOwnExpression: false })).toThrow('确认')
    selections[0].confirmSelf = false
    expect(() => importSpeechHistory(createSpeechStyleWorkspace(), history(), { selections, confirmedOwnExpression: true })).toThrow('身份')
  })
  it('rejects AI-copy, demonstration and abnormal samples rather than teaching their wording', () => {
    const sessions = history()
    sessions[0].answers = [{ answer: texts[0], outline: '' } as InterviewSession['answers'][number]]
    expect(previewSpeechHistory(sessions, createSpeechStyleWorkspace(), ['history'])[0]).toMatchObject({ decision: 'excluded', mode: 'read-aloud' })
    expect(() => importSpeechHistory(createSpeechStyleWorkspace(), sessions, { selections: select(), confirmedOwnExpression: true })).toThrow('不能纳入')
    sessions[0].asrMode = 'demo'
    expect(previewSpeechHistory(sessions, createSpeechStyleWorkspace(), ['history']).every((item) => item.decision === 'excluded')).toBe(true)
  })
  it('prevents stale or forged source text and remains idempotent on repeated imports', () => {
    const sessions = history(), selections = select(sessions)
    const next = importSpeechHistory(createSpeechStyleWorkspace(), sessions, { selections, confirmedOwnExpression: true })
    expect(importSpeechHistory(next, sessions, { selections, confirmedOwnExpression: true })).toBe(next)
    sessions[0].transcripts[0].text += '新增加的内容。'
    expect(() => importSpeechHistory(createSpeechStyleWorkspace(), sessions, { selections, confirmedOwnExpression: true })).toThrow('已改变')
  })
  it('does not infer audio timing from text and makes others require deliberate correction', () => {
    const sessions = history()
    sessions[0].transcripts[0].speaker = 'interviewer'
    const preview = previewSpeechHistory(sessions, createSpeechStyleWorkspace(), ['history'])
    expect(preview[0].decision).toBe('confirm-self')
    const next = importSpeechHistory(createSpeechStyleWorkspace(), sessions, { selections: select(sessions), confirmedOwnExpression: true })
    expect(next.versions[0].profile.segmentCharactersPerMinute).toBeUndefined()
  })
})
