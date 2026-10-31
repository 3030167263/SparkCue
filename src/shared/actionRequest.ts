export interface ActionRequest {
  actor: 'candidate' | 'multiple' | 'unspecified'
  time: 'past' | 'future' | 'unspecified'
  asksActions: boolean
  personalOnly: boolean
  requiresAntecedent: boolean
  contextualContribution: boolean
  /** Older stored traces may not contain this content facet. */
  asksRole?: boolean
}

/** Local grammatical signals, not a universal intent classifier. Keep actor,
 * time and requested content separate so a future assignment does not become
 * past experience merely because it contains 本人/负责. */
export function analyzeActionRequest(question: string): ActionRequest {
  const completedPast = /做了|干了|(?:负责|参与|承担|做|干)过|当时|以前|过去/u.test(question)
  const future = /如果|假设|假如|(?:你|您|本人).{0,6}(?:会|打算|计划)|(?:你|您)准备(?:怎么|如何|怎样)/u.test(question) || !completedPast && /将来|以后|未来/u.test(question)
  const multiple = /(?:你|您|本人).{0,4}(?:和|与|跟|及).{0,10}(?:团队|主管|经理|同事|决策者|那个人|那位|他|她)|(?:团队|主管|经理|同事|他|她).{0,4}(?:和|与|跟|及).{0,6}(?:你|您|本人)/u.test(question)
  const explicitOwn = /(?:你|您)(?:个人|本人)|(?:你|您).{0,6}(?:亲手|亲自|自己)|(?:亲手|亲自).{0,6}(?:做|干|负责|承担)/u.test(question)
  const own = explicitOwn || /(?:你|您|本人).{0,8}(?:做了|干了|负责了|承担了|做过|干过)/u.test(question)
  const reference = /(?:你|您)(?:个人|本人)(?:的)?(?:那|这)?部分|(?:你|您)(?:个人|本人)(?:的)?(?:贡献|动作)/u.test(question)
  const ownMatter = /(?:你|您)(?:自己|本人)(?:的)?(?:事情|工作|任务)(?=[，,。！？?；;\s]|$)/u.test(question)
  const action = /(?:做|干|负责|承担|参与)(?:的|了|过|哪些|什么|哪部分)|(?:贡献|动作|工作内容)|(?:亲手|亲自).{0,6}(?:做|干|负责|承担)/u.test(question)
  const reasoning = /如何理解|怎么理解|怎样理解|怎么看|怎么看待|什么是|什么意思/u.test(question)
  // A direct request for the candidate's responsibilities need not contain
  // 了/过. Do not apply it to opinions about a hypothetical job assignment.
  const responsibility = !future && (!reasoning || completedPast) && !/你(?:觉得|认为|怎么看)|您(?:觉得|认为)|(?:负责|承担).{0,12}(?:角色|职位|身份)/u.test(question)
    && /(?:你|您|本人).{0,8}(?:(?:实际|具体|本人|个人|自己).{0,4})?(?:负责|承担)(?:的(?:工作|任务|部分|内容)|(?:的)?(?:是)?(?:哪(?:一|几)?(?:部分|块|项)|哪些|什么))/u.test(question)
  const asksActions = reference || responsibility || ownMatter && (!reasoning || completedPast) || (own && action && (!reasoning || completedPast)) || multiple && /分别|各自|分工|做了什么|做了哪些/u.test(question)
  // Reuse the explicit actor signal. A separate narrowing vocabulary used to
  // recognize 本人 as the actor but fail to keep that actor's facts exclusive.
  const personalOnly = asksActions && !future && !multiple && (explicitOwn || reference || responsibility || ownMatter)
  const asksRole = /角色|职位|身份/u.test(question) && !/(?:不要|不用|不必|不需要|别|不问|不是问|除了)[^，,。！？?；;]{0,12}(?:角色|职位|身份)/u.test(question)
  return { actor: multiple ? 'multiple' : own || reference || responsibility || ownMatter ? 'candidate' : 'unspecified',
    time: future ? 'future' : asksActions ? 'past' : 'unspecified', asksActions,
    personalOnly, requiresAntecedent: personalOnly && (ownMatter || /部分|那块|这块/u.test(question)),
    contextualContribution: personalOnly && /贡献|动作/u.test(question), asksRole }
}

/** Personal scope is actor-specific, not synonymous with action-only. Keep a
 * verified role when the question asks for it; never include another actor. */
export function matchesCandidateActor(text: string, request: ActionRequest): boolean {
  if (!request.personalOnly) return true
  return /^我(?!们)/u.test(text) && !/^我叫/u.test(text)
}
export function matchesRequestedCandidateContent(text: string, request: ActionRequest): boolean {
  return matchesCandidateActor(text, request)
    && (!request.personalOnly || request.asksRole === true || !/^我在.+(?:担任|学习)/u.test(text))
}
