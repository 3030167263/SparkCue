import type { ModelRef } from './modelCatalog'
import type { PreparationQuestion } from './preparationWorkbench'
import type { PromptExecutionTrace, SpeechAnswerSupport, StructuredModelRequestTrace } from './types'
import { hasUnsourcedPersonalClaim, sourceQuoteUnits } from './sourceQuote'
import { matchPreparationQuote } from './preparationSources'

export const PREPARATION_SCORE_DIMENSIONS = [
  { id: 'relevance', label: '问题回应', max: 30 },
  { id: 'action', label: '方法与行动', max: 30 },
  { id: 'evidence', label: '依据与细节', max: 25 },
  { id: 'expression', label: '表达结构', max: 15 }
] as const
export type PreparationScoreId = typeof PREPARATION_SCORE_DIMENSIONS[number]['id']
export interface PreparationScoreDimension { id: PreparationScoreId; score: number; reason: string; evidenceQuote: string }
export interface PreparationPracticeEvaluation {
  score: number
  dimensions: PreparationScoreDimension[]
  strengths: Array<{ point: string; evidenceQuote: string }>
  improvements: Array<{ point: string; evidenceQuote: string }>
  approach: string[]
}
export type PreparationPracticePhase = 'pending' | 'complete' | 'failed' | 'cancelled'
export interface PreparationPracticeDraft { runId: string; questionId: string; questionText: string; answer: string; updatedAt: number }
export interface PreparationPracticeAttempt {
  id: string; runId: string; question: PreparationQuestion; answer: string; createdAt: number; updatedAt: number
  gradeModel: ModelRef; answerModel: ModelRef
  grade: { phase: PreparationPracticePhase; result?: PreparationPracticeEvaluation; error?: string; trace?: StructuredModelRequestTrace }
  reference: { phase: PreparationPracticePhase; text: string; error?: string; rejectedClaims?: string[]; trace?: PromptExecutionTrace; support?: SpeechAnswerSupport }
}
export interface PreparationPracticeStart { runId: string; questionId: string; questionText: string; answer: string; direct?: boolean; request: import('./types').GenerateAnswerRequest }
export interface PreparationPracticeRetry { attemptId: string; part: 'grade' | 'reference'; request?: import('./types').GenerateAnswerRequest }

