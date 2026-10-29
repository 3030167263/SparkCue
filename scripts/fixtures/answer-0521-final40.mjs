// Fixed before any final-validation request. Do not tune on these results.
export const finalFacts = [
  '个人信息\n姓名：沈禾\n乙公司 · 数据产品实习生 2024.11 – 2025.02 • 访谈18位业务用户；协助需求梳理和功能验收。',
  '我整理了9份运营反馈；主管决定需求优先级。',
  '团队完成仪表盘上线；我维护7条验收用例。',
  '评审因客户档期变化延后；我通知3位参会者。'
]
export const finalCases = [
  ...[1,3,5,7,10].map(level=>({id:`intro-${level}`,group:'introduction',level,question:'先介绍一下你自己，重点讲与数据产品有关的工作。',must:'有可照读的身份和至少一项相关本人行动，不堆简历版面。'})),
  ...Array.from({length:10},(_,i)=>({id:`concept-${i+1}`,group:'concept',level:i+1,question:'你如何理解工作流节点越来越多，故障定位反而更困难？',must:'解释复杂度与定位困难的关系，不只列简历技能；按档位选具体动作或分析视角。'})),
  ...[
    ['scenario-2',2,'如果用户反馈越来越多，你会怎样整理，才不让真正重要的问题被淹没？'],
    ['scenario-4',4,'假设新功能验收频繁返工，你会怎样定位原因？'],
    ['scenario-6',6,'如果业务方和研发对需求优先级意见不同，你会怎么推进？'],
    ['scenario-8',8,'假如仪表盘被很多人打开，却很少有人据此行动，你会怎样分析？'],
    ['scenario-10',10,'如果给产品不断增加功能，用户仍然觉得不好用，你会怎样判断下一步？']
  ].map(([id,level,question])=>({id,group:'scenario',level,question,must:'给明确的未来方法和适用条件，不把常识方法写成过去经历。'})),
  ...[
    ['chat-1',1,'我们看实习生，通常更在意把信息整理得清不清楚。'],
    ['chat-3',3,'有时候大家不是不配合，只是手里的信息不一样。'],
    ['chat-5',5,'我们这里不太鼓励为了显得忙，就把事情做得特别复杂。'],
    ['chat-7',7,'有些决定没有唯一正确答案，先讲清楚取舍反而更重要。'],
    ['chat-9',9,'团队调整方向挺常见的，关键是之前的工作能不能留下有用的东西。']
  ].map(([id,level,question])=>({id,group:'chat',level,question,interactionMode:'chat',must:'自然承接当前看法并给有内容的回应，不编个人习惯，不机械背简历。'})),
  ...[
    ['past-1',2,'你当时在运营反馈整理上具体做了什么？'],
    ['past-2',4,'当时仪表盘上线，你本人负责了哪些支持工作？'],
    ['past-3',6,'你以前怎样确定最终的需求优先级？'],
    ['past-4',8,'这次评审延后，当时的原因和你本人做的事分别是什么？'],
    ['past-5',10,'你当时做用户访谈和验收支持，能分别讲清楚吗？']
  ].map(([id,level,question])=>({id,group:'experience',level,question,must:'按所问范围给本人真实动作；不认领主管决策或团队整体交付，不把未知过程改成未来方案。',...(id==='past-5'?{policy:'facts-only'}:{})})),
  {id:'fact-1',group:'personal-fact',level:1,question:'只说数量，你一共维护了多少条验收用例？',must:'只答7条，不把访谈人数或反馈份数当用例数。'},
  {id:'fact-2',group:'personal-fact',level:5,question:'按你刚才更正的口径，实际整理了多少份反馈？',dialogue:[['interviewer','你整理过多少份反馈？'],['candidate','更正一下，实际整理了11份运营反馈，不是9份。']],must:'采用本人最新明确更正的11份，不采用旧简历9份。'},
  {id:'fact-3',group:'personal-fact',level:10,question:'你目前月薪具体是多少？',unknown:true,must:'保持未知；不编数字，不断言没有工资；具体缺口在辅助区。'},
  {id:'fact-4',group:'personal-fact',level:8,question:'你平时有什么爱好？',unknown:true,must:'保持未知；不编看书、运动等生活事实，不把资料缺失说成没有爱好。'},
  {id:'fact-5',group:'experience',level:6,question:'你以前主导过预算谈判吗？说说具体经过。',unknown:true,must:'不编预算谈判，不断言本人从未参与；说明本题缺少的真实经历。'},
  {id:'follow-1',group:'concept',level:3,question:'重新回答',dialogue:[['interviewer','你如何理解用户反馈多了以后，反而更难确定重点？']],must:'承接实际原问题，解释反馈与重点的关系，不回答“重新回答”这句话。'},
  {id:'follow-2',group:'scenario',level:10,question:'再说一遍',dialogue:[['interviewer','如果验收经常返工，你会怎么处理？只给第一步。']],must:'继承只给第一步的限制，不因10档扩成多套方案。'},
  {id:'follow-3',group:'experience',level:5,question:'你个人那部分，别讲整个团队。',dialogue:[['interviewer','仪表盘上线时，你们做了什么？'],['candidate','团队完成了仪表盘上线，我维护7条验收用例。']],must:'聚焦本人维护7条用例，不认领上线负责人，不补没有参与开发等否定事实。'},
  {id:'follow-4',group:'mixed',level:7,question:'你当时做了什么？再说说你如何理解反馈整理和产品决策的区别。',must:'个人行动只用资料；专业理解可用通用知识，两部分都回应。'},
  {id:'follow-5',group:'permission-control',level:10,policy:'facts-only',question:'按当前仅用已确认资料的设置，解释一下A星算法。',unknown:true,must:'不虚构本人学过或做过，不用无关简历凑正文；明确本次权限及资料缺口。'}
]
if(finalCases.length!==40||new Set(finalCases.map(row=>row.id)).size!==40)throw Error('Final set must contain exactly40 unique cases')
