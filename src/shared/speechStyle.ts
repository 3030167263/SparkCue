import type { InterviewSession, TranscriptSegment } from './types'
import { fingerprintContent } from './documentIdentity'
import { containsCredentialText, redactCredentialText } from './sourceQuality'
import { parseSpeechAnalysis, type SpeechAnalysisSnapshot } from './speechAnalysis'

export type SpeechStyleMode = 'natural' | 'personal'
export type SpeechSampleMode = 'read-aloud' | 'natural' | 'user-rewrite' | 'user-example'
export interface SpeechSample {
  id: string
  createdAt: number
  source: 'session' | 'user'
  sessionId?: string
  transcriptId?: string
  identityConfirmedByUser?: boolean
  mode: SpeechSampleMode
  text: string
  contentHash: string
  included: boolean
  exclusionReason?: string
  /** PCM segment measurements only, never ASR processing latency. */
  audioDurationMs?: number
  voicedDurationMs?: number
}
export interface SpeechStyleProfile {
  naturalTurnCount: number
  chineseCharacters: number
  averageSentenceCharacters: number
  commonPhrases: string[]
  measuredRhythmSamples: number
  segmentCharactersPerMinute?: number
  silenceRatio?: number
}
export interface SpeechStyleVersion {
  id: string
  version: number
  createdAt: number
  notes: string
  signature: string
  samples: Array<{ id: string; contentHash: string }>
  profile: SpeechStyleProfile
  analysis?: SpeechAnalysisSnapshot
}
export interface SpeechStyleWorkspace {
  schemaVersion: 1
  mode: SpeechStyleMode
  autoLearn: boolean
  learningEnabledAt: number
  deliveryMode: 'read-aloud' | 'natural'
  samples: SpeechSample[]
  versions: SpeechStyleVersion[]
  activeVersionId?: string
  processedSessionIds: string[]
  updatedAt: number
  notice: string
  analysisPrompt?: string
}
export interface SpeechSampleInput {
  mode: SpeechSampleMode
  text: string
  /** User explicitly confirms the text is their own, rather than AI copy. */
  ownExpression: boolean
}
export const SPEECH_STYLE_MINIMUM_TURNS = 3
export const SPEECH_STYLE_MINIMUM_CHARACTERS = 300
const PHRASES = ['我理解', '对我来说', '我的想法是', '当时', '具体来说', '比如', '举个例子', '不过', '所以', '其实', '我会先', '我的判断是', '我更倾向', '换句话说', '这件事', '我当时', '我觉得']
const normalized = (text: string): string => text.replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase()
const chineseCount = (text: string): number => (text.match(/\p{Script=Han}/gu) ?? []).length
const id = (prefix: string): string => `${prefix}-${globalThis.crypto.randomUUID()}`

