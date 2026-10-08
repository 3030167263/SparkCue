import type {
  AnswerCriterionAssessment,
  AnswerCriterionCandidate,
  AnswerDimensionAssessment,
  AnswerDimensionRubric,
  AnswerQualitativeLevel,
  SimulationAnswerTurn
} from './types'

export const ANSWER_RUBRIC_VERSION = 'sparkcue-answer-rubric-v1' as const
export const ANSWER_EVALUATION_DISCLAIMER = '等级只描述这道题已录入回答对练习标准的支撑程度，不验证经历真实性，不代表录用判断；不评价人格、口音，也不生成综合分数。'
export const ANSWER_LEVEL_LABELS: Record<AnswerQualitativeLevel, string> = {
  insufficient: '信息不足 · 暂不评级', emerging: '待加强', basic: '基本说明', proficient: '清晰完整', strong: '深入充分'
}

type Guidance = { definition: string; core: string[]; advanced: string }
const GUIDANCE: Record<string, Guidance> = {
  relevance: {
    definition: '是否直接回答本题，而不是只复述与问题无关的经历。',
    core: ['明确回应问题要求的结论或重点', '用具体事实或理由支撑结论', '说明该事实或观点与本题、岗位的关系'],
    advanced: '比较其他解释或边界，说明结论在哪些条件下适用'
  },
  'role-clarity': {
    definition: '是否分清本人职责、具体贡献与团队贡献。',
    core: ['交代所处情境及本人承担的职责', '说明本人具体完成的工作与权限范围', '区分团队成果、他人工作和本人贡献'],
    advanced: '解释协作依赖及归因边界，说明哪些成果不能归功于本人'
  },
  'action-specificity': {
    definition: '是否让读者理解本人怎么做，而不是只说参与、负责或努力。',
    core: ['明确本人要解决的具体问题', '描述可以理解的实际步骤、工具或方法', '说明行动如何针对问题起作用'],
    advanced: '说明执行中的难点、调整及验证方法，能解释为什么有效'
  },
  'result-evidence': {
    definition: '是否有明确的结果与验证依据；不要求每个岗位都必须有数字。',
    core: ['说明具体结果、交付或反馈', '说明结果的衡量口径、参照状态或验收条件', '说明如何验证结果，以及本人行动与结果的关系'],
    advanced: '解释归因限制、其他影响因素或结果的稳定性，避免把相关性当因果'
  },
  'decision-reasoning': {
    definition: '是否解释选择依据、约束和取舍，而不是只说做了一个决定。',
    core: ['交代目标与现实约束', '说明备选方案或可选路径', '说明选择的依据及需要承担的代价'],
    advanced: '说明风险、反证或改变决策的条件，以及如何验证该选择'
  },
  collaboration: {
    definition: '是否交代不同角色如何协同解决分歧与推动结果。',
    core: ['说明协作对象、分工和共同目标', '描述分歧或沟通问题及本人具体处理', '说明达成共识或协作结果的依据'],
    advanced: '说明未达成共识时的边界、升级或复用机制'
  },
  reflection: {
    definition: '是否从具体不足找到原因，并形成可以验证的改进。',
    core: ['说清具体不足或与目标的差距', '说明原因及本人能够影响的部分', '提出具体改进及验证方法'],
    advanced: '说明改进实践的反馈、仍存限制及适用场景，而非只总结教训'
  },
  'fact-consistency': {
    definition: '只检查回答的事实边界与表述一致性；资料没有记载不等于事实虚假。',
    core: ['明确区分已确认事实与尚待核实的说法', '说明职责、时间或结果口径，避免前后矛盾', '对发现的差异给出可核对说明，而不是未经验证下结论'],
    advanced: '主动说明核实方式、证据限制及修正后的准确表述'
  },
  'expression-quality': {
    definition: '只观察录入文字的重点、结构与连贯性；不从转写猜测口音、人格或真实语速。',
    core: ['开头明确回应本题重点', '按可理解的层次组织信息，前后关系明确', '内容与问题相关，没有影响理解的重复或跳跃'],
    advanced: '兼顾信息取舍、条件与结论，使表达简洁且保留必要论据'
  },
  'result-reflection': {
    definition: '同时考察结果依据和反思，不以出现一个数字替代二者。',
    core: ['说明具体结果与验证依据', '分析不足、限制及本人可影响的原因', '提出针对性的改进及验证方式'],
    advanced: '说明改进反馈、结果归因边界及可迁移的经验'
  }
}

