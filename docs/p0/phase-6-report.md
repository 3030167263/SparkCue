# SparkCue P0 Phase 6 验收报告

## 结论

### 2026-10-06 当前证据更新

同方向来源与历史选择已完成局部修复，源码和新展开版集中核心检查各一次通过，包含两次同方向定向作答、上一场薄弱项读取及同一对记录比较。证据`work/p0/final/core-candidate-source-6f7710a.json`、`core-candidate-win-unpacked-6f7710a.json`，采用Mock/虚拟时钟，不代替真实模型全新/升级31步。新便携候选已交付，源码载荷与EXE/哈希/报告一致性通过。下文“未打包”和失败数字属于历史记录，不能当作当前遗漏；完整Phase Gate仍不提前授予。本轮只同步证据，不重跑长时或全量测试。

2026-10-05重新审计：Phase 6 Gate 保持 `PARTIAL`。同方向历史与当前方向来源已修正；源码/展开版实际UI、真实DeepSeek点评/再次练习和68项相关规则通过。含本地OCR全量360项356通过4失败、无跳过，4失败均为Phase 9比较规则；完整53项Windows回归尚未执行，不因局部绿色授予整体通过。下列旧自动化记录仅是此前同方向场景证据。

## 缺口失败复现（2026-10-05）

`tests/practiceDirectionHistory.test.ts`通过现有真实计划、手动回答和完成规则构建合成测试记录，再调用现有计划生成器；没有写入用户数据或调用模型。扩充后12项中3通过、9失败，进程退出1，失败JSON为`work/p0/phase-10/practice-direction-history-before-fix.json`。具体复现：较新的不同方向记录覆盖本方向历史、未练习方向误带历史、旧记录后补点评修改时间错误排序、带首尾空白方向仍串场、异常planned记录中的残留复盘被当成练习历史；还复现没有真实回答的复盘、题目不属于原计划、复盘回答被改写及缺少endedAt的旧记录排序四个边界。项目隔离、关闭历史题、正常取消后保留已答部分三项通过。

这是规则层失败证据，不是桌面/真实模型验收；不使用`skip`或预期失败标记掩盖红灯。正在执行的展开版60分钟测试不受新单元测试文件影响，产品、模型与桌面脚本尚未修改。下一步先统一同项目同方向的历史选择函数，并按实际练习结束时间排序，界面摘要与计划必须共用同一选择结果；字段缺失不能伪造已完成记录。

## 修复边界与自查计划

- 历史选择限定同项目和去除首尾空白后的同主方向；不猜测不同方向名称互为同义词。
- 只读取已结束的completed/cancelled记录；取消后保留已答部分，但planned/running残留复盘不能成为历史依据。
- 每条历史薄弱维度必须关联原计划题目及非空真实回答，复盘实际回答必须与当时提交内容一致；异常数据不制造历史结论。
- 排序优先实际endedAt；旧记录缺少该字段时只能使用有效回答的completedAt，不能使用后来点评产生的updatedAt。
- 选中最新有效记录后，即使该次没有薄弱维度，也不能转而选择更早的薄弱记录，制造用户仍然未覆盖的假象。
- 计划生成和界面摘要共用选择器；切换方向后摘要、问题来源和当前计划必须一致。旧测试中仅手写completed状态/复盘、未提交真实回答的夹具需改用公共运行规则，不放宽选择器适配伪记录。
- 该修复不更改资料、模型、密钥、旧记录或存储Schema。完成后先跑规则/旧数据兼容，再做跨方向实际UI与真实模型专项；Gate不因单元绿色而提前恢复。

## 完成内容

### 2026-10-05 源码修正与专项复验（Windows整体Gate未完成）