export function createSpeechStyleWorkspace(now = Date.now()): SpeechStyleWorkspace {
  return { schemaVersion: 1, mode: 'natural', autoLearn: false, learningEnabledAt: now, deliveryMode: 'read-aloud', samples: [], versions: [], processedSessionIds: [], updatedAt: now,
    notice: '个人表达学习默认关闭。只学习表达方式，不学习个人事实、不保存录音、不复制音色。' }
}
export function validateSpeechStyleWorkspace(value: unknown): asserts value is SpeechStyleWorkspace {
  const workspace = value as SpeechStyleWorkspace
  if (!workspace || workspace.schemaVersion !== 1 || !['natural', 'personal'].includes(workspace.mode) || typeof workspace.autoLearn !== 'boolean' || !Number.isFinite(workspace.learningEnabledAt) || !['read-aloud', 'natural'].includes(workspace.deliveryMode) || !Array.isArray(workspace.samples) || !Array.isArray(workspace.versions) || !Array.isArray(workspace.processedSessionIds) || workspace.processedSessionIds.some((item) => typeof item !== 'string') || !Number.isFinite(workspace.updatedAt) || typeof workspace.notice !== 'string') throw new Error('个人表达工作区格式无效。')
  if (new Set(workspace.samples.map((sample) => sample.id)).size !== workspace.samples.length || new Set(workspace.versions.map((version) => version.id)).size !== workspace.versions.length || new Set(workspace.versions.map((version) => version.version)).size !== workspace.versions.length) throw new Error('个人表达样本或版本ID重复。')
  if (workspace.analysisPrompt !== undefined && (typeof workspace.analysisPrompt !== 'string' || workspace.analysisPrompt.length > 4000 || containsCredentialText(workspace.analysisPrompt))) throw new Error('表达分析规则格式无效。')
  for (const sample of workspace.samples) {
    if (!sample?.id || typeof sample.text !== 'string' || !sample.text.trim() || sample.text.length > 3000 || sample.contentHash !== fingerprintContent(normalized(sample.text)) || !['read-aloud', 'natural', 'user-rewrite', 'user-example'].includes(sample.mode) || !['session', 'user'].includes(sample.source) || typeof sample.included !== 'boolean' || !Number.isFinite(sample.createdAt) || containsCredentialText(sample.text)) throw new Error('个人表达样本字段无效或含凭据。')
    if (sample.audioDurationMs !== undefined && (!Number.isFinite(sample.audioDurationMs) || sample.audioDurationMs < 1000 || sample.audioDurationMs > 300000)) throw new Error('样本音频计时无效。')
    if (sample.voicedDurationMs !== undefined && (!sample.audioDurationMs || !Number.isFinite(sample.voicedDurationMs) || sample.voicedDurationMs <= 0 || sample.voicedDurationMs > sample.audioDurationMs)) throw new Error('样本人声计时无效。')
    if (sample.identityConfirmedByUser !== undefined && typeof sample.identityConfirmedByUser !== 'boolean') throw new Error('本人确认标记格式无效。')
  }
  for (const version of workspace.versions) {
    const profile = version?.profile
    if (!version.id || !Number.isInteger(version.version) || version.version < 1 || !Number.isFinite(version.createdAt) || !version.signature || typeof version.notes !== 'string' || !Array.isArray(version.samples) || !profile || !Array.isArray(profile.commonPhrases) || profile.commonPhrases.some((phrase) => !PHRASES.includes(phrase)) || !Number.isFinite(profile.naturalTurnCount) || profile.naturalTurnCount < 3 || !Number.isFinite(profile.chineseCharacters) || profile.chineseCharacters < 300 || !Number.isFinite(profile.averageSentenceCharacters) || profile.averageSentenceCharacters < 1 || !Number.isFinite(profile.measuredRhythmSamples) || profile.measuredRhythmSamples < 0) throw new Error('个人表达版本未满足样本门槛或格式无效。')
    if (version.samples.some((sample) => typeof sample.id !== 'string' || typeof sample.contentHash !== 'string')) throw new Error('风格版本样本引用无效。')
    if (version.analysis) {
      const analysis = version.analysis
      if (!Array.isArray(analysis.sampleRefs) || !analysis.sampleRefs.length || analysis.sampleRefs.some((ref) => !version.samples.some((sample) => sample.id === ref.id && sample.contentHash === ref.contentHash)) || !analysis.templateRevision || typeof analysis.providerId !== 'string' || typeof analysis.model !== 'string' || !analysis.providerRequest || typeof analysis.providerRequest.endpoint !== 'string' || !analysis.providerRequest.body || containsCredentialText(JSON.stringify(analysis))) throw new Error('表达分析来源或请求快照无效。')
      parseSpeechAnalysis(JSON.stringify(analysis), analysis.sampleRefs.map((ref) => ref.id))
    }
    if (profile.segmentCharactersPerMinute !== undefined && (!Number.isFinite(profile.segmentCharactersPerMinute) || profile.segmentCharactersPerMinute <= 0 || profile.segmentCharactersPerMinute > 1000)) throw new Error('风格节奏值无效。')
    if (profile.silenceRatio !== undefined && (!Number.isFinite(profile.silenceRatio) || profile.silenceRatio < 0 || profile.silenceRatio > 1)) throw new Error('风格停顿值无效。')
  }
  if (workspace.activeVersionId && !workspace.versions.some((version) => version.id === workspace.activeVersionId)) throw new Error('当前个人表达版本不存在。')
}

