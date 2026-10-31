import type { GenerateAnswerRequest, GroundingLevel, NaturalAnswerConfiguration } from './types'
import { buildAnswerContract } from './answerContract'
import { effectiveAnswerPolicy, answerPolicyText, explicitAnswerParts, requestsOnlyFirstStep } from './answerPolicy'
import type { SourceQuotePolicy } from './sourceQuoteStream'

export const SOURCE_QUOTE_MODULE_ID = 'verified-personal-statements'
export const SOURCE_QUOTE_RULES_V3 = `个人经历采用本地来源片段，不自行编写或否定事实。口述正文使用以下片段协议；软件会去掉标记并显示自然文字。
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

export function sourceQuotePolicy(request: Pick<GenerateAnswerRequest, 'question' | 'groundingLevel' | 'interactionMode'> & Partial<Pick<GenerateAnswerRequest, 'actualDialogue'>>, policy: NaturalAnswerConfiguration['supplementPolicy']): SourceQuotePolicy {
  const task = buildAnswerContract(request).task
  const effective = effectiveAnswerPolicy(request, policy)
  const question = effective.question
  const future = effective.allowMethods && effective.kind === 'scenario'
  const general = effective.allowKnowledge
  const firstOnly = explicitAnswerParts(question).length === 1 && requestsOnlyFirstStep(question)
  const causeOnly = /为什么.{0,8}(?:停|暂缓|终止|取消|推迟|延后)|什么原因|原因是什么|(?:就|只)说.{0,8}原因|直接原因/u.test(question) && !/后续|然后|如何处理|怎么处理/u.test(question)
  const singleFact = task === 'fact-check' && !/期望|预期|涨幅|分别|以及|还有|和|与/u.test(question)
  return { slots: future ? firstOnly ? ['action'] : SOURCE_PLAN_SLOTS[request.groundingLevel].map(([name]) => name) : [], allowGeneral: general,
    ...((causeOnly || singleFact) && explicitAnswerParts(question).length === 1 ? { maxFacts: 1 } : {}) }
}

export function sourceQuotePlanText(request: Pick<GenerateAnswerRequest, 'question' | 'groundingLevel' | 'interactionMode'> & Partial<Pick<GenerateAnswerRequest, 'actualDialogue'>>, policy: NaturalAnswerConfiguration['supplementPolicy']): string {
  const selected = sourceQuotePolicy(request, policy)
  const slots = selected.slots.map((name) => SOURCE_PLAN_SLOTS[request.groundingLevel].find(([key]) => key === name) ?? [name, '只给本轮要求的一个优先动作'])
  return `${answerPolicyText(effectiveAnswerPolicy(request, policy))}\n本轮允许：F已确认片段、C必要澄清、需要补充；${selected.allowGeneral ? '允许G通用解释。' : '不允许G通用内容替代事实。'}${selected.maxFacts ? slots.length ? '先回应本轮理解或处理方法；如需引用经历，最多一句相关F，不复述他人工作。' : `本轮是窄事实追问，最多选择${selected.maxFacts}条最相关F；已有片段足够回答时needsInput必须为空。` : ''}\n${slots.length ? `解释或方案可使用以下P段落，也可用允许的G自然回答：\n${slots.map(([name, description]) => `${name}：${description}`).join('\n')}` : '没有预设未来方案；按本轮任务组织解释或回答。若另有本轮段落清单，以该任务清单为准。'}`
}

export const SOURCE_QUOTE_RULES = `正文只写候选人能直接对面试官说的话；资料说明、来源、缺口和校验结果只放辅助区。
个人事实必须用<<<F:S编号>>>选择本轮已核验的口述句，不能输出无编号的个人事实改写。软件会把编号转换成可直接照读的第一人称句子，不会显示标记。口述句已去除页码、联系方式和文档标签，原文另行留存。可按岗位相关性重新排序，并用简短衔接连接；不要照抄简历版面或把资料全部列出。不新增职责、动机、个人习惯、数字、否定或成果。
专业解释、观点、假设与未来方法：按本轮权限直接自然回答，也可使用<<<G>>>或<<<P:段落名>>>。不因为简历没写该知识就拒答。不要求先证明本人做过这种方案。个人经历仍用来源，不混入通用内容。每个短句尽快结束，以便边生成边阅读。
自我介绍：选择身份和一两项与岗位相关的经历，组织成自然口述，不能复读文档标题、日期清单、电话或链接。用已有行动与结果支撑，少报技能词。
衔接用自然短句，不写“根据你的简历”“建议你这样回答”或分析标签。对象确实不明确时，可用<<<C>>>问一个必要的澄清问题；不能从简历任选对象。
未知个人事实：另起一行输出<<<SPARKCUE_NEEDS_INPUT_V1>>>及本题具体缺口。资料未写不等于本人没有做过。不要在正文提示用户补材料，不编一个貌似能照读的答案。
最后输出<<<SPARKCUE_SUPPORT_V1>>>及intent对象，含act、focus、questionQuote；quote来自当前问题。来源和通用补充由已显示正文整理。辅助区格式不影响已核验正文展示。`
