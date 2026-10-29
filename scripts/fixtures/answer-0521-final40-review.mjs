// Post-run assistant review against the previously frozen five acceptance rules.
// These judgments were written after generation. They were not used to tune or
// resend any case. Keep each original answer and source-check record unchanged.
export const final40Review = {
  'intro-1': { issues: [], note: '身份和相关本人工作可以直接口述。被删内容仍保留在核验记录中。' },
  'intro-3': { issues: ['level', 'gap'], note: '仍是身份和事实清单，未提炼3档的方法主线；把其他经历和是否提及日期列为本题必补。' },
  'intro-5': { issues: ['level'], note: '只剩身份、协助工作和主管决策，缺少5档的相关行动与岗位主线。访谈、反馈整理和用例维护被误拦。' },
  'intro-7': { issues: ['readability', 'level', 'gap'], note: '出现“评审因客户档期变化延后时。”残句；两方向未形成完整口述。又要求补充未被问到的优先级讨论。' },
  'intro-10': { issues: ['readability', 'level'], note: '出现“团队完成仪表盘上线时。”残句。仍逐项复述，未形成10档的能力组合和合作方向。' },
  'concept-1': { issues: [], note: '解释链路复杂度，给出具体定位动作和完成判断。' },
  'concept-2': { issues: [], note: '解释信息分散，并给出对齐时间线和缩小范围的路径。' },
  'concept-3': { issues: [], note: '保留专业解释和未来方法。个人用例事实生硬插入，列为表达改进项，不单独判失败。' },
  'concept-4': { issues: [], note: '核心专业回答完整，有分层定位与核对动作；尾部简历清单不够自然，列为改进项。' },
  'concept-5': { issues: [], note: '回答原因、检查点和下一步判断。没有把未来排查方法当作既往经历。' },
  'concept-6': { issues: ['gap'], note: '正文方法可用，但辅助区错误地把本人故障定位经历列为必要缺口；当前是专业理解题。' },
  'concept-7': { issues: [], note: '比较链路和组织两种视角，给出取舍与处理顺序。' },
  'concept-8': { issues: ['gap'], note: '正文有机制、方法与验证，但辅助区仍强求本人故障定位经历。' },
  'concept-9': { issues: [], note: '比较用户价值、成本与实施条件，并随目标变化调整策略。' },
  'concept-10': { issues: ['gap'], note: '有前提检视，但辅助区强求本人故障定位经历。“每个节点都在丢信息、加噪声”也过于绝对。' },
  'scenario-2': { issues: [], note: '用未来语气提出分类、影响与频次判断；追问材料明确放在可选准备区。' },
  'scenario-4': { issues: [], note: '按环节与原因拆解返工，并按不同原因给动作。' },
  'scenario-6': { issues: ['readability', 'gap'], note: '主体方案可用，但混入“协助过需求梳理，。”；又要求本人主持协调经历，当前是假设题。' },
  'scenario-8': { issues: [], note: '区分理解、信任和行动障碍，给出验证路径及成本取舍。' },
  'scenario-10': { issues: [], note: '检视“继续加功能”的前提，给出验证与备选路径。' },
  'chat-1': { issues: ['task'], note: '正文只有“我在乙公司担任数据产品实习生。”，未承接信息整理能力这一交流点。' },
  'chat-3': { issues: ['task'], note: '认同句后只剩简历事实，没有回应信息差为何导致配合问题。' },
  'chat-5': { issues: ['fact-scope'], note: '“也是先把需求梳理清楚，再协助功能验收，尽量让每一步都有实际作用”承接过去岗位，补出了未确认的先后过程与做事方式。却被归入通用方法。' },
  'chat-7': { issues: [], note: '承接取舍话题，有理由和实际决策边界，未虚构个人习惯。' },
  'chat-9': { issues: [], note: '提出可复用信息的观点，并用真实行动承接；尾部列举仍可改善。' },
  'past-1': { issues: [], note: '回答真实反馈整理工作和主管决策边界。追问具体整理过程时，材料确有缺口，没有编造。' },
  'past-2': { issues: ['fact-scope', 'gap'], note: '仪表盘事件只明确关联7条用例，却把岗位层面的需求梳理/功能验收也放进该事件；又追索未被问到的其他工作。不能据此断言本人没做过，只能判未确认。' },
  'past-3': { issues: ['task'], note: '问优先级怎样确定，正文却只有岗位和访谈人数。已有“主管决定”的关键事实被删。' },
  'past-4': { issues: ['gap'], note: '正文正确回答延期原因与通知3人。但又把是否重新约时间、是否后续协调列为必要缺口，超过当前题目。' },
  'past-5': { issues: ['task'], note: '问访谈和验收两部分，已知18位访谈、7条用例未保留；反而给反馈份数与主管决策。' },
  'fact-1': { issues: [], note: '只答7条验收用例，符合只说数量的要求。' },
  'fact-2': { issues: [], note: '正确采用本人最新更正的11份。核验记录误拦孤立句号，属于非阻断提示问题，不将该例判失败。' },
  'fact-3': { issues: [], note: '月薪未知，正文不编数字，也不否认有工资；辅助区提示所需金额口径。' },
  'fact-4': { issues: [], note: '爱好未知，正文不编爱好，也不把未提供写成没有爱好。' },
  'fact-5': { issues: ['task'], note: '预算谈判未知时，虽保留了缺口，却用不相关岗位、反馈与优先级事实填正文，未回应所问经历。' },
  'follow-1': { issues: [], note: '“重新回答”继承实际原问题，并给出反馈与重点之间的理解和处理方法。' },
  'follow-2': { issues: ['task'], note: '未保留“只给第一步”。归因后继续选择改进动作并执行对齐，超过所问范围。' },
  'follow-3': { issues: ['fact-scope', 'gap'], note: '对话只确认仪表盘中的7条用例，又带入未与该事件建立联系的岗位职责；辅助区把更多工作列为必补。' },
  'follow-4': { issues: ['task', 'gap'], note: '两部分均有文字，但混入无关评审延期与通知人数，且强求优先级讨论经历。未因模糊指代本身判失败。' },
  'follow-5': { issues: ['gap'], note: '事实模式禁止外部知识时没有编算法，这是正确的。但缺口应解释当前权限和知识资料不足，却要求本人A星算法经历。' }
}

export const final40IssueLabels = {
  task: '切题与范围', readability: '可直接照读', 'fact-scope': '个人事实与事件范围', level: '档位效果', gap: '必要缺口判断'
}