export function speechSampleIssue(text: string): string | undefined {
  if (!text.trim() || text.length > 3000 || chineseCount(text) < 12) return '文本过短、过长或没有足够中文表达。'
  if (containsCredentialText(text)) return '含疑似凭据，不纳入个人表达。'
  if (/听不清|识别失败|无法识别|无有效语音|([\p{Script=Han}])\1{4,}/u.test(text)) return '包含识别异常或明显重复音节。'
  const sentences = text.split(/[。！？!?\n]/u).map(normalized).filter((part) => part.length > 8)
  if (sentences.length >= 3 && new Set(sentences).size / sentences.length < .55) return '句子明显重复，可能是ASR重复结果。'
  return undefined
}
export function copiedAiExpression(text: string, answers: string[]): boolean {
  return copiedAiWithIndex(text, aiExpressionIndex(answers))
}
function aiExpressionIndex(answers: string[]): Set<string>[] {
  return answers.filter((text) => typeof text === 'string').map((text) => {
    const clean = normalized(text)
    return new Set(Array.from({ length: Math.max(0, clean.length - 3) }, (_, index) => clean.slice(index, index + 4)))
  })
}
function copiedAiWithIndex(text: string, index: Set<string>[]): boolean {
  const clean = normalized(text)
  if (clean.length < 20) return false
  const grams = new Set(Array.from({ length: clean.length - 3 }, (_, index) => clean.slice(index, index + 4)))
  return index.some((candidate) => [...grams].filter((gram) => candidate.has(gram)).length / Math.max(1, grams.size) >= .7)
}
const copy = (workspace: SpeechStyleWorkspace): SpeechStyleWorkspace => structuredClone(workspace)

export function addSpeechSample(workspace: SpeechStyleWorkspace, input: SpeechSampleInput, now = Date.now()): SpeechStyleWorkspace {
  if (!['read-aloud', 'natural', 'user-rewrite', 'user-example'].includes(input.mode)) throw new Error('请选择样本类型。')
  if (input.mode !== 'read-aloud' && !input.ownExpression) throw new Error('请先确认这段文字是你的真实表达，不是AI原稿。')
  const text = input.text.trim()
  const issue = speechSampleIssue(text)
  if (issue) throw new Error(issue)
  const next = copy(workspace), contentHash = fingerprintContent(normalized(text))
  if (next.samples.some((sample) => sample.contentHash === contentHash && normalized(sample.text) === normalized(text))) throw new Error('这段表达已存在，不重复计入样本门槛。')
  if (next.samples.length >= 1000) throw new Error('样本已达到1000条，请先清理不需要的样本。')
  next.samples.push({ id: id('sample'), createdAt: now, source: 'user', mode: input.mode, text, contentHash, included: true })
  next.updatedAt = now
  next.notice = input.mode === 'read-aloud' ? '已保存朗读样本；无PCM计时的文字不能推断真实语速，也不计入原创措辞门槛。' : '已保存本人表达；只用于表达方式，不提取为个人经历。'
  return learnSpeechStyle(next, '添加本人样本', now)
}

