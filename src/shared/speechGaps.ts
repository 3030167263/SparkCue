import type { EffectiveAnswerPolicy } from './answerPolicy'

export interface SpeechGaps { needsInput: string[]; optionalPreparation: string[]; gapType?: 'personal-fact' | 'permission' }

/** Classify auxiliary material against the actual task, not the model's choice
 * of “if” wording. This never invents a missing personal fact or speaks for it. */
export function speechGaps(prompt: string, task: EffectiveAnswerPolicy, knownFacts: number): SpeechGaps {
  const empty: SpeechGaps = { needsInput: [], optionalPreparation: [] }
  const personal = task.kind === 'personal-fact' || task.kind === 'experience' || task.mixed
  if (!personal && task.kind !== 'introduction' && !task.allowKnowledge && !task.allowMethods) {
    return { ...empty, gapType: 'permission', needsInput: ['当前设置只使用已确认资料。本题需要的知识资料尚未提供；可补充相关资料，或在AI回答中开启通用知识与方法。无需为专业理解题补一段本人经历。'] }
  }
  if (!prompt.trim()) return empty
  const laterQuestion = /面试官(?:继续)?追问|对方想听|如果(?:还|继续|之后|后续).{0,20}(?:追问|问到)|如需(?:进一步|展开)/u.test(prompt)
  if (!personal || laterQuestion) return { needsInput: [], optionalPreparation: [prompt] }
  const q = task.question
  const asksMore = /其他|还(?:有|做|负责|参与)|除.+以外|另外|后续|接下来|重新安排/u.test(q)
  const extra = /其他|是否还|是否也|除.+外|后续|进一步|更多|重新安排|起止时间是否需要|是否需要.*提及/u.test(prompt)
  const asksDetails = /怎么|怎样|如何|为什么|原因|经过|过程|做法|流程|提纲|分别/u.test(q)
  if (knownFacts && ((extra && !asksMore) || (!asksDetails && !asksMore && task.kind === 'experience'))) return { needsInput: [], optionalPreparation: [prompt] }
  return { needsInput: [prompt], optionalPreparation: [], gapType: 'personal-fact' }
}