function shortText(value: unknown, label: string, max = 600): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${label}格式不完整，请重试评分。`)
  return value.trim()
}

/** AI proposes scores, while the application checks the scale and actual-answer quotations. */
export function parsePreparationPracticeEvaluation(raw: string, answer: string, question = '', checkClaims = true): PreparationPracticeEvaluation {
  let value: any
  try { value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '')) }
  catch { throw new Error('评分结果不是有效格式，请重试。') }
  if (!Array.isArray(value?.dimensions) || value.dimensions.length !== PREPARATION_SCORE_DIMENSIONS.length) throw new Error('评分结果缺少评分维度，请重试。')
  const dimensions = PREPARATION_SCORE_DIMENSIONS.map((definition) => {
    const rows = value.dimensions.filter((item: any) => item?.id === definition.id)
    if (rows.length !== 1) throw new Error('评分维度重复或缺失，请重试。')
    const item = rows[0]
    if (!Number.isInteger(item.score) || item.score < 0 || item.score > definition.max) throw new Error(`${definition.label}分数超出范围，请重试。`)
    const reason = shortText(item.reason, `${definition.label}评分理由`)
    const evidenceQuote = typeof item.evidenceQuote === 'string' ? item.evidenceQuote.trim() : ''
    if ((item.score > 0 && !evidenceQuote) || (evidenceQuote && !answer.includes(evidenceQuote))) throw new Error(`${definition.label}的评分依据无法对应本次作答，请重试。`)
    return { id: definition.id, score: item.score as number, reason, evidenceQuote }
  })
  const observations = (items: unknown, label: string): Array<{ point: string; evidenceQuote: string }> => {
    if (!Array.isArray(items) || items.length > 4) throw new Error(`${label}格式不完整，请重试评分。`)
    return items.map((item: any) => {
      const point = shortText(item?.point, label), evidenceQuote = typeof item?.evidenceQuote === 'string' ? item.evidenceQuote.trim() : ''
      if (evidenceQuote && !answer.includes(evidenceQuote)) throw new Error(`${label}的引文无法对应本次作答，请重试。`)
      if (label === '优点' && !evidenceQuote) throw new Error('优点缺少本次作答原句，请重试。')
      return { point, evidenceQuote }
    })
  }
  if (!Array.isArray(value.approach) || value.approach.length < 1 || value.approach.length > 5) throw new Error('答题思路格式不完整，请重试评分。')
  const approach = value.approach.map((item: unknown) => shortText(item, '答题思路'))
  const strengths = observations(value.strengths, '优点'), improvements = observations(value.improvements, '改进建议')
  const text = [...dimensions.map((item) => item.reason), ...strengths.map((item) => item.point), ...improvements.map((item) => item.point), ...approach].join('\n')
  const unsupportedNegative = text.match(/(?:你|候选人|本人)(?:没有|从未|没)(?:做过|参与过?|负责过?|接触过?|相关经验|相关经历)/u)?.[0]
  if (checkClaims && unsupportedNegative && !answer.includes(unsupportedNegative)) throw new Error('评分把未提及的经历写成了没有经历，请重试。')
  for (const clause of checkClaims ? text.split(/[。；\n]/u) : []) {
    const claim = clause.match(/(?:由我|我|本人|你)(?:曾经|曾|当时|已经|已|过去|此前)?(?:完成|负责|主导|带领|独立完成|参与|实现|提升|增长|承担|进行了)/u)?.[0]
    if (claim && !/(?:可以|建议|如果|假设|例如|比如|请说明|请补充|可补充|待核实|未确认)/u.test(clause) && !answer.includes(claim)) throw new Error('评分建议把未确认的行动写成了本人事实，请重试。')
    const broad = clause.match(/高频痛点|高频问题|绝大多数|所有用户|普遍存在|显著提升|大幅提升/u)?.[0]
    if (broad && !`${question}\n${answer}`.includes(broad) && !/(?:可以|建议|如果|假设|例如|比如|待核实|未确认)/u.test(clause)) throw new Error('评分建议包含未确认的频次或效果，请重试。')
    if (/(?:未涉及|未提及|未展示).{0,20}(?:仍需|需要|尚需)(?:补强|提升|加强)/u.test(clause)) throw new Error('评分把本次回答未提及的内容当作本人能力不足，请重试。')
    if (/(?:仍需|尚需|需要)补强.{0,45}(?:独立|主导|能力|根因)/u.test(clause) && !/(?:本次回答|本次作答|可以|建议|如属实|待核实)/u.test(clause) && !answer.includes(clause.trim())) throw new Error('评分推断了未确认的个人短板，请只评价本次作答后重试。')
  }
  return { score: dimensions.reduce((sum, item) => sum + item.score, 0), dimensions, strengths, improvements, approach }
}

/** Legacy answer schemes lack the streaming source protocol. Never present a
 * generated personal claim as a verified practice answer unless the entire
 * sentence is supported by an actual user or resume excerpt. */
export function unverifiedLegacyPracticeClaims(text: string, request: import('./types').GenerateAnswerRequest): string[] {
  const sources = [...sourceQuoteUnits(request).units.flatMap((row) => [row.quote, row.text]), ...(request.actualDialogue?.turns.filter((row) => row.speaker === 'candidate').map((row) => row.text) ?? []), ...(request.candidateContext?.facts ?? []), ...request.evidence.filter((row) => row.documentType === 'resume' && request.candidateContext?.sourceDocumentIds.includes(row.documentId)).map((row) => row.quote)]
  const unsupported: string[] = []
  for (const raw of text.split(/(?<=[。！？!?；;\n])/u)) {
    const sentence = raw.replace(/\[资料\s*\d+\]/gu, '').trim().replace(/[。！？!?；;]+$/u, '').trim()
    if (!sentence) continue
    const claim = hasUnsourcedPersonalClaim(sentence) || /(?:当时|过去|此前|以前).{0,25}(?:做法是|步骤是|先|负责|完成|处理)/u.test(sentence)
    if (!claim) continue
    if (!sources.some((source) => Boolean(matchPreparationQuote(source, sentence)))) unsupported.push(sentence)
  }
  return unsupported
}
