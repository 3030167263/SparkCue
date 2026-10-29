import type { GenerateAnswerRequest, GroundingLevel, NaturalAnswerConfiguration } from './types'
import { classifyAnswerTask, effectiveAnswerPolicy, answerPolicyText } from './answerPolicy'

export const ANSWER_CONTRACT_RULES = `先确定本轮要补什么，再回答。当前明确要求优先于档位和详尽度。
指代先从实际对话消解。对象不唯一时，口述正文只问一个必要的澄清问题。不要从简历任选项目。
区分事实核验、过去经过和未来方案。只问数量就答数量；只问本人工作就不复述主管工作；只问原因就不补未经询问的项目状态。事实短答完成后停止正文。
追问只补本人实际回答中缺少的信息。AI建议不是本人已说内容。被打断或改问后跟随新任务。
“只答一句”和“停止”仅限制口述正文；它们不取消辅助区协议。未知事实移到需要补充区。不要为填满详尽度而转成方法讲解。`

export const CLOSED_FACT_RULES = `个人事实按主语、动作、对象、时间和范围核对来源。肯定和否定都需要明确依据。
资料没有写是未知。只有资料明确说未参与，才能说未参与。他人负责不能证明本人没有参与；当前分工不能证明整个职业经历没有这项经验。
暂缓、取消、终止是不同状态。只复述已知状态及原因。不能因解释原因，新增“不是项目停了”等排除性断言。
团队成果与个人贡献分别陈述。个人提供用例，只能确认提供用例，不能据此认领或否定整体交付职责。问题自带的预设不能当作本人事实。
数字保留单位、时间和口径，最新明确更正优先。记录问题不等于解决问题，回收数不等于有效数。
资料能回答的部分直接说。若问题要求未知个人经历，不补经过，也不补“我没做过”“我说不出经历”“我没准备好”等状态。
需要用户补充时，在已知正文后另起一行输出<<<SPARKCUE_NEEDS_INPUT_V1>>>，后面只写具体缺口。完全没有可答事实时，从此标记开始；不要在口述正文写对用户的提示。
未来方案题且允许方法推演时，可用“我会”提出办法；过去经过题有缺口时，不自动改成未来方案。公司、JD、他人案例及AI建议都不是个人经历。
爱好、家庭、薪资、住址、离职原因没有依据时保持未知；已有明确事实时直接使用。
输出采用最小可证实断言。先选原文能直接证明的那一句，不要先替用户否认问题里的预设。“我没有参与”“不是我负责”“我没做过”都不是中性的谨慎表达，而是需要独立证据的个人事实。
以下对照只示范边界，不提供本人的事实：
资料：我整理问卷，组长确定研究目标。问：你怎样说服大家接受研究目标？正文：我在这项工作中整理问卷，研究目标由组长确定。需要补充：本人是否参与目标讨论及具体经过。不要先说自己没做过目标制定。
资料：团队开办了讲座，我发送了邀请邮件。问：整场讲座都是你负责的？正文：我负责发送邀请邮件。需要补充：是否承担整场组织职责。不要先回答是或不是，也不要凭团队结果补个人职责。
资料：排练延后，因为场地临时维修。问：为什么延后？正文：因为场地临时维修。答完停止，不索要未被问及的日期或后续安排。
问题要求的个人事实完全未知时，直接从需要补充标记开始。不要先写“我这边没有可确认的信息”“我还没准备好”等不能照读的元说明。缺口仅限本轮回答不可缺少的信息；不要顺带索取所有相关资料。`

export const NATURAL_OUTPUT_RULES = `正文是候选人可参考的口述表达。已有事实或未来方案用自然第一人称短句，不展示分析过程。
每段只补本轮所需信息。不要刻意加口头禅，不写S/T/A/R标签，不反复结尾总结。
缺口只在<<<SPARKCUE_NEEDS_INPUT_V1>>>后写给用户，不伪装成候选人自述。澄清句保持简短。所有正文长度限制都不影响随后输出辅助区。`

export const SUPPORT_OUTPUT_RULES = `完整回答有正文和辅助区。正文可以很短，或只有需要补充；仍必须输出辅助区，不能答完短句就结束。
先输出正文；如需补充，再输出<<<SPARKCUE_NEEDS_INPUT_V1>>>及具体缺口；最后另起一行输出<<<SPARKCUE_SUPPORT_V1>>>和一个JSON对象：
{"citations":[],"supplements":[],"needsInput":[],"intent":{"act":"question","focus":"本轮需要回应的内容","questionQuote":"当前问题连续逐字短语"}}
四项都必须存在。无引用、无建议、无缺口用空数组，不省略字段。只问一句限制的是正文，不是这个JSON。
act只能是question、directive、follow-up、challenge、clarification、chat、feedback。questionQuote必须逐字出自当前问题。不要猜测音频语气。
citations只填实际[资料N]编号。方法建议最多3项，每项包含text、kind:"method"、reason、basis。text必须来自正文里的未来/假设方案。
有个人资料锚点时basis为"personal"，同时给sourceId、start、end和anchor。来源编号见本轮回答约束；位置为原文从0开始的字符区间[start,end)，anchor必须与该段完全相同，短锚点也必须精确定位。
没有个人锚点的通用方法basis为"general"，anchor为空，不能伪造本人经历。资料引用或锚点不证明推演已经发生。
needsInput最多4条，只写本轮缺少的个人事实，与独立提示一致。骨架阶段不输出这些标记或JSON。`

