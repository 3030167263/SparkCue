# SparkCue · 面试思路助手 0.5.4 品牌统一验收报告

验收日期：2026-09-13  
目标平台：Windows x64  
结论：0.5.4 范围通过

## 验收范围

| 项目 | 结果 | 验收要点 |
|---|---|---|
| 产品名称 | 通过 | 应用内、HTML 标题、Windows 窗口标题与安装包产品名均为 SparkCue；侧栏副标题为“面试思路助手”。 |
| 品牌图标 | 通过 | 使用提供素材左侧的气泡灯泡标志；生成透明 PNG 与 Windows 多尺寸 ICO，应用内和 EXE 共用同一视觉体系。 |
| 本地数据连续性 | 通过 | 保持既有应用标识及 `%APPDATA%\interview-copilot-mvp` 数据目录；引擎目录不迁移，不要求重新准备离线模型。 |
| 自动化防回退 | 通过 | Electron 冒烟检查 SparkCue 名称、图标可见性与页面标题。 |

## 自动化证据

- Vitest：27 个文件通过、1 个跳过；114 项通过、2 项跳过；
- TypeScript：`npm run typecheck` 通过；
- 生产构建：`npm run build` 通过；
- 隔离 Electron 冒烟：`node scripts/e2e-smoke.mjs` 通过，覆盖全部既有实时面试流程及 SparkCue 品牌断言；
- `git diff --check` 通过；
- 视觉复核：已检查实时面试页面的左侧 SparkCue 标志、名称和副标题。

## Windows 便携验收版

- 文件：`SparkCue-面试思路助手-Windows-x64-0.5.4.exe`
- 大小：116,207,326 字节
- SHA-256：`5AFE603C55B13FA52DE1912EBDFD0F5B04CF6E3259992BA43CC259625D09500A`
- 继续使用原有本机资料和引擎目录，不会主动清除本地模型、资料或设置。

## 保留边界

- 未配置商业代码签名证书，Windows 仍可能显示未知发布者或 SmartScreen 提示；
- SparkCue 仅为产品品牌升级，不改变工具的透明使用边界：不会自动发言、自动发送、伪装候选人或规避面试监控/屏幕共享规则。
