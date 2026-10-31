import type { GroundingLevel } from './types'
import { SOURCE_PLAN_SLOTS } from './sourceQuoteProtocol'

/** Explanations do not require a fictional personal project or a redesign.
 * These are delivery expectations, not an automatic semantic score. */
export const EXPLANATION_SLOTS: Record<GroundingLevel, Array<[string, string]>> = {
  1: [['definition', '先用一句具体的话讲清核心含义或机制'], ['example', '给一个与问题直接相关的通用或明确假设例子，不编本人经历']],
  2: [['causal-links', '围绕同一对象解释两个有先后或因果关系的环节'], ['trigger', '说明什么条件触发下一环节，不只罗列概念']],
  3: [['transfer', '从具体例子或已有事实归纳一条可迁移的理解；假设例子须明确标记']],
  4: [['method', '讲清一种可复用的原理或方法'], ['application', '说明它怎样解释本题中的具体对象']],
  5: [['path', '沿一条主线连接成因、影响及处理含义'], ['validation', '说明可以观察或检验什么'], ['next-decision', '说明观察结果变化时怎样调整判断']],
  6: [['path', '给主要解释或判断，并说明成立的前提'], ['condition-fallback', '指出前提不成立的情况，以及怎样调整原判断']],
  7: [['explanation-a', '第一种实质解释及适用条件'], ['explanation-b', '不同的第二种解释及适用条件'], ['recommendation', '说明本题更倾向哪一种解释及原因']],
  8: [['causal-links', '解释至少两个相关环节怎样相互影响'], ['bottleneck-cost', '指出主要瓶颈或代价'], ['validation', '说明怎样检验这些联系']],
  9: [['perspectives', '从不同业务立场解释同一问题'], ['tradeoffs', '说明价值、成本与可行性的取舍'], ['goal-change', '优先目标变化时怎样改变判断']],
  10: [['premise', '检视题目默认前提'], ['conventional', '解释常见理解成立的条件'], ['alternative', '改变一个前提，给不同解释或看待方式'], ['next-test', '收束到一个可以验证的判断或例子']]
}

export function explanationSlots(level: GroundingLevel, question: string): Array<[string, string]> {
  // A mixed understanding/application request retains its concrete action and
  // completion requirements. This only recognizes explicit task wording.
  const routing = question.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"/gu, '')
  const sentence = /(?:用|只(?:答|说|回答|讲)?|仅(?:答|说|回答|讲)?|就)(?:一|1)句(?:话)?/u.test(routing)
  const negatedSentence = /(?:不要|别|不必|不用|无需)(?:只)?(?:用|答|说|回答|讲)?(?:一|1)句|不(?:只|仅)(?:用|答|说|回答|讲)?(?:一|1)句/u.test(routing)
  if (sentence && !negatedSentence) return [['definition', '按本轮要求用一句话直接回应核心内容，不为档位另加段落或例子']]
  const application = /(?:会先|准备先|打算先)(?:核对|检查|验证|确认|看|查)|先(?:核对|检查|验证|确认|看|查)[^。！？?]{0,16}(?:什么|哪些|哪|如何|怎么|怎样)|(?:如何|怎么|怎样)(?:处理|解决|优化|设计|安排)/u.test(routing)
  if (!application && level === 1 && /(?:不要|别|不用|无需)(?:再)?举例/u.test(routing)) return EXPLANATION_SLOTS[1].filter(([id]) => id !== 'example')
  return application ? SOURCE_PLAN_SLOTS[level] : EXPLANATION_SLOTS[level]
}
