import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const projectDir = path.resolve(import.meta.dirname, '..')
const outputDir = path.join(projectDir, 'docs', 'p0')

const phaseDefaults = {
  GLOBAL: {
    source: '推进计划 §一、§二',
    currentStatus: 'PARTIAL', baseline: 'PARTIAL',
    existing: '0.5.5 已具备本地资料、文档版本、会话快照、Prompt Trace、安全存储与流式取消的部分基础。',
    target: 'SourceRef、EvidenceStatus、VerifiedQuote、RuleDecision、LatencyTrace',
    implementation: 'src/shared/p0/*；src/main/services/*；src/renderer/src/components/*',
    ui: '面试准备、实时面试、历史复盘、设置',
    unit: 'tests/p0Sources.test.ts；tests/p0Rules.test.ts',
    integration: 'tests/p0Traceability.integration.test.ts',
    e2e: 'scripts/e2e-p0-full.mjs',
    real: '全新 userData 与 0.5.5 升级 userData 双路径',
    evidence: 'work/p0/final/traceability-audit.json'
  },
  P0: {
    source: '推进计划 §三', currentStatus: 'VERIFIED', baseline: 'EXISTING',
    existing: '本轮已建立匿名固定资料、需求追踪矩阵、架构/数据流基线、执行状态和 Phase 0 验收。',
    target: 'P0FixtureManifest、RequirementTraceRow',
    implementation: 'docs/p0；scripts/p0-requirements.mjs；scripts/validate-p0-baseline.mjs',
    ui: '不新增业务 UI；使用正式资料导入入口作为后续主路径起点',
    unit: 'tests/p0Baseline.test.ts', integration: 'npm run test:p0-baseline',
    e2e: 'scripts/e2e-p0-full.mjs（Phase 1 后逐步实现）',
    real: '固定合成简历、JD、项目资料和两场模拟历史',
    evidence: 'docs/p0/phase-0-report.md；work/p0/phase-0/'
  },
  P1: {
    source: '推进计划 §四', currentStatus: 'VERIFIED', baseline: 'RISK',
    existing: '已完成顶层 Schema V2、只迁移已知字段、串行写队列、唯一临时文件、滚动备份、损坏文件保护和可操作恢复界面。',
    target: 'PersistedState(schemaVersion=2)、StateMigrationResult、BackupManifest、DataRecoveryState',
    implementation: 'src/main/services/durableJsonStore.ts；src/main/services/storage.ts；src/main/services/dataManagement.ts；src/shared/dataBackup.ts；DataPrivacySettings.tsx',
    ui: '设置 → 数据与隐私', unit: 'tests/stateReliability.test.ts',
    integration: 'tests/dataManagement.integration.test.ts',
    e2e: 'scripts/e2e-data-reliability.mjs；scripts/e2e-upgrade-0.5.5.mjs', real: '真实本机 0.5.5 副本升级、损坏注入、100×10 连续写入、备份全生命周期',
    evidence: 'docs/p0/phase-1-report.md；work/p0/phase-1/'
  },
  P2: {
    source: '推进计划 §五', currentStatus: 'VERIFIED', baseline: 'PARTIAL',
    existing: '已建立 InterviewProject 聚合根、七步创建向导、固定资料快照、阻断状态、项目详情与正式会话关联。',
    target: 'InterviewProject、ProjectDocumentSnapshot、ProjectStatus',
    implementation: 'src/shared/interviewProjects.ts；src/shared/types.ts；src/main/services/storage.ts；src/renderer/src/components/InterviewProjectsView.tsx；src/renderer/src/store/appStore.ts',
    ui: '侧栏 → 面试准备 → 项目列表/项目详情/新建项目',
    unit: 'tests/interviewProjects.test.ts', integration: 'npm run test:e2e:projects',
    e2e: 'scripts/e2e-p0-projects.mjs', real: '固定资料创建两个相互隔离项目并从项目启动正式面试',
    evidence: 'docs/p0/phase-2-report.md；work/p0/phase-2/project-detail-1366x768.png'
  },
  P3: {
    source: '推进计划 §六', currentStatus: 'VERIFIED', baseline: 'PARTIAL',
    existing: '已建立项目级能力卡片、逐字段来源锚点、本地规则与可修复模型候选提取、用户确认/拒绝、文档版本联动和实时请求紧凑载荷。',
    target: 'CapabilityCard、CapabilityFact、SourceAnchor、CandidateFactExtraction',
    implementation: 'src/shared/capabilityCards.ts；src/main/services/capabilityExtraction.ts；CapabilityCardsView.tsx',
    ui: '面试项目 → 能力卡片', unit: 'tests/capabilityCards.test.ts；tests/capabilityExtraction.test.ts；tests/promptAssembler.test.ts',
    integration: 'npm run test:e2e:capabilities', e2e: 'scripts/e2e-p0-capability-cards.mjs',
    real: '固定合成资料提取、用户确认/修改/拒绝、文档升级过期核验和实时 Prompt Trace', evidence: 'docs/p0/phase-3-report.md；work/p0/phase-3/'
  },
  P4: {
    source: '推进计划 §七', currentStatus: 'VERIFIED', baseline: 'MISSING',
    existing: '已建立 JD 明确、职责推断和固定八类通用框架的确定性岗位矩阵；来源、卡片事实、缺口与证据状态均可追溯。',
    target: 'JobCapability、JobCapabilityLink、EvidenceStrength',
    implementation: 'src/shared/jobCapabilityMatrix.ts；JobCapabilityMatrixView.tsx',
    ui: '面试项目 → 岗位匹配', unit: 'tests/jobCapabilityMatrix.test.ts',
    integration: 'npm run test:e2e:job-matrix', e2e: 'scripts/e2e-p0-job-matrix.mjs',
    real: '固定 JD 重复分析 10 次、卡片拒绝/过期联动、来源与卡片桌面跳转', evidence: 'docs/p0/phase-4-report.md；work/p0/phase-4/'
  },
  P5: {
    source: '推进计划 §八', currentStatus: 'VERIFIED', baseline: 'MISSING',
    existing: '已建立项目级准备任务、确定性生成与排序、来源/发生记录、完成产物、本地状态机和卡片/矩阵同步闭环。',
    target: 'PreparationTask、TaskOrigin、TaskArtifact、TaskStatus',
    implementation: 'src/shared/preparationTasks.ts；PreparationTasksView.tsx',
    ui: '面试项目 → 准备任务', unit: 'tests/preparationTasks.test.ts',
    integration: 'npm run test:e2e:preparation-tasks', e2e: 'scripts/e2e-p0-preparation-tasks.mjs',
    real: '高优先级缺口生成、事实补全联动、重复刷新与重启', evidence: 'docs/p0/phase-5-report.md；work/p0/phase-5/'
  },
  P6: {
    source: '推进计划 §九', currentStatus: 'VERIFIED', baseline: 'MISSING',
    existing: '已建立项目级 3/4/5 题定向练习、结构化题目计划、卡片确认、真实语音/手动回答、逐题复盘、任务回流与再次练习。',
    target: 'PracticePlan、PracticeSession、PracticeQuestion、PracticeReview',
    implementation: 'src/shared/practice.ts；DirectedPracticeView.tsx',
    ui: '面试项目 → 定向练习', unit: 'tests/practicePlan.test.ts',
    integration: 'tests/practiceSession.integration.test.ts', e2e: 'scripts/e2e-p0-directed-practice.mjs',
    real: '3/4/5 题计划、真实输入约束、取消、复盘、任务回流、重启与再次练习', evidence: 'docs/p0/phase-6-report.md；work/p0/phase-6/'
  },
  P7: {
    source: '推进计划 §十', currentStatus: 'VERIFIED', baseline: 'MISSING',
    existing: '已建立项目级确定性结构化模拟计划、四类轮次、四档难度、时间预算、方向权重、逐题来源、开始阻断与确认持久化。',
    target: 'SimulationConfig、SimulationPlan、PlannedQuestion、TimeBudget、DirectionWeight',
    implementation: 'src/shared/simulationPlanner.ts；SimulationSetupView.tsx',
    ui: '面试项目 → 模拟面试设置/计划预览', unit: 'tests/simulationPlanner.test.ts',
    integration: 'tests/simulationPlanner.integration.test.ts', e2e: 'scripts/e2e-p0-simulation-plan.mjs',
    real: '固定项目四档难度、30 分钟入门/深入对比、方向取消、来源核验、桌面确认与重启恢复', evidence: 'docs/p0/phase-7-report.md；work/p0/phase-7/'
  },
  P8: {
    source: '推进计划 §十一', currentStatus: 'VERIFIED', baseline: 'PARTIAL',
    existing: '已建立可序列化模拟状态机、维度覆盖候选校验、原句定位、确定性单原因追问、时间重排、暂停恢复、待确认事实和完整运行追踪。',
    target: 'SimulationSession、SimulationState、CoverageEvaluation、FollowUpDecision',
    implementation: 'src/shared/simulationRuntime.ts；src/main/services/simulationEvaluation.ts；SimulationRunView.tsx',
    ui: '结构化模拟运行页', unit: 'tests/simulationStateMachine.test.ts；tests/followUpRules.test.ts',
    integration: 'tests/simulationRuntime.integration.test.ts', e2e: 'scripts/e2e-p0-simulation-runtime.mjs',
    real: '真实语音、多类追问、暂停/恢复、强退重启和时间重排', evidence: 'docs/p0/phase-8-report.md；work/p0/phase-8/'
  },
  P9: {
    source: '推进计划 §十二', currentStatus: 'VERIFIED', baseline: 'PARTIAL',
    existing: '已建立逐题可追溯复盘、原句证据、卡片事实分组、确定性任务回流和两次真实练习的事实比较。',
    target: 'QuestionReview、DimensionReview、PracticeComparison、TaskOccurrence',
    implementation: 'src/shared/simulationReview.ts；StructuredReviewView.tsx',
    ui: '面试项目 → 模拟复盘/再次练习比较', unit: 'tests/simulationReview.test.ts',
    integration: 'tests/reviewTaskLoop.integration.test.ts', e2e: 'scripts/e2e-p0-review-loop.mjs',
    real: '真实转写逐题复盘、任务去重回流和两次真实记录比较', evidence: 'docs/p0/phase-9-report.md；work/p0/phase-9/'
  },
  P10: {
    source: '推进计划 §十三', currentStatus: 'PARTIAL', baseline: 'PARTIAL',
    existing: 'DeepSeek 真流、能力卡片、模拟评估、正式回答、阶段 Trace 和未签名 Windows 测试构建有独立证据；2026-10-05用户取消本地ASR一秒硬门槛，云ASR/OpenAI/通义千问凭据测试暂缓，不再因这些凭据阻塞本轮。最新业务修正仍需完成，旧构建长时结果不冒充新构建通过。',
    target: 'RuntimeLatencyTrace、ReleaseManifest、PrivacyDisclosure、RealProviderEvidence',
    implementation: 'src/shared/runtimeTelemetry.ts；设置/数据与隐私；scripts/run-windows-acceptance.mjs；scripts/verify-windows-artifact.ps1',
    ui: '设置 → 数据与隐私/诊断；正式发布物', unit: 'tests/runtimeTelemetry.test.ts',
    integration: 'scripts/run-p0-real-evidence.mjs；scripts/e2e-60m-soak.mjs',
    e2e: 'scripts/run-windows-acceptance.mjs；scripts/e2e-p0-integrated-01-30.mjs（含 --upgrade）',
    real: 'FunASR、云 ASR、DeepSeek、OpenAI、通义千问和签名 Windows EXE', evidence: 'work/p0/phase-10/'
  },
  E2E: {
    source: '推进计划 §十四', currentStatus: 'PARTIAL', baseline: 'MISSING',
    existing: '当前win-unpacked真实DeepSeek/CPU FunASR全新和冻结旧版实际升级两条正常路径前30步通过；第31步商业签名受阻，晚到final专项另外复现重复保存，修正后仍需复验。',
    target: 'P0AcceptanceRun', implementation: 'scripts/e2e-p0-integrated-01-30.mjs；scripts/lib/legacy-055-profile.mjs',
    ui: '按 31 步逐一使用真实 UI', unit: 'tests/p0Baseline.test.ts',
    integration: 'scripts/validate-p0-baseline.mjs', e2e: 'scripts/e2e-p0-integrated-01-30.mjs --real（含 --upgrade）',
    real: '全新与升级 userData 各执行一遍；签名便携版重复核心路径', evidence: 'work/p0/final/integrated-real-01-30.json；work/p0/final/integrated-real-upgrade-01-30.json；docs/p0/phase-10-report.md'
  },
  DONE: {
    source: '推进计划 §十五', currentStatus: 'PARTIAL', baseline: 'MISSING',
    existing: '已建立14项收尾审计和最终证据校验器，54项受控检查通过；双路径正常前30步通过，晚到final故障边界失败，跨提供商、时延和签名仍未齐全，不能授予最终完成资格。', target: 'P0CompletionAudit',
    implementation: 'docs/p0/final-completion-audit.md；scripts/verify-p0-release.mjs',
    ui: '所有正式入口与发布物', unit: 'scripts/test-p0-release-gate.mjs；tests/p0Baseline.test.ts',
    integration: 'scripts/verify-p0-release.mjs', e2e: 'scripts/e2e-p0-integrated-01-30.mjs --real（含 --upgrade）',
    real: 'Whole-System Audit 与最终签名 Windows 交付', evidence: 'docs/p0/final-completion-audit.md；work/p0/final/release-gate-audit.json'
  }
}

