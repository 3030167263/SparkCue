import { describe, expect, it } from 'vitest'
import { classifyInterviewerTurn } from '../src/renderer/src/services/dialogueState'

describe('dialogue state classifier', () => {
  it('does not let question marks override challenge and clarification or drop terse follow-ups', () => {
    expect(classifyInterviewerTurn('我不认同这个判断，为什么？').act).toBe('challenge')
    expect(classifyInterviewerTurn('你的意思是这件事没有上线？').act).toBe('clarification')
    for (const text of ['然后呢', '后来呢', '你个人那部分', '还是有点笼统', '继续', '结果呢']) {
      expect(classifyInterviewerTurn(text), text).toMatchObject({ act: 'follow-up', shouldGenerate: true })
    }
    expect(classifyInterviewerTurn('通勤呢')).toMatchObject({ shouldGenerate: true })
    expect(classifyInterviewerTurn('？')).toMatchObject({ shouldGenerate: true })
    expect(classifyInterviewerTurn('……')).toMatchObject({ shouldGenerate: false })
  })
  it('routes explicit questions and instructions to the question workflow', () => {
    expect(classifyInterviewerTurn('你是如何处理项目冲突的？')).toMatchObject({ act: 'question', mode: 'question', shouldGenerate: true })
    expect(classifyInterviewerTurn('请做一下自我介绍')).toMatchObject({ act: 'directive', mode: 'question', shouldGenerate: true })
    expect(classifyInterviewerTurn('请介绍一次你亲自推动项目落地并验证效果的经历。')).toMatchObject({ act: 'directive', mode: 'question', shouldGenerate: true })
    for (const text of ['介绍一下你最近负责的项目以及你解决了什么问题。', '那，讲讲你最近做的项目', '说说这个项目的经历']) {
      expect(classifyInterviewerTurn(text), text).toMatchObject({ act: 'directive', mode: 'question', shouldGenerate: true })
    }
    expect(classifyInterviewerTurn('你最近解决了什么问题。')).toMatchObject({ mode: 'question', shouldGenerate: true })
  })

  it('treats calm declarative follow-ups and pressure checks as questions', () => {
    expect(classifyInterviewerTurn('我想再了解你当时在项目里的具体角色')).toMatchObject({ act: 'follow-up', mode: 'question' })
    expect(classifyInterviewerTurn('我听下来更像团队的努力，不太像是你的个人贡献')).toMatchObject({ act: 'challenge', mode: 'question' })
  })

  it('uses recent candidate context for a declarative request to elaborate', () => {
    const state = classifyInterviewerTurn('你这个结果的具体过程和个人贡献再展开一点', {
      recentTurns: [
        { speaker: 'candidate', text: '我将页面提交成功率从百分之五十提升到百分之九十五。' },
        { speaker: 'interviewer', text: '明白。' }
      ]
    })
    expect(state).toMatchObject({ act: 'follow-up', mode: 'question', shouldGenerate: true })
  })

  it('keeps casual exchange separate and does not generate for a bare acknowledgement', () => {
    expect(classifyInterviewerTurn('我们团队平时比较重视跨部门协作。')).toMatchObject({ act: 'chat', mode: 'chat', shouldGenerate: true })
    expect(classifyInterviewerTurn('好的。')).toMatchObject({ act: 'feedback', mode: 'chat', shouldGenerate: false })
  })
})
