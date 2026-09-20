# SparkCue 0.5.5 架构与数据流基线

审计基线：`8c33ced88f26631bd4fbef3ff646602736ef651d`  
应用版本：`0.5.5`  
推进计划 SHA-256：`195594F9185F5841C6C8506EB61972254A63E493B94D151A54562A8964453E08`

## 1. 当前运行架构

```mermaid
flowchart LR
  UI[React Renderer\nZustand appStore] --> PRELOAD[contextBridge AppApi]
  PRELOAD --> IPC[Electron ipcMain]
  IPC --> STATE[storage.ts]
  IPC --> PROMPTS[promptStorage.ts]
  IPC --> DOCS[DocumentService / OCR]
  IPC --> ASR[FunASR / Cloud ASR / Realtime ASR]
  IPC --> LLM[LLM adapters / Prompt Runtime]
  STATE --> S1[(interview-state.json)]
  PROMPTS --> S2[(prompt-workspace.json)]
  STATE --> S3[(provider-secrets.json\nWindows safeStorage)]
  DOCS --> OCR[(ocr-cache)]
  ASR --> EXT1[Local Python or Cloud]
  LLM --> EXT2[Mock / OpenAI-compatible / Anthropic / Gemini]
```

Electron 主进程负责文件、密钥、外部网络、桌面音频源、本地 Python 生命周期和窗口控制。Renderer 不直接读取文件或密钥，只通过 Preload 暴露的窄接口访问主进程。

## 2. 当前 Source of Truth

| 数据 | 当前权威来源 | 复制/快照 | 风险 |
|---|---|---|---|
| 设置、模型元数据、资料、导入反馈、会话、用户画像 | `interview-state.json` | Zustand 内存镜像 | 无顶层 schemaVersion；Renderer 多次 fire-and-forget 保存可能乱序 |
| Prompt 方案、草稿、不可变版本、当前方案 | `prompt-workspace.json` | Zustand 内存镜像；答案保存 Prompt Trace | 与主状态切换只有补偿式双写，不是事务 |
| API Key | `provider-secrets.json` 的 safeStorage 密文 | 无 | 不能进入任何 P0 备份或 Trace |
| 资料原文与版本 | `KnowledgeDocument` 内嵌于主状态 | `InterviewBindingSnapshot` 保存正式会话使用的简历/JD 全文 | 项目资料尚未进入绑定快照；主状态体积持续增长 |
| OCR 缓存 | `userData/ocr-cache` | 可重建 | 当前缓存写入共用固定 `.tmp` |
| FunASR/OCR 引擎 | `%APPDATA%/InterviewCopilot/engines` | 独立于业务 userData | 删除业务数据时不得误删 |
| 用户画像 | 主状态 `userProfile` | 画像修订历史 | 不是计划要求的逐字段能力卡片，模型/本地规则更新可能重建派生内容 |
| 正式面试事实 | `InterviewSession` | 绑定资料快照、转写、答案、Prompt Trace | 没有项目 ID、运行阶段时间和结构化逐维度评价 |

## 3. 当前文档与版本数据流

```mermaid
flowchart TD
  PICK[用户选 PDF/DOCX/TXT/MD/图片] --> EXTRACT[原生提取或本地 OCR]
  EXTRACT --> CLASSIFY[本地资料类型与区块分类]
  CLASSIFY --> DOC[KnowledgeDocument Vn]
  DOC --> STATE[(interview-state.json)]
  DOC --> PROFILE[本地用户画像刷新]
  DOC --> BIND[实时面试绑定]
  BIND --> SNAPSHOT[InterviewBindingSnapshot]
  SNAPSHOT --> SESSION[InterviewSession]
```

文档编辑通过创建新 `KnowledgeDocument` 版本实现，旧版本保留。当前绑定验证要求主简历、JD 和 JD 公司名称，正式会话快照保存主/补充简历与 JD；项目/作品资料不在该快照中。

## 4. 当前实时 ASR 数据流

```mermaid
flowchart LR
  SYS[系统音频] --> CAPTURE[Web Audio capture]
  MIC[麦克风] --> CAPTURE
  PHONE[手机单麦克风] --> VOICE[本地会话声纹]
  CAPTURE --> ROUTE{ASR mode}
  ROUTE --> FUN[本地 FunASR WebSocket]
  ROUTE --> RT[云实时 WebSocket]
  ROUTE --> CHUNK[云分片 HTTP]
  ROUTE --> DEMO[演示流]
  FUN --> SEG[partial/final TranscriptSegment]
  RT --> SEG
  CHUNK --> SEG
  DEMO --> SEG
  SEG --> QM[QuestionMachine]
  SEG --> SESSION[会话转写]
```

