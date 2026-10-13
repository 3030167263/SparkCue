import { describe, expect, it } from 'vitest'
import { createSpeechStyleWorkspace, addSpeechSample, ingestSpeechSessions, validateSpeechStyleWorkspace, setSpeechSampleIncluded, activateSpeechStyleVersion, speechStyleContext, speechSampleIssue, copiedAiExpression, learnSpeechStyle } from '../src/shared/speechStyle'
import type { InterviewSession, TranscriptSegment } from '../src/shared/types'

const examples = [
  '我理解这个问题重点是处理分歧。对我来说，先把大家关心的目标说清楚比较重要。比如讨论方案的时候，我会先听对方为什么担心，再把限制条件列出来。我的想法是不要急着证明谁对，而是找到两边能共同接受的判断依据。所以沟通之后最好把下一步做法明确下来，这样就不会每次讨论又回到起点。',
  '我理解做选择总会遇到信息不完整的时候。对我来说，不能因为没有全部信息就一直等着。比如碰到一个不确定方向，我会先看哪个假设最影响结果，再用比较轻的方式验证。我的想法是先控制风险，不一定一开始就把所有功能做完。所以我更倾向先完成一个可以观察反馈的小步骤，再根据结果决定是否继续。',
  '我理解复盘不是把每个人做了什么重新说一遍。对我来说，更重要的是找出哪一个判断可以改进。比如结果跟预期不一致，我会先区分是不是目标不清楚、执行有偏差，或者环境发生了变化。我的想法是最后一定要留下一条能实际执行的调整。所以复盘结束时会明确谁来做、观察什么，以及什么时候再回来看。',
  '其实我更倾向于把复杂的事情拆开。我的想法是先找主要矛盾，再想怎样让不同人看到同一个事实。如果直接讨论一个很大的目标，很容易各说各的。所以我通常愿意先讲一个具体场景，听听对方的理解是不是一致。比如我们关心的风险到底在哪里，哪些信息现在已经有了，哪些地方仍然需要确认。对我来说，这是减少沟通成本比较自然的方式。'
]
const addThree = () => examples.slice(0, 3).reduce((workspace, text, index) => addSpeechSample(workspace, { mode: 'user-example', text, ownExpression: true }, 10 + index), createSpeechStyleWorkspace(1))
const segment = (text: string, id: string, patch: Partial<TranscriptSegment> = {}): TranscriptSegment => ({ id, text, speaker: 'candidate', kind: 'final', timestamp: 3, speakerVerification: 'separate-channel', ...patch })
const session = (patch: Partial<InterviewSession> = {}): InterviewSession => ({ id: 'session', title: '面试', targetRole: '产品经理', documentIds: [], startedAt: 2, endedAt: 6, asrMode: 'local-funasr', styleLearningEnabledAtStart: true, speechDeliveryMode: 'natural', transcripts: examples.slice(0, 3).map((text, index) => segment(text, `turn-${index}`)), answers: [], ...patch })

