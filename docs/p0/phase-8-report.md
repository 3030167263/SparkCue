# SparkCue P0 Phase 8 验收报告

## 结论

Phase 8 的 24 项需求已全部实现并通过验收，状态为 `VERIFIED`，Known Issues 为 0。结构化模拟已从静态计划升级为可暂停、可恢复、可追溯的运行状态机；模型只提供覆盖候选，本地规则负责事实校验、追问决策、时间边界与最终状态。

## 完成内容

- 新增 `SimulationSession` 聚合对象与 `PLANNED`、`READY`、`ASKING`、`ANSWERING`、`EVALUATING`、`FOLLOW_UP`、`NEXT_QUESTION`、`PAUSED`、`COMPLETED`、`CANCELLED` 状态；可恢复错误使用独立 `ERROR` 状态，不会伪造成完成。
- 每次回答保存真实转写、输入方式、时长、模型覆盖候选、本地校验结果、追问决定、新事实候选与状态迁移时间。
- 覆盖评价使用固定 Schema；标记“充分”的支撑原句必须能在本次用户转写中逐字定位，否则自动降级，不接受模型凭空引用。
- 动态追问只允许角色不清、行动抽象、结果缺失、决策缺失、卡片不一致，以及难度要求的反思、风险和反事实；一次只选择一个最高优先级原因。
- 四档实际追问上限固定为 1/2/3/4；维度已充分、达到上限、单题超时、总时长不足或用户跳过时由本地规则停止追问。
- 标准及以上难度始终包含角色、行动、结果核心维度；深入与压力档在三至五个维度上限内轮换决策、反思、风险、反事实、事实一致性和表达维度。
- 能力卡片只提供深挖方向与事实一致性依据，不把卡片中的标准答案泄露给候选人；回答中新事实只进入待确认队列，自动写入已确认卡片数量为 0。
- 运行页持续显示全场剩余时间、当前题用时、追问轮次和问题进度；总时长到达时不启动新题，但允许用户完成正在说的内容。
- 题目结束后按未覆盖方向与重要度重新安排剩余计划；被取消题目明确记录时间不足或低优先级原因，不标为完成。
- 支持暂停、继续、跳过、取消、失败重试和应用重启恢复；重启后保留已完成题目、当前题、剩余时间、回答与追问状态。
- 主进程重新读取已保存 Session 和最新回答，不信任 Renderer 提交的 Prompt 正文；真实提供商与 Mock 均返回结构化候选，失败不会静默回退或写入错误完成记录。
- 主状态升级为 Schema V9，备份清单加入模拟 Session 数量，项目聚合根保存模拟 Session 关联；正式面试历史与模拟记录保持隔离。
- 运行工作台沿用白紫流体水墨、20px 主卡片、14px 内层卡片、统一文字层级、轻量动效和内部滚动。

## 主要文件

- `src/shared/simulationRuntime.ts`
- `src/shared/simulationPlanner.ts`
- `src/shared/types.ts`
- `src/main/services/simulationEvaluation.ts`
- `src/main/services/storage.ts`
- `src/renderer/src/components/SimulationRunView.tsx`
- `src/renderer/src/components/SimulationSetupView.tsx`
- `src/renderer/src/store/appStore.ts`
- `tests/simulationStateMachine.test.ts`
- `tests/followUpRules.test.ts`
- `tests/simulationRuntime.integration.test.ts`
- `scripts/e2e-p0-simulation-runtime.mjs`

## 自动化结果

- TypeScript：通过。
- 全量 Vitest：51 个文件通过、1 个按环境跳过；246 项通过、2 项按环境跳过。
- 生产构建：通过；仅保留既有静态/动态导入构建提示，不影响运行。
- Phase 8 Electron E2E：通过，覆盖真实项目资料、确认计划、三类计时、暂停继续、唯一最高优先级追问、重启恢复、补足后停止追问、完成全场与持久化追踪。
- 数据完整性：模型候选、本地规则决定、待确认事实、项目关联与模拟/正式记录隔离均通过自动断言。
- 视觉 Gate：1366×768 与 1920×1080 无根页面横向溢出；主卡片 20px、内层卡片 14px；运行和完成态均在工作台内部滚动。

## 验收证据

- `work/p0/phase-8/runtime-asking-1366x768.png`
- `work/p0/phase-8/runtime-review-1920x1080.png`

## Known Issues

无。

## 下一阶段

Phase 9：基于真实 Simulation Session 生成逐题复盘、维度引用、卡片事实分组、准备任务闭环和两次真实练习比较。
