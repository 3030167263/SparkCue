export interface SpokenPlanCoverage {
  partId: string
  slots: Array<{ id: string; description: string; status: 'received' | 'missing' | 'blocked' | 'unverified' }>
}
export function hasSpokenPlanGaps(coverage?: SpokenPlanCoverage[]): boolean {
  return Boolean(coverage?.some(part => part.slots.some(slot => slot.status === 'missing' || slot.status === 'blocked')))
}
export const PLAN_GAP_MESSAGE = '本轮部分方案段落没有保留有效正文，请展开档位段落核对；可按当前设置重写。'
