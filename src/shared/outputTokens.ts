/** Application input bounds. A provider may impose a lower model/context limit. */
export const MIN_OUTPUT_TOKENS = 64
export const MAX_OUTPUT_TOKENS = 393216
export const DEFAULT_PREPARATION_TOKENS = 65536

type ModelIdentity = { providerId: string; model: string }
// Verified 2026-10-25: https://api-docs.deepseek.com/quick_start/pricing/
const deepSeek384K = new Set(['deepseek-flash', 'deepseek-v4-pro', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'])
export function knownModelOutputLimit(identity: ModelIdentity): number | undefined {
  return identity.providerId === 'deepseek' && deepSeek384K.has(identity.model.trim().toLowerCase()) ? 393216 : undefined
}
export function outputTokenLimit(identity?: ModelIdentity): number { return Math.min(MAX_OUTPUT_TOKENS, identity ? knownModelOutputLimit(identity) ?? MAX_OUTPUT_TOKENS : MAX_OUTPUT_TOKENS) }
export function validOutputTokens(value: number, identity?: ModelIdentity): boolean { return Number.isInteger(value) && value >= MIN_OUTPUT_TOKENS && value <= outputTokenLimit(identity) }
export function normalizeOutputTokens(value: number, identity?: ModelIdentity, fallback = 900): number {
  return Math.min(outputTokenLimit(identity), Math.max(MIN_OUTPUT_TOKENS, Math.round(Number.isFinite(value) ? value : fallback)))
}
export function isTruncatedFinishReason(value?: string): boolean { return ['length', 'max_tokens', 'max_output_tokens'].includes(value?.toLowerCase() ?? '') }
/** Large reasoning budgets need a separate bounded background wait. */
export function preparationTimeoutMs(tokens: number): number { return tokens > 8192 ? 600000 : 120000 }
