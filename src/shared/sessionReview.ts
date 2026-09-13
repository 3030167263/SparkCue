import type { AnswerRecord, InterviewSession, SessionReview, TranscriptSegment } from './types'

const clampScore = (value: number): number => Math.round(Math.min(100, Math.max(0, value)))

function average(values: number[], fallback = 0): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : fallback
}

function starComplete(answer: AnswerRecord): boolean {
  if (answer.framework !== 'star') return true
  const text = answer.answer.toLowerCase()
  return [
    /(^|\n)s(?:（情境）|\s*[—:-])/u,
    /(^|\n)t(?:（任务）|\s*[—:-])/u,
    /(^|\n)a(?:（行动）|\s*[—:-])/u,
    /(^|\n)r(?:（结果）|\s*[—:-])/u
  ].every((pattern) => pattern.test(text))
}

export interface SessionInterviewRound {
  id: string
  question: string
  questionTimestamp: number
  interviewerTranscript?: TranscriptSegment
  aiAnswer?: AnswerRecord
  candidateResponses: TranscriptSegment[]
}

/** Transparent conversation suggestions are stored separately from Q&A rounds. */
export function chatAssistanceRecords(session: InterviewSession): AnswerRecord[] {
  return [...session.answers]
    .filter((answer) => answer.interactionMode === 'chat' && answer.answer.trim())
    .sort((left, right) => left.createdAt - right.createdAt)
}

function normalizedForMatch(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/gu, '')
}

function questionMatchScore(left: string, right: string): number {
  const a = normalizedForMatch(left)
  const b = normalizedForMatch(right)
  if (!a || !b) return 0
  if (a === b) return 1
  const shorter = a.length <= b.length ? a : b
  const longer = a.length > b.length ? a : b
  if (shorter.length >= 5 && longer.includes(shorter)) return .92
  const chars = new Set(shorter)
  const overlap = [...chars].filter((char) => longer.includes(char)).length
  return overlap / Math.max(chars.size, 1)
}

/**
 * Builds reviewable interview turns from persisted events. It never invents a
 * spoken candidate response: only final candidate ASR segments are included.
 */
export function buildSessionRounds(session: InterviewSession): SessionInterviewRound[] {
  const finalSegments = session.transcripts.filter((segment) => segment.kind === 'final').sort((left, right) => left.timestamp - right.timestamp)
  const rounds: SessionInterviewRound[] = finalSegments
    .filter((segment) => segment.speaker === 'interviewer' && segment.interactionMode !== 'chat')
    .map((segment) => ({
      id: `question-${segment.id}`,
      question: segment.text,
      questionTimestamp: segment.timestamp,
      interviewerTranscript: segment,
      candidateResponses: []
    }))

  for (const answer of [...session.answers]
    .filter((item) => item.interactionMode !== 'chat' && item.answer.trim())
    .sort((left, right) => left.createdAt - right.createdAt)) {
    const available = rounds.filter((round) => !round.aiAnswer)
    const matched = available
      .map((round) => ({
        round,
        similarity: questionMatchScore(round.question, answer.question),
        distance: Math.abs(round.questionTimestamp - answer.createdAt)
      }))
      .sort((left, right) => right.similarity - left.similarity || left.distance - right.distance)[0]
    const fallback = available
      .filter((round) => round.questionTimestamp <= answer.createdAt && answer.createdAt - round.questionTimestamp <= 45_000)
      .sort((left, right) => right.questionTimestamp - left.questionTimestamp)[0]
    const target = matched && matched.similarity >= .42 ? matched.round : fallback
    if (target) {
      target.aiAnswer = answer
      // The answer record comes from the merge-aware dialogue machine, while
      // ASR may persist individual final fragments. Prefer the full merged
      // turn for the human-facing review without inventing any new speech.
      target.question = answer.question
      continue
    }
    rounds.push({
      id: `answer-${answer.id}`,
      question: answer.question,
      questionTimestamp: answer.createdAt,
      aiAnswer: answer,
      candidateResponses: []
    })
  }

  rounds.sort((left, right) => left.questionTimestamp - right.questionTimestamp)
  for (const segment of finalSegments.filter((item) => item.speaker === 'candidate')) {
    const target = [...rounds].reverse().find((round) => round.questionTimestamp <= segment.timestamp)
    if (target) target.candidateResponses.push(segment)
  }
  return rounds
}