- FunASR 生命周期由主进程 `LocalAsrManager` 管理，运行时与模型位于独立引擎目录。
- 云实时 ASR 支持 OpenAI Realtime、DashScope Paraformer 和自定义 JSON，并在断线后最多重连五次。
- 现有 UI 记录本地 partial/final 延迟，但尚无统一的完整阶段 `RuntimeLatencyTrace`。

## 5. 当前 AI 请求链路

```mermaid
sequenceDiagram
  participant A as ASR/手动输入
  participant Q as QuestionMachine
  participant K as rankEvidence
  participant V as LiveView
  participant M as Main LLM service
  participant P as Prompt assembler
  participant X as Provider
  A->>Q: partial/final text
  Q->>K: prepare current turn
  K-->>V: top 4 evidence snippets
  Q->>V: outline/final trigger
  V->>M: GenerateAnswerRequest + published scheme/version
  M->>P: resolve published immutable version
  P-->>M: system/user messages + redacted trace
  M->>X: provider-specific streaming request
  X-->>M: stream chunks
  M-->>V: chunks + PromptExecutionTrace
  V->>V: save AnswerRecord in InterviewSession
```

已验证边界：

- 正式面试只解析已发布 Prompt 版本，草稿只能预览/测试。
- Prompt 预览、测试和正式请求共享组装器。
- 新一轮发言可取消旧 Outline/Final 请求。
- Trace 对端点和请求体做密钥字段脱敏。

尚缺：能力卡片压缩载荷、项目快照、运行阶段时间、结构化模拟的覆盖评价与追问规则。

## 6. 当前 UI 与业务入口

当前侧栏只有：实时面试、资料库、历史复盘、设置。资料库内部包含资料库和本地用户画像；设置包含语音与设备、模型连接、AI 回答和实时控制。P0 将新增“面试准备”一级入口，并在项目详情内部承载卡片、矩阵、任务、练习、模拟和项目复盘，避免把根页面堆成长页面。

## 7. 当前测试与发布

- Vitest 覆盖文档、绑定、画像、Prompt、LLM、ASR、复盘和密钥存储。
- Electron E2E 覆盖既有资料库、实时面试、Prompt 编辑/方案/版本与主要 UI 状态。
- `dist:win` 生成 Windows x64 portable；`win-unpacked` 运行完整 E2E，便携壳单独做启动检查。
- 当前 `signExecutable: false`，因此不满足 P0 最终商业签名 Gate。

## 8. 最高风险清单

| 等级 | 风险 | 当前证据 | 必须解决阶段 |
|---|---|---|---|
| P0 | 主状态损坏会直接返回默认空状态 | `storage.ts:89-118` 捕获所有异常后返回 defaults | Phase 1 |
| P0 | 并发保存可能后写旧状态覆盖新状态 | Renderer 多处 `void persist()`；主进程无串行队列 | Phase 1 |
| P0 | 主状态写入共用固定 `.tmp` | `storage.ts:82-86` | Phase 1 |
| P0 | 无滚动备份、导入恢复、全部数据删除 | IPC 与设置无相关入口 | Phase 1 |
| P0 | 新业务尚无聚合根，容易形成第二套孤立状态 | PersistedState 只有 documents/sessions/profile | Phase 2 |
| P0 | 用户画像不能替代可确认、可过期、逐字段溯源的能力卡片 | `UserProfile` 字段粒度不足 | Phase 3 |
| P1 | 当前复盘含启发式综合准备度，不可作为结构化模拟表现结论 | `sessionReview.ts` 有 0–100 指标 | Phase 9 保留既有说明并隔离新复盘 |
| P1 | 云分片 ASR 无显式请求取消/超时 | `asr.ts` 直接 fetch | Phase 10 |
| P1 | Prompt 与主状态切换不是单文件事务 | `applyPromptWorkspace` 采用保存后补偿 | Phase 1/5 |
| 外部 | DeepSeek/OpenAI/通义千问/云 ASR 真实验收依赖可用账号 | 不能由 Mock 替代 | Phase 10 |
| 外部 | 商业代码签名证书当前未配置 | `signExecutable: false` | Phase 10 |

## 9. 现状分类结论

- **EXISTING**：文档版本、简历/JD 绑定、会话快照、Prompt 版本、Prompt Trace、流式取消、本地/云 ASR 适配、既有复盘与 Windows 构建。
- **PARTIAL**：项目概念（仅会话绑定）、用户画像（非能力卡片）、复盘（非逐维度闭环）、运行延迟、真实供应商测试。
- **MISSING**：Interview Project、能力卡片、岗位矩阵、准备任务、定向练习、结构化模拟计划/运行、再次练习比较、完整备份恢复删除。
- **CONFLICT**：损坏主状态返回空默认值与计划“停止写入并保留损坏文件”冲突；未签名构建与最终签名要求冲突。
- **RISK**：异步保存乱序、共享临时文件、无备份、跨文件双写、主状态持续增大。