describe('local personal expression boundaries, source filtering and immutable versions', () => {
  it('defaults to learning disabled and read-aloud labeling, never retrospectively reinterprets legacy sessions', () => {
    const original = createSpeechStyleWorkspace(1)
    expect(original.autoLearn).toBe(false)
    expect(original.deliveryMode).toBe('read-aloud')
    expect(ingestSpeechSessions(original, [session()])).toBe(original)
    const enabled = { ...original, autoLearn: true }
    expect(ingestSpeechSessions(enabled, [session({ styleLearningEnabledAtStart: undefined })])).toBe(enabled)
    expect(ingestSpeechSessions({ ...enabled, learningEnabledAt: 100 }, [session()])).toBeDefined()
    expect(ingestSpeechSessions({ ...enabled, learningEnabledAt: 100 }, [session()]).samples).toHaveLength(0)
  })
  it('requires explicit authorship, three distinct natural turns and 300 Chinese characters', () => {
    expect(() => addSpeechSample(createSpeechStyleWorkspace(), { mode: 'user-example', text: examples[0], ownExpression: false })).toThrow('真实表达')
    let workspace = createSpeechStyleWorkspace(1)
    for (let index = 0; index < 3; index += 1) {
      workspace = addSpeechSample(workspace, { mode: 'natural', text: examples[index], ownExpression: true }, index + 2)
      expect(workspace.versions.length).toBe(index === 2 ? 1 : 0)
    }
    expect(workspace.versions[0].profile.chineseCharacters).toBeGreaterThanOrEqual(300)
    expect(() => validateSpeechStyleWorkspace(workspace)).not.toThrow()
    expect(() => addSpeechSample(workspace, { mode: 'natural', text: examples[0], ownExpression: true })).toThrow('已存在')
  })
  it('does not count reading as original wording and does not invent pace from text', () => {
    const workspace = examples.slice(0, 3).reduce((state, text, index) => addSpeechSample(state, { mode: 'read-aloud', text, ownExpression: false }, 10 + index), createSpeechStyleWorkspace(1))
    expect(workspace.versions).toHaveLength(0)
    const natural = addThree().versions[0]
    expect(natural.profile.segmentCharactersPerMinute).toBeUndefined()
    expect(speechStyleContext(natural)).toContain('不推断真实语速')
  })
  it('uses only verified final candidate speech; filters mixed, unknown, low confidence, demo, repeated and uncorrected speech', () => {
    const enabled = { ...createSpeechStyleWorkspace(1), autoLearn: true }
    const unsuitable = [
      segment(examples[0], 'mixed', { speaker: 'mixed', speakerVerification: 'unknown' }),
      segment(examples[1], 'interviewer', { speaker: 'interviewer' }),
      segment(examples[2], 'uncertain', { speakerVerification: 'unknown' }),
      segment(examples[0], 'low', { speakerVerification: 'voiceprint', speakerConfidence: .6 }),
      segment(examples[0], 'missing-score', { sourceSpeaker: 'mixed', speakerVerification: 'voiceprint', speakerConfidence: undefined }),
      segment(examples[0], 'mixed-channel', { sourceSpeaker: 'mixed', speakerVerification: 'separate-channel' }),
      segment(examples[1], 'partial', { kind: 'partial' }),
      segment(examples[2], 'uncorrected', { asrCorrectionFailed: true }),
      segment('这个问题已经识别失败啦啦啦啦啦不能确定声音是谁。', 'bad')
    ]
    expect(ingestSpeechSessions(enabled, [session({ transcripts: unsuitable })]).samples).toHaveLength(0)
    expect(ingestSpeechSessions(enabled, [session({ asrMode: 'demo' })]).samples).toHaveLength(0)
    expect(ingestSpeechSessions(enabled, [session({ transcripts: examples.slice(0, 3).map((text, index) => segment(text, String(index), { speakerVerification: 'voiceprint', speakerConfidence: .86, sourceSpeaker: 'mixed' })) })]).versions).toHaveLength(1)
  })
  it('recognizes AI answers, outlines and interrupted drafts as reading even when marked natural', () => {
    expect(copiedAiExpression(examples[0], [examples[0]])).toBe(true)
    const enabled = { ...createSpeechStyleWorkspace(1), autoLearn: true }
    const learned = ingestSpeechSessions(enabled, [session({ styleExcludedAiDrafts: examples })])
    expect(learned.samples.every((sample) => sample.mode === 'read-aloud')).toBe(true)
    expect(learned.versions).toHaveLength(0)
  })
  it('preserves manual exclusions, learns once per session and never mutates source sessions', () => {
    const enabled = { ...createSpeechStyleWorkspace(1), autoLearn: true }, original = session(), before = JSON.stringify(original)
    const learned = ingestSpeechSessions(enabled, [original], 12)
    expect(learned.versions).toHaveLength(1)
    expect(ingestSpeechSessions(learned, [original], 13)).toBe(learned)
    const excluded = setSpeechSampleIncluded(learned, learned.samples[0].id, false, 14)
    expect(excluded.activeVersionId).toBeUndefined()
    expect(ingestSpeechSessions(excluded, [original], 15)).toBe(excluded)
    expect(JSON.stringify(original)).toBe(before)
  })
  it('creates immutable versions, rolls back by reference, and forbids reuse of excluded sample versions', () => {
    const first = addThree(), old = JSON.stringify(first.versions[0])
    const second = addSpeechSample(first, { mode: 'user-rewrite', text: examples[3], ownExpression: true }, 15)
    expect(second.versions).toHaveLength(2)
    expect(JSON.stringify(second.versions[0])).toBe(old)
    const restored = activateSpeechStyleVersion(second, second.versions[0].id, 16)
    expect(restored.activeVersionId).toBe(second.versions[0].id)
    expect(restored.versions).toEqual(second.versions)
    const excluded = setSpeechSampleIncluded(restored, restored.samples[0].id, false, 17)
    expect(() => activateSpeechStyleVersion(excluded, restored.versions[0].id)).toThrow('排除')
  })
  it('only teaches transferable expression, never sends sample facts, identity or credentials', () => {
    let workspace = addThree()
    workspace = addSpeechSample(workspace, { mode: 'user-example', text: `${examples[3]}我曾在虚构样本公司任职，这只是待核实内容。`, ownExpression: true }, 20)
    const context = speechStyleContext(workspace.versions.at(-1)!)
    expect(context).not.toContain('虚构样本公司')
    expect(context).toContain('我理解')
    expect(context).toContain('不是个人经历')
    expect(speechSampleIssue('这是个人表达的一段内容，密钥sk-123456789012345678901234567890abcdef请保密。')).toContain('凭据')
  })
  it('records rhythm only from at least two plausible PCM measurements, including read-aloud samples', () => {
    const workspace = addThree()
    workspace.samples.push(...examples.slice(0, 2).map((text, index) => ({ ...workspace.samples[index], id: `reading-${index}`, mode: 'read-aloud' as const, audioDurationMs: 60000, voicedDurationMs: 45000 })))
    const learned = learnSpeechStyle(workspace, '有真实计时', 22)
    const profile = learned.versions.at(-1)!.profile
    expect(profile.measuredRhythmSamples).toBe(2)
    expect(profile.silenceRatio).toBe(.25)
    expect(profile.segmentCharactersPerMinute).toBeGreaterThan(0)
    expect(speechStyleContext(learned.versions.at(-1)!)).toContain('包含分段边缘静音')
  })
  it('rejects malformed workspace and out-of-bound measurements without deleting user data', () => {
    const workspace = addThree()
    workspace.samples[0].audioDurationMs = 1000
    workspace.samples[0].voicedDurationMs = 2000
    expect(() => validateSpeechStyleWorkspace(workspace)).toThrow('人声')
    const malformed = addThree()
    malformed.versions[0].profile.commonPhrases = ['把我变成新的经历']
    expect(() => validateSpeechStyleWorkspace(malformed)).toThrow('版本')
  })
})
