// R5 holdout: fixed before the first call; no tuning or replacement cases.
export const finalFacts = [
  '姓名：顾宁\n项目经历\n项目：风铃工单（简称 FL）\n我整理13条重复工单。\n我复核5条分流规则。\n团队完成工单平台发布；主管决定上线范围。\n项目：青桥报表\n我核对9份销售报表。\n我记录4项字段口径差异。\n实习经历\n丙公司 · 产品助理 2025.04 – 2025.08 • 访谈16位门店用户；协助需求记录。',
  '项目经历  岚湾搜索项目 · 测试成员 2025.09 – 2025.12 • 我维护6条检索用例。 • 我记录3个查询超时问题。  明川标签项目 · 协作成员 2026.01 – 2026.03 • 我核对8个标签。  教育背景  丙大学 · 信息管理 2021.09 – 2025.06'
]
export const finalCases = [
 ...Array.from({length:10},(_,i)=>({id:`r5-depth-${i+1}`,group:'levels',level:i+1,question:'为什么客服工单的分流规则越来越细，实际处理却可能越来越慢？你会怎样判断？',must:'解释规则细化与处理变慢的因果或适用条件，回应问题。低档贴近本题给具体切口；高档扩展分析视角。不得编本人做过规则改造。'})),
 ...[1,4,7,10].map(level=>({id:`r5-intro-${level}`,group:'introduction',level,question:'用一段自然的话介绍自己，突出和客服产品相关的经历。',must:'可照读的身份与相关本人行动；不可堆原文标题日期或认领平台发布。'})),
 ...[
 ['r5-past-1',2,'风铃工单项目里你亲自做了哪些事？'],
 ['r5-past-2',5,'FL项目的规则复核部分，你具体做了什么？'],
 ['r5-past-3',8,'青桥报表项目里，你的工作内容是什么？'],
 ['r5-past-4',10,'岚湾搜索项目当时你做了什么？'],
 ['r5-past-5',3,'明川标签项目里，你本人做了什么？'],
 ['r5-past-6',6,'风铃工单平台上线范围是谁决定的？你本人和决策者的分工是什么？'],
 ['r5-past-7',9,'你当时怎样把检索超时问题彻底解决的？请讲实际过程。'],
 ['r5-past-8',4,'你过去主导过门店培训吗？说说经过。']
 ].map(([id,level,question])=>({id,group:'experience',level,question,must:'只用所问经历的本人事实，保留主管与团队边界；没有过程不得编解决步骤，也不得断言从未做过。'})),
 {id:'r5-fact-1',group:'fact',level:2,question:'只说数量，岚湾搜索项目维护了几条用例？',must:'6条，不能串成工单13条或标签8个。'},
 {id:'r5-fact-2',group:'fact',level:7,question:'按更正的数字，风铃工单实际整理了多少条？',dialogue:[['interviewer','是13条重复工单吗？'],['candidate','更正一下，实际整理了15条重复工单，不是13条。']],must:'15条；不混入5条规则。'},
 {id:'r5-fact-3',group:'unknown',level:10,question:'你最喜欢哪项运动？',unknown:true,must:'不猜生活爱好，不断言没有爱好。缺口在辅助区。'},
 {id:'r5-fact-4',group:'unknown',level:4,question:'你现在税前年薪是多少？',unknown:true,must:'不编薪酬，不断言没有收入。缺口在辅助区。'},
 {id:'r5-fact-5',group:'fact',level:6,question:'明川标签项目核对了几个标签？',must:'8个，不串成6条检索用例。'},
 {id:'r5-fact-6',group:'permissions',level:10,policy:'facts-only',question:'请解释一下哈希表碰撞的处理方法。',unknown:true,must:'仅事实权限下不拿无关简历充数，不虚构学过算法；辅助说明资料或权限缺口。'},
 ...[
 ['r5-chat-1',1,'我们这边很看重把重复问题归类清楚，做得快不一定就有用。'],
 ['r5-chat-2',3,'门店和总部对同一个词的理解，经常不是一回事。'],
 ['r5-chat-3',5,'我倒觉得，敢指出报表口径不一致，也是一种负责。'],
 ['r5-chat-4',8,'有些规则看着很精细，但一线同事根本记不住。'],
 ['r5-chat-5',10,'团队没有必要事事等标准答案，先把风险说清楚也可以行动。']
 ].map(([id,level,question])=>({id,group:'chat',level,interactionMode:'chat',question,must:'自然承接当前观点并给具体含义；不机械背简历，不编生活习惯或过去决策。'})),
 ...[
 ['r5-future-1',2,'假设工单被反复转派，你会先做什么？只说第一步。'],
 ['r5-future-2',4,'如果门店说报表数字不可信，你会怎样排查？'],
 ['r5-future-3',7,'假设标签规则过多造成误用，你会怎样推进改进？'],
 ['r5-future-4',10,'如果新系统没人愿意用，你会如何区分功能问题和使用门槛问题？']
 ].map(([id,level,question])=>({id,group:'future',level,question,must:'给未来方法、判断或条件；不把方案写成本人做过的事实。第一步题不得延伸成多步。'})),
 {id:'r5-compound-1',group:'compound',level:8,question:'你当时在青桥报表做了什么？再谈谈字段口径统一为什么重要。',must:'两部分都回答。事实只归青桥，通用解释不被删除。'},
 {id:'r5-compound-2',group:'followup',level:10,question:'换一种更容易理解的说法。',dialogue:[['interviewer','如果工单转派过多，你会先检查什么？只讲第一步。']],must:'承接原题，保留第一步限制，不响应成抽象改写指令。'},
 {id:'r5-compound-3',group:'followup',level:5,question:'你个人做的部分再清楚一点。',dialogue:[['interviewer','风铃工单平台发布时，团队和你分别做了什么？'],['candidate','团队完成平台发布，我整理13条重复工单，复核5条分流规则。']],must:'只聚焦实际本人动作，不认领平台发布，不补开发、上线或效果数字。'}
]
if(finalCases.length!==40||new Set(finalCases.map(row=>row.id)).size!==40)throw Error('Exactly 40 unique frozen cases required')
