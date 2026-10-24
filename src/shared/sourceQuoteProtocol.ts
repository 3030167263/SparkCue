import type { GenerateAnswerRequest, GroundingLevel, NaturalAnswerConfiguration } from './types'
import { buildAnswerContract } from './answerContract'
import type { SourceQuotePolicy } from './sourceQuoteStream'

export const SOURCE_QUOTE_MODULE_ID = 'verified-personal-statements'
export const SOURCE_QUOTE_RULES = `个人经历采用本地来源片段，不自行编写或否定事实。口述正文使用以下片段协议；软件会去掉标记并显示自然文字。
已确认事实：直接输出<<<F:S编号>>>，不要在标记后改写、加字或自行拼结论。S编号由本轮可核验原文提供，只选与当前问题有关的片段；不为了填正文选无关片段。问题同时问项目、个人行动和结果时，分别选择能回答各部分的F，不能只报身份就结束；最小事实不等于漏答其他明确要求。没有可用事实就输出需要补充标记。
未来方案：仅在本轮允许的P段落中写，每段格式为<<<P:段落名>>>自然口述短句，然后换行。段落名和所需内容见本轮规则。每行尽量40～80字，使首段尽快可读。用未来/假设语气，不能夹带“我以前做过”等经历断言。相关已确认经历先用F片段。
通用解释与聊天：仅当本轮允许时，用<<<G>>>自然表达，然后换行。G只写观点或未来配合方式，个人事实即使已知也必须用F，不能改写到G。G不是绕过个人事实核验的入口。
需要澄清：用<<<C>>>一个简短澄清问题？然后换行。对象确实不明确时先澄清，不从来源任选项目。
缺口：<<<SPARKCUE_NEEDS_INPUT_V1>>>后写本轮所缺的真实个人信息。不要在正文说“我没有参与”“我没做过”，除非它本身就是已确认来源片段。
纯假设方案题只需讲未来做法，不索取“本人是否做过该方案、具体结果”等未被问及的经历。已知职责和动作已回答问题时，不索取“还做过哪些工作”来补满经历。未知权限或数据可用性用P里的条件表达，不自动列为个人事实缺口。
聊天承接先用允许的G自然回应对方的看法、团队习惯或顾虑，再按需引用一项相关F或给未来配合方式。不要只罗列简历数字，不要求用户先补一段相似经历才能聊天；不把自然回应写成已经发生的个人习惯。
最后输出<<<SPARKCUE_SUPPORT_V1>>>及JSON，其中只需返回intent对象，包含act、focus、questionQuote，原文必须出自当前问题。来源引用、方法清单和缺口由软件从实际F/P/独立补充片段生成，不要重复抄写这些内容。不能把片段控制标记放到JSON字符串里。只答一句限制的是显示正文，不取消意图辅助区。`

export const SOURCE_PLAN_SLOTS: Record<GroundingLevel, Array<[string, string]>> = {
  1: [['action', '一个具体对象与优先动作；不要列分类清单'], ['completion', '能观察到的完成标准']],
  2: [['first-action', '同一对象的第一个动作'], ['trigger-second', '什么观察结果触发第二个动作，并说清第二个动作']],
  3: [['transfer', '把上面的已确认F经历迁移到当前问题的一个具体方法；没有相关F就直接给未来方法']],
  4: [['method', '一种可复用方法，讲清方法本身'], ['application', '方法在本题中的一个具体应用']],
  5: [['path', '一条问题、处理与验证相连的路径'], ['next-decision', '根据验证结果决定继续还是调整']],
  6: [['path', '主处理路径'], ['condition-fallback', '一个失效前提，以及前提不成立时怎样调整']],
  7: [['path-a', '第一条路径及适用条件'], ['path-b', '实质不同的第二条路径及适用条件'], ['recommendation', '推荐哪条及原因，不能只是流程先后步骤']],
  8: [['causal-links', '至少两个环节如何相互影响，明确因果'], ['bottleneck-cost', '主要瓶颈及代价'], ['validation', '怎样验证因果判断']],
  9: [['tradeoffs', '比较用户价值、业务成本与可行性'], ['goal-change', '优先目标改变会怎样改变策略'], ['priority', '选择当前优先方向']],
  10: [['premise', '检验题目的一个隐含前提'], ['conventional', '常规策略'], ['alternative', '改变前提后的另一策略，不能仅修同一环节'], ['next-test', '可验证的下一步']]
}

export function sourceQuotePolicy(request: Pick<GenerateAnswerRequest, 'question' | 'groundingLevel' | 'interactionMode'>, policy: NaturalAnswerConfiguration['supplementPolicy']): SourceQuotePolicy {
  const task = buildAnswerContract(request).task
  const future = task === 'future-plan' && policy !== 'facts-only'
  const personal = /自我介绍|介绍自己|本人|你(?:个人|自己|们)?|薪资|月薪|收入|家庭|住址|离职|绩效/u.test(request.question)
  const opinion = request.interactionMode === 'chat' && /你(?:怎么看|怎么理解|觉得|认为)/u.test(request.question) && task === 'contextual'
  const general = policy !== 'facts-only' && ((task === 'contextual' && !personal) || opinion)
  const firstOnly = /(?:只|仅).{0,8}(?:第一步|第一个动作)/u.test(request.question)
  const causeOnly = /为什么.{0,8}(?:停|暂缓|终止|取消|推迟|延后)|什么原因|原因是什么|(?:就|只)说.{0,8}原因|直接原因/u.test(request.question) && !/后续|然后|如何处理|怎么处理/u.test(request.question)
  const singleFact = task === 'fact-check' && !/期望|预期|涨幅|分别|以及|还有|和|与/u.test(request.question)
  return { slots: future ? firstOnly ? ['action'] : SOURCE_PLAN_SLOTS[request.groundingLevel].map(([name]) => name) : [], allowGeneral: general,
    ...(future || causeOnly || singleFact ? { maxFacts: 1 } : {}) }
}

export function sourceQuotePlanText(request: Pick<GenerateAnswerRequest, 'question' | 'groundingLevel' | 'interactionMode'>, policy: NaturalAnswerConfiguration['supplementPolicy']): string {
  const selected = sourceQuotePolicy(request, policy)
  const slots = selected.slots.map((name) => SOURCE_PLAN_SLOTS[request.groundingLevel].find(([key]) => key === name) ?? [name, '只给本轮要求的一个优先动作'])
  return `本轮允许：F已确认片段、C必要澄清、需要补充；${selected.allowGeneral ? '允许G通用解释。' : '不允许G通用内容替代事实。'}${selected.maxFacts ? slots.length ? '本轮是未来方案，先回应当前处理方法；如需引用经历，最多一句相关F，不复述他人工作。P不要重复原文。' : `本轮是窄事实追问，最多选择${selected.maxFacts}条最相关F；已有片段足够回答时needsInput必须为空，不索取时间、后续、其他职责等未问内容。` : ''}\n${slots.length ? `未来方案P段落按顺序各写一行：\n${slots.map(([name, description]) => `${name}：${description}`).join('\n')}` : '本轮不使用P未来方案；不要将过去经历题改答成通用方法。'}`
}