const requirements = {
  GLOBAL: [
    '所有能力、问题、追问、匹配结果和准备任务必须记录允许的来源类型且无来源内容不得进入正式业务对象。',
    'LLM 仅负责结构化候选提取、自然表达、候选追问、覆盖建议、过渡语和文字说明。',
    '规则层确定考察方向、评价维度、时间预算、追问限制、完成状态、来源真实性和版本关系。',
    '原始资料、卡片、矩阵、任务、计划、转写和复盘默认保存在现有本地 userData。',
    '云端请求只发送当前步骤所需的最小资料片段、能力卡片、JD 片段和问题上下文。',
    'API Key 不进入备份、Prompt 版本、Trace、能力卡片或模拟记录。',
    '不得加入 P0-3 事实硬阻断、屏幕共享隐藏、自动发言、自动发送及其他明确排除功能。',
    '任何 AI 事实结论必须经过结构校验、原文定位、字段验证、规则校验和必要的用户确认。',
    '用户确认内容不得被后续模型运行静默覆盖，来源变化必须保留历史并显示过期状态。',
    '所有失败必须在 UI 说明发生事项、未完成事项、数据损失状态和可操作下一步。',
    '实时链路必须分阶段记录 Audio Start、ASR Partial/Stable、Question Finalized、Context Ready、LLM Request、First Token 和 Full Response。',
    'Interview Project 是资料、卡片、矩阵、任务、练习、模拟、正式会话和复盘的共同聚合根。',
    '能力卡片是 Personal Evidence Layer，必须参与匹配、任务、练习、模拟、追问、复盘和再次练习。',
    '增量演进并保护现有实时面试、资料库、Prompt 版本、ASR、LLM、历史记录、复盘和设置。'
  ],
  P0: [
    '固定 0.5.5 源码、版本与交付物作为升级前基线。',
    '为计划所有功能细节分配唯一需求编号并持续维护追踪矩阵。',
    '追踪矩阵包含阶段、需求、来源、状态、现有实现、目标结构、实现位置、UI、测试、真实验证和证据。',
    '建立不含真实个人数据的一份简历、一份 JD、一份项目资料和两场模拟历史。',
    '固定资料覆盖明确角色、模糊角色、量化结果、缺失结果、JD 明确要求和 JD 推断要求。',
    '固定完整业务主路径并写入正式验收脚本或说明。',
    '建立现有架构图、数据流图、AI 请求链路图和 Source of Truth 表。',
    '建立执行状态、风险清单和 Decision Log。',
    'Phase 0 的脚本、类型检查、单元测试、构建与现有 E2E 基线均通过。'
  ],
  P1: [
    'PersistedState 增加明确顶层 schemaVersion。',
    '建立从 0.5.5 到新结构的逐版本、只转换已知字段的迁移链。',
    '启动时先读取、结构校验和迁移，成功后才保存新版本。',
    '迁移失败停止写入、保留原文件、显示可恢复错误，并允许导出损坏文件和恢复备份。',
    '所有状态保存进入同一串行队列，后发状态不得被先完成的旧请求覆盖。',
    '每次保存使用唯一临时文件并安全替换目标文件。',
    '每次成功保存保留滚动备份且至少可恢复最近三次完整状态。',
    '主状态解析失败时保留损坏文件且不得返回空状态后覆盖原数据。',
    '设置页提供导出完整本地备份入口。',
    '设置页提供导入备份并在替换前完成结构校验。',
    '设置页提供恢复最近一次可用备份入口。',
    '设置页提供删除全部本地业务数据入口并明确列出删除范围。',
    '备份包含资料文本与版本、项目、卡片、矩阵、任务、模拟、正式会话和用户画像。',
    '备份不得包含 API Key 明文或密文。',
    '真实 0.5.5 升级后资料、会话、设置、画像和 Prompt 当前版本保留率 100%。',
    '连续 100 次更新重复 10 轮后磁盘状态始终等于最后一次内存状态。',
    '在临时写入、重命名和完成写入节点异常时重启均恢复最近完整状态。',
    '损坏 JSON 场景同时保留损坏文件和最近备份。',
    '导出、清空、导入后所有业务对象和版本 100% 恢复。',
    '删除全部数据不删除应用程序、离线引擎或用户未确认的范围。',
    '所有数据管理失败路径提供可操作 UI 而非仅控制台错误。'
  ],
  P2: [
    '新增 Interview Project 并保存项目名称、公司、岗位、轮次和可空面试日期。',
    '项目固定绑定主简历版本、可空补充简历版本和 JD 版本。',
    '项目可固定绑定多份项目资料和作品资料版本。',
    '项目关联岗位矩阵、准备任务、定向练习、结构化模拟和正式面试记录。',
    '公司、岗位和轮次只来自用户输入或 JD 元数据，不联网补充公司信息或面试风格。',
    '新增面试准备入口和项目列表。',
    '新建项目按公司岗位、轮次、主简历、JD、补充资料、可读状态、确认的固定顺序完成。',
    '项目详情显示绑定版本、卡片完成度、岗位匹配、未完成任务和最近练习/模拟。',
    '项目详情提供开始定向练习和开始模拟面试入口。',
    '更换简历或 JD 创建新项目资料快照并提示重新分析，不静默覆盖。',
    '缺少主简历、JD 或公司名称时项目不得进入准备完成并精确指出缺失项。',
    '应用重启后项目所有绑定版本保持一致。',
    '删除当前绑定资料后项目显示阻断且历史快照仍可查看。',
    '同一资料创建两个项目时矩阵、任务和模拟记录相互隔离。',
    '从项目启动正式面试时会话保存项目 ID 和本场资料快照。',
    '项目详情所有统计数字均可点击到对应对象。',
    '旧会话和旧资料在迁移后保持可读且不被强制归入错误项目。'
  ],
  P3: [
    '能力卡片保存经历或项目名称及状态。',
    '能力卡片分别保存已确认角色和待确认角色。',
    '能力卡片保存已确认行动、结果、数据及单位、工具或方法。',
    '能力卡片保存可空时间、可空团队信息和显式未知项。',
    '能力卡片保存可支持能力方向和可回答题目类型。',
    '每个事实保存文档 ID、版本、页码或区间、来源原句。',
    '卡片状态支持待确认、已确认、部分确认、已拒绝和来源已过期。',
    '提取读取项目绑定的主/补充简历、项目与作品资料的结构化区块。',
    '本地规则先识别标题、经历段落、行动词、数字和结果表达。',
    '云端模型每次只接收单个必要资料区块并返回固定 JSON 与原文引用。',
    '模型输出经过 schema 校验且非法格式进入重试、修复或可恢复错误。',
    '来源原句、数字、角色、行动和结果逐字段进行本地定位验证。',
    '无法定位角色进入待确认，无法定位其他事实不得保存为已确认。',
    '按项目、来源区间和事实内容确定性去重。',
    '用户可确认、修改后确认、保持待确认或拒绝候选卡片。',
    '用户修改后同时保留原文内容和用户确认内容。',
    '文档升级后原文仍存在则迁移来源版本，原文变化则标记过期。',
    '卡片生成紧凑载荷，仅含名称、角色、行动、结果、数据、未知项和来源标识。',
    '实时回答和模拟只选择 2～4 张相关卡片且待确认字段明确标记。',
    '本地用户画像升级为按经历/项目展示的能力卡片入口。',
    '卡片显示确认状态、事实完整度、可支持能力和来源数量。',
    '点击任一事实打开正确文档版本并定位来源原句。',
    '未知项单独展示并支持按能力方向筛选。',
    '固定资料标注的角色、行动、结果和数据候选提取覆盖率 100%。',
    '资料外虚构已确认字段数量为 0，拒绝项重启后状态不反弹。',
    '能力卡片请求比整份资料更短且保留本题所有选中事实。'
  ],
  P4: [
    '岗位能力来源严格分为 JD 明确、JD 职责推断和内置通用框架。',
    'JD 明确能力保存并显示对应 JD 原句。',
    'JD 推断能力显示“根据职责推断”及对应职责原句。',
    '通用能力只使用计划限定的八个方向并明确标记通用来源。',
    '岗位能力保存名称、来源层级、来源原句和高/中/低重要程度。',
    '岗位能力保存关联卡片、证据状态、缺失字段和可考察题目方向。',
    '证据状态只使用强证据、中等证据、弱证据、缺口和待确认。',
    '强证据必须同时具有场景、本人行动和可确认结果。',
    '能力与卡片支持多对多关系且每条关联显示理由和事实。',
    '项目详情提供可追溯岗位匹配矩阵和生成任务入口。',
    '固定 JD 所有标注明确要求进入矩阵且推断/通用项不混淆来源。',
    '卡片删除或过期后关联证据状态立即重新计算。',
    '矩阵中的来源、卡片和缺失字段均可进入对应详情。',
    '相同输入重复分析 10 次的来源层级、关联和证据状态一致。',
    '不得生成不透明的岗位匹配百分比。',
    '矩阵规则由本地确定性逻辑裁决，模型仅提供候选结构化能力。'
  ],
  P5: [
    '任务只能来自岗位证据缺口、卡片未知/待确认、复盘缺口或用户主动创建。',
    '事实补全任务以字段确认或用户明确没有信息作为完成条件。',
    '回答准备任务产物绑定题目、卡片和目标长度。',
    '表达练习任务必须完成真实语音练习并生成逐题复盘。',
    '面试环境任务以系统音频、麦克风、ASR 和模型检查成功作为完成条件。',
    '任务保存标题、类型、生成原因、岗位能力、卡片/未知项、可空历史问题。',
    '任务保存完成条件、状态、完成产物、创建来源和时间。',
    '任务排序依次为高重要缺口、高重要待确认/弱证据、历史主维度缺口、中重要缺口、用户任务、环境任务。',
    '同一能力和缺口不得存在多个未完成重复任务。',
    '每个高优先级缺口的任务生成覆盖率为 100%。',
    '没有来源的任务数量为 0。',
    '任务 UI 始终显示生成原因、来源和完成条件。',
    '完成事实补全任务同步更新卡片和矩阵。',
    '重复刷新或重启不生成重复任务。',
    '没有可打开完成产物的任务不得标记完成。',
    '复盘回流到既有任务时追加发生记录而非重复创建。',
    '用户主动任务也必须保存明确来源和完成条件。',
    '任务状态转换由本地规则控制而非模型自由文本。'
  ],
  P6: [
    '定向练习绑定一个面试项目和一个主练习方向。',
    '系统推荐关联能力卡片并允许用户确认。',
    '题目数量仅允许 3、4 或 5，回答长度支持简短、30 秒、60 秒。',
    '配置可选择是否使用上次薄弱问题。',
    '题目来源包含 JD 原句、卡片、证据缺口、历史未覆盖维度和限定通用意图。',
    '每题开始前生成结构化题目计划。',
    '每题只有一个主方向且最多一个辅助方向。',
    '用户必须通过真实语音或手动输入完成回答。',
    '记录问题、实际回答、卡片、评价维度和追问。',
    '练习结束生成逐题复盘和准备任务。',
    '选择 3、4、5 题时主问题数量准确且不多不少。',
    '每道题展示来源、方向、辅助方向和关联卡片。',
    '练习记录只进入项目练习记录而不写入正式面试记录。',
    '中途取消只保留已完成题目且不伪造未完成复盘。',
    '每个未覆盖维度生成或关联准备任务。',
    '再次练习读取并显示上一次薄弱维度及来源。'
  ],
  P7: [
    '模拟普通设置包含项目、HR/业务/专业/主管轮次。',
    '模拟时长支持 10/20/30/45/60 分钟和自定义。',
    '难度支持入门、标准、深入和压力。',
    '考察方向支持多选且默认来自岗位矩阵。',
    '高级设置支持方向重要程度、优先缺口、简历风险题、重复薄弱题和压力追问。',
    '高级设置支持单题最长时间、表达评价和卡片一致性核对。',
    '默认重要程度来自 JD 明确程度与岗位能力重要程度。',
    '默认薄弱方向来自历史逐题复盘。',
    '用户可增加、移除和调整本场方向。',
    '轮次只决定题型比例且不生成无来源公司风格。',
    '难度明确是 SparkCue 控制参数而非公司事实。',
    '每题严格一个主方向、最多两个辅助方向和三至五个评价维度。',
    '方向权重严格合计 100%，默认 50/25/25 或 60/40。',
    '普通模式不直接暴露权重百分比编辑。',
    '通用评价维度仅使用计划限定的九项。',
    '专业维度仅来自 JD 明确或标记为 JD 推断的能力。',
    '入门/标准/深入/压力追问上限分别为 1/2/3/4。',
    '难度决定深度和上限但维度充分或时间不足时提前停止。',
    '总时长预留开场收尾并为主问、回答和追问分配预算。',
    '入门广度优先，压力深度优先。',
    '每题保存主问时间、回答预算、追问预算和总上限。',
    '题目超时后保留未覆盖高重要方向并取消未开始低重要题。',
    '不得截断用户正在回答的内容。',
    '模拟结束条件由用户结束、总时长或高重要方向完成且无法开始新题决定。',
    '题目计划保存问题、方向、维度权重、来源、卡片、难度、时间和追问规则。',
    '计划保存已覆盖与未覆盖维度。',
    '开始前预览时长、难度、轮次、方向、主问题范围、追问范围和三类来源数量。',
    '用户确认计划后才开始模拟。',
    '相同输入重复计划时考察目标与来源一致，允许自然措辞变化。',
    '30 分钟入门比深入覆盖更多主问题，深入每题追问预算更高。',
    '取消方向后计划中该方向为 0；高重要方向未安排时阻止开始并解释原因。'
  ],
  P8: [
    '模拟运行使用可序列化的 PLANNED、READY、ASKING、ANSWERING、EVALUATING、FOLLOW_UP、NEXT_QUESTION、PAUSED、COMPLETED、CANCELLED 状态。',
    '每次回答后模型返回维度 ID、充分/部分/未覆盖、引用原句、缺失内容、追问建议和意图。',
    '本地 schema 验证所有模型覆盖评价。',
    '支撑原句必须存在于用户转写，否则不得标记充分。',
    '追问触发仅限角色不清、行动抽象、结果缺失、决策缺失、卡片不一致、难度要求的反思/风险/反事实。',
    '每次追问只选择一个最高优先级原因。',
    '维度充分、达到轮次、达到单题时间、总时间不足或用户跳过时停止追问。',
    '模拟提问可用卡片决定深挖方向但不得提前泄露卡片答案。',
    '复盘显示可用但用户未提到的卡片事实。',
    '练习中新事实只成为待确认信息且自动写入已确认卡片数量为 0。',
    '运行界面显示剩余总时间、当前题用时和追问轮次。',
    '题目超时后在题末重新安排剩余问题。',
    '被取消问题记录时间不足或低优先级原因且不标记完成。',
    '总时长到达后不开始新题但允许完成当前句子并收尾。',
    '每次追问保存触发原因、目标维度和依据原句，完整率 100%。',
    '全部必考维度充分时不得继续机械追问。',
    '四档实际追问次数不得超过 1/2/3/4。',
    '标准以上在角色、行动或结果缺失时选择对应缺失项追问。',
    '回答已覆盖全部维度时提前停止追问。',
    '时间重排后高重要未覆盖方向优先于低重要方向。',
    '模拟支持暂停、恢复和用户取消。',
    '应用重启恢复已完成问题、当前问题、剩余时间和追问状态。',
    '流式中断和模型失败进入可恢复错误状态且不产生错误完成记录。',
    '模拟 Session、规则决定和模型候选均持久化并可追溯。'
  ],
  P9: [
    '每题复盘显示主问题、全部追问、主/辅助方向和来源。',
    '每题复盘显示用户实际回答转写。',
    '每个评价维度使用充分、部分、未覆盖并引用用户原句。',
    '复盘显示已使用、可用未表达和需澄清的卡片事实。',
    '每题显示产生或关联的准备任务。',
    '不生成无法解释的综合面试表现分数。',
    '资料与记录完整度必须声明不代表真实面试表现。',
    '没有候选人转写不得评价表达质量或实际作答。',
    '角色不清回流事实补全任务。',
    '行动不具体回流回答准备或表达练习任务。',
    '结果缺失回流事实补全任务，决策缺失回流回答准备任务。',
    '表达过长或语气词过多回流表达练习任务。',
    '新事实待确认回流对应卡片确认任务。',
    '同题同维度已有未完成任务时追加记录且不重复创建。',
    '再次练习比较上次/本次覆盖、时长、追问数、卡片字段和未完成任务。',
    '比较只使用两次真实记录而不生成凭空进步结论。',
    '模拟问题与逐题复盘数量一致率 100%，未覆盖必考维度任务覆盖率 100%。',
    '复盘新事实不得自动变为已确认能力卡片事实。'
  ],
  P10: [
    '完成本地 FunASR 真实音频转写验收。',
    '云端ASR真实音频验收暂缓：2026-10-05用户明确本轮暂不测试云端密钥，不计为通过。',
    '完成 DeepSeek 真实流式回答验收。',
    'OpenAI真实流式回答验收暂缓：2026-10-05用户明确本轮暂不测试云端密钥，不计为通过。',
    '通义千问真实流式回答验收暂缓：2026-10-05用户明确本轮暂不测试云端密钥，不计为通过。',
    '完成能力卡片提取真实模型调用验收。',
    '完成定向练习真实模型调用验收。',
    '完成模拟主问和动态追问真实模型调用验收。',
    '完成正式实时面试原有回答链路真实调用验收。',
    '每条真实链路保存音频开始到完整回答的全部阶段时间。',
    '本地ASR尽可能缩短首字识别时间并记录真实分段延迟、保持识别质量；按2026-10-05用户决定不强制小于一秒，云端性能验收暂缓。',
    'Prompt 上下文在问题确认前完成预选或记录明确未完成原因。',
    '覆盖 API Key 缺失和失效失败场景。',
    '覆盖 ASR 中途断线恢复和 LLM 请求失败。',
    '生成中继续说话时取消旧生成或更新且不保存旧答案为最终答案。',
    '覆盖用户取消、模拟暂停恢复、应用重启恢复。',
    '连续运行 60 分钟模拟或正式面试不崩溃、不丢记录、不重复生成、无保存错误。',
    '最终 EXE 使用商业代码签名证书并通过 Windows 签名校验。',
    '设置页统一说明本地数据、第三方发送范围、当前服务、导出和删除。',
    'Windows 自动化覆盖类型、单元、OCR、源码 E2E、win-unpacked E2E、便携启动、签名、图标版本和哈希。',
    '发布清单包含 EXE、哈希、签名、验收报告、版本、迁移和隐私说明。',
    '所有失败在界面给出明确状态且不产生错误完成记录。',
    '源码、win-unpacked 和最终签名便携版通过同一核心业务路径。',
    '发布 SHA-256 与报告和清单完全一致。',
    '真实链路不得以 Mock 结果代替。',
    '商业签名证书或真实账号缺失时记录 BLOCKER 但继续所有不依赖工作。'
  ],
  E2E: [
    '启动 SparkCue。', '导入简历、JD 和项目资料。', '创建项目并绑定固定资料版本。', '生成能力卡片候选项。',
    '确认完整卡片、保留待确认项、拒绝错误候选项。', '生成岗位能力矩阵。', '验证明确、推断和通用来源标签。',
    '验证强、中、弱、缺口、待确认五种状态。', '自动生成准备任务。', '完成事实补全任务并验证卡片与矩阵同步。',
    '运行 3 题定向练习。', '验证每题来源、方向、维度、回答和复盘。', '创建 30 分钟深入模拟。',
    '多选考察方向并查看计划预览。', '验证每题一个主方向且最多两个辅助方向。', '完成一道多维度主问题。',
    '分别触发角色、行动、结果和决策四类追问。', '验证深入追问轮次不超过 3。', '验证回答充分时提前停止追问。',
    '验证超时后取消低优先题并保留高优先方向。', '完成模拟并查看逐题复盘。', '验证每个维度结论都有回答原句。',
    '验证未覆盖必考维度生成或关联任务。', '完成任务并再次练习同一方向。', '查看两次练习真实数据比较。',
    '从同一项目启动现有实时面试。', '验证转写、回答、Trace、引用、暂停恢复和历史复盘无回归。',
    '导出完整本地备份。', '删除全部业务数据。', '导入备份并验证所有对象恢复。', '在最终签名便携版重复核心路径。'
  ],
  DONE: [
    '需求追踪表完成率 100%。', '所有功能有真实 UI 入口且呈现率 100%。', '来源、关联、状态和回流可追溯率 100%。',
    '自动化测试通过率 100% 且无计划相关跳过项。', '全新安装和 0.5.5 升级两条路径通过率 100%。',
    '最终 31 步 E2E 通过率 100%。', 'FunASR及已有DeepSeek链路保留真实验收；云ASR/OpenAI/通义千问按2026-10-05用户指令暂缓，不把暂缓当作已通过。',
    '能力卡片已确认字段来源定位成功率 100%。', '模拟题目和追问来源、维度、原因记录完整率 100%。',
    '未覆盖必考维度到准备任务回流覆盖率 100%。', '迁移、备份、恢复和删除通过率 100%。',
    '源码、win-unpacked、签名便携版核心功能一致率 100%。', '现有实时面试、资料库、Prompt、设置、ASR 和复盘回归通过率 100%。',
    'EXE、签名、版本、哈希、报告和迁移说明齐备率 100%。'
  ]
}

