# SparkCue P0 Requirement Traceability Matrix

> 机器可读完整矩阵见 `requirement-traceability.json`。本文件由 `scripts/p0-requirements.mjs` 生成；需求数组只允许在末尾追加，已有 ID 不得重排。

- 总需求数：281
- Phase 0 已验证：9/9
- 最终 E2E 步骤：31
- 最终完成门槛：14

| 范围 | 数量 | 当前状态 | 基线判断 |
|---|---:|---|---|
| GLOBAL | 14 | PARTIAL | PARTIAL |
| P0 | 9 | VERIFIED | EXISTING |
| P1 | 21 | VERIFIED | RISK |
| P2 | 17 | VERIFIED | PARTIAL |
| P3 | 26 | VERIFIED | PARTIAL |
| P4 | 16 | VERIFIED | MISSING |
| P5 | 18 | VERIFIED | MISSING |
| P6 | 16 | VERIFIED / IMPLEMENTED / PARTIAL | MISSING |
| P7 | 31 | VERIFIED | MISSING |
| P8 | 24 | VERIFIED | PARTIAL |
| P9 | 18 | VERIFIED / PARTIAL | PARTIAL |
| P10 | 26 | PARTIAL / VERIFIED / BLOCKED | PARTIAL |
| E2E | 31 | PARTIAL / IMPLEMENTED / BLOCKED | MISSING |
| DONE | 14 | PARTIAL | MISSING |

## Phase 0 已验证需求

| ID | 需求 | 证据 |
|---|---|---|
| P0-001 | 固定 0.5.5 源码、版本与交付物作为升级前基线。 | docs/p0/phase-0-report.md；work/p0/phase-0/ |
| P0-002 | 为计划所有功能细节分配唯一需求编号并持续维护追踪矩阵。 | docs/p0/phase-0-report.md；work/p0/phase-0/ |
| P0-003 | 追踪矩阵包含阶段、需求、来源、状态、现有实现、目标结构、实现位置、UI、测试、真实验证和证据。 | docs/p0/phase-0-report.md；work/p0/phase-0/ |
| P0-004 | 建立不含真实个人数据的一份简历、一份 JD、一份项目资料和两场模拟历史。 | docs/p0/phase-0-report.md；work/p0/phase-0/ |
| P0-005 | 固定资料覆盖明确角色、模糊角色、量化结果、缺失结果、JD 明确要求和 JD 推断要求。 | docs/p0/phase-0-report.md；work/p0/phase-0/ |
| P0-006 | 固定完整业务主路径并写入正式验收脚本或说明。 | docs/p0/phase-0-report.md；work/p0/phase-0/ |
| P0-007 | 建立现有架构图、数据流图、AI 请求链路图和 Source of Truth 表。 | docs/p0/phase-0-report.md；work/p0/phase-0/ |
| P0-008 | 建立执行状态、风险清单和 Decision Log。 | docs/p0/phase-0-report.md；work/p0/phase-0/ |
| P0-009 | Phase 0 的脚本、类型检查、单元测试、构建与现有 E2E 基线均通过。 | docs/p0/phase-0-report.md；work/p0/phase-0/ |

## 使用规则

- `baseline_assessment` 只允许 EXISTING / PARTIAL / MISSING / CONFLICT / RISK。
- `current_status` 与 `final_status` 只允许 NOT_STARTED / PARTIAL / IMPLEMENTED / VERIFIED / BLOCKED。
- 只有实现、UI、真实数据、自动化和验收证据同时成立时才能标记 VERIFIED。
- 每个 Phase Gate 通过后必须更新对应行，不得只改阶段报告。
