import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  areDuplicateQuestions,
  isLikelyQuestion,
  isSemanticallyComplete,
  mergeTranscriptFragments,
  normalizeMergeGap,
  questionConfidence,
  QuestionMachine,
  outlineTriggerDelay,
  triggerDelay
} from '../src/renderer/src/services/questionMachine'

afterEach(() => vi.useRealTimers())

describe('question detection', () => {
  it('shares the audio endpoint origin with the merge gap, preserves corrections and ignores punctuation repeats', () => {
    vi.useFakeTimers()
    const onFinal = vi.fn(), onRevision = vi.fn(), interrupted = vi.fn()
    const machine = new QuestionMachine('stable', { onState: vi.fn(), onPrepare: vi.fn(), onOutline: vi.fn(), onFinal, onRevision, onSpeechResumed: interrupted }, { mergeGapMs: 700 })
    machine.start()
    machine.push('请介绍你最近做过的项目', false, undefined, 'audio-1')
    const ended = Date.now()
    vi.advanceTimersByTime(300)
    machine.observeEndpoint({ utteranceId: 'audio-1', phase: 'end', audioEndedAt: ended })
    vi.advanceTimersByTime(399); expect(onFinal).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1); expect(onFinal).toHaveBeenCalledTimes(1)
    const before = interrupted.mock.calls.length
    machine.push('请介绍你最近做过的项目？', true, undefined, 'audio-1', ended)
    expect(onRevision).toHaveBeenLastCalledWith(expect.any(String), expect.any(Object), expect.any(Object), false)
    expect(interrupted.mock.calls.length).toBe(before)
    machine.stop()
  })
  it('does not end a connector at VAD pause and lets a user explicitly answer available text', () => {
    vi.useFakeTimers()
    const final = vi.fn()
    const machine = new QuestionMachine('stable', { onState: vi.fn(), onPrepare: vi.fn(), onOutline: vi.fn(), onFinal: final })
    machine.start(); expect(machine.answerNow()).toBe(false)
    machine.push('请介绍你的项目以及', false, undefined, 'unfinished')
    machine.observeEndpoint({ utteranceId: 'unfinished', phase: 'end', audioEndedAt: Date.now() - 500 })
    vi.advanceTimersByTime(1500); expect(final).not.toHaveBeenCalled()
    expect(machine.answerNow()).toBe(true)
    expect(final).toHaveBeenCalledTimes(1)
    expect(machine.answerNow()).toBe(false)
    machine.stop()
  })
  it('does not add the full merge delay after a late corrected final', () => {
    vi.useFakeTimers()
    const final = vi.fn()
    const machine = new QuestionMachine('stable', { onState: vi.fn(), onPrepare: vi.fn(), onOutline: vi.fn(), onFinal: final }, { mergeGapMs: 600 })
    machine.start()
    machine.push('请介绍你最近的项目。', true, undefined, 'late', Date.now() - 650)
    vi.advanceTimersByTime(1)
    expect(final).toHaveBeenCalledTimes(1)
    machine.stop()
  })
  it('uses a neural endpoint for a plain directive without waiting for punctuation', () => {
    vi.useFakeTimers()
    const final = vi.fn()
    const machine = new QuestionMachine('stable', { onState: vi.fn(), onPrepare: vi.fn(), onOutline: vi.fn(), onFinal: final }, { mergeGapMs: 600 })
    machine.start()
    machine.push('介绍一下你最近负责的项目以及你解决了什么问题', false, undefined, 'plain')
    vi.advanceTimersByTime(350)
    machine.observeEndpoint({ utteranceId: 'plain', phase: 'end', audioEndedAt: Date.now() - 350 })
    vi.advanceTimersByTime(250)
    expect(final).toHaveBeenCalledTimes(1)
    machine.stop()
  })
  it('detects common Chinese interview questions', () => {
    expect(isLikelyQuestion('请介绍一下你做过的项目')).toBe(true)
    expect(isLikelyQuestion('你不用讲课程经历，直接讲最近两段实习经历就好')).toBe(true)
    expect(isLikelyQuestion('请做自我介绍')).toBe(true)
    expect(isLikelyQuestion('哎你好请做自我介绍')).toBe(true)
    expect(isLikelyQuestion('我想再了解一下你当时在项目里的具体角色')).toBe(true)
    expect(isLikelyQuestion('那这部分你再展开一点')).toBe(true)
    expect(isLikelyQuestion('那你当时在这个项目里具体负责需求拆解和推进')).toBe(true)
    expect(isLikelyQuestion('今天天气不错')).toBe(false)
    expect(isLikelyQuestion('我想了解一下今天天气')).toBe(false)
  })

  it('detects English interview questions and reports confidence', () => {
    expect(isLikelyQuestion('How do you prioritize competing product requests?')).toBe(true)
    expect(questionConfidence('请介绍一下你最有挑战的项目')).toBeGreaterThanOrEqual(0.6)
    expect(questionConfidence('今天天气不错')).toBeLessThan(0.48)
  })

  it('normalizes punctuation when checking duplicate questions', () => {
    expect(areDuplicateQuestions('你为什么想加入我们？', '你为什么想加入我们')).toBe(true)
    expect(areDuplicateQuestions('请介绍项目', '你的职业规划是什么')).toBe(false)
  })

  it('does not finalize a sentence ending with a connector', () => {
    expect(isSemanticallyComplete('请介绍一下这个项目以及')).toBe(false)
    expect(isSemanticallyComplete('你是如何解决这个问题的？')).toBe(true)
  })

  it('uses 800ms as balanced trigger delay', () => {
    expect(triggerDelay('balanced')).toBe(800)
    expect(outlineTriggerDelay('fast')).toBe(120)
    expect(normalizeMergeGap(712)).toBe(700)
    expect(normalizeMergeGap(10_000)).toBe(1500)
  })

  it('merges cumulative ASR text, overlap and a corrected revision without duplicating words', () => {
    expect(mergeTranscriptFragments('请介绍一下', '请介绍一下你最近的项目')).toBe('请介绍一下你最近的项目')
    expect(mergeTranscriptFragments('你刚才提到项目', '项目的结果，可以')).toBe('你刚才提到项目的结果，可以')
    expect(mergeTranscriptFragments('I want to hear about', 'about your project')).toBe('I want to hear about your project')
    expect(mergeTranscriptFragments('我想了解你的项目', '我想了解您在项目中的角色')).toBe('我想了解您在项目中的角色')
  })

  it('prepares and outlines an in-progress question before the final transcript arrives', () => {
    vi.useFakeTimers()
    const events: string[] = []
    const machine = new QuestionMachine('balanced', {
      onState: (state) => events.push(`state:${state}`),
      onPrepare: () => events.push('prepare'),
      onOutline: () => events.push('outline'),
      onFinal: () => events.push('final')
    })
    machine.start()
    machine.push('请介绍一下你做过的项目？', false)
    vi.advanceTimersByTime(180)
    expect(events).toContain('outline')
    expect(events).not.toContain('final')
    vi.advanceTimersByTime(620)
    expect(events).toContain('final')
  })

  it('starts the low-latency path for a self-introduction instruction before ASR finalization', () => {
    vi.useFakeTimers()
    const events: string[] = []
    const machine = new QuestionMachine('balanced', {
      onState: (state) => events.push(`state:${state}`),
      onPrepare: () => events.push('prepare'),
      onOutline: () => events.push('outline'),
      onFinal: () => events.push('final')
    })
    machine.start()
    machine.push('哎你好请做自我介绍', false)
    expect(events).toContain('prepare')
    vi.advanceTimersByTime(180)
    expect(events).toContain('outline')
    vi.advanceTimersByTime(620)
    expect(events).toContain('final')
  })

  it('starts the same low-latency path for a calm declarative follow-up', () => {
    vi.useFakeTimers()
    const events: string[] = []
    const machine = new QuestionMachine('balanced', {
      onState: (state) => events.push(`state:${state}`),
      onPrepare: () => events.push('prepare'),
      onOutline: () => events.push('outline'),
      onFinal: () => events.push('final')
    })
    machine.start()
    machine.push('我想再了解一下你当时在项目里的具体角色', false)
    expect(events).toContain('prepare')
    vi.advanceTimersByTime(180)
    expect(events).toContain('outline')
    vi.advanceTimersByTime(620)
    expect(events).toContain('final')
  })

  it('waits only for the configured merge gap after an ASR final question', () => {
    vi.useFakeTimers()
    const events: string[] = []
    const machine = new QuestionMachine('balanced', {
      onState: (state) => events.push(`state:${state}`),
      onPrepare: () => events.push('prepare'),
      onOutline: () => events.push('outline'),
      onFinal: () => events.push('final')
    })
    machine.start()
    machine.push('直接讲你最近两段实习经历就好', true)
    expect(events).toContain('prepare')
    expect(events).not.toContain('final')
    vi.advanceTimersByTime(599)
    expect(events).not.toContain('final')
    vi.advanceTimersByTime(1)
    expect(events).toContain('final')
  })

  it('keeps adjacent final fragments in one turn for the selected merge interval', () => {
    vi.useFakeTimers()
    const finals: string[] = []
    const machine = new QuestionMachine('balanced', {
      onState: () => undefined,
      onPrepare: () => undefined,
      onOutline: () => undefined,
      onFinal: (question) => finals.push(question)
    }, { mergeGapMs: 700 })
    machine.start()
    machine.push('你刚才提到这个结果，', true)
    vi.advanceTimersByTime(500)
    machine.push('但我更想了解你个人具体解决了什么问题', true)
    vi.advanceTimersByTime(699)
    expect(finals).toEqual([])
    vi.advanceTimersByTime(1)
    expect(finals).toEqual(['你刚才提到这个结果，但我更想了解你个人具体解决了什么问题'])
  })

  it('replaces an identified ASR partial with its corrected final even when the first word changes', () => {
    vi.useFakeTimers()
    const finals: string[] = []
    const machine = new QuestionMachine('balanced', {
      onState: () => undefined, onPrepare: () => undefined, onOutline: () => undefined,
      onFinal: (question) => finals.push(question)
    })
    machine.start()
    machine.push('并介绍一下你最近负责的项目以及你解决了什么问题', false, undefined, 'utterance-a')
    vi.advanceTimersByTime(200)
    machine.push('请介绍一下你最近负责的项目以及你解决了什么问题。', true, undefined, 'utterance-a')
    vi.advanceTimersByTime(600)
    expect(finals).toEqual(['请介绍一下你最近负责的项目以及你解决了什么问题。'])
  })

  it('preserves preceding final fragments while revising only the current identified utterance', () => {
    vi.useFakeTimers()
    const finals: string[] = []
    const machine = new QuestionMachine('balanced', {
      onState: () => undefined, onPrepare: () => undefined, onOutline: () => undefined,
      onFinal: (question) => finals.push(question)
    }, { mergeGapMs: 700 })
    machine.start()
    machine.push('你刚才提到这个结果，', true, undefined, 'utterance-a')
    vi.advanceTimersByTime(200)
    machine.push('但我更想了解你团体解决的问题', false, undefined, 'utterance-b')
    vi.advanceTimersByTime(200)
    machine.push('但我更想了解你个人具体解决了什么问题', true, undefined, 'utterance-b')
    vi.advanceTimersByTime(700)
    expect(finals).toEqual(['你刚才提到这个结果，但我更想了解你个人具体解决了什么问题'])
  })

  it('never treats different identified utterances as revisions just because their wording is similar', () => {
    vi.useFakeTimers()
    const finals: string[] = []
    const machine = new QuestionMachine('balanced', {
      onState: () => undefined, onPrepare: () => undefined, onOutline: () => undefined,
      onFinal: (question) => finals.push(question)
    })
    machine.start()
    machine.push('请介绍一下第一个项目。', true, undefined, 'utterance-a')
    vi.advanceTimersByTime(600)
    machine.markGenerationSettled()
    machine.push('请介绍一下第二个项目。', true, undefined, 'utterance-b')
    vi.advanceTimersByTime(600)
    expect(finals).toEqual(['请介绍一下第一个项目。', '请介绍一下第二个项目。'])
  })

  it('retains similar adjacent utterances instead of overwriting a genuine second instruction', () => {
    vi.useFakeTimers()
    const finals: string[] = []
    const machine = new QuestionMachine('balanced', {
      onState: () => undefined, onPrepare: () => undefined, onOutline: () => undefined,
      onFinal: (question) => finals.push(question)
    })
    machine.start()
    machine.push('请介绍一下第一个项目。', true, undefined, 'utterance-a')
    vi.advanceTimersByTime(200)
    machine.push('请介绍一下第二个项目。', true, undefined, 'utterance-b')
    vi.advanceTimersByTime(600)
    expect(finals).toEqual(['请介绍一下第一个项目。请介绍一下第二个项目。'])
  })

  it('corrects a late final after early generation without duplicating its prior wording', () => {
    vi.useFakeTimers()
    const finals: string[] = []
    const interrupted = vi.fn()
    const revised = vi.fn()
    const machine = new QuestionMachine('fast', {
      onState: () => undefined, onPrepare: () => undefined, onOutline: () => undefined,
      onFinal: (question) => finals.push(question), onSpeechResumed: interrupted, onRevision: revised
    })
    machine.start()
    machine.push('你在项目里负责团体工作', false, undefined, 'utterance-a')
    vi.advanceTimersByTime(500)
    interrupted.mockClear()
    machine.push('你在项目里负责具体什么工作？', true, undefined, 'utterance-a')
    vi.advanceTimersByTime(600)
    expect(interrupted).not.toHaveBeenCalled()
    expect(finals).toEqual(['你在项目里负责团体工作'])
    expect(revised).toHaveBeenCalledWith('你在项目里负责具体什么工作？', expect.anything(),
      expect.objectContaining({ utteranceIds: ['utterance-a'], stable: true }), true)
  })

  it('starts a deliberately submitted question as a separate turn from pending ASR text', () => {
    vi.useFakeTimers()
    const finals: string[] = []
    const machine = new QuestionMachine('balanced', {
      onState: () => undefined,
      onPrepare: () => undefined,
      onOutline: () => undefined,
      onFinal: (question) => finals.push(question)
    }, { mergeGapMs: 700 })
    machine.start()
    machine.push('请先简单介绍一下你自己', true)
    vi.advanceTimersByTime(100)
    machine.beginNewTurn()
    machine.push('Tell me about a time you resolved a difficult project conflict.', true)
    vi.advanceTimersByTime(700)
    expect(finals).toEqual(['Tell me about a time you resolved a difficult project conflict.'])
  })

  it.each(['不要只说数量，槐溪项目对照了几张记录表？', '只说数量，槐溪项目对照了几张记录表？'])('accepts a deliberate new turn without the previous duplicate window: %s', next => {
    vi.useFakeTimers()
    const final = vi.fn()
    const machine = new QuestionMachine('balanced', { onState: vi.fn(), onPrepare: vi.fn(), onOutline: vi.fn(), onFinal: final }, { mergeGapMs: 700 })
    machine.start()
    const first = '只说数量，槐溪项目对照了几张记录表？'
    machine.push(first, true)
    vi.advanceTimersByTime(700)
    expect(final).toHaveBeenCalledTimes(1)
    machine.beginNewTurn()
    machine.push(next, true)
    vi.advanceTimersByTime(700)
    expect(final).toHaveBeenCalledTimes(2)
    expect(final.mock.calls[1][0]).toBe(next)
    machine.stop()
  })

  it('does not treat an eight-second-late correction of the same decoder utterance as a new question', () => {
    vi.useFakeTimers()
    const finals: string[] = []
    const revised = vi.fn()
    const machine = new QuestionMachine('balanced', {
      onState: () => undefined, onPrepare: () => undefined, onOutline: () => undefined,
      onFinal: (question) => finals.push(question), onRevision: revised
    })
    machine.start()
    machine.push('并介绍一下你最近负责的项目以及你解决了什么问题', false, undefined, 'late-a')
    vi.advanceTimersByTime(800)
    machine.markGenerationSettled()
    vi.advanceTimersByTime(8_000)
    machine.push('请介绍一下你最近负责的项目以及你解决了什么问题。', true, undefined, 'late-a')
    vi.advanceTimersByTime(800)
    expect(finals).toHaveLength(1)
    expect(revised).toHaveBeenCalledWith('请介绍一下你最近负责的项目以及你解决了什么问题。', expect.anything(),
      expect.objectContaining({ utteranceIds: ['late-a'], stable: true }), true)
  })

  it('routes a correction beyond the text duplicate window to the original turn without interrupting a new turn', () => {
    vi.useFakeTimers()
    const finalized = vi.fn()
    const revised = vi.fn()
    const resumed = vi.fn()
    const machine = new QuestionMachine('balanced', {
      onState: () => undefined, onPrepare: () => undefined, onOutline: () => undefined,
      onFinal: finalized, onRevision: revised, onSpeechResumed: resumed
    })
    machine.start()
    machine.push('请介绍一下项目', false, undefined, 'old-id')
    vi.advanceTimersByTime(800)
    const firstTurn = finalized.mock.calls[0][2]
    machine.markGenerationSettled()
    vi.advanceTimersByTime(20_000)
    machine.push('请介绍一下项目', true, undefined, 'new-id')
    vi.advanceTimersByTime(600)
    const newTurn = finalized.mock.calls[1][2]
    resumed.mockClear()
    machine.push('请介绍一下你个人在项目中的贡献', true, undefined, 'old-id')
    expect(finalized).toHaveBeenCalledTimes(2)
    expect(revised.mock.calls[0][2].id).toBe(firstTurn.id)
    expect(machine.isCurrentTurn(firstTurn.id)).toBe(false)
    expect(machine.isCurrentTurn(newTurn.id)).toBe(true)
    expect(resumed).not.toHaveBeenCalled()
  })

  it('confirms unchanged wording once, including while generation is in flight', () => {
    vi.useFakeTimers()
    const finalized = vi.fn()
    const revised = vi.fn()
    const machine = new QuestionMachine('balanced', {
      onState: () => undefined, onPrepare: () => undefined, onOutline: () => undefined,
      onFinal: finalized, onRevision: revised
    })
    machine.start()
    machine.push('请介绍一下最近的项目', false, undefined, 'same-id')
    vi.advanceTimersByTime(800)
    machine.push('请介绍一下最近的项目。', true, undefined, 'same-id')
    machine.push('请介绍一下最近的项目。', true, undefined, 'same-id')
    expect(finalized).toHaveBeenCalledTimes(1)
    expect(revised).toHaveBeenCalledTimes(1)
    expect(revised.mock.calls[0][3]).toBe(false)
    expect(revised.mock.calls[0][2].stable).toBe(true)
  })

  it('debounces revised partials and lets the final cancel a pending revision timer', () => {
    vi.useFakeTimers()
    const revised = vi.fn()
    const machine = new QuestionMachine('balanced', {
      onState: () => undefined, onPrepare: () => undefined, onOutline: () => undefined,
      onFinal: () => undefined, onRevision: revised
    })
    machine.start()
    machine.push('请介绍一下最近的项目', false, undefined, 'same-id')
    vi.advanceTimersByTime(800)
    machine.push('请介绍一下最近项目的结果', false, undefined, 'same-id')
    vi.advanceTimersByTime(200)
    machine.push('请介绍一下最近项目的结果和贡献。', true, undefined, 'same-id')
    vi.advanceTimersByTime(1_000)
    expect(revised).toHaveBeenCalledTimes(1)
    expect(revised.mock.calls[0][0]).toBe('请介绍一下最近项目的结果和贡献。')
  })

  it('still interrupts a correction generation when the interviewer starts a new utterance', () => {
    vi.useFakeTimers()
    const resumed = vi.fn()
    const machine = new QuestionMachine('balanced', {
      onState: () => undefined, onPrepare: () => undefined, onOutline: () => undefined,
      onFinal: () => undefined, onSpeechResumed: resumed,
      onRevision: () => { machine.markGenerationSettled() }
    })
    machine.start()
    machine.push('并介绍一下你的项目', false, undefined, 'first')
    vi.advanceTimersByTime(800)
    machine.markGenerationSettled()
    machine.push('请介绍一下你的项目', true, undefined, 'first')
    machine.push('你个人负责什么？', false, undefined, 'second')
    expect(resumed).toHaveBeenCalledOnce()
  })

  it('routes a chat turn through the final handler but skips bare feedback', () => {
    vi.useFakeTimers()
    const finals: string[] = []
    const machine = new QuestionMachine('balanced', {
      onState: () => undefined,
      onPrepare: () => undefined,
      onOutline: () => undefined,
      onFinal: (text, classification) => finals.push(`${classification.mode}:${text}`)
    }, { mergeGapMs: 600 })
    machine.start()
    machine.push('我们团队平时比较重视跨部门协作。', true)
    vi.advanceTimersByTime(600)
    machine.push('好的。', true)
    vi.advanceTimersByTime(600)
    expect(finals).toEqual(['chat:我们团队平时比较重视跨部门协作。'])
  })

  it('does not trigger the same finalized question twice in the duplicate window', () => {
    vi.useFakeTimers()
    const finals: string[] = []
    const machine = new QuestionMachine('fast', {
      onState: () => undefined,
      onPrepare: () => undefined,
      onOutline: () => undefined,
      onFinal: (question) => finals.push(question)
    })
    machine.start()
    machine.push('你为什么想加入我们？', true)
    machine.push('你为什么想加入我们', true)
    vi.advanceTimersByTime(1_000)
    expect(finals).toHaveLength(1)
  })

  it('does not suppress a different rapid follow-up just because another question was recent', () => {
    vi.useFakeTimers()
    const finals: string[] = []
    const machine = new QuestionMachine('fast', {
      onState: () => undefined,
      onPrepare: () => undefined,
      onOutline: () => undefined,
      onFinal: (question) => finals.push(question)
    }, { mergeGapMs: 250 })
    machine.start()
    machine.push('请介绍一下你最近的项目。', true)
    vi.advanceTimersByTime(250)
    machine.push('那你在其中具体负责什么？', true)
    vi.advanceTimersByTime(250)
    expect(finals).toEqual(['请介绍一下你最近的项目。', '那你在其中具体负责什么？'])
  })

  it('cancels an in-flight answer on new interviewer speech without cancelling duplicate ASR', () => {
    vi.useFakeTimers()
    const finals: string[] = []
    let interruptions = 0
    const machine = new QuestionMachine('fast', {
      onState: () => undefined,
      onPrepare: () => undefined,
      onOutline: () => undefined,
      onFinal: (question) => finals.push(question),
      onSpeechResumed: () => { interruptions += 1 }
    }, { mergeGapMs: 250 })
    machine.start()
    machine.push('请介绍一下你最近的项目。', true)
    vi.advanceTimersByTime(250)
    expect(finals).toEqual(['请介绍一下你最近的项目。'])
    machine.push('请介绍一下你最近的项目', true)
    expect(interruptions).toBe(0)
    machine.push('那你具体负责什么？', false)
    expect(interruptions).toBe(1)
    vi.advanceTimersByTime(500)
    expect(finals).toEqual(['请介绍一下你最近的项目。', '那你具体负责什么？'])
  })

  it('does not report an interruption after the answer stream has settled', () => {
    vi.useFakeTimers()
    let interruptions = 0
    const machine = new QuestionMachine('fast', {
      onState: () => undefined,
      onPrepare: () => undefined,
      onOutline: () => undefined,
      onFinal: () => undefined,
      onSpeechResumed: () => { interruptions += 1 }
    }, { mergeGapMs: 250 })
    machine.start()
    machine.push('请介绍一下你最近的项目。', true)
    vi.advanceTimersByTime(250)
    machine.markGenerationSettled()
    machine.push('那你具体负责什么？', true)
    expect(interruptions).toBe(0)
  })
})
