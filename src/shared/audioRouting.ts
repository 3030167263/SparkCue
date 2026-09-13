import type { Speaker } from './types'

export type VoiceprintDecision = 'candidate' | 'interviewer' | 'mixed'

/**
 * The thresholds deliberately leave a review band between the candidate and
 * interviewer decisions. That band prevents a similar voice, background TV,
 * or overlapping speech from being treated as a question source.
 */
export function voiceprintDecision(score: number, candidateThreshold: number, interviewerThreshold: number): VoiceprintDecision {
  if (!Number.isFinite(score)) return 'mixed'
  if (score >= candidateThreshold) return 'candidate'
  if (score <= interviewerThreshold) return 'interviewer'
  return 'mixed'
}

export function voiceprintThresholds(profileStability: number): { candidate: number; interviewer: number } {
  // A stable enrolment allows a tighter candidate threshold. Clamp both values
  // so poorly recorded samples cannot make the system overconfident.
  const candidate = Math.round(Math.max(.62, Math.min(.82, profileStability - .1)) * 100) / 100
  const interviewer = Math.round(Math.max(.38, candidate - .2) * 100) / 100
  return { candidate, interviewer }
}

/**
 * Role labels in the two-channel workflow come from an explicit input route,
 * not an unreliable timbre guess. Keep this mapping central so every screen
 * describes the same limitation to the user.
 */
export function speakerRouteLabel(speaker: Speaker): string {
  if (speaker === 'interviewer') return '面试官 · 系统音频'
  if (speaker === 'candidate') return '我 · 麦克风'
  return '手机通话 · 未分角色'
}

export function speakerRouteDescription(speaker: Speaker): string {
  if (speaker === 'interviewer') return '系统音频固定标记为面试官，不依赖音色猜测。'
  if (speaker === 'candidate') return '麦克风输入固定标记为本人，不依赖音色猜测。'
  return '手机外放与本人声音共用一个麦克风，工具不会推断谁在说话。'
}