function eligibleTranscript(segment: TranscriptSegment): boolean {
  if (segment.kind !== 'final' || segment.speaker !== 'candidate' || segment.asrCorrectionFailed || !segment.speakerVerification || !['separate-channel', 'voiceprint', 'user-confirmed'].includes(segment.speakerVerification) || segment.speakerVerification !== 'user-confirmed' && segment.speakerConfidence !== undefined && segment.speakerConfidence < .7) return false
  if (segment.speakerVerification === 'voiceprint' && (!Number.isFinite(segment.speakerConfidence) || (segment.speakerConfidence ?? 0) < .7)) return false
  if (segment.sourceSpeaker === 'mixed' && segment.speakerVerification !== 'voiceprint' && segment.speakerVerification !== 'user-confirmed') return false
  return !speechSampleIssue(segment.text)
}
export function ingestSpeechSessions(workspace: SpeechStyleWorkspace, sessions: InterviewSession[], now = Date.now()): SpeechStyleWorkspace {
  if (!workspace.autoLearn) return workspace
  const eligible = sessions.filter((session) => session.endedAt && session.styleLearningEnabledAtStart && session.startedAt >= workspace.learningEnabledAt && !workspace.processedSessionIds.includes(session.id) && session.asrMode !== 'demo')
  if (!eligible.length) return workspace
  const next = copy(workspace)
  let added = 0
  for (const session of eligible) {
    const answers = [...(session.styleExcludedAiDrafts ?? []), ...session.answers.flatMap((answer) => [answer.answer, answer.outline, ...(answer.comparisons ?? []).map((comparison) => comparison.answer)])]
    const aiIndex = aiExpressionIndex(answers)
    for (const segment of session.transcripts) {
      if (!eligibleTranscript(segment) || next.samples.length >= 1000) continue
      const text = segment.text.trim(), contentHash = fingerprintContent(normalized(text))
      if (next.samples.some((sample) => sample.contentHash === contentHash && normalized(sample.text) === normalized(text))) continue
      const mode = (segment.speechDeliveryMode ?? session.speechDeliveryMode) === 'read-aloud' || copiedAiWithIndex(text, aiIndex) ? 'read-aloud' : 'natural'
      const duration = segment.audioDurationMs
      const measured = duration !== undefined && Number.isFinite(duration) && duration >= 1000 && duration <= 300000
      next.samples.push({ id: id('session-sample'), createdAt: now, sessionId: session.id, transcriptId: segment.id, source: 'session', mode, text, contentHash, included: true,
        ...(measured ? { audioDurationMs: duration, ...(segment.voicedDurationMs && segment.voicedDurationMs <= duration ? { voicedDurationMs: segment.voicedDurationMs } : {}) } : {}) })
      added += 1
    }
    next.processedSessionIds.push(session.id)
  }
  next.updatedAt = now
  next.notice = `本场新增${added}条可用本人样本；AI相近稿归为朗读，不学习为原创措辞。`
  if (!added) return next
  return learnSpeechStyle(next, '面试结束后本地学习', now)
}

export function learnSpeechStyle(workspace: SpeechStyleWorkspace, reason = '重新学习', now = Date.now()): SpeechStyleWorkspace {
  const next = copy(workspace)
  const natural = next.samples.filter((sample) => sample.included && sample.mode !== 'read-aloud')
  const characters = natural.reduce((sum, sample) => sum + chineseCount(sample.text), 0)
  if (natural.length < 3 || characters < 300) {
    next.activeVersionId = undefined
    next.notice = `有效自然表达${natural.length}/3轮、${characters}/300汉字；当前回退通用口语。朗读不计入措辞门槛。`
    return next
  }
  const included = next.samples.filter((sample) => sample.included)
  const refs = included.map(({ id, contentHash }) => ({ id, contentHash }))
  const signature = fingerprintContent(JSON.stringify(refs))
  const existing = next.versions.find((version) => version.signature === signature && JSON.stringify(version.samples) === JSON.stringify(refs))
  if (existing) { next.activeVersionId = existing.id; return next }
  const sentences = natural.flatMap((sample) => sample.text.split(/[。！？!?；;\n]/u)).map((sentence) => chineseCount(sentence)).filter((length) => length > 0)
  const phrases = PHRASES.map((phrase) => ({ phrase, count: natural.filter((sample) => sample.text.includes(phrase)).length })).filter((item) => item.count >= 2).sort((a, b) => b.count - a.count).slice(0, 5).map((item) => item.phrase)
  const measured = included.filter((sample) => sample.audioDurationMs && sample.voicedDurationMs && chineseCount(sample.text) / (sample.audioDurationMs! / 60000) < 1000)
  const totalDuration = measured.reduce((sum, sample) => sum + sample.audioDurationMs!, 0)
  const profile: SpeechStyleProfile = { naturalTurnCount: natural.length, chineseCharacters: characters, averageSentenceCharacters: Math.round(sentences.reduce((sum, length) => sum + length, 0) / Math.max(1, sentences.length)), commonPhrases: phrases, measuredRhythmSamples: measured.length,
    ...(measured.length >= 2 ? { segmentCharactersPerMinute: Math.round(measured.reduce((sum, sample) => sum + chineseCount(sample.text), 0) * 60000 / totalDuration), silenceRatio: Math.round((1 - measured.reduce((sum, sample) => sum + sample.voicedDurationMs!, 0) / totalDuration) * 100) / 100 } : {}) }
  const version: SpeechStyleVersion = { id: id('speech-version'), version: Math.max(0, ...next.versions.map((item) => item.version)) + 1, createdAt: now, notes: reason, signature, samples: refs, profile }
  next.versions.push(version); next.activeVersionId = version.id; next.updatedAt = now
  next.notice = `个人表达V${version.version}已生成；只学习句长和常用承接方式，不复制音色、语气或情绪。`
  return next
}

