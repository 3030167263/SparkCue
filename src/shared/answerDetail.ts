import type { AnswerLength, GenerateAnswerRequest } from './types'

/** Stable IDs preserve historical requests; labels describe content, not generation time. */
export const ANSWER_DETAIL = {
  'one-line': { label: '一句直答', description: '先给结论，只补一个必要理由；适合确认、短追问或被打断后接话。', rule: '用1到2句直接回应当前重点，结论加一个必要理由；不重复背景，不额外展开项目故事。', tokens: 150 },
  brief: { label: '要点提示', description: '3～5个可扫读要点，用于自己组织语言，不是完整口述稿。', rule: '只输出3到5条可快速扫读的要点，不写长段落；每条提供具体信息而不是空泛标题。', tokens: 240 },
  standard: { label: '自然作答', description: '一个观点、一个依据、必要时一段经历；约30秒仅作参考。', rule: '先直接回应，必要时给一个最相关的依据或真实例子，最多2个自然短段。窄追问或聊天一两句说清即可，不必凑满两段。约30秒仅作参考，不为凑时长补话。', tokens: 520 },
  detailed: { label: '展开说明', description: '交代背景、个人行动、判断及结果；适合经历题，不机械凑60秒。', rule: '围绕一条主线展开背景、个人行动、关键判断和结果，分3个自然短段，优先回答本轮新增追问。约60秒仅作参考。', tokens: 900 },
  deep: { label: '深度方案', description: '具体步骤、关键取舍、风险与验证办法；适合方案题，不等于写长报告。', rule: '给出具体可执行步骤、关键取舍、主要风险和验证方法。最多5个短段，先说最值得采用的路径；经历必须有资料依据，通用方案用“我会”。', tokens: 1600 },
  adaptive: { label: '按需自适应', description: '短追问短答；经历题给行动和结果；方案题讲方法与取舍，避免过度回答。', rule: '根据本轮对话任务决定展开程度：确认或窄追问用1到2句；经历题讲一个相关情境、行动与结果；方案题给步骤、取舍与验证。最多4个短段，不重复已说内容。', tokens: 1100 }
} as const satisfies Record<AnswerLength, { label: string; description: string; rule: string; tokens: number }>
export const ANSWER_DETAIL_OPTIONS = Object.entries(ANSWER_DETAIL).map(([value, item]) => ({ value: value as AnswerLength, label: item.label }))
export const isAnswerDetail = (value: unknown): value is AnswerLength => typeof value === 'string' && Object.hasOwn(ANSWER_DETAIL, value)
export function answerDetailRule(request: Pick<GenerateAnswerRequest, 'stage' | 'interactionMode' | 'answerLength'>): string {
  if (request.stage === 'outline') return request.interactionMode === 'chat' ? '当前输出为聊天回应骨架：只输出2到4条短要点，每条一句话。' : '当前输出为回答骨架：最多6条短要点，每条一句话，不输出完整口述稿。'
  const detail = ANSWER_DETAIL[request.answerLength] ?? ANSWER_DETAIL.standard
  return `本轮回答详尽度：${detail.label}。${detail.rule}${request.interactionMode === 'chat' ? '\n这是自然交流，不是答辩；只回应对方关心的内容，不强塞项目故事或无关追问。' : ''}\n详尽度只改变信息覆盖和结构，不放宽个人事实边界，也不代表生成耗时。`
}
