# SparkCue P0 Phase 1 验收报告

## 结论

Phase 1（数据可靠性与隐私基础设施）已通过 Gate。P1-001～P1-021 全部标记为 `VERIFIED`，可进入 Phase 2。

## 完成内容

- 主状态增加 `schemaVersion: 2`，实现未版本/V1 到 V2 的显式迁移。
- 启动顺序固定为读取、校验、迁移、成功后再保存；失败时停止自动写入。
- 状态保存统一进入串行队列，每次使用 PID + UUID 唯一临时文件并安全替换。
- 保留至少最近 3 份完整滚动备份，损坏 JSON 原件和额外损坏副本不被空状态覆盖。
- 设置页新增“数据与隐私”工作台：数据健康、完整备份导出/导入、恢复最近备份、损坏数据导出、两步确认删除。
- 备份包含业务状态与 Prompt 工作区，排除 API Key、认证头、密码和端点敏感查询参数。
- 删除全部业务数据时保留 API Key、离线引擎/模型、应用程序及用户原始资料文件。
- 启动恢复界面和全局保存错误提示都提供可操作下一步。

## 主要文件

- `src/main/services/durableJsonStore.ts`
- `src/main/services/storage.ts`
- `src/main/services/dataManagement.ts`
- `src/main/services/promptStorage.ts`
- `src/shared/dataBackup.ts`
- `src/renderer/src/components/DataPrivacySettings.tsx`
- `src/renderer/src/App.tsx`
- `scripts/e2e-data-reliability.mjs`
- `scripts/e2e-upgrade-0.5.5.mjs`

## 自动化测试

- TypeScript 类型检查：通过。
- Vitest 全量：39 个测试文件通过，1 个跳过；177 项通过，2 项跳过。
- 生产构建：通过。
- Electron 数据可靠性 E2E：8 项全部通过。
- 现有五组 Electron E2E：主流程、资料预览、Prompt 编辑、方案、版本历史全部通过。
- 100 次快速写入×10 轮：磁盘最终状态始终等于最后一次内存状态。
- 临时写入、重命名前、重命名后三个故障注入节点：重启后均为最近完整状态。
- 损坏 JSON：损坏文件保留，最近完整备份可恢复。
- 导出→清空→导入：设置、资料、会话、用户画像、Prompt 方案和版本均恢复。

## 真实升级验证

对本机现有 0.5.5 userData 的隔离副本执行升级，没有修改原始用户数据：

- 迁移后 `schemaVersion = 2`。
- 设置、资料、会话和 Prompt 当前版本均保留。
- 资料 1 份、会话 30 场、Prompt 方案 2 个、Prompt 版本 3 个，迁移前后计数一致。
- 旧状态未持久用户画像时，只初始化默认空画像，不伪造历史内容。

## UI 与可用性

- 1366×768 与 1920×1080 界面保持 SparkCue 白紫水墨、玻璃卡片、20px 外层圆角和轻量动效。
- 数据功能收纳在设置工作台内部切换，没有给根页面增加超长滚动。
- 损坏状态不会进入应用空白页，用户可以恢复、导入或导出原始损坏数据。

## 已知问题

无。

## 2026-10-05 备份隐私边界补充复验

- 在真实设置界面保存完全合成的测试密钥及包含用户名、密码和查询凭据的端点，再通过数据导出界面生成备份。
- 源码与新 `win-unpacked` 各10项通过：备份不含测试密钥明文、Windows密文或端点凭据；非敏感模型参数保留，原业务端点与独立密钥未改变。
- 再次注入损坏JSON并从滚动备份恢复，Schema V10和最后完整状态正常，密钥文件保持不变。
- 生产构建及便携打包通过；启用本地OCR的62文件/308项全量测试通过，无跳过。
- 证据：`work/p0/phase-10/data-privacy-new-unpacked.log`、`unit-privacy-new.log`；新增范围已完成，P1-014恢复VERIFIED。此结论不代表Phase 10整体或签名发布通过。

## 下一阶段

Phase 2：Interview Project 聚合根、项目列表/详情/创建流程、版本快照与正式面试关联。
