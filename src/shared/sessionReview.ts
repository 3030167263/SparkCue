import type { AnswerRecord, InterviewSession, SessionReview, SessionRoundReview, TranscriptSegment } from './types'
import { redactCredentialText } from './sourceQuality'
import { participantLabel, resolvedParticipant } from './groupInterview'
import { GROUP_NODE_LABELS } from './groupAssistance'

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
  groupSources?: TranscriptSegment[]
  groupNodeLabel?: string
  identityNotice?: string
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
    .filter((answer) => !answer.groupNode && answer.interactionMode === 'chat' && answer.answer.trim())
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
  if (session.groupInterview) return buildGroupSessionRounds(session)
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

/** Reference-based group rounds, never matching two people solely by similar text. */
function buildGroupSessionRounds(session: InterviewSession): SessionInterviewRound[] {
  const final = session.transcripts.filter((segment) => segment.kind === 'final').sort((a, b) => a.timestamp - b.timestamp)
  const assignedSources = new Set<string>()
  const rounds: SessionInterviewRound[] = session.answers.filter((answer) => answer.groupNode && answer.answer.trim()).map((answer) => {
    const node = answer.groupNode!
    const sources = final.filter((segment) => node.segmentIds.includes(segment.id) || Boolean(segment.utteranceId && node.utteranceIds.includes(segment.utteranceId)))
    sources.forEach((segment) => assignedSources.add(segment.id))
    const corrected = sources.some((segment) => { const role = session.groupInterview && resolvedParticipant(session.groupInterview, segment.participantId)?.role; return node.kind === 'panel-question' && (segment.speaker === 'candidate' || role === 'peer') })
    return { id: `answer-${answer.id}`, question: answer.question, questionTimestamp: Math.min(sources[0]?.timestamp ?? node.triggeredAt, node.triggeredAt), aiAnswer: answer, groupSources: sources, groupNodeLabel: GROUP_NODE_LABELS[node.kind], ...(corrected ? { identityNotice: '这条建议触发时身份尚待确认；后来更正为本人或其他候选人。此处保留当时建议与请求快照，不认定这是面试官问题。' } : {}), candidateResponses: [] }
  })
  if (session.groupInterview?.config.mode === 'panel') for (const segment of final.filter((item) => item.speaker === 'interviewer' && !assignedSources.has(item.id))) rounds.push({ id: `question-${segment.id}`, question: segment.text, questionTimestamp: segment.timestamp, interviewerTranscript: segment, groupSources: [segment], groupNodeLabel: '未保存建议的发言', candidateResponses: [] })
  rounds.sort((a, b) => a.questionTimestamp - b.questionTimestamp)
  for (const segment of final.filter((item) => item.speaker === 'candidate')) {
    const round = [...rounds].reverse().find((item) => item.questionTimestamp <= segment.timestamp)
    round?.candidateResponses.push(segment)
  }
  return rounds
}

/** Final text that could not be placed in a question-and-answer round stays visible for manual checking. */
export function unassignedReviewTranscripts(session: InterviewSession, rounds = buildSessionRounds(session)): TranscriptSegment[] {
  if (session.groupInterview) {
    const assigned = new Set(rounds.flatMap((round) => [...(round.groupSources ?? []), ...round.candidateResponses].map((segment) => segment.id)))
    return session.transcripts.filter((segment) => segment.kind === 'final' && !assigned.has(segment.id))
  }
  const assignedCandidateIds = new Set(rounds.flatMap((round) => round.candidateResponses.map((segment) => segment.id)))
  return session.transcripts.filter((segment) => segment.kind === 'final' && (
    segment.speaker === 'mixed'
    || (segment.speaker === 'candidate' && !assignedCandidateIds.has(segment.id))
    || (segment.speaker === 'interviewer' && segment.interactionMode === 'chat')
  ))
}

function hasMetric(text: string): boolean {
  return /\d+(?:\.\d+)?%?|百分之|提升|降低|增长|节省/iu.test(text)
}

/**
 * Produces conclusions for exactly one question. This is deliberately based
 * only on persisted ASR and suggestion records, so the review cannot claim an
 * unrecorded spoken answer or silently merge feedback between questions.
 */
