import type { GroundingLevel } from './types'

export type GroundingPolicy = 'evidence-required' | 'evidence-priority' | 'generic-marked'

export interface GroundingGuidance {
  policy: GroundingPolicy
  label: string
  shortLabel: string
  description: string
  needsWarning: boolean
}

export function groundingGuidance(level: GroundingLevel): GroundingGuidance {
  if (level <= 3) return { policy: 'evidence-required', label: '严格依据资料', shortLabel: '严格', description: '第一人称经历、项目、职责和数字必须有已导入资料依据；没有依据时明确说明资料未覆盖。', needsWarning: false }
  if (level <= 6) return { policy: 'evidence-priority', label: '资料优先', shortLabel: '平衡', description: '优先使用资料依据；可补充通用思路，但不能把推测写成你的真实经历。', needsWarning: false }
  return { policy: 'generic-marked', label: '通用练习优先', shortLabel: '宽松', description: '可以给出通用或假设性练习表达，但会标注为“通用参考”，不会虚构你的公司、项目、职责或结果。', needsWarning: true }
}
