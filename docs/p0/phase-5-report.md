# SparkCue P0 Phase 5 验收报告

## 结论

Phase 5 的 18 项需求已全部实现并通过验收，状态为 `VERIFIED`，Known Issues 为 0。准备任务已成为 Interview Project 内可追溯、可去重、必须留下完成产物的业务闭环。

## 已完成内容

- 主状态升级为 Schema V6，新增 `PreparationTask`、`PreparationTaskOrigin`、`PreparationTaskOccurrence` 与 `PreparationTaskArtifact`。
- 自动任务仅来自岗位证据缺口和能力卡片待确认/未知项；复盘任务工厂只接受模拟或正式复盘，用户任务明确标记为用户来源。
- 任务类型覆盖事实补全、回答准备、表达练习和环境检查；四类任务均由本地规则校验完成条件。
- 严格排序为高重要度缺口、高重要度待确认/弱依据、历史主维度缺口、中重要度缺口、用户任务和环境任务。
- 同一项目快照、能力和缺口使用稳定去重键；重复刷新、重启或同一复盘缺口再次出现都不会创建重复未完成任务。
- 复盘重复命中同一缺口时追加发生记录，保留来源会话、题目、原因和时间。
- 无完成产物不能完成任务；已完成任务不能绕过状态机回退，忽略任务可以显式恢复为待开始。
- 事实确认任务完成时，任务、能力卡片和岗位矩阵在一次状态更新中同步；“暂无信息”也必须保存核对说明。
- 用户任务必须填写原因和完成标准；回答准备必须绑定题目、能力依据和目标时长；表达练习必须有真实练习记录及逐题复盘；环境任务必须四项检查全部成功。
- 项目工作台提供任务生成、筛选、详情、来源、完成标准、发生记录、完成产物和用户新建入口，沿用 20px 主卡、14px 内卡、统一字体、间距和动效。
- 视觉自查后将逐事实任务收敛为每张卡片一个代表确认任务；固定样例未完成任务由 57 项降至 10 项，高重要度缺口仍保持 100% 覆盖。

## 主要文件

- `src/shared/preparationTasks.ts`
- `src/shared/types.ts`
- `src/renderer/src/components/PreparationTasksView.tsx`
- `src/renderer/src/store/appStore.ts`
- `tests/preparationTasks.test.ts`
- `scripts/e2e-p0-preparation-tasks.mjs`

## 验证结果

- TypeScript、生产构建与 `git diff --check`：通过。
- Phase 5 单元测试：9/9 通过。
- 全量 Vitest：45 个文件中 44 通过、1 个按环境跳过；208 项通过、2 项按环境跳过。
- Electron 专项：高重要度缺口 100% 生成、原因/来源/标准可见、事实同步、重复刷新、重启产物、20px/14px 圆角和 1366×768 布局全部通过。
- 数据可靠性、真实 0.5.5 升级、项目、能力卡片、岗位矩阵与完整桌面烟测全部通过。
- 完整桌面烟测同时验证 1366×768、1920×1080、窗口化、最大化与全屏既有 UI/交互未回归。

## 验收证据

- `work/p0/phase-5/preparation-tasks-1366x768.png`
- `work/p0/phase-5/preparation-artifact-restart-1366x768.png`
- Electron 专项输出中的 8 项业务路径。

## Known Issues

无。

## Next

Phase 6：定向练习。
