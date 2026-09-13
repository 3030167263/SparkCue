import { describe, expect, it } from 'vitest'
import { speakerRouteDescription, speakerRouteLabel, voiceprintDecision, voiceprintThresholds } from '../src/shared/audioRouting'

describe('audio source routing labels', () => {
  it('labels two independent capture routes without pretending to identify a voiceprint', () => {
    expect(speakerRouteLabel('interviewer')).toBe('面试官 · 系统音频')
    expect(speakerRouteLabel('candidate')).toBe('我 · 麦克风')
    expect(speakerRouteDescription('interviewer')).toContain('不依赖音色')
  })

  it('keeps single-microphone phone audio explicitly unassigned', () => {
    expect(speakerRouteLabel('mixed')).toBe('手机通话 · 未分角色')
    expect(speakerRouteDescription('mixed')).toContain('不会推断')
  })

  it('keeps uncertain voiceprint scores out of automatic answer triggering', () => {
    const thresholds = voiceprintThresholds(.78)
    expect(thresholds).toEqual({ candidate: .68, interviewer: .48 })
    expect(voiceprintDecision(.79, thresholds.candidate, thresholds.interviewer)).toBe('candidate')
    expect(voiceprintDecision(.31, thresholds.candidate, thresholds.interviewer)).toBe('interviewer')
    expect(voiceprintDecision(.57, thresholds.candidate, thresholds.interviewer)).toBe('mixed')
  })
})