// Phase 10 单项以独立真实证据为准；组合门槛仍由 §十五控制。
const phase10Progress = {
  'P10-002': { status: 'PARTIAL', evidence: 'docs/p0/execution-status.md；docs/p0/decision-log.md D-034', details: { real_world_validation: '用户明确本轮暂不测试云端密钥；未验证，不追问凭据，不作为本轮交付阻塞。' } },
  'P10-003': { status: 'VERIFIED', evidence: 'work/p0/phase-10/real-provider-evidence.json' },
  'P10-004': { status: 'PARTIAL', evidence: 'docs/p0/execution-status.md；docs/p0/decision-log.md D-034', details: { real_world_validation: '用户明确本轮暂不测试云端密钥；未验证，不追问凭据，不作为本轮交付阻塞。' } },
  'P10-005': { status: 'PARTIAL', evidence: 'docs/p0/execution-status.md；docs/p0/decision-log.md D-034', details: { real_world_validation: '用户明确本轮暂不测试云端密钥；未验证，不追问凭据，不作为本轮交付阻塞。' } },
  'P10-006': { status: 'VERIFIED', evidence: 'work/p0/phase-10/real-provider-evidence.json' },
  'P10-007': {
    status: 'VERIFIED',
    evidence: 'docs/p0/phase-10-report.md；scripts/e2e-deepseek-practice-real.mjs',
    details: {
      existing_implementation: '定向练习保留规则决定的题数、来源、维度及任务；用户明确触发后真实 DeepSeek 仅对已保存回答生成有原话依据的补充建议。源码与 Windows 展开版完成 3 题练习、真实调用及重启恢复，便携版窗口启动通过。',
      target_data_structure: 'PracticeAiCoachResult、PracticeQuestionReview.aiCoach、PracticeSession',
      implementation_location: 'src/main/services/practiceCoach.ts；src/renderer/src/components/DirectedPracticeView.tsx；src/renderer/src/store/appStore.ts',
      UI_entry: '面试准备 → 定向练习 → 逐题复盘 → 生成建议',
      unit_test: 'tests/practiceCoach.test.ts；tests/practice.test.ts',
      integration_test: '真实 DeepSeek 练习点评；存储和重启恢复',
      E2E_test: 'scripts/e2e-deepseek-practice-real.mjs；scripts/e2e-p0-directed-practice.mjs',
      real_world_validation: '源码和 Windows 展开版以隔离合成资料调用真实 DeepSeek；原用户资料与密钥文件未修改'
    }
  },
  'P10-008': {
    status: 'VERIFIED',
    evidence: 'docs/p0/phase-10-report.md；work/p0/phase-10/real-four-followups-source.json；work/p0/phase-10/real-four-followups-win-unpacked.json',
    details: {
      existing_implementation: '真实 DeepSeek 在源码和 Windows 展开版均完成主问与追问回答评估、角色缺口后的补充回答、重启恢复和逐题复盘；四类追问逐一通过 UI 验证，模型只提供候选维度和建议，本地规则选择最高优先级原因及安全的追问模板。',
      implementation_location: 'src/main/services/simulationEvaluation.ts；src/shared/simulationRuntime.ts；src/renderer/src/components/SimulationRunView.tsx',
      UI_entry: '面试准备 → 模拟面试 → 运行与逐题复盘',
      E2E_test: 'scripts/e2e-p0-simulation-runtime.mjs --real-deepseek；scripts/e2e-p0-real-followup-cases.mjs（源码及 win-unpacked）；Mock 回归',
      real_world_validation: '隔离合成资料真实 DeepSeek 完成角色、行动、结果、决策四种缺口逐题 UI 路径；每次保存来源、目标维度、原因、可定位原句与界面追问'
    }
  },
  'P10-009': { status: 'VERIFIED', evidence: 'work/p0/phase-10/real-provider-evidence.json' },
  'P10-013': { status: 'VERIFIED', evidence: 'work/p0/phase-10/real-provider-evidence.json' },
  'P10-014': {
    status: 'VERIFIED',
    evidence: 'work/p0/phase-10/asr-recovery-real-source.json；work/p0/phase-10/asr-recovery-real-win-unpacked.json；work/p0/phase-10/real-provider-evidence.json',
    details: {
      existing_implementation: '本地 FunASR 断线后有限重连，保留暂停状态、既有最终文字和采集流，恢复后识别新声音，结束后不再重试；模型缺失配置与真实401失败保留可操作错误。',
      implementation_location: 'src/renderer/src/services/localAsrSocket.ts；src/renderer/src/services/audio.ts；src/renderer/src/components/LiveView.tsx',
      unit_test: 'tests/localAsrRecovery.test.ts',
      E2E_test: 'scripts/e2e-funasr-recovery-real.mjs（源码及 win-unpacked）',
      real_world_validation: '通过代理中断真实本地 FunASR 连接，以合成WAV经过实际Web Audio/PCM验证恢复；未伪造ASR回复。物理麦克风、多真人质量及1秒时延另由P10-001/P10-011验收。'
    }
  },
  'P10-015': {
    status: 'PARTIAL',
    evidence: 'work/p0/phase-10/generation-interruption-source.json；work/p0/phase-10/generation-interruption-win-unpacked.json；work/p0/phase-10/generation-interruption-deepseek-source.json；work/p0/phase-10/generation-interruption-deepseek-win-unpacked.json',
    details: {
      existing_implementation: '生成期间收到新面试官话语时取消旧请求并清除旧流式内容；重复 ASR 结果不误打断；暂停生成仍保留已显示的回答。',
      implementation_location: 'src/renderer/src/services/questionMachine.ts；src/renderer/src/components/LiveView.tsx',
      unit_test: 'tests/questionMachine.test.ts',
      E2E_test: 'scripts/e2e-p0-generation-interruption.mjs（Mock 与真实 DeepSeek，源码及 win-unpacked）',
      real_world_validation: '真实 DeepSeek 的两次手动面试官话语在流式生成中切换后，旧答案未保存、新答案恰好保存一次；真实语音 ASR 到打断的链路尚未验证，因此保持 PARTIAL'
    }
  },
  'P10-016': {
    status: 'VERIFIED',
    evidence: 'work/p0/phase-10/generation-user-cancel-deepseek-source.json；work/p0/phase-10/generation-user-cancel-deepseek-win-unpacked.json；work/p0/phase-10/simulation-recovery-deepseek-source.json；work/p0/phase-10/simulation-recovery-deepseek-win-unpacked.json',
    details: {
      existing_implementation: '正式面试用户暂停生成会取消真实模型流且不保存未完成答案；结构化模拟可暂停、继续、关闭应用并在重启后恢复当前问题与追问状态。',
      implementation_location: 'src/renderer/src/components/LiveView.tsx；src/renderer/src/components/SimulationRunView.tsx；src/shared/simulationRuntime.ts',
      E2E_test: 'scripts/e2e-p0-generation-interruption.mjs --real-deepseek --user-cancel；scripts/e2e-p0-simulation-runtime.mjs --real-deepseek（均覆盖源码及 win-unpacked）',
      real_world_validation: '两条路径分别调用真实 DeepSeek；用户取消后旧答案未保存，新题仅保存一次；模拟中真实模型评估的追问状态在应用重启后仍能继续并完成复盘'
    }
  },
  'P10-017': {
    status: 'PARTIAL',
    evidence: 'work/p0/phase-10/funasr-deepseek-soak-before-late-turn-fix.json；docs/p0/phase-10-report.md',
    details: {
      existing_implementation: '旧展开版真实一小时3,600,148ms、12轮通过，已归档为funasr-deepseek-soak-before-late-turn-fix.json。本次字体修正版331项含OCR、51项Windows、源码/展开版真实热切换及正常/晚到final诊断通过；13px统一主题说明及14px标题可读性已检查，最终构建一小时尚未执行，不能继承旧构建VERIFIED。',
      E2E_test: 'scripts/e2e-funasr-deepseek-pipeline-real.mjs --soak-60m（本次win-unpacked）；--soak-smoke只验脚本不替代一小时',
      real_world_validation: '一小时每5分钟播放同一合成WAV经实际PCM/CPU解码/真实DeepSeek，共12轮；终态退出码0、持久化与原目录哈希通过，各轮问题与最终转写一致、九阶段齐全且时序正确、提前检索完成。仅验证长时稳定性，不代表连续真人语音、声纹质量或一秒P95达标'
    }
  },
  'P10-018': { status: 'BLOCKED', evidence: 'work/p0/phase-10/artifact-verification.log' },
  'P10-019': { status: 'VERIFIED', evidence: 'work/p0/phase-10/source-data.log；work/p0/phase-10/unpacked-data.log；work/p0/phase-10/windows-acceptance-run.json', details: { existing_implementation: '本次51项Windows中的源码和展开版数据与隐私各10项通过：真实设置入口说明本地数据/发送范围/当前服务/导出删除，真实备份UI排除合成密钥、密文和端点凭据，原配置与独立密钥文件不变。此项只验证其明确隐私说明需求，不代表其他页面可读性或整个P0通过。' } },
  'P10-020': { status: 'PARTIAL', evidence: 'work/p0/phase-10/windows-acceptance-run.json；docs/p0/phase-10-report.md' },
  'P10-021': { status: 'BLOCKED', evidence: 'docs/p0/phase-10-report.md' },
  'P10-025': { status: 'VERIFIED', evidence: 'work/p0/phase-10/real-provider-evidence.json' },
  'P10-026': { status: 'VERIFIED', evidence: 'docs/p0/phase-10-report.md' }
}