// Exact aliases preserve compound dimensions instead of greedily matching one keyword.
const ALIASES: Record<string, string> = {
  '相关性': 'relevance', '岗位关联': 'relevance', '岗位匹配': 'relevance',
  '角色清晰度': 'role-clarity', '角色与情境': 'role-clarity', '本人角色': 'role-clarity',
  '本人行动': 'action-specificity', '行动具体度': 'action-specificity',
  '结果与证据': 'result-evidence', '可验证结果': 'result-evidence', '结果': 'result-evidence', '指标': 'result-evidence',
  '思考与决策': 'decision-reasoning', '协作方式': 'collaboration', '沟通协作': 'collaboration',
  '复盘能力': 'reflection', '结果与反思': 'result-reflection',
  '事实一致性': 'fact-consistency', '事实边界': 'fact-consistency',
  '表达质量': 'expression-quality', '回答结构': 'expression-quality'
}

export function createAnswerDimensionRubric(input: {
  dimensionId: string; label: string; definition?: string; observationCriteria?: string[]
}): AnswerDimensionRubric {
  const dimensionId = input.dimensionId.trim()
  const label = input.label.trim()
  if (!dimensionId || !label) throw new Error('评价维度必须有稳定编号和名称。')
  const guidance = GUIDANCE[dimensionId] ?? GUIDANCE[ALIASES[label]]
  const supplied = [...new Set((input.observationCriteria ?? []).map((item) => item.trim()).filter(Boolean))].slice(0, 6)
  const definition = input.definition?.trim() || guidance?.definition || `观察本题回答对“${label}”的解释、具体实践与依据。`
  const core = guidance?.core ?? (supplied.length > 1 ? supplied : [
    supplied[0] ?? `明确回应“${label}”的要求`, `说明与“${label}”相关的具体做法和依据`
  ])
  return {
    version: ANSWER_RUBRIC_VERSION, dimensionId, label, definition, source: 'practice-reference',
    criteria: [
      ...core.map((description, index) => ({ id: `${dimensionId}:core-${index + 1}`, description, tier: 'core' as const })),
      { id: `${dimensionId}:advanced`, description: guidance?.advanced ?? `解释“${label}”相关方法的适用条件、限制与验证方式`, tier: 'advanced' }
    ],
    levels: [
      { level: 'insufficient', label: ANSWER_LEVEL_LABELS.insufficient, description: '没有可定位的实际回答证据、尚有事实矛盾待核实或未进行语义评价；不强行评级。' },
      { level: 'emerging', label: ANSWER_LEVEL_LABELS.emerging, description: '有相关原句，但核心标准都只得到部分支撑，需要补充具体说明。' },
      { level: 'basic', label: ANSWER_LEVEL_LABELS.basic, description: '至少一项核心标准得到完整原句支撑，但仍有核心内容未说明充分。' },
      { level: 'proficient', label: ANSWER_LEVEL_LABELS.proficient, description: '所有核心标准均有实际原句完整支撑，说明清晰完整；尚未充分说明进阶条件。' },
      { level: 'strong', label: ANSWER_LEVEL_LABELS.strong, description: '核心与进阶标准均有实际原句完整支撑，能解释条件、限制或验证，而不只是内容齐全。' }
    ]
  }
}

export function validateAnswerDimensionRubric(rubric: AnswerDimensionRubric): string[] {
  const nonempty = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim())
  if (!rubric || rubric.version !== ANSWER_RUBRIC_VERSION || rubric.source !== 'practice-reference'
    || !nonempty(rubric.dimensionId) || !nonempty(rubric.label) || !nonempty(rubric.definition)) return ['评价标准身份或版本无效。']
  const errors: string[] = []
  if (!Array.isArray(rubric.criteria) || !rubric.criteria.length
    || rubric.criteria.some((item) => !item || !nonempty(item.id) || !item.id.startsWith(`${rubric.dimensionId}:`) || !nonempty(item.description) || !['core', 'advanced'].includes(item.tier))
    || new Set(rubric.criteria.map((item) => item.id)).size !== rubric.criteria.length
    || rubric.criteria.filter((item) => item.tier === 'core').length < 2 || !rubric.criteria.some((item) => item.tier === 'advanced')) errors.push('评价标准缺少核心/进阶观察项，或编号重复。')
  const levels = Object.keys(ANSWER_LEVEL_LABELS)
  if (!Array.isArray(rubric.levels) || rubric.levels.length !== levels.length
    || rubric.levels.some((item) => !item || !levels.includes(item.level) || !nonempty(item.label) || !nonempty(item.description))
    || new Set(rubric.levels.map((item) => item.level)).size !== levels.length) errors.push('等级定义不完整。')
  return errors
}

export type RecordedAnswerEvidence = Pick<SimulationAnswerTurn, 'id' | 'questionId' | 'kind' | 'actualAnswer' | 'inputMode' | 'voiceRecorded'>