function reviewRound(round: SessionInterviewRound): SessionRoundReview {
  const answer = round.aiAnswer
  const strengths: string[] = []
  const improvements: string[] = []
  const preparationItems: string[] = []
  const candidateText = round.candidateResponses.map((segment) => segment.text).join(' ')
  if (round.identityNotice) improvements.push(round.identityNotice)
  if (round.groupNodeLabel) strengths.push(`本节点“${round.groupNodeLabel}”已关联 ${round.groupSources?.length ?? 0} 段原始发言；建议与本人实际发言分开记录。`)

  if (!answer) {
    improvements.push('本题未保存 AI 回答建议，无法核对资料依据或回答结构。')
    preparationItems.push('根据真实经历补写一版可核验的回答，并标注使用的资料依据。')
  } else if (answer.asrConfirmation === 'unconfirmed') {
    improvements.push('本轮最终语音尚未确认，保存的是暂停或结束前的临时建议，不能据此认定问题识别和回答覆盖已完成。')
    preparationItems.push('先对照最终转写或原始录音核实题目，再核对这条临时建议；不要把缺少校正的题目作为真实资料缺口。')
  } else {
    if (answer.evidenceScore >= 70) strengths.push(`AI 建议资料依据评分 ${answer.evidenceScore}/100，已有可追溯资料支撑。`)
    if (answer.framework !== 'star' || starComplete(answer)) strengths.push(`AI 建议结构${answer.framework === 'star' ? '完整覆盖 STAR' : '清晰完整'}，可作为本题表达提纲。`)
    if (answer.evidenceScore < 55 && (!answer.groupNode || answer.groupNode.kind === 'panel-question')) {
      improvements.push(`AI 建议资料依据仅 ${answer.evidenceScore}/100，缺少能直接支撑本题的真实经历或数据。`)
      preparationItems.push('补充与本题直接相关的真实项目、职责、过程和结果；确认每项数据均可核验。')
    }
    if (answer.framework === 'star' && !starComplete(answer)) {
      improvements.push('AI 建议的 STAR 结构不完整，缺少情境、任务、行动或结果中的至少一项。')
      preparationItems.push('按“情境—任务—行动—结果”补齐本题案例。')
    }
    if (answer.framework === 'star' && !hasMetric(answer.answer)) {
      improvements.push('AI 建议中没有可量化的结果；不要临时编造数字。')
      preparationItems.push('准备一个真实、可解释的结果指标；若没有数字，说明可观察到的实际影响。')
    }
    for (const followUp of answer.followUpQuestions ?? []) preparationItems.push(`可能追问：${followUp}`)
  }

  if (round.candidateResponses.length) {
    strengths.push(`已记录 ${round.candidateResponses.length} 段本题实际回答，可回听或逐句核对。`)
    const fillerCount = candidateText.match(/呃|嗯|然后呢|就是说|其实吧|\b(?:um|uh|like)\b/giu)?.length ?? 0
    if (fillerCount >= 3) improvements.push(`本题实际回答出现 ${fillerCount} 次重复语气词，建议先说结论再展开。`)
    if (candidateText.length > 220) improvements.push('本题实际回答较长，建议拆成结论、行动和结果三段表达。')
  } else {
    improvements.push('本题未记录到求职者实际回答；不会把 AI 建议当作你的真实作答，也无法评价实际表达。')
    preparationItems.push('下次练习时保留本人语音转写，便于针对本题回看表达、停顿和遗漏。')
  }

  if (!strengths.length) strengths.push('本题已保留问题记录，可据此补充真实案例后再次练习。')
  return {
    roundId: round.id,
    question: round.question,
    strengths: [...new Set(strengths)],
    improvements: [...new Set(improvements)],
    preparationItems: [...new Set(preparationItems)]
  }
}

export function reviewSession(session: InterviewSession): SessionReview {
  const interviewerTurns = session.transcripts.filter((item) => item.kind === 'final' && item.speaker === 'interviewer')
  const candidateTurns = session.transcripts.filter((item) => item.kind === 'final' && item.speaker === 'candidate')
  const answers = session.answers.filter((answer) => (answer.interactionMode !== 'chat' || answer.groupNode) && answer.asrConfirmation !== 'unconfirmed' && answer.answer.trim())
  const expectedQuestions = Math.max(session.groupInterview ? buildSessionRounds(session).length : interviewerTurns.length, answers.length, 1)
  const coverageScore = clampScore((answers.length / expectedQuestions) * 100)
  const evidenceScore = clampScore(average(answers.map((answer) => answer.evidenceScore), 0))
  const structuredAnswers = answers.filter((answer) => answer.framework === 'star'
    ? starComplete(answer)
    : answer.answer.trim().length >= 60)
  const structureScore = clampScore(answers.length ? structuredAnswers.length / answers.length * 100 : 0)
  const otherTurns = session.groupInterview ? session.transcripts.filter((item) => item.kind === 'final' && item.speaker !== 'candidate').length : interviewerTurns.length
  const transcriptionScore = clampScore(otherTurns
    ? 65 + Math.min(25, otherTurns * 4) + (candidateTurns.length ? 10 : 0)
    : 20)
  const overallScore = clampScore(
    coverageScore * 0.3 + evidenceScore * 0.28 + structureScore * 0.27 + transcriptionScore * 0.15
  )

  const rounds = buildSessionRounds(session)
  const roundReviews = rounds.map(reviewRound)
  const prefixRound = (round: SessionRoundReview, item: string): string => `“${round.question}”：${item}`
  const strengths = roundReviews.flatMap((round) => round.strengths.map((item) => prefixRound(round, item)))
  const improvements = roundReviews.flatMap((round) => round.improvements.map((item) => prefixRound(round, item)))
  const preparationItems = roundReviews.flatMap((round) => round.preparationItems.map((item) => prefixRound(round, item)))
  const lowEvidenceQuestions = answers.filter((answer) => answer.evidenceScore < 55).map((answer) => answer.question)

  if (!roundReviews.length) {
    improvements.push('未形成可复盘的问答回合；请检查面试官问题是否成功转写。')
    preparationItems.push('下一场面试开始前确认音频链路与资料绑定均已就绪。')
  }

  return {
    overallScore,
    coverageScore,
    evidenceScore,
    structureScore,
    transcriptionScore,
    rounds: roundReviews,
    strengths,
    improvements,
    preparationItems,
    lowEvidenceQuestions,
    disclaimer: '评分仅反映本地记录中的转写完整度、AI 建议结构和资料支撑，不代表面试表现，也不评价未转写的真实口头回答。'
  }
}