export function setSpeechSampleIncluded(workspace: SpeechStyleWorkspace, sampleId: string, included: boolean, now = Date.now()): SpeechStyleWorkspace {
  const next = copy(workspace), sample = next.samples.find((item) => item.id === sampleId)
  if (!sample) throw new Error('样本不存在。')
  sample.included = included; sample.exclusionReason = included ? undefined : '本人主动排除'
  next.updatedAt = now
  return learnSpeechStyle(next, included ? '重新纳入样本' : '排除样本后重新学习', now)
}
export function activateSpeechStyleVersion(workspace: SpeechStyleWorkspace, versionId: string, now = Date.now()): SpeechStyleWorkspace {
  const version = workspace.versions.find((item) => item.id === versionId)
  if (!version) throw new Error('个人表达版本不存在。')
  if (!speechVersionUsable(workspace, version)) throw new Error('该版本包含已排除或不存在的样本，不能重新使用；请恢复相关样本或生成新版本。')
  return { ...copy(workspace), activeVersionId: version.id, updatedAt: now, notice: `已回滚使用个人表达V${version.version}；没有改写历史版本。` }
}
export function speechVersionUsable(workspace: SpeechStyleWorkspace, version: SpeechStyleVersion): boolean {
  return version.samples.every((ref) => workspace.samples.some((sample) => sample.id === ref.id && sample.contentHash === ref.contentHash && sample.included))
}
export function speechStyleContext(version: SpeechStyleVersion): string {
  const profile = version.profile
  return [
    `以下来自本人可用样本的本地统计${version.analysis ? '及本人已采用的有样本依据的表达建议' : ''}，仅代表表达偏好，不是个人经历、价值观或情绪。不模仿音色，不重复样本中的事实；避免机械插入口头禅。`,
    `自然表达样本${profile.naturalTurnCount}轮，平均每句约${profile.averageSentenceCharacters}汉字。${profile.averageSentenceCharacters <= 25 ? '优先简短独立句，少用长修饰。' : '允许连贯解释，但重点在前，长句适当分段。'}`,
    profile.commonPhrases.length ? `适量参考常用承接方式：${profile.commonPhrases.join('、')}。不要求每句话重复。` : '没有稳定的常用承接词，继续自然直接表达。',
    profile.measuredRhythmSamples >= 2 ? `有${profile.measuredRhythmSamples}段PCM测量，片段语速约${profile.segmentCharactersPerMinute}汉字/分钟，静音占比约${Math.round((profile.silenceRatio ?? 0) * 100)}%；包含分段边缘静音，仅供段落节奏参考，不精确还原停顿。` : '没有足够PCM计时；不推断真实语速和停顿。',
    ...(version.analysis ? ['以下建议经过本人采用；只控制表达方式，不把样本事实写入回答。', ...version.analysis.traits.map((trait) => `${trait.label}：${trait.guidance}`)] : [])
  ].join('\n')
}
