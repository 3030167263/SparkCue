/** Bounded surface check, not a semantic quality score. A substantive stance
 * or necessary clarification must not be mistaken for a bare acknowledgement. */
export function isBareAgreement(text: string): boolean {
  const core = text.trim().replace(/[。！!\s]+$/u, '')
  return /^(?:我(?:也|很|非常)?(?:认同|同意|赞同)(?:这(?:个说法|个观点|一点)|你(?:说的|的观点))?|我觉得(?:很|非常)?有道理|是的|是这样|对|对的|确实|确实如此|的确|说得对)$/u.test(core)
}

export interface SpokenDeliveryIssue {
  code: 'chat-acknowledgement-only' | 'chat-facts-only'
  message: string
}
export const CHAT_ACKNOWLEDGEMENT_MESSAGE = '当前回答只有认同表达，尚未说明具体判断或配合方式。有效原话已保留，可按当前设置重写。'
export const CHAT_FACTS_ONLY_MESSAGE = '当前回答只列出了资料事实，尚未回应对方观点。有效事实已保留，可按当前设置重写。'