/** Final text that could not be placed in a question-and-answer round stays visible for manual checking. */
export function unassignedReviewTranscripts(session: InterviewSession, rounds = buildSessionRounds(session)): TranscriptSegment[] {
  const assignedCandidateIds = new Set(rounds.flatMap((round) => round.candidateResponses.map((segment) => segment.id)))
  return session.transcripts.filter((segment) => segment.kind === 'final' && (
    segment.speaker === 'mixed'
    || (segment.speaker === 'candidate' && !assignedCandidateIds.has(segment.id))
    || (segment.speaker === 'interviewer' && segment.interactionMode === 'chat')
  ))
}

export function reviewSession(session: InterviewSession): SessionReview {
  const interviewerTurns = session.transcripts.filter((item) => item.kind === 'final' && item.speaker === 'interviewer')
  const candidateTurns = session.transcripts.filter((item) => item.kind === 'final' && item.speaker === 'candidate')
  const answers = session.answers.filter((answer) => answer.interactionMode !== 'chat' && answer.answer.trim())
  const expectedQuestions = Math.max(interviewerTurns.length, answers.length, 1)
  const coverageScore = clampScore((answers.length / expectedQuestions) * 100)
  const evidenceScore = clampScore(average(answers.map((answer) => answer.evidenceScore), 0))
  const structuredAnswers = answers.filter((answer) => answer.framework === 'star'
    ? starComplete(answer)
    : answer.answer.trim().length >= 60)
  const structureScore = clampScore(answers.length ? structuredAnswers.length / answers.length * 100 : 0)
  const transcriptionScore = clampScore(interviewerTurns.length
    ? 65 + Math.min(25, interviewerTurns.length * 4) + (candidateTurns.length ? 10 : 0)
    : 20)
  const overallScore = clampScore(
    coverageScore * 0.3 + evidenceScore * 0.28 + structureScore * 0.27 + transcriptionScore * 0.15
  )

  const strengths: string[] = []
  if (coverageScore >= 80) strengths.push('大部分已识别问题都有完整的 AI 回答建议。')
  if (evidenceScore >= 70) strengths.push('回答与简历或项目资料的关联度较高。')
  if (structureScore >= 80) strengths.push('回答结构完整，行为题能够覆盖 STAR 关键环节。')
  if (interviewerTurns.length >= 3) strengths.push('面试官问题转写较完整，便于后续逐题复盘。')
  if (!strengths.length) strengths.push('已保留问题和回答记录，可以据此继续补充真实案例。')

  const lowEvidenceQuestions = answers
    .filter((answer) => answer.evidenceScore < 55)
    .map((answer) => answer.question)
  const improvements: string[] = []
  if (coverageScore < 80) improvements.push('部分识别到的问题没有形成完整回答，建议逐题补充。')
  if (lowEvidenceQuestions.length) improvements.push(`${lowEvidenceQuestions.length} 个问题缺少充分资料依据，需要补充真实经历或数据。`)
  if (structureScore < 80) improvements.push('部分回答结构不完整，行为题需要补齐情境、任务、行动和结果。')
  const starWithoutMetrics = answers.filter((answer) => answer.framework === 'star' && !/\d+(?:\.\d+)?%?|百分之|提升|降低|增长|节省/iu.test(answer.answer))
  if (starWithoutMetrics.length) improvements.push(`${starWithoutMetrics.length} 个 STAR 回答尚无可量化结果，使用前应替换为可核验数据。`)
  if (!candidateTurns.length) {
    improvements.push('没有求职者语音转写，当前版本无法评价实际表达、语速或口头完整度。')
  } else {
    const candidateText = candidateTurns.map((turn) => turn.text).join(' ')
    const fillerCount = candidateText.match(/呃|嗯|然后呢|就是说|其实吧|\b(?:um|uh|like)\b/giu)?.length ?? 0
    if (fillerCount >= 3) improvements.push('求职者转写中重复语气词较多，建议缩短停顿填充并先说结论。')
    if (candidateTurns.some((turn) => turn.text.length > 220)) improvements.push('部分口头回答单段较长，建议拆成结论、行动和结果三段表达。')
    if (!improvements.some((item) => item.includes('口头'))) improvements.push('已记录求职者转写，建议回听原音进一步核对语速、停顿和语气。')
  }

  const preparationItems = [...new Set([
    ...answers.flatMap((answer) => answer.followUpQuestions ?? []),
    ...lowEvidenceQuestions.map((question) => `为“${question}”准备一个有真实依据的案例。`)
  ])].slice(0, 8)
  if (!preparationItems.length) preparationItems.push('复核每个回答中的事实和数据，确认均可由真实经历支持。')

  return {
    overallScore,
    coverageScore,
    evidenceScore,
    structureScore,
    transcriptionScore,
    strengths,
    improvements,
    preparationItems,
    lowEvidenceQuestions,
    disclaimer: '评分仅反映本地记录中的转写完整度、AI 建议结构和资料支撑，不代表面试表现，也不评价未转写的真实口头回答。'
  }
}

