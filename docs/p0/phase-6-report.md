# SparkCue P0 Phase 6 验收报告

## 结论

2026-10-05重新审计：Phase 6 Gate 撤回为 `PARTIAL`，P6-016重新打开。`latestPreviousWeak()`仅按项目选取最新练习，没有限定当前主方向；不同方向交替练习时可能引用错误的历史薄弱项。下列自动化记录是此前同方向场景证据，不覆盖此边界；定向练习的其他已验证入口不受本次只读审计修改。

## 完成内容

- 新增 `PracticePlan`、`PracticeQuestion`、`PracticeSession`、`PracticeResponse`、`PracticeQuestionReview` 和五类题目来源。
- 题数只接受 3、4、5；回答长度支持简短提示、约 30 秒和约 60 秒。
- 先选择单一主方向，再确认系统推荐能力卡片；每题只有一个主方向、最多一个辅助方向。
- 题目可来自 JD 原句、能力卡片、证据缺口、上次薄弱维度和限定通用意图；所有来源均保留 ID 与说明。
- 题目计划必须先预览确认；正式回答只接受本次真实麦克风转写或非空手动输入，演示 ASR 不得伪造语音完成记录。
- 中途取消只保存已完成题和对应复盘，未回答题不生成结论。
- 完成后逐题保存实际回答、维度覆盖、改进项与准备任务；相同缺口复用任务并追加发生记录。
- 重启后保留练习记录；再次练习展示上次薄弱维度及来源。
- 主状态升级为 Schema V7，完整备份新增定向练习数量，0.5.5 旧数据原地迁移为空数组。

## 主要文件

- `src/shared/practice.ts`
- `src/shared/types.ts`
- `src/main/services/storage.ts`
- `src/renderer/src/components/DirectedPracticeView.tsx`
- `src/renderer/src/store/appStore.ts`
- `tests/practicePlan.test.ts`
- `tests/practiceSession.integration.test.ts`
- `scripts/e2e-p0-directed-practice.mjs`

## 自动化结果

- TypeScript：通过。
- Phase 6 单元/集成：10/10 通过。
- 全量 Vitest：46 个文件通过、1 个按环境跳过；218 项通过、2 项按环境跳过。
- 生产构建：通过。
- Phase 6 Electron E2E：通过。
- 完整 Electron 桌面冒烟：通过，覆盖运行中面试跨页恢复、60Hz 静谧流体和历史复盘回归。
- 视觉 Gate：1366×768 无根横向溢出；主卡片 20px、内层卡片 14px；深色卡片标题、正文和说明文字均有计算样式断言。

## 验收证据

- `work/p0/phase-6/directed-practice-plan-1366x768.png`
- `work/p0/phase-6/directed-practice-review-1366x768.png`

## Known Issues

- P6-016：历史薄弱项必须来自同项目、同主方向的前次真实练习；现有筛选缺少方向条件。需先补充失败用例，再修规则及真实UI复验，未完成前不恢复Gate。

## 下一阶段

先修复并重新验收P6-016。Phase 7～9既有独立测试保留，但依赖Gate暂停，不以此前通过记录掩盖新增缺口。