/** Semantic observations can invalidate an earlier claimed coverage; never pick the historical maximum. */
export function cumulativeAnswerCoverage(assessment: AnswerDimensionAssessment | undefined): {
  coverage: 'sufficient' | 'partial' | 'missing'; evidenceQuote: string; answerTurnId?: string; missingContent: string
} | undefined {
  if (!assessment || assessment.source !== 'model') return undefined
  const core = assessment.criteria.filter((item) => assessment.rubric.criteria.find((criterion) => criterion.id === item.criterionId)?.tier === 'core')
  const disputed = assessment.criteria.find((item) => item.status === 'requires-review')
  const covered = core.filter((item) => ['fulfilled', 'partial'].includes(item.status) && item.quoteValid && item.evidence.length)
  const coverage = disputed || !covered.length ? 'missing' : core.every((item) => item.status === 'fulfilled') ? 'sufficient' : 'partial'
  const evidence = (disputed ?? covered[0])?.evidence[0]
  const missing = disputed ? [disputed] : core.filter((item) => item.status !== 'fulfilled')
  return { coverage, evidenceQuote: evidence?.quote ?? '', ...(evidence ? { answerTurnId: evidence.answerTurnId } : {}),
    missingContent: coverage === 'sufficient' ? '' : missing.map((item) => item.improvement || item.reason).join('；') }
}

export function answerAssessmentSummary(assessments: AnswerDimensionAssessment[]): {
  coveredDimensions: string[]; uncoveredDimensions: string[]; strengths: string[]; improvements: string[]
} {
  const model = assessments.filter((item) => item.source === 'model')
  return {
    coveredDimensions: model.filter((item) => cumulativeAnswerCoverage(item)?.coverage === 'sufficient').map((item) => item.rubric.label),
    uncoveredDimensions: model.filter((item) => cumulativeAnswerCoverage(item)?.coverage !== 'sufficient').map((item) => item.rubric.label),
    strengths: [...new Set(model.flatMap((item) => item.criteria.filter((criterion) => criterion.status === 'fulfilled').map((criterion) => `${item.rubric.label}：${criterion.reason}`)))],
    improvements: [...new Set(model.flatMap((item) => item.improvements.map((improvement) => `${item.rubric.label}：${improvement}`)))]
  }
}

/** Validate saved grades against the standard captured with the plan, not today's template. */
export function validateAnswerAssessmentSnapshot(value: unknown, questionId: string, rubric: AnswerDimensionRubric, turns: RecordedAnswerEvidence[]): string[] {
  const fail = ['已保存等级的标准、实际回答引用或等级依据不一致。']
  try {
    const item = value as AnswerDimensionAssessment
    if (!item || item.dimensionId !== rubric.dimensionId || JSON.stringify(item.rubric) !== JSON.stringify(rubric)
      || !['model', 'local-unassessed'].includes(item.source) || !Object.hasOwn(ANSWER_LEVEL_LABELS, item.level)
      || typeof item.reason !== 'string' || !item.reason.trim() || !Number.isFinite(item.createdAt) || item.createdAt < 0
      || !Array.isArray(item.improvements) || !item.improvements.every((entry) => typeof entry === 'string')
      || !Array.isArray(item.answerTurnIds) || !Array.isArray(item.criteria) || item.criteria.length !== rubric.criteria.length) return fail
    const eligible = turns.filter((turn) => turn.actualAnswer.trim() && (turn.inputMode === 'manual' || (turn.inputMode === 'voice' && turn.voiceRecorded)))
    if (item.answerTurnIds.length > eligible.length || item.answerTurnIds.some((id, index) => id !== eligible[index].id)) return fail
    const evidenceTurns = eligible.slice(0, item.answerTurnIds.length)
    for (let index = 0; index < item.criteria.length; index++) {
      const criterion = item.criteria[index]
      if (!criterion || criterion.criterionId !== rubric.criteria[index].id || typeof criterion.quoteValid !== 'boolean'
        || (criterion.validationNote !== undefined && typeof criterion.validationNote !== 'string')
        || (!criterion.quoteValid && (criterion.status !== 'not-observed' || criterion.evidence?.length))) return fail
      if (item.source === 'local-unassessed' && (criterion.status !== 'not-observed' || criterion.evidence?.length)) return fail
    }
    const verified = assessAnswerDimension({ questionId, rubric, turns: evidenceTurns, candidates: item.criteria, source: item.source, now: item.createdAt })
    if (verified.level !== item.level || JSON.stringify(verified.improvements) !== JSON.stringify(item.improvements)
      || verified.criteria.some((criterion, index) => criterion.status !== item.criteria[index].status || !criterion.quoteValid)) return fail
    return []
  } catch { return fail }
}