- 新增统一`selectPreviousPractice()`：同项目同方向、已结束、有真实回答、题目与复盘原文一致；优先实际结束时间，旧记录仅回退到实际回答完成时间，不采用点评更新时间。
- 页面摘要与计划使用同一选择器，显示前次记录/原题ID与实际时间；最新有效记录已全部覆盖时，不重新引用更早的薄弱项。
- 点击“再次练习”沿用当前所选记录方向；切换自定义方向清除旧岗位能力选择，JD原句/证据缺口只匹配当前方向，不从全项目随意补一条。
- 题目来源补充2项失败用例，修前11项中9通过2失败，归档`work/p0/phase-10/practice-direction-sources-before-fix.json`；保留历史选择原始9项失败。
- 修后4个相关文件共33项通过，JSON为`work/p0/phase-10/practice-direction-history-after-fix.json`。原测试中无实际回答的手写完成记录改为公共回答/取消规则构建的真实记录，不放宽业务校验。
- 新增`--history-direction`桌面场景已在源码版正常退出0：A/B两个方向各3题实际手动回答、切回A后的摘要/计划来源一致、原记录不变、1366/1920无横向溢出与重启通过。证据`work/p0/phase-6/practice-history-direction-source.json`；使用合成资料，不代替真人语音验收。
- 截图自查发现历史来源浅底浅字、方向标签深底暗字及12px说明；新增计算样式检查实际失败并保留`practice-history-readability-before-fix.json`。修正使用既有浅色文字token/深玻璃文字，说明14px；复测通过且已查看1366截图。只按白/深色参考面检测回归，不宣称动态玻璃背景逐像素WCAG认证。圆角、玻璃、动画及控件顺序不变。
- 真实DeepSeek-v4-flash点评正常退出0，3题实际手动回答、1优点/3建议证据、任务未改、重启恢复及再次练习来源通过。原用户四文件SHA-256前后相同；证据`work/p0/phase-6/practice-deepseek-history-source.json`。该测试明确`asrAcceptance=false`，未使用物理麦克风。
- 自查新增4项坏数据测试全部先失败（22项中18通过4失败），保留`work/p0/phase-10/practice-history-invalid-data-before-fix.json`。现拒绝字符串录音标记、重复ID与坏行/维度，不修改原记录；相关8文件68项通过，`practice-history-dependency-regression.json`。新增测试的联合数组push类型错误已修正，之后TypeScript/生产构建通过。
- 源码及展开版完整Electron冒烟正常退出0；展开版历史/可读性、真实DeepSeek点评及再次练习、flush与超时核对通过。后两项为确定性语音夹具，不算真实ASR质量。新历史专项纳入Windows统一清单，现须53项（尚未整体执行，旧51项不覆盖新增入口）。发布保护58项受控检查通过，仅证明校验工具。
- 新展开版asar SHA-256 `89ABA2884C4740385650A977F59B91F7727326EB763AAD85DC9391F4925DCA01`；尚未制作便携EXE，旧便携包不含本次修正。原用户与现有CPU服务不变。最新默认全量360项354通过4失败2按OCR环境跳过；明确启用现有OCR后356通过4失败0跳过，两份原始JSON均保留，不能把4失败当通过。
- 新展开版既有CPU→真实DeepSeek自动语音链路退出0：稳定转写/当前问题一致、9阶段完整、提前检索、原目录哈希不变。合成PCM单次首字594ms为服务VAD估计，不表示物理真人质量或原始十次P95达标；证据`funasr-deepseek-pipeline-win-unpacked.json`。没有模型安装、替换或降质。
- 固定asar25EC9280…的一小时CPU→DeepSeek已于18:03:25正常结束：3,600,139ms、12轮、60次检查、零渲染错误及原目录未改。归档`work/p0/phase-10/funasr-deepseek-soak-before-practice-history-fix.json`；不是本次新构建验收，不改善十次首字P95 1.060秒的未达标结论。结束后才重新构建；状态Schema和用户资料/离线环境不变，无安装或下载。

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

- P6-016/P6-005：源码与展开版目标UI/真实模型、68项相关规则通过；完整53项Windows回归未执行，Phase 9仍4项比较失败，依赖Gate不提前恢复。

## 下一阶段

先修复并重新验收P6-016。Phase 7～9既有独立测试保留，但依赖Gate暂停，不以此前通过记录掩盖新增缺口。
