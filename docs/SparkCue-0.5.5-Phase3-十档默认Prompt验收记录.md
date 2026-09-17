# SparkCue 0.5.5 Phase 3：十档默认 Prompt 验收记录

## 阶段结论

Phase 3 已通过自查与验收。系统已具备独立、完整、带版本号的十档默认 Prompt，以及不覆盖用户版本的模板升级检测。按照已锁定决策，完整模板正文尚未接入正式模型请求，统一在 Phase 7 激活。

## 本阶段完成内容

1. 新增系统模板版本 `sparkcue-0.5.5-default-v1`，系统版本 ID 为 `version-sparkcue-default-0.5.5-v1`。
2. 独立编写十套默认 Prompt：完全资料约束、高度资料约束、资料优先、资料主导·轻度扩展、平衡模式、适度开放、开放辅助、高自由度、高度开放、最大开放度。
3. 每套 Prompt 均包含“回答原则、资料使用、信息边界、通用知识、推演程度、示例规则、输出要求”。
4. 十档结构化指标严格连续：资料优先度逐档下降，外部知识、推演、扩展和表达自由度逐档上升。
5. 所有档位都明确禁止把模型生成、推测、通用知识或假设包装成候选人的真实经历、项目、公司、学历、数据、成绩或成果。
6. 新安装直接建立并启用最新系统模板，不产生无意义的升级提示。
7. 从 0.5.4 迁移且存在定制时，继续使用“从 0.5.4 迁移”方案，并记录可用的新系统模板。
8. 已运行 Phase 2 的工作区只追加新的系统版本，不改变当前方案、当前版本、草稿或用户内容；重复升级为幂等操作。
9. 演示模型删除十套重复硬编码开场语，统一从档位元数据生成。
10. 现有 `buildPrompt()` 继续使用兼容规则；专项测试确认完整 Markdown 模板不会在 Phase 7 前进入正式请求。

## 主要涉及文件

- `src/shared/prompts/defaultGroundingPrompts.ts`
- `src/shared/promptWorkspace.ts`
- `src/shared/types.ts`
- `src/main/services/promptStorage.ts`
- `src/shared/grounding.ts`
- `src/main/services/llm.ts`
- `tests/defaultGroundingPrompts.test.ts`
- `tests/promptWorkspace.test.ts`
- `tests/grounding.test.ts`
- `scripts/e2e-smoke.mjs`

## 验证结果

- TypeScript：通过。
- 十档模板与升级专项测试：全部通过。
- 全量 Vitest：127 项通过，2 项按既有环境条件跳过；无失败。
- 生产构建：通过。
- 开发构建 Electron 完整桌面冒烟：通过。
- Windows `win-unpacked` 完整桌面冒烟：通过，包含新模板、新安装状态、档位热切换和既有面试全流程。
- Windows 单文件便携版启动：通过；隔离用户目录成功生成最新模板工作区并显示 SparkCue 主窗口。
- `git diff --check`：通过，仅有仓库既有的 CRLF 提示。

## 阶段产物

- 文件：`SparkCue-Windows-x64-0.5.5-Phase3.exe`
- 大小：116,975,969 字节
- SHA-256：`DE6805F89B508C5F4136C7CC1A73F28A93045B59DC6009078E43D7FD9686BA9C`

## 尚未进入的内容

- Prompt 编辑器、恢复默认、复制和格式检查。
- 方案增删改和正式版本发布。
- 模块化 Prompt 组装器及最终发送预览。
- Prompt 测试工作台。

以上内容继续按既定 Phase 4～8 实施；本阶段完成后停止，等待用户确认。