/** A quote must locate within one submitted turn, never in a card or across turn boundaries. */
export function assessAnswerDimension(input: {
  questionId: string; rubric: AnswerDimensionRubric; turns: RecordedAnswerEvidence[]
  candidates: AnswerCriterionCandidate[]; source: AnswerDimensionAssessment['source']; now?: number
}): AnswerDimensionAssessment {
  const errors = validateAnswerDimensionRubric(input.rubric)
  if (errors.length) throw new Error(errors.join(' '))
  if (new Set(input.turns.map((turn) => turn.id)).size !== input.turns.length
    || input.turns.some((turn) => !turn.id || turn.questionId !== input.questionId || !['main', 'follow-up'].includes(turn.kind))) throw new Error('回答证据不属于同一道题或编号重复。')
  const turns = input.turns.filter((turn) => turn.actualAnswer.trim() && (turn.inputMode === 'manual' || (turn.inputMode === 'voice' && turn.voiceRecorded)))
  const allowed = new Set(input.rubric.criteria.map((item) => item.id))
  if (new Set(input.candidates.map((item) => item.criterionId)).size !== input.candidates.length
    || input.candidates.some((item) => !allowed.has(item.criterionId))) throw new Error('模型返回了未知或重复观察项。')
  const criteria: AnswerCriterionAssessment[] = input.rubric.criteria.map((criterion) => {
    const candidate = input.source === 'model' ? input.candidates.find((item) => item.criterionId === criterion.id) : undefined
    if (!candidate) return {
      criterionId: criterion.id, status: 'not-observed', evidence: [],
      reason: input.source === 'local-unassessed' ? '本地仅记录回答，尚未进行模型质量评价。' : '模型未提供此项的可核验观察。',
      improvement: `请补充：${criterion.description}`, quoteValid: true
    }
    if (!['fulfilled', 'partial', 'not-observed', 'requires-review'].includes(candidate.status)
      || typeof candidate.reason !== 'string' || !candidate.reason.trim() || typeof candidate.improvement !== 'string'
      || !Array.isArray(candidate.evidence) || candidate.evidence.length > 4) throw new Error('模型观察内容格式不完整。')
    const quoteValid = candidate.evidence.every((evidence) => typeof evidence?.quote === 'string' && evidence.quote.trim().length >= 2
      && typeof evidence.answerTurnId === 'string'
      && turns.some((turn) => turn.id === evidence.answerTurnId && turn.actualAnswer.includes(evidence.quote)))
      && (candidate.status === 'not-observed' || candidate.evidence.length > 0)
    const safe = quoteValid ? candidate : {
      ...candidate, status: 'not-observed' as const, evidence: [], reason: '引用无法在本题已提交的实际回答中定位，因此不采纳此判断。',
      improvement: `请补充可核验原句：${criterion.description}`
    }
    return { criterionId: safe.criterionId, status: safe.status, reason: safe.reason,
      improvement: safe.improvement.trim() || (safe.status !== 'fulfilled' ? `请补充：${criterion.description}` : ''),
      evidence: safe.evidence.map((item) => ({ answerTurnId: item.answerTurnId, quote: item.quote })), quoteValid,
      ...(!quoteValid ? { validationNote: '未采纳无效引用；不使用卡片、AI 参考答案、未提交转写或跨段拼接作为证据。' } : {}) }
  })
  const core = criteria.filter((item) => input.rubric.criteria.find((criterion) => criterion.id === item.criterionId)?.tier === 'core')
  const observed = core.some((item) => ['fulfilled', 'partial'].includes(item.status) && item.evidence.length)
  const needsReview = criteria.some((item) => item.status === 'requires-review')
  const level: AnswerQualitativeLevel = input.source === 'local-unassessed' || !observed || needsReview ? 'insufficient'
    : core.every((item) => item.status === 'fulfilled')
      ? criteria.every((item) => item.status === 'fulfilled') ? 'strong' : 'proficient'
      : core.some((item) => item.status === 'fulfilled') ? 'basic' : 'emerging'
  const reason = needsReview ? '回答存在尚待核实的差异；先澄清事实，不据此下质量结论。'
    : input.source === 'local-unassessed' ? '未调用模型进行语义评价；本地覆盖提示不等于质量等级。'
      : input.rubric.levels.find((item) => item.level === level)!.description
  return {
    dimensionId: input.rubric.dimensionId, rubric: structuredClone(input.rubric), level, reason, criteria,
    improvements: [...new Set(criteria.filter((item) => item.status !== 'fulfilled').map((item) => item.improvement.trim()).filter(Boolean))],
    source: input.source, answerTurnIds: turns.map((turn) => turn.id), createdAt: input.now ?? Date.now()
  }
}
