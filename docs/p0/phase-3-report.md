# SparkCue P0 Phase 3 验收报告

## 结论

Phase 3 的 26 项需求已全部实现并通过验收，状态为 `VERIFIED`，Known Issues 为 0。能力卡片已成为 Interview Project 内的个人证据层，并以可核验、可确认、可拒绝、可过期的事实结构参与实时回答。

## 已完成内容

- 主状态升级为 Schema V4，新增项目隔离的 `CapabilityCard`、`CapabilityFact` 与不可变 `SourceAnchor`。
- 本地规则先按资料区块提取角色、行动、结果、数字、工具、时间、团队和未知项。
- 可选云端提取每次只发送单个必要区块，固定 JSON 结构；非法响应修复重试一次，失败后保留本地候选并给出可恢复说明。
- 所有候选均执行原文、字段、数字和角色定位校验，无法定位的事实不会进入已确认事实。
- 用户可以修改后确认或拒绝卡片；原始文字与确认文字分别保存，拒绝结果在重启和重新扫描后不反弹。
- 文档新版本保留原句时迁移锚点；原句消失时将对应卡片标为“来源已过期”。
- 项目工作台提供状态、完整度、能力方向、来源数量、未知项和来源原句跳转。
- 正式实时回答只选择当前项目 2～4 张相关已确认/部分确认卡片；项目模式只额外检索必要 JD 片段，不重复发送整份简历。
- 每条答案保存所选能力卡片 ID，Prompt Trace 单独显示“本轮相关能力卡片”。

## 主要文件

- `src/shared/capabilityCards.ts`
- `src/main/services/capabilityExtraction.ts`
- `src/renderer/src/components/CapabilityCardsView.tsx`
- `src/shared/promptAssembler.ts`
- `src/renderer/src/components/LiveView.tsx`
- `tests/capabilityCards.test.ts`
- `tests/capabilityExtraction.test.ts`
- `scripts/e2e-p0-capability-cards.mjs`

## 验证结果

- TypeScript：通过。
- Phase 3 专项单元测试：7/7 通过。
- 全量 Vitest：43 个文件中 42 通过、1 个按环境跳过；193 项通过、2 项按环境跳过。
- 生产构建：通过。
- Electron 专项：固定资料区块、确认/拒绝、重启持久化、精确来源跳转和 Schema V4 全部通过。
- 数据可靠性、真实 0.5.5 升级、Phase 2 项目回归和完整桌面回归：全部通过。
- 视觉检查：来源原句在正确版本全文中高亮；能力工作台沿用水墨背景、20px 主卡、14px 内卡、统一字体与按钮动效。
- `git diff --check`：通过。

## 验收证据

- `work/p0/phase-3/capability-workbench-restart-1366x768.png`
- `work/p0/phase-3/source-anchor-1366x768.png`
- Electron 专项输出中的 6 项业务路径。

## Known Issues

无。
