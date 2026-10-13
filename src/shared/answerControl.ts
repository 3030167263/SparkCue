import { groundingGuidance } from './grounding'
import type { GroundingLevel, PromptSchemeSnapshot } from './types'

export function answerControlGuidance(level: GroundingLevel, snapshot?: PromptSchemeSnapshot): ReturnType<typeof groundingGuidance> {
  if (!snapshot?.naturalAnswer) return groundingGuidance(level)
  const preset = snapshot.groundingPrompts[level]
  return { policy: 'evidence-priority', label: preset.name, shortLabel: preset.shortName, description: preset.description, answerDirective: preset.prompt, needsWarning: false }
}