function requirementId(phase, index) {
  if (phase === 'GLOBAL') return `G-${String(index + 1).padStart(3, '0')}`
  if (phase === 'E2E') return `E2E-${String(index + 1).padStart(3, '0')}`
  if (phase === 'DONE') return `DONE-${String(index + 1).padStart(3, '0')}`
  return `${phase}-${String(index + 1).padStart(3, '0')}`
}

// New failure-boundary coverage must not inherit the earlier build's verification.
const focusedProgress = {
  'P6-005': {
    status: 'IMPLEMENTED',
    evidence: 'docs/p0/phase-6-report.md；src/shared/practice.ts；work/p0/final/core-candidate-source-6f7710a.json；work/p0/final/core-candidate-win-unpacked-6f7710a.json',
    details: { existing_implementation: '复现并修正自定义方向误带无关JD/缺口及旧岗位能力选择；只匹配当前方向，手动修改清除旧选择。68项相关规则及源码/展开版跨方向UI、真实DeepSeek再次练习通过。随后全量含现有OCR372项全部通过，但完整53项Windows及Phase 9完整比较仍未验证，不授予整体Gate。', unit_test: 'tests/practicePlan.test.ts', real_world_validation: '失败：work/p0/phase-10/practice-direction-sources-before-fix.json；修后：practice-history-dependency-regression.json；源码/展开版UI：work/p0/phase-6/practice-history-direction-*.json；真实点评/再次练习：practice-deepseek-history-*.json（手动输入，非ASR验收）。' }
  },
  'P6-016': {
    status: 'PARTIAL',
    evidence: 'docs/p0/phase-6-report.md；src/shared/practice.ts；work/p0/final/core-candidate-source-6f7710a.json；work/p0/final/core-candidate-win-unpacked-6f7710a.json',
    details: { existing_implementation: '统一同项目同方向真实历史选择器与摘要/计划原题来源；68项相关规则及源码/展开版UI与真实DeepSeek通过。原9项历史失败、4项坏数据和文字可读性失败保留。最新全覆盖不回退、无实际回答/非计划题/真假语音/重复ID等均校验；随后全量含现有OCR372项全部通过，但完整53项Windows及Phase 9完整比较仍未验证，不提前授予Gate。', unit_test: 'tests/practicePlan.test.ts；tests/practiceDirectionHistory.test.ts', real_world_validation: '失败：work/p0/phase-10/practice-direction-history-before-fix.json；practice-history-invalid-data-before-fix.json；修后：practice-history-dependency-regression.json；源码/展开版UI与真实点评：work/p0/phase-6/practice-history-direction-*.json；practice-deepseek-history-*.json。' }
  },
  'P9-015': {
    status: 'PARTIAL',
    evidence: 'docs/p0/phase-9-report.md；work/p0/final/core-candidate-source-6f7710a.json；work/p0/final/core-candidate-win-unpacked-6f7710a.json；work/p0/final/candidate-payload-source.json；work/p0/final/candidate-portable-startup.json',
    details: { existing_implementation: '定向与模拟共享同方向原题/本人回答/薄弱维度/已记录用时/实际追问/任务比较，新增不可变卡片字段及来源快照，旧记录不倒填。112项卡片/比较专项与两次正常手动作答、卡片确认前后比较、1366/1920字体13px和20/14圆角、重启保护通过。模拟计时37项及定向计时55项针对性检查、手动/受控语音源码桌面通过；定向计时排除final等待。共用草稿恢复41项受影响检查、故障重试/切页/主答与追答异常退出恢复通过，临时语音需核对，不计完成回答。2026-10-06源码及新展开版各一次29步受控核心闭环通过，24/25步比较同一对定向记录；新便携候选已启动、载荷与交付哈希一致。完整真实31步未验证，Gate保持PARTIAL。', implementation_location: 'src/shared/practiceComparison.ts；practiceCardSnapshot.ts；practiceTiming.ts；answerDraft.ts；simulationReview.ts；SimulationComparisonView.tsx；DirectedPracticeView.tsx；SimulationRunView.tsx', UI_entry: '面试准备 → 定向练习/模拟复盘 → 再次练习比较', unit_test: 'tests/practiceEvidenceComparison.test.ts；tests/practiceAnswerTiming.test.ts；tests/answerDraft.test.ts；tests/simulationReview.test.ts；tests/practiceComparisonContract.test.ts', real_world_validation: 'work/p0/phase-9/evidence-comparison-targeted.json（112项）；directed-comparison-source.json；answer-timing-source.json；directed-answer-timing-targeted.json（55项）；answer-draft-targeted.json（41项）；answer-draft-directed-manual-source.json；answer-draft-directed-voice-source.json；answer-draft-simulation-source.json；work/p0/phase-6/directed-answer-timing-manual-source.json与voice-source.json。原失败归档保留，模拟语音空日志退出记录保留，专项复测通过但首次原因未确认。新增候选源码/展开版受控核心检查及便携启动证明当前包含修复，但不代表云端、物理ASR或完整阶段通过。' }
  },
  'E2E-025': {
    status: 'IMPLEMENTED',
    evidence: 'docs/p0/phase-9-report.md；scripts/e2e-p0-integrated-01-30.mjs；work/p0/final/core-candidate-source-6f7710a.json；work/p0/final/core-candidate-win-unpacked-6f7710a.json',
    details: { existing_implementation: '第24～25步比较第11～12步与第24步的同一对同方向定向练习，核对原始ID、逐项维度、卡片字段和任务入口。2026-10-06源码和新展开版各一次29步受控核心闭环通过；Mock、虚拟时钟与合成资料明确标注，不等于真实云模型全新/升级31步，也不继承旧第25步VERIFIED。' }
  },
  'P10-023': {
    status: 'PARTIAL',
    evidence: 'work/p0/final/core-candidate-source-6f7710a.json；work/p0/final/core-candidate-win-unpacked-6f7710a.json；work/p0/final/candidate-payload-source.json；work/p0/final/candidate-portable-startup.json',
    details: { existing_implementation: '源码与新展开版29步受控核心闭环分别通过；便携主窗口启动通过，ASAR内7个构建文件逐字节一致，交付EXE与dist逐字节一致。未签名，便携启动不冒充完整业务检查，不授予最终签名版同路径通过。', E2E_test: 'scripts/e2e-p0-integrated-01-30.mjs（源码/展开版）；scripts/portable-startup-smoke.mjs；scripts/verify-candidate-payload.mjs', real_world_validation: '2026-10-06本地Windows候选版，受控UI/Mock/虚拟时钟/合成资料；云端和物理ASR不验证，商业签名缺失。' }
  },
  'P10-024': {
    status: 'PARTIAL',
    evidence: 'work/p0/final/candidate-payload-source.json；docs/p0/phase-10-report.md',
    details: { existing_implementation: '个人候选EXE与dist逐字节一致，SHA-256 D06522C38A42D11E2CCECDBB82809195B0FF26A80619289565EC75F55FDF21E3与交付.sha256文件、文件名及报告版本/哈希一致。商业最终签名发布尚未闭合，个人候选一致性不授予整阶段VERIFIED。', implementation_location: 'scripts/verify-candidate-payload.mjs', real_world_validation: '2026-10-06只读检查已交付EXE、哈希文件及中文报告，不联网、不调用模型、不改原用户目录。' }
  },
  'P10-009': {
    status: 'VERIFIED',
    evidence: 'work/p0/phase-10/generation-hot-controls-deepseek-source.json；work/p0/phase-10/generation-hot-controls-deepseek-win-unpacked.json；work/p0/phase-10/funasr-deepseek-pipeline-source.json；work/p0/phase-10/funasr-deepseek-pipeline-win-unpacked.json；docs/p0/phase-10-report.md',
    details: { existing_implementation: '本次字体修正版源码/展开版真实DeepSeek各5次实时控制请求通过，正反切换与新题使用新参数，实际记录/Trace一致、旧记录不变；现有CPU音频驱动正式回答及晚到final四条专项通过，原目录不变、零渲染错误。两张反馈卡片正常/刷新状态与1366/1920/全屏可读性通过；不代表一秒P95、真人质量、最终完整双路径或其他模型通过。', UI_entry: '实时面试 → 资料约束/回答种类 → 新问题 → 请求详情与历史复盘', E2E_test: 'scripts/e2e-p0-generation-interruption.mjs --hot-controls --real-deepseek（源码/展开版）；scripts/e2e-funasr-deepseek-pipeline-real.mjs（正常/--late-final）' }
  },
  'P10-010': {
    status: 'PARTIAL',
    evidence: 'work/p0/phase-10/funasr-deepseek-late-final-source.json；work/p0/phase-10/funasr-deepseek-late-final-win-unpacked.json；work/p0/phase-10/windows-acceptance-run.json；work/p0/phase-10/funasr-deepseek-late-final-before-turn-fix.json；docs/p0/phase-10-report.md',
    details: {
      existing_implementation: '先复现晚到final同句两条答案和错误时间归属，再修复同轮revision及临时建议确认。本次字体修正版331项含OCR、51项Windows及源码/展开版真实CPU→DeepSeek正常和8秒延迟诊断通过：提前可见但不提前保存，最终仅一条答案、九阶段完整、原起点保留。目标反馈卡片可读性已通过，最终代码真实双路径/长时仍待执行。',
      E2E_test: 'scripts/e2e-funasr-deepseek-pipeline-real.mjs --late-final；scripts/e2e-p0-integrated-01-30.mjs --real（含 --upgrade）',
      real_world_validation: '真实CPU模型与真实DeepSeek；只受控延迟原始final字节，输入为合成WAV；不证明物理人声、正常P95或缺失提供商链路'
    }
  },
  'P10-020': {
    status: 'PARTIAL',
    evidence: 'work/p0/final/integrated-real-01-30.json；work/p0/final/integrated-real-upgrade-01-30.json；docs/p0/phase-10-report.md',
    details: {
      existing_implementation: '全新与冻结旧版实际UI升级两条路径前30步正常退出且通过；两条实际超时分别1,680,020/1,680,011ms，零渲染错误、原目录未改，备份恢复数量及ID一致。第31步签名BLOCKED，晚到final缺陷修正后需按新构建复验。'
    }
  },
  'E2E-031': {
    status: 'BLOCKED',
    evidence: 'work/p0/final/integrated-real-01-30.json；work/p0/final/integrated-real-upgrade-01-30.json；work/p0/phase-10/artifact-verification.log'
  },
  'G-006': {
    status: 'PARTIAL', evidence: 'docs/p0/phase-10-report.md；tests/providerErrorPrivacy.test.ts；tests/providerPrivacy.test.ts',
    details: {
      existing_implementation: '请求快照、备份与第三方错误出口已统一脱敏；新ASR校正构建313项含OCR及49/49 Windows回归通过，源码/展开版真实UI备份/恢复及DeepSeek五路径通过，原凭据未改动；云ASR及其他提供商真实边界仍缺凭据验证。',
      implementation_location: 'src/shared/providerPrivacy.ts；src/shared/dataBackup.ts；src/main/services/llm.ts；structuredModel.ts；capabilityExtraction.ts；asr.ts；realtimeAsr.ts；promptRuntime.ts',
      unit_test: 'tests/providerErrorPrivacy.test.ts；tests/providerPrivacy.test.ts；tests/realtimeAsr.integration.test.ts',
      real_world_validation: '错误隐私专项仅使用合成凭据；不以它代替真实模型或云ASR验收，不修改用户真实资料或密钥'
    }
  },
  'P1-014': {
    status: 'VERIFIED', evidence: 'docs/p0/phase-1-report.md；tests/providerPrivacy.test.ts；work/p0/phase-10/data-privacy-new-unpacked.log；work/p0/phase-10/unit-privacy-new.log',
    details: {
      existing_implementation: '新增URL用户名、密码、标准token/key及供应商敏感参数脱敏；源码及新展开版实际设置/导出/恢复UI十项通过，备份不含合成密钥、Windows密文或端点凭据，原配置与密钥文件保持不变；308项含OCR全量回归通过。',
      implementation_location: 'src/shared/dataBackup.ts；src/shared/providerPrivacy.ts；src/main/services/dataManagement.ts',
      unit_test: 'tests/providerPrivacy.test.ts；tests/stateReliability.test.ts',
      E2E_test: 'scripts/e2e-data-reliability.mjs（源码与新 win-unpacked，各10项）',
      real_world_validation: '使用真实Windows安全存储保存合成测试密钥，经实际UI导出后扫描明文、密文、端点凭据；原文件未改动，损坏保护及滚动恢复后独立密钥仍保留，不涉及用户真实资料'
    }
  }
}

