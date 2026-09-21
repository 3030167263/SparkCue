# SparkCue P0 Phase 7 验收报告

## 结论

Phase 7 的 31 项需求已全部实现并通过验收，状态为 `VERIFIED`，Known Issues 为 0。结构化模拟计划已成为 Interview Project 内独立、可预览、可确认、可恢复且来源完整的确定性业务对象；未确认设置不会进入后续运行。

## 完成内容

- 新增 `SimulationPlan`、`SimulationPlanSettings`、`PlannedSimulationQuestion`、方向权重、评价维度、时间预算、追问规则和逐题来源结构。
- 普通设置包含 HR、业务、专业、主管四类轮次，10/20/30/45/60 分钟与自定义时长，入门、标准、深入、压力四档难度，以及可多选考察方向。
- 高级设置包含缺口优先、简历风险题、历史薄弱题、压力追问、单题最长时间、表达评价和能力卡片一致性核对。
- 默认方向来自岗位能力矩阵，重要度来自 JD 来源层与岗位重要度，历史薄弱项来自真实定向练习复盘；用户可增加、取消和调整本场方向。
- 每题严格只有一个主方向、最多两个辅助方向、三至五个评价维度；方向权重只允许 100、60/40 或 50/25/25，总和严格为 100%。
- 专业维度只接受 JD 明确或职责推断来源；每题至少有一项可查看来源，保存原句、历史问题或用户自定义来源。
- 四档追问上限固定为 1/2/3/4；30 分钟入门计划覆盖更多主问题，深入计划为每题分配更多追问预算。
- 计划预览展示总时长、开场/收尾预留、主问题范围、预计追问、方向覆盖、JD/卡片/历史来源数量、逐题预算和开始阻断原因。
- 取消方向后不会出现在主方向或辅助方向；任何高重要方向未排题时禁止确认并说明具体原因。
- 确认动作等待本地原子写入成功；写入失败时回滚内存状态并显示可操作错误，不会假报“已保存”。
- 主状态升级为 Schema V8，备份清单包含模拟计划数量；旧 0.5.5 和 Phase 6 数据原地迁移为空数组。
- 新工作台沿用单一流体水墨背景、20px 主卡片、14px 内层卡片、可读文字、轻量动效和内部滚动；方向较多时横向浏览，不挤压问题卡片。

## 主要文件

- `src/shared/simulationPlanner.ts`
- `src/shared/types.ts`
- `src/main/services/storage.ts`
- `src/renderer/src/components/SimulationSetupView.tsx`
- `src/renderer/src/components/InterviewProjectsView.tsx`
- `src/renderer/src/store/appStore.ts`
- `tests/simulationPlanner.test.ts`
- `tests/simulationPlanner.integration.test.ts`
- `scripts/e2e-p0-simulation-plan.mjs`

## 自动化结果

- TypeScript：通过。
- Phase 7 单元/集成：20/20 通过。
- 全量 Vitest：48 个文件通过、1 个按环境跳过；238 项通过、2 项按环境跳过。
- 生产构建：通过。
- Phase 7 Electron E2E：通过，覆盖真实项目资料、能力卡片、岗位矩阵、30 分钟深入计划、方向取消、自定义方向、逐题来源、确认保存和重启恢复。
- 既有专项回归：数据可靠性、0.5.5 升级、项目、能力卡片、岗位矩阵、准备任务、定向练习全部通过。
- 完整 Electron 桌面冒烟：通过；异步 Prompt 草稿预览改为等待真实请求组装完成，不降低任何业务断言。
- 视觉 Gate：1366×768 和 1920×1080 无根横向溢出；主卡片 20px、内层卡片 14px；计划问题区保持至少 180px 可见高度并在工作台内部滚动。

## 验收证据

- `work/p0/phase-7/simulation-setup-1366x768.png`
- `work/p0/phase-7/simulation-preview-1366x768.png`
- `work/p0/phase-7/simulation-restored-1920x1080.png`

## Known Issues

无。

## 下一阶段

Phase 8：从已确认计划建立可序列化模拟状态机、真实回答记录、维度覆盖校验、确定性动态追问、时间重排与暂停恢复。
