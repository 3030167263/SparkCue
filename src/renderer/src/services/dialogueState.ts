import type { DialogueAct, InteractionMode, Speaker } from '../../../shared/types'

export interface DialogueContextTurn {
  speaker: Speaker
  text: string
}

export interface DialogueContext {
  recentTurns?: DialogueContextTurn[]
}

export interface DialogueClassification {
  act: DialogueAct
  mode: InteractionMode
  /** A transparent rule-match strength for UI/debugging, never a generation gate. */
  confidence: number
  /** Short acknowledgements do not need an AI reply, but remain classified. */
  shouldGenerate: boolean
  label: string
  reason: string
}

export const DIALOGUE_ACT_LABELS: Record<DialogueAct, string> = {
  question: '明确提问',
  directive: '指令式提问',
  'follow-up': '追问',
  challenge: '压力追问',
  clarification: '澄清',
  chat: '聊天交流',
  feedback: '简短反馈'
}

const QUESTION_PATTERNS = [
  /[？?]/u,
  /(为什么|怎么样|怎么做|如何|是什么|有哪些|是否|多久|多少|哪一个|哪个|能不能|可不可以|方便说)/u,
  /(?:解决|做)了?什么|什么(?:问题|原因|结果|工作)|谁(?:负责|决定)|哪(?:些|种|方面)/u,
  /\b(what|why|how|when|where|who|which|would|could|can|did|do|have)\b/iu,
  /\b(tell me|describe|explain|walk me through|give me an example)\b/iu
]

const DIRECTIVE_PATTERNS = [
  /^(?:(?:那|好|好的|嗯|呃)[，,:：\s]*)?(?:介绍|讲讲|说说|谈谈|聊聊|说明|展开)(?:一下|下)?(?:你|您|最近|这|一[个段次项]|项目|经历)/u,
  /(?:^|[，。！？、\s])请.{0,24}(?:介绍|讲讲|讲一讲|说说|分享|谈谈|说明|展开)/u,
  /(?:先|重点|直接|主要|可以|麻烦).{0,16}(?:介绍|讲讲|讲一讲|说说|分享|谈谈|说明|聊聊|展开)/u,
  /(?:请你|你).{0,22}(?:介绍|讲讲|讲一讲|说说|分享|谈谈|说明|聊聊|展开)/u,
  /(?:先|重点|直接|主要).{0,12}(?:自我介绍|实习经历|项目经历|职业规划|优势|缺点)/u,
  /(?:请|麻烦|先|可以|你|咱们)?(?:做|来|先做|先来|简单做|简单来)?(?:一下|一[个段]|个)?(?:自我介绍|介绍(?:一下)?(?:自己|你自己))/u,
  /\b(?:start by|focus on|walk me through|tell me about|talk about)\b/iu
]

const FOLLOW_UP_PATTERNS = [
  /^(?:然后呢|后来呢|再往下呢|具体呢|结果呢|原因呢|你呢|还有呢|再具体些|再具体点|说重点|继续|还有|不止这些|还是太笼统|还是有点笼统)[。！？?！]*$/u,
  /^(?:那|那么)?(?:你个人|你负责|你做的|你那)(?:的)?(?:那|这)?(?:一)?部分[。！？?！]*$/u,
  /(?:我|我们)(?:还|想|再|更想|比较想).{0,12}(?:了解|知道|听听|确认|看看).{0,42}(?:你|当时|这个|这段|项目|经历|细节|角色|原因|过程|结果|贡献|职责)/u,
  /(?:那|这|刚才|你刚才|刚刚).{0,34}(?:再|继续|具体|展开|细说|讲清|说明|补充).{0,18}(?:一下|一些|说|讲|聊|展开)?/u,
  /(?:举个例子|具体一点|展开一点|细一点|详细一点|再说说|继续说|说具体点|聊具体点)/u,
  /(?:你刚才|刚才你).{0,38}(?:提到|说到|讲到).{0,26}(?:怎么|如何|具体|为什么|角色|负责|结果|处理|推进)/u,
  /\b(?:go deeper|expand on that|tell me more|be more specific|walk me through that)\b/iu
]