function answerLengthLabel(answer: AnswerRecord): string {
  if (answer.answerLength === 'one-line') return '一句直答'
  if (answer.answerLength === 'deep') return '深度方案'
  if (answer.answerLength === 'adaptive') return '按需自适应'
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
    '### 逐题复盘说明',
    '',
    '做得较好、建议改进与后续准备均附在对应问答回合中，不以笼统结论代替题目定位。',
    '',
    '## 面试问答回合',
    ''
  ]

  const rounds = buildSessionRounds(session)
  if (session.groupInterview) lines.push('## 多人场景与身份', '', `形式：${session.groupInterview.config.mode === 'discussion' ? '无领导小组讨论' : '多人面试我'}；议题：${session.groupInterview.config.topic || '未预设'}`, '', ...session.groupInterview.participants.filter((participant) => !participant.mergedIntoId).map((participant) => `- ${participant.name} · ${participant.role} · ${participant.confirmedBy ?? '身份待确认'}`), '', '角色更正不改写生成时的 AI 请求快照。', '')
  rounds.forEach((round, index) => {
    const roundReview = review.rounds.find((item) => item.roundId === round.id)
    const answer = round.aiAnswer
    lines.push(
      `### 回合 ${index + 1}. ${round.question}${answer?.important ? ' ⭐' : ''}`,
      '',
      round.groupNodeLabel ? `#### 触发节点 · ${round.groupNodeLabel}` : '#### 面试官提问',
      '',
      round.question,
      ...(round.groupSources?.map((segment) => `${participantLabel(session, segment)}：${segment.text}`) ?? []),
      ...(round.identityNotice ? [`> ${round.identityNotice}`] : []),
      ''
    )
    if (!answer) {
      lines.push('#### AI 回答建议', '', '本回合未生成或未保存 AI 回答建议。', '')
    } else {
      lines.push(
        '#### AI 回答建议',
        '',
        ...(answer.asrConfirmation === 'unconfirmed' ? ['> 语音未确认：这是最终校正文到达前显示的临时建议，请对照转写核实。', ''] : []),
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
    if (roundReview) {
      lines.push(
        '#### 本题复盘',
        '',
        '##### 做得较好',
        '',
        ...roundReview.strengths.map((item) => `- ${item}`),
        '',
        '##### 建议改进',
        '',
        ...roundReview.improvements.map((item) => `- ${item}`),
        '',
        '##### 后续准备',
        '',
        ...roundReview.preparationItems.map((item) => `- ${item}`),
        ''
      )
    }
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
        ...(chat.asrConfirmation === 'unconfirmed' ? ['> 语音未确认：这是最终校正文到达前显示的临时建议，请对照转写核实。', ''] : []),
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
      const speaker = session.groupInterview ? participantLabel(session, segment) : segment.speaker === 'candidate' ? '我' : '手机通话 · 未分角色'
      lines.push(`- ${new Date(segment.timestamp).toLocaleTimeString('zh-CN')} ${speaker}：${segment.text}`)
    }
  }
  if (!rounds.length) {
    lines.push('## 转写记录', '')
    for (const segment of session.transcripts.filter((item) => item.kind === 'final')) {
      const speaker = participantLabel(session, segment)
      lines.push(`- ${new Date(segment.timestamp).toLocaleTimeString('zh-CN')} ${speaker}：${segment.text}`)
    }
  }
  return redactCredentialText(lines.join('\n').trim() + '\n')
}

export function formatSessionText(session: InterviewSession): string {
  return formatSessionMarkdown(session)
    .replace(/^#{1,6}\s+/gmu, '')
    .replace(/^>\s?/gmu, '')
    .replace(/\*\*/gu, '')
    .replace(/ ⭐/gu, ' [重点]')
}
