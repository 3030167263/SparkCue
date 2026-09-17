# SparkCue 0.5.5 Phase 2：数据结构与迁移验收记录

## 阶段结论

Phase 2 已通过自查与验收，可以交付等待确认。当前阶段只建立 AI 行为控制系统的数据底座，不替换 0.5.4 的实际 Prompt 组装和回答行为；完整 10 档默认 Prompt 属于 Phase 3。

## 本阶段完成内容

1. 将应用版本升级为 `0.5.5`，保留原有 `appId`、产品名和用户数据目录。
2. 新增 Prompt 模块、10 档结构化规则、方案、草稿、不可变版本、请求追踪和脱敏请求快照类型。
3. 新增独立本地文件 `prompt-workspace.json`，不再把后续 Prompt 历史继续塞入 `interview-state.json`。
4. Prompt 工作区采用“写临时文件后原子替换”；覆盖已有文件后的桌面实测没有遗留 `.tmp` 文件。
5. 首次启动会读取 0.5.4 状态：
   - 没有用户定制时使用 SparkCue 系统默认方案。
   - 存在自定义指令、模型、温度、Token、回答长度或松紧度差异时，建立“从 0.5.4 迁移”用户方案 V1。
   - 原状态对象、资料、模型配置、密钥和面试历史不被改写。
6. 系统默认方案与用户迁移方案使用不同来源标识；系统模板版本、方案版本和草稿结构相互分离。
7. API Key、Authorization、密码、Secret 和独立 Token 字段在写入 Prompt 工作区前会被剥离。
8. 损坏或不合法的 Prompt 工作区会先改名保全，再从旧状态重新建立，不会静默覆盖原文件。
9. 主进程、预加载桥和共享 API 已接入 Prompt 工作区读写；初始化失败不会阻塞原有面试界面启动。

## 涉及文件

- `package.json`
- `package-lock.json`
- `src/shared/types.ts`
- `src/shared/promptWorkspace.ts`
- `src/main/services/promptStorage.ts`
- `src/main/index.ts`
- `src/preload/index.ts`
- `tests/promptWorkspace.test.ts`
- `scripts/e2e-smoke.mjs`

## 验证结果

- TypeScript：通过。
- Prompt 工作区专项测试：4/4 通过。
- 全量 Vitest：118 项通过，2 项按既有环境条件跳过；无失败。
- 生产构建：通过。
- 开发构建 Electron 桌面冒烟：通过。
- Windows `win-unpacked` 完整桌面冒烟：通过，包含首次迁移、IPC 读取、原子覆盖保存、临时文件清理及既有面试全流程。
- Windows 便携包装器正常启动：通过；应用成功建立 `prompt-workspace.json`，主窗口标题为 `SparkCue · 面试思路助手`。
- 便携包装器不接受 Playwright 对 Electron 主进程的直连控制，因此完整自动化使用同一产物中的 `win-unpacked/SparkCue.exe` 执行；这不影响用户正常启动。

## 阶段产物

- 文件：`SparkCue-Windows-x64-0.5.5-Phase2.exe`
- 大小：116,974,193 字节
- SHA-256：`74BAB4E5B0CCEA6FCB2C04AEAE45FE02722080ED1C1D2DD1FB4B7D6AF011CA56`

## 未进入本阶段的内容

- 10 套完整、正式的默认 Prompt 正文。
- Prompt 编辑器和普通/高级模式界面。
- 方案增删改、发布版本和版本差异摘要。
- 统一 Prompt 组装器、最终发送预览和正式 `PromptExecutionTrace` 落盘。
- Prompt 测试工作台。

以上内容按计划从 Phase 3 开始逐阶段实现；在用户确认 Phase 2 以前不继续。
