import type { GroundingLevel } from './types'
import { createDefaultGroundingPrompts } from './prompts/defaultGroundingPrompts'

export type GroundingPolicy = 'evidence-required' | 'evidence-priority' | 'generic-marked'

export interface GroundingGuidance {
  policy: GroundingPolicy
  /** A unique, visible name for each of the ten levels. */
  label: string
  shortLabel: string
  description: string
  /** A model-facing contract that changes source selection and answer shape. */
  answerDirective: string
  needsWarning: boolean
}

const GUIDANCE: Record<GroundingLevel, GroundingGuidance> = {
  1: {
    policy: 'evidence-required', label: '逐句核验', shortLabel: '核验', needsWarning: false,
    description: '最紧：每一条第一人称事实都必须可在资料中直接定位；资料没写就明确说明未覆盖。',
    answerDirective: '只选与问题直接对应的资料原句或明确事实。按“事实结论 → 资料事实 → 资料范围”三句式组织；没有直接依据就明确说资料未覆盖，不补充解释。'
  },
  2: {
    policy: 'evidence-required', label: '关键事实', shortLabel: '事实', needsWarning: false,
    description: '只保留最关键的 1–2 条已核验事实，避免把不相关经历硬塞进回答。',
    answerDirective: '从资料中挑 1 到 2 个最相关、最具体的事实。先直接回答，再说明这个事实与问题的关系；省略没有直接支持的背景、推论和延伸。'
  },
  3: {
    policy: 'evidence-required', label: '经历主线', shortLabel: '主线', needsWarning: false,
    description: '用可核验的经历串成简短主线，但不把资料之外的因果、职责或结果补成事实。',
    answerDirective: '只用资料中可验证的经历，按“背景 → 本人已写明的行动/职责 → 已写明的结果或收获”串成一条主线。缺失的环节直接略过，不补写。'
  },
  4: {
    policy: 'evidence-priority', label: '证据驱动', shortLabel: '证据', needsWarning: false,
    description: '默认：优先用资料回答，必要时只补充不冒充经历的通用思路。',
    answerDirective: '先给结论，再使用两条最相关资料事实支撑，最后补一句与岗位的安全关联。通用思路只能用于解释方法，必须与本人事实分开，不能混写。'
  },
  5: {
    policy: 'evidence-priority', label: '均衡表达', shortLabel: '均衡', needsWarning: false,
    description: '在资料事实、个人方法和岗位关联之间保持均衡，适合常规面试回答。',
    answerDirective: '按“真实案例/能力 → 本人做法 → 与岗位的关联”组织。案例事实必须来自资料；方法论可通用但不能变成未证实的个人经历。'
  },
  6: {
    policy: 'evidence-priority', label: '岗位贴合', shortLabel: '岗位', needsWarning: false,
    description: '优先回应 JD 需求，再用资料中的能力或项目说明匹配点。',
    answerDirective: '先点出岗位真正需要的能力或协作方式，再选一项资料事实证明匹配，最后说明入职后会如何把已验证能力用于该岗位。不要把计划写成已经发生的成绩。'
  },
  7: {
    policy: 'generic-marked', label: '通用补位', shortLabel: '补位', needsWarning: true,
    description: '先保留一条已核验事实，其余空白用带“通用参考”标记的练习表达补位。',
    answerDirective: '先给一条最相关的已验证资料事实；资料没覆盖的回答部分改为“【通用参考】”的可练习表达，不得将其改写成真实第一人称经历。'
  },
  8: {
    policy: 'generic-marked', label: '方法框架', shortLabel: '框架', needsWarning: true,
    description: '将资料事实与可迁移的方法框架分开呈现，适合讨论分析、协作和决策方式。',
    answerDirective: '用“已验证事实 → 【通用参考】方法框架 → 岗位应用假设”三段组织。方法框架可以完整，但任何未验证的公司、项目、数字和成果都必须保持通用或假设语气。'
  },
  9: {
    policy: 'generic-marked', label: '情景演练', shortLabel: '演练', needsWarning: true,
    description: '以“如果遇到该情景”的练习口径组织，适合资料没有覆盖的陌生问题。',
    answerDirective: '先区分资料中已有的能力与没有覆盖的情景。对未覆盖部分使用“【通用参考】如果遇到…我会…”的条件句，按步骤说明处理方式，绝不伪装成做过的经历。'
  },
  10: {
    policy: 'generic-marked', label: '开放模拟', shortLabel: '模拟', needsWarning: true,
    description: '最松：可提供完整的通用练习口径，但所有无依据内容必须明确标为通用参考。',
    answerDirective: '以“【通用参考】”开头给出一套可练习的完整回答结构，重点是思考过程、沟通和取舍；只有资料明确写出的内容才能用第一人称事实，其余全部保持建议或假设语气。'
  }
}

const DEFAULT_PROMPT_METADATA = createDefaultGroundingPrompts()

/** Returns the compatibility response contract used until the modular runtime
 * activates the full 0.5.5 templates through the Phase 7 assembler. Names come from the
 * single default catalog so the UI and demo model do not maintain duplicates. */
export function groundingGuidance(level: GroundingLevel): GroundingGuidance {
  return {
    ...GUIDANCE[level],
    label: DEFAULT_PROMPT_METADATA[level].name,
    shortLabel: DEFAULT_PROMPT_METADATA[level].shortName
  }
}
