# SparkCue P0 Decision Log

## D-001｜保持应用身份和数据目录

- DECISION：继续使用 `com.interviewcopilot.mvp` 与 `%APPDATA%/interview-copilot-mvp`。
- WHY：保证 0.5.5 原地升级、资料与离线模型连续性。
- ALTERNATIVES：创建新 appId/userData；已拒绝，会让用户误以为数据丢失。
- TRADEOFF：历史命名继续存在于内部路径。
- PLAN REQUIREMENT：P1-002、DONE-005、DONE-013。

## D-002｜主进程拥有持久化和迁移权

- DECISION：Phase 1 的 Schema、迁移、队列、备份、恢复和删除统一在主进程 Repository 实现；Renderer 只发意图和展示结果。
- WHY：避免 Renderer、主进程和 JSON 形成多个 Source of Truth。
- ALTERNATIVES：继续由 Zustand 拼完整状态保存；已拒绝，无法可靠解决乱序和恢复。
- TRADEOFF：需要扩展 IPC，并迁移现有 `persist()` 调用。
- PLAN REQUIREMENT：P1-001～P1-021、G-012。

## D-003｜Interview Project 作为聚合根

- DECISION：卡片、矩阵、任务、练习、模拟和正式会话都通过 `projectId` 与固定资料快照关联。
- WHY：满足计划的业务容器要求，防止新增孤立数据表。
- ALTERNATIVES：继续直接挂在文档或会话上；已拒绝，无法隔离同资料的两个岗位项目。
- TRADEOFF：旧会话保留无项目状态，需要兼容迁移。
- PLAN REQUIREMENT：G-012、P2 全部。

## D-004｜模型输出永远是 Candidate

- DECISION：能力、JD 推断、覆盖评价和追问均先进入候选结构，经 Schema、引用和规则校验后才更新业务状态。
- WHY：模型不是业务规则引擎，不能决定来源真实性和完成状态。
- ALTERNATIVES：直接保存模型 JSON；已拒绝，存在虚构和状态污染风险。
- TRADEOFF：需要更多校验器和可恢复错误 UI。
- PLAN REQUIREMENT：G-002、G-003、G-008、P3、P4、P8。

## D-005｜能力卡片与原始文档分离但保持锚点

- DECISION：卡片存确认内容和不可变 `SourceAnchor`，不复制为第二份无来源简历事实。
- WHY：支持版本过期检测、原句跳转与用户修改历史。
- ALTERNATIVES：扩展当前 `ProfileFact` 文本数组；已拒绝，字段和状态不足。
- TRADEOFF：需要迁移/兼容现有用户画像展示。
- PLAN REQUIREMENT：G-013、P3 全部。

## D-006｜验收资料全部采用合成数据

- DECISION：固定简历、JD、项目和两场历史均为虚构资料并在文件内显式标注。
- WHY：自动化可提交、可重复且不泄露用户个人数据。
- ALTERNATIVES：使用用户真实简历；已拒绝。
- TRADEOFF：最终仍需真实提供商与音频链路验收，但业务规则可先稳定验证。
- PLAN REQUIREMENT：P0-004、P0-005、G-004。

## D-007｜阶段 Gate 顺序不可绕过

- DECISION：允许并行调查和测试，但只有当前阶段所有行 VERIFIED 且 Known Issues 为空才进入下一阶段。
- WHY：后续对象依赖 Phase 1 数据可靠性和 Phase 2 聚合根。
- ALTERNATIVES：先做页面再补数据层；已拒绝。
- TRADEOFF：早期可见功能推进较慢，但避免迁移返工和假完成。
- PLAN REQUIREMENT：阶段依赖顺序、DONE-001～DONE-014。

## D-008｜延续现有 SparkCue UI 设计语言

- DECISION：新增入口继续使用单一流体水墨背景、玻璃卡片、统一圆角/字号/动效和工作台内部滚动。
- WHY：用户明确要求所有后续阶段保持 UI 与交互统一。
- ALTERNATIVES：引入新组件库或独立白底页面；已拒绝。
- TRADEOFF：新页面需复用/抽取现有样式 token，不做快速孤立页面。
- PLAN REQUIREMENT：G-014、DONE-002、DONE-013。