export const LEVEL_CONTRACTS: Record<GroundingLevel, string> = {
  1: '选择一个具体对象，只给一个优先动作，并说明什么可观察结果算完成；不列分类清单或多条路线。',
  2: '围绕同一对象给两个有先后关系的动作，说明何种观察结果触发第二步；不用通用三分法代替动作。',
  3: '先引用一项已确认的本人行动，再说明它如何迁移到本题的一个做法；没有相关经验时直接给拟采用方法，不造经历。',
  4: '先说明一种可复用方法，再落到当前问题的一个具体应用；方法和应用都要有内容，不能只报框架名称。',
  5: '沿一条路径连接问题、处理和验证，明确根据验证结果继续还是调整；保持一条主线，不分两套路线。',
  6: '给一条路径，明确一个会使该路径失效的前提，并给前提不成立时的调整；必须有条件分支。',
  7: '比较两条实质不同的路径，分别说明适用条件，再推荐一条；不能把一个流程的先后步骤算成两条路径。',
  8: '解释至少两个环节如何相互影响，指出主要瓶颈、代价和验证点；必须给出因果联系，不能仅列三类问题。',
  9: '比较用户价值、业务成本和实施可行性，说明优先目标改变时策略如何改变，再选择当前优先方向。',
  10: '先检验题目的一个隐含前提，给常规策略和改变前提后的备选策略，最后给可验证的下一步；两种策略不能只是修同一环节。'
}

export interface AnswerContract {
  task: 'fact-check' | 'past-experience' | 'future-plan' | 'follow-up' | 'contextual'
  focus: string
  stop: string
  sources: Array<{ id: string; location: string }>
}

/** Only explicit task cues are classified locally. No personal fact is inferred. */
export function buildAnswerContract(request: Pick<GenerateAnswerRequest, 'question'> & Partial<Pick<GenerateAnswerRequest, 'candidateContext' | 'evidence' | 'actualDialogue'>>): AnswerContract {
  const classified = classifyAnswerTask(request), question = classified.question
  const narrow = classified.kind === 'personal-fact'
  const future = classified.kind === 'scenario'
  const past = classified.kind === 'experience'
  const sources = [
    ...(request.candidateContext?.facts ?? []).slice(0, 16).map((_, index) => ({ id: `fact:${index + 1}`, location: `候选人简历事实第${index + 1}条` })),
    ...(request.evidence ?? []).flatMap((item, index) => item.documentType && ['resume', 'project', 'portfolio'].includes(item.documentType) ? [{ id: `evidence:${index + 1}`, location: `[资料${index + 1}]原文` }] : []),
    ...(request.actualDialogue?.turns ?? []).filter((turn) => turn.speaker === 'candidate').slice(-12).map((turn) => ({ id: `turn:${turn.id}`, location: `本人实际转写${turn.id}` }))
  ]
  return { task: future ? 'future-plan' : narrow ? 'fact-check' : past ? 'past-experience' : /再|刚才|那部分|然后呢|具体些/u.test(question) ? 'follow-up' : 'contextual',
    focus: question, stop: future ? '只覆盖本轮明确要求的方案范围；限定一个对象或方向时不扩展其他路线。' : narrow ? '只答所问事实或具体缺口，答完即停止正文；不附方案或背景。' : past ? '只陈述有依据的经过；未知部分进入需要补充，不自动补未来方法。' : '只覆盖本轮任务；追问只补新增信息，详尽度是上限。', sources }
}

export function answerContractText(request: GenerateAnswerRequest, policy: NaturalAnswerConfiguration['supplementPolicy'] = 'facts-first-inference'): string {
  const contract = buildAnswerContract(request)
  return `本轮任务提示：${contract.task}\n${answerPolicyText(effectiveAnswerPolicy(request, policy))}\n当前内容：${contract.focus}\n收尾：${contract.stop}\n来源索引：\n${contract.sources.map((item) => `${item.id} = ${item.location}`).join('\n') || '暂无个人事实来源'}\n来源主语、动作、对象、时间和否定范围保持不变。未明确给出的事实仍是未知。只陈述能直接对应来源的最小事实，不替本人否认未知职责。问题已由已知事实答清时，needsInput为空；只缺个人事实时，缺口单列，不写自我否认或元说明。`
}