const CLARIFICATION_PATTERNS = [
  /(?:你的意思是|你的意思|我理解的是|我确认一下|我没太听明白|我不太明白|我想确认)/u,
  /(?:这个|这里|刚才).{0,20}(?:指的是|是指|具体是)/u,
  /\b(?:do you mean|just to clarify|help me understand)\b/iu
]

const CHALLENGE_PATTERNS = [
  /(?:我不认同|我不认可|这个依据不够|没有回答我的问题|这不是我问的|还是没说清|这个结论站不住)/u,
  /(?:听起来|我听下来|感觉).{0,28}(?:更像|不像|不太像|看不出|不够).{0,42}(?:你|个人|你的|团队|能力|贡献|作用)/u,
  /(?:但|不过|可是).{0,34}(?:更像|不像|不太像|看不出|不够|未必|只是).{0,34}(?:你|个人|你的|团队|贡献|作用|能力)/u,
  /(?:不是你的|看不出你的|没有体现你的).{0,36}(?:贡献|作用|负责|结果|怎么|如何|具体|展开|说明|讲)/u,
  /\b(?:push back|not clear what you personally)\b/iu
]

const ACKNOWLEDGEMENT = /^(?:嗯+|哦+|好(?:的)?|明白了?|收到|可以|行|不错|对(?:的)?|是的|谢谢|okay|ok|got it|right)[。！!？?]*$/iu
const CHAT_CUES = /(你好|辛苦了|感谢|今天|最近|周末|通勤|办公|团队氛围|公司文化|我们团队|我们这里|兴趣爱好|工作方式|协作方式|职业选择)/u
const CANDIDATE_REFERENCE = /(你|你刚才|刚才你|当时|这个|这段|项目|经历|结果|动作|贡献|角色|负责)/u
const EXPLANATION_CUE = /(具体|详细|展开|深入|个人|实际|到底|真正|怎么|如何|为什么|负责|解决|贡献|角色|结果|原因|过程)/u

function hasCandidateContext(context?: DialogueContext): boolean {
  return Boolean(context?.recentTurns?.some((turn) => turn.speaker === 'candidate' && turn.text.trim().length >= 4))
}

function result(act: DialogueAct, mode: InteractionMode, confidence: number, shouldGenerate: boolean, reason: string): DialogueClassification {
  return { act, mode, confidence, shouldGenerate, label: DIALOGUE_ACT_LABELS[act], reason }
}

/**
 * Uses deterministic local rules plus recent candidate turns. Calm challenges
 * and declarative requests for detail remain on the question path: preparing
 * one extra outline is preferable to silently missing a follow-up.
 */
export function classifyInterviewerTurn(text: string, context?: DialogueContext): DialogueClassification {
  const normalized = text.replace(/\s+/gu, ' ').trim()
  if (!normalized) return result('feedback', 'chat', 0, false, '空白片段')
  if (ACKNOWLEDGEMENT.test(normalized)) return result('feedback', 'chat', .96, false, '短确认语')
  // Specific speech acts win over punctuation. They are only routing hints;
  // the answer model interprets the actual conversation in the same request.
  if (CHALLENGE_PATTERNS.some((pattern) => pattern.test(normalized))) return result('challenge', 'question', .86, true, '质疑或个人贡献核验，非语气推断')
  if (CLARIFICATION_PATTERNS.some((pattern) => pattern.test(normalized))) return result('clarification', 'question', .88, true, '澄清表达')
  if (FOLLOW_UP_PATTERNS.some((pattern) => pattern.test(normalized))) return result('follow-up', 'question', .91, true, '追问提示词或简短省略表达')
  if (DIRECTIVE_PATTERNS.some((pattern) => pattern.test(normalized))) return result('directive', 'question', .93, true, '指令式面试表达')
  if (QUESTION_PATTERNS.some((pattern) => pattern.test(normalized))) return result('question', 'question', .96, true, '疑问词或问号')
  if (hasCandidateContext(context) && CANDIDATE_REFERENCE.test(normalized) && EXPLANATION_CUE.test(normalized)) {
    return result('follow-up', 'question', .78, true, '结合近期候选人表达的陈述式追问')
  }
  if (CHAT_CUES.test(normalized)) return result('chat', 'chat', .8, true, '聊天或岗位匹配交流')
  return result('chat', 'chat', .58, /[\p{L}\p{N}]/u.test(normalized), '未命中规则，保留回应机会，由模型结合真实上下文判断')
}