## D-009｜外部凭据不阻塞独立工作

- DECISION：真实账号和商业签名只在对应 Gate 记录 BLOCKER；所有不依赖工作继续推进。
- WHY：计划明确要求遇到 Blocker 时继续其他工作。
- ALTERNATIVES：提前停工等待凭据；已拒绝。
- TRADEOFF：Phase 10 最终 COMPLETE 仍必须等待真实凭据和证书。
- PLAN REQUIREMENT：P10-026、DONE-007、DONE-014。

## D-010｜岗位能力由本地规则确定性裁决

- DECISION：JD 原文分层、八类通用框架、卡片关联、证据状态和缺失字段均由本地纯函数生成；模型未来只能提供候选自然语言，不得写入最终来源或状态。
- WHY：同一资料必须十次一致，并能在卡片拒绝、过期或资料版本变化时立即重算。
- ALTERNATIVES：让模型一次性输出匹配矩阵；已拒绝，结果不可重复且来源容易混淆。
- TRADEOFF：规则映射需要持续扩充语义标签，但行为稳定、可测试、可解释。
- PLAN REQUIREMENT：P4-001～P4-016、G-002、G-003。

## D-011｜准备任务必须以产物和来源闭环

- DECISION：自动任务只从允许的业务对象生成；同一缺口使用稳定去重键，复盘重复命中追加发生记录；完成动作必须提交可验证产物，并由本地状态机原子更新任务、能力卡片与岗位矩阵。
- WHY：避免“按钮点完即完成”、重复任务淹没有效缺口，以及模型文本直接改变事实状态。
- ALTERNATIVES：由模型输出自由任务列表或把每条候选事实拆成任务；已拒绝，前者不可控，后者在固定样例中产生 57 项噪声。
- TRADEOFF：本地规则需要显式维护各任务类型的完成条件，但示例项目收敛到 10 个未完成项且高重要度缺口仍 100% 覆盖。
- PLAN REQUIREMENT：P5-001～P5-018、G-002、G-003、G-008。

## D-012｜定向练习先固定计划再接受真实回答

- DECISION：每次定向练习先在本地生成不可变的 3/4/5 题结构化计划，逐题保留来源、单一主方向、最多一个辅助方向、关联卡片和评价维度；用户确认计划后，才接受真实麦克风转写或手动输入。
- WHY：避免练习过程临时漂移题数或来源，也防止演示文本被误记为用户真实回答。
- ALTERNATIVES：边回答边由模型自由出题，或允许演示 ASR 作为语音完成证据；已拒绝，前者不可复现，后者会制造虚假练习记录。
- TRADEOFF：开始前多一步计划确认，但取消、重启、再次练习和逐题复盘都可追溯，且不会污染正式面试记录。
- PLAN REQUIREMENT：P6-001～P6-016、G-002、G-003、G-012。

## D-013｜结构化模拟先由规则层锁定计划

- DECISION：模拟开始前由本地确定性规划器根据项目快照、岗位矩阵、能力卡片、历史薄弱项与用户设置生成完整计划；轮次、难度、时间、方向权重、评价维度、追问上限和开始阻断均由规则层裁决，用户确认后作为不可变运行输入保存。
- WHY：相同项目、设置和历史必须得到一致的覆盖目标与来源；模型只能在后续阶段自然改写问题和提供候选追问，不能决定时间预算、最终来源或追问次数。
- ALTERNATIVES：模拟进行中让模型自由决定下一题，或只保存一段 Prompt；已拒绝，前者不可复现且容易漏掉高重要方向，后者无法暂停恢复和逐题追溯。
- TRADEOFF：计划生成器需要维护明确的轮次比例、难度和时间规则，但开始前可完整预览，方向取消、来源、权重、预算和阻断原因都能被验证。
- PLAN REQUIREMENT：P7-001～P7-031、G-002、G-003、G-012、G-013。
