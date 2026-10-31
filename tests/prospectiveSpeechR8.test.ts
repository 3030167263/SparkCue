import { describe, expect, it } from 'vitest'
import { inspectSpokenPerspective } from '../src/shared/spokenPerspective'
import { SpeechStreamDecoder } from '../src/shared/speechAnswer'
import type { GenerateAnswerRequest } from '../src/shared/types'

const request: GenerateAnswerRequest = { requestId: 'r8-future-local', providerId: 'mock', question: '假设转派重复，你先核对什么？只给第一步。', role: '服务产品经理', stage: 'final', groundingLevel: 8, answerLength: 'standard', language: 'zh', framework: 'direct', transcriptContext: '', customInstructions: '', evidence: [] }
function decode(raw: string, input = request) {
  const decoder = new SpeechStreamDecoder(input, 'facts-first-inference', 4)
  const answer = decoder.push(raw) + decoder.finish().text
  return { answer, support: decoder.finish().support }
}
describe('R8 typed prospective clauses retain first person without claiming history', () => {
  it.each([
    '我先查退回原因，把状态和记录对齐。',
    '我会先核对退回状态，只有原因核清了，我才能判断应该找谁对齐。',
    '如果状态口径没有问题，那我就不会继续增加分类，而是先核对交接条件。',
    '我先比较两边的记录，再按同一口径看差异。'
  ])('retains a future action and its dependent clause: %s', text => {
    expect(inspectSpokenPerspective(text, 'prospective').requiresPersonalSource).toBe(false)
    expect(decode('<<<P:action>>>' + text + '\n').answer).toBe(text + '\n')
  })
  it('does not invent the prospective frame from an unmarked past statement', () => {
    expect(inspectSpokenPerspective('我先查记录。').requiresPersonalSource).toBe(true)
  })
  it.each([
    '当时我先查退回原因。', '我先核对过所有工单。', '我先检查了状态。',
    '我先查记录，因为我以前负责过完整改造。',
    '我会先查记录，去年主导了全部开发。',
    '我能独立管理研发团队。', '我就会英语。',
    '我先核对我以前主导过的项目记录。'
  ])('still rejects unknown past actions and capabilities: %s', text => {
    expect(inspectSpokenPerspective(text, 'prospective').requiresPersonalSource).toBe(true)
    expect(decode('<<<P:action>>>' + text + '\n').answer).toBe('')
  })
  it('does not relax first-step scope because the language is now accepted', () => {
    expect(decode('<<<P:action>>>我先查记录，再制定改造方案。\n').answer).toBe('')
  })
  it('preserves all packet boundaries and the original visible sentence', () => {
    const text = '我先核对工单记录，只有状态明确了，我才能判断退回是否合理。'
    const raw = `<<<P:action>>>${text}\n`
    for (let index = 1; index < raw.length; index++) {
      const decoder = new SpeechStreamDecoder(request, 'facts-first-inference', 4)
      expect(decoder.push(raw.slice(0, index)) + decoder.push(raw.slice(index)) + decoder.finish().text).toBe(text + '\n')
    }
  })
})