const rows = Object.entries(requirements).flatMap(([phase, items]) => items.map((requirement, index) => {
  const defaults = phaseDefaults[phase]
  const id = requirementId(phase, index)
  const progress = focusedProgress[id] ?? (phase === 'P10' ? phase10Progress[id] : undefined)
  return {
    requirement_id: id,
    phase,
    requirement,
    source: defaults.source,
    baseline_assessment: defaults.baseline,
    current_status: progress?.status ?? defaults.currentStatus,
    existing_implementation: defaults.existing,
    target_data_structure: defaults.target,
    implementation_location: defaults.implementation,
    UI_entry: defaults.ui,
    unit_test: defaults.unit,
    integration_test: defaults.integration,
    E2E_test: phase === 'E2E' ? `${defaults.e2e}#step-${String(index + 1).padStart(2, '0')}` : defaults.e2e,
    real_world_validation: defaults.real,
    acceptance_evidence: progress?.evidence ?? defaults.evidence.replace('{id}', id.toLowerCase()),
    ...progress?.details,
    final_status: progress?.status ?? defaults.currentStatus
  }
}))

const allowedStatuses = new Set(['NOT_STARTED', 'PARTIAL', 'IMPLEMENTED', 'VERIFIED', 'BLOCKED'])
const allowedAssessments = new Set(['EXISTING', 'PARTIAL', 'MISSING', 'CONFLICT', 'RISK'])
const ids = new Set()
for (const row of rows) {
  if (ids.has(row.requirement_id)) throw new Error(`重复需求编号：${row.requirement_id}`)
  ids.add(row.requirement_id)
  if (!allowedStatuses.has(row.current_status) || !allowedStatuses.has(row.final_status)) throw new Error(`非法状态：${row.requirement_id}`)
  if (!allowedAssessments.has(row.baseline_assessment)) throw new Error(`非法基线判断：${row.requirement_id}`)
  for (const [key, value] of Object.entries(row)) {
    if (typeof value !== 'string' || !value.trim()) throw new Error(`${row.requirement_id} 缺少 ${key}`)
  }
}

