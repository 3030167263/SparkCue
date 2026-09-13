import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  areDuplicateQuestions,
  isLikelyQuestion,
  isSemanticallyComplete,
  questionConfidence,
  QuestionMachine,
  outlineTriggerDelay,
  triggerDelay
} from '../src/renderer/src/services/questionMachine'

afterEach(() => vi.useRealTimers())

describe('question detection', () => {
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

  it('sends an ASR final question to generation without another trigger delay', () => {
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
    expect(events).toContain('final')
    expect(events).not.toContain('outline')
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
})