function answerLengthLabel(answer: AnswerRecord): string {
  if (answer.answerLength === 'brief') return '简短'
  if (answer.answerLength === 'standard') return '标准'
  return '详细'
}

export function formatSessionMarkdown(session: InterviewSession): string {
  const review = reviewSession(session)
  const lines = [
    `# ${session.title}`,
    '',
    `- 开始时间：${new Date(session.startedAt).toLocaleString('zh-CN')}`,
    `- 结束时间：${session.endedAt ? new Date(session.endedAt).toLocaleString('zh-CN') : '进行中'}`,
    `- 目标岗位：${session.targetRole || '未填写'}`,
    ...(session.bindingSnapshot ? [`- 主简历：${session.bindingSnapshot.primaryResume.shortId}（V${session.bindingSnapshot.primaryResume.version}）`, `- JD：${session.bindingSnapshot.jobDescription.shortId}（V${session.bindingSnapshot.jobDescription.version}）`, ...(session.bindingSnapshot.supplementaryResumes.length ? [`- 补充简历：${session.bindingSnapshot.supplementaryResumes.map((item) => `${item.shortId}（V${item.version}）`).join('、')}`] : [])] : []),
    ...(session.groundingSummary ? [`- 最近资料约束：${session.groundingSummary.latestLevel}/10 · 资料句 ${session.groundingSummary.evidencePercent}% · 通用句 ${session.groundingSummary.generalPercent}%`] : []),
    `- 语音识别：${session.asrMode ?? '未记录'}`,
    `- 回答模型：${session.providerName ?? session.providerId ?? '未记录'}${session.modelName ? ` / ${session.modelName}` : ''}`,
    '',
    '## 复盘概览',
    '',
    `- 综合准备度：${review.overallScore}/100`,
    `- 问题覆盖：${review.coverageScore}/100`,
    `- 资料依据：${review.evidenceScore}/100`,
    `- 回答结构：${review.structureScore}/100`,
    `- 转写完整：${review.transcriptionScore}/100`,
    '',
    `> ${review.disclaimer}`,
    '',
    '### 做得较好',
    '',
    ...review.strengths.map((item) => `- ${item}`),
    '',
    '### 建议改进',
    '',
    ...review.improvements.map((item) => `- ${item}`),
    '',
    '### 后续准备',
    '',
    ...review.preparationItems.map((item) => `- ${item}`),
    '',
    '## 面试问答回合',
    ''
  ]

  const rounds = buildSessionRounds(session)
  rounds.forEach((round, index) => {
    const answer = round.aiAnswer
    lines.push(
      `### 回合 ${index + 1}. ${round.question}${answer?.important ? ' ⭐' : ''}`,
      '',
      '#### 面试官提问',
      '',
      round.question,
      ''
    )
    if (!answer) {
      lines.push('#### AI 回答建议', '', '本回合未生成或未保存 AI 回答建议。', '')
    } else {
      lines.push(
        '#### AI 回答建议',
        '',
        `- 结构：${answer.framework === 'star' ? 'STAR' : '直接回答'}`,
        `- 长度：${answerLengthLabel(answer)}`,
        `- 资料依据评分：${answer.evidenceScore}/100`,
        ...(answer.groundingLevel ? [`- 资料约束：${answer.groundingLevel}/10 · ${answer.groundingPolicy ?? '未记录'}`] : []),
        ...(answer.sourceMix ? [`- 资料句：${answer.sourceMix.evidencePercent}% · 通用句：${answer.sourceMix.generalPercent}%`] : []),
        `- 可信度评分：${answer.confidenceScore}/100`,
        '',
        answer.answer,
        ''
      )
      if (answer.evidence.length) {
        lines.push('##### 资料依据', '', ...answer.evidence.map((item, evidenceIndex) => `- [资料${evidenceIndex + 1}] ${item.documentName}：${item.quote}`), '')
      }
      if (answer.followUpQuestions?.length) {
        lines.push('##### 可能追问', '', ...answer.followUpQuestions.map((item) => `- ${item}`), '')
      }
      if (answer.comparisons?.length) {
        lines.push('##### 多模型对比', '')
        for (const comparison of answer.comparisons) {
          lines.push(`###### ${comparison.providerName} / ${comparison.model}`, '', comparison.error ? `失败：${comparison.error}` : comparison.answer, '')
        }
      }
    }
    lines.push('#### 我的实际回答', '', round.candidateResponses.length
      ? round.candidateResponses.map((segment) => segment.text).join('\n\n')
      : '本回合未记录到求职者语音；不会把 AI 建议当作实际回答。', '')
  })

  const chats = chatAssistanceRecords(session)
  if (chats.length) {
    lines.push('## 聊天辅助记录', '', '以下为透明的聊天辅助建议，不是系统代替候选人发送、播放或实际作答的内容。', '')
    chats.forEach((chat, index) => {
      lines.push(
        `### 交流 ${index + 1}${chat.dialogueAct ? ` · ${chat.dialogueAct}` : ''}`,
        '',
        '#### 面试官表达',
        '',
        chat.question,
        '',
        '#### AI 聊天辅助建议（请核实后自行表达）',
        '',
        chat.answer,
        ''
      )
      if (chat.evidence.length) lines.push('##### 资料依据', '', ...chat.evidence.map((item, evidenceIndex) => `- [资料${evidenceIndex + 1}] ${item.documentName}：${item.quote}`), '')
    })
  }

  const unassigned = unassignedReviewTranscripts(session, rounds)
  if (unassigned.length) {
    lines.push('## 未归档转写（辅助核对）', '')
    for (const segment of unassigned) {
      const speaker = segment.speaker === 'candidate' ? '我' : '手机通话 · 未分角色'
      lines.push(`- ${new Date(segment.timestamp).toLocaleTimeString('zh-CN')} ${speaker}：${segment.text}`)
    }
  }
  if (!rounds.length) {
    lines.push('## 转写记录', '')
    for (const segment of session.transcripts.filter((item) => item.kind === 'final')) {
      const speaker = segment.speaker === 'interviewer' ? '面试官' : segment.speaker === 'candidate' ? '我' : '手机通话 · 未分角色'
      lines.push(`- ${new Date(segment.timestamp).toLocaleTimeString('zh-CN')} ${speaker}：${segment.text}`)
    }
  }
  return lines.join('\n').trim() + '\n'
}

export function formatSessionText(session: InterviewSession): string {
  return formatSessionMarkdown(session)
    .replace(/^#{1,6}\s+/gmu, '')
    .replace(/^>\s?/gmu, '')
    .replace(/\*\*/gu, '')
    .replace(/ ⭐/gu, ' [重点]')
}