const counts = Object.fromEntries(Object.keys(requirements).map((phase) => [phase, rows.filter((row) => row.phase === phase).length]))
const payload = {
  matrixVersion: 2,
  sourcePlan: 'SparkCue-能力卡片与结构化模拟面试推进计划.md v1.0',
  generatedAt: '2026-09-27T00:00:00.000Z',
  statusVocabulary: [...allowedStatuses],
  baselineAssessmentVocabulary: [...allowedAssessments],
  requirementCount: rows.length,
  counts,
  requirements: rows
}

const md = [
  '# SparkCue P0 Requirement Traceability Matrix',
  '',
  '> 机器可读完整矩阵见 `requirement-traceability.json`。本文件由 `scripts/p0-requirements.mjs` 生成；需求数组只允许在末尾追加，已有 ID 不得重排。',
  '',
  `- 总需求数：${rows.length}`,
  `- Phase 0 已验证：${rows.filter((row) => row.phase === 'P0' && row.current_status === 'VERIFIED').length}/${counts.P0}`,
  `- 最终 E2E 步骤：${counts.E2E}`,
  `- 最终完成门槛：${counts.DONE}`,
  '',
  '| 范围 | 数量 | 当前状态 | 基线判断 |',
  '|---|---:|---|---|',
  ...Object.entries(counts).map(([phase, count]) => {
    const sample = rows.find((row) => row.phase === phase)
    const statuses = [...new Set(rows.filter((row) => row.phase === phase).map((row) => row.current_status))].join(' / ')
    return `| ${phase} | ${count} | ${statuses} | ${sample.baseline_assessment} |`
  }),
  '',
  '## Phase 0 已验证需求',
  '',
  '| ID | 需求 | 证据 |',
  '|---|---|---|',
  ...rows.filter((row) => row.phase === 'P0').map((row) => `| ${row.requirement_id} | ${row.requirement} | ${row.acceptance_evidence} |`),
  '',
  '## 使用规则',
  '',
  '- `baseline_assessment` 只允许 EXISTING / PARTIAL / MISSING / CONFLICT / RISK。',
  '- `current_status` 与 `final_status` 只允许 NOT_STARTED / PARTIAL / IMPLEMENTED / VERIFIED / BLOCKED。',
  '- 只有实现、UI、真实数据、自动化和验收证据同时成立时才能标记 VERIFIED。',
  '- 每个 Phase Gate 通过后必须更新对应行，不得只改阶段报告。',
  ''
].join('\n')

await mkdir(outputDir, { recursive: true })
await writeFile(path.join(outputDir, 'requirement-traceability.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
await writeFile(path.join(outputDir, 'requirement-traceability-matrix.md'), md, 'utf8')
process.stdout.write(JSON.stringify({ passed: true, requirementCount: rows.length, counts }, null, 2))
