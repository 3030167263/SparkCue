import type {
  AnswerCitation,
  AnswerFramework,
  AnswerLanguage,
  EvidenceItem
} from './types'

const DIRECT_PATTERNS = [
  /自我介绍|介绍一下你自己|为什么选择|为什么离职|薪资|优缺点|职业规划/u,
  /introduce yourself|tell me about yourself|why (?:do|did|are|should)|salary|strengths?|weaknesses?|career goals?/iu
]

const STAR_PATTERNS = [
  /项目|经历|例子|挑战|困难|冲突|失败|成功|事故|解决|推动|协作|领导|复盘|达成|结果/u,
  /tell me about a time|give (?:me )?an example|project|experience|challenge|difficult|conflict|failure|mistake|incident|solved|led|leadership|collaborat|result/iu
]

export function detectAnswerFramework(question: string): AnswerFramework {
  if (DIRECT_PATTERNS.some((pattern) => pattern.test(question))) return 'direct'
  return STAR_PATTERNS.some((pattern) => pattern.test(question)) ? 'star' : 'direct'
}

export function extractAnswerCitations(answer: string, evidence: EvidenceItem[]): AnswerCitation[] {
  const citations: AnswerCitation[] = []
  const seen = new Set<number>()
  for (const match of answer.matchAll(/\[(?:资料|source)\s*(\d+)\]/giu)) {
    const evidenceIndex = Number(match[1])
    const item = evidence[evidenceIndex - 1]
    if (!item || seen.has(evidenceIndex)) continue
    seen.add(evidenceIndex)
    citations.push({
      marker: `[资料${evidenceIndex}]`,
      evidenceIndex,
      documentId: item.documentId,
      documentName: item.documentName,
      documentType: item.documentType,
      quote: item.quote
    })
  }
  return citations
}

export function predictFollowUpQuestions(input: {
  question: string
  answer: string
  language: AnswerLanguage
  framework: AnswerFramework
  evidence: EvidenceItem[]
}): string[] {
  const hasEvidence = input.evidence.length > 0
  const mentionsNumbers = /\d+(?:\.\d+)?%?|百分之|提升|降低|增长|节省/iu.test(input.answer)
  if (input.language === 'en') {
    const questions = input.framework === 'star'
      ? [
          'What was your personal contribution, separate from the team’s work?',
          mentionsNumbers ? 'How did you measure and verify that result?' : 'What measurable result did your actions produce?',
          'What would you do differently if you faced the same situation again?'
        ]
      : [
          'Can you give a specific example that supports that answer?',
          'What trade-off or constraint most influenced your decision?',
          'How would you apply this approach in our role?'
        ]
    if (!hasEvidence) questions[0] = 'Which real experience from your background best supports that answer?'
    return questions
  }

  const questions = input.framework === 'star'
    ? [
        '这件事里你个人的贡献是什么，和团队贡献如何区分？',
        mentionsNumbers ? '这个结果是如何衡量和验证的？' : '你的行动最终带来了什么可量化结果？',
        '如果再做一次，你会改变哪个关键决策？'
      ]
    : [
        '能否用一个具体的真实案例来说明？',
        '当时最重要的约束或取舍是什么？',
        '如果入职这个岗位，你会怎样应用这套方法？'
      ]
  if (!hasEvidence) questions[0] = '你能从自己的真实经历中补充一个最相关的例子吗？'
  return questions
}

export function frameworkLabel(framework: AnswerFramework, language: AnswerLanguage): string {
  if (framework === 'star') return language === 'en' ? 'STAR answer' : 'STAR 结构'
  return language === 'en' ? 'Direct answer' : '直接回答'
}
