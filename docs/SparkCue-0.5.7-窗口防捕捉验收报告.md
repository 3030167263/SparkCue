# SparkCue 0.5.7：Windows 窗口防捕捉验收报告

日期：2026-10-10。平台：Windows 11 家庭版中文，10.0.26200，x64。

结论：本次 Windows 窗口保护实现与个人使用版交付范围通过。编译、全量单元测试、真实 Win32 专项、13 组打包桌面回归及交付便携版启动均通过；腾讯会议及其他未测试捕获工具不列入已验证范围。

## 1. 实现范围与源码检查

项目为 Electron 44 + React 18 + TypeScript，沿用现有项目，不创建另一套应用。源码清单共 134 个文件，全部纳入 TypeScript 检查与生产构建；重点审查窗口创建、独立弹窗、窗口状态切换、预加载接口、存储迁移/恢复及设置界面的集成路径。这不表示重新逐行审计全部面试算法或所有第三方依赖。

- 业务窗口仅在 `src/main/index.ts` 创建；注册 `browser-window-created` 后才构造窗口，HWND 已创建但尚未显示时设置保护。
- 设置页、资料预览和普通页面弹层使用原有主窗口，不生成额外 HWND。
- 极简面板由 `CompactWindowController` 改变同一窗口；新控制器监听显示、聚焦、恢复、最大化和全屏事件。
- `documents.ts` 使用无父窗口的原生导入弹窗；`dataManagement.ts`、`sessionExport.ts` 使用带父窗口的打开/保存弹窗。专项真实创建三种弹窗，分别校验开关值；未选择、读取或写入任何文件。
- 新独立应用窗口也自动登记。每 500ms 检查本进程可见顶层窗口和句柄/设置变化，关闭后移除，退出时释放监听与定时器。

## 2. 核心逻辑

开启：`SetWindowDisplayAffinity(hwnd, 0x00000011)`，即 `WDA_EXCLUDEFROMCAPTURE`。

关闭：`SetWindowDisplayAffinity(hwnd, 0x00000000)`，即 `WDA_NONE`。

调用前必须满足：句柄非零、`IsWindow` 有效、`GetWindowThreadProcessId` 为本进程、`GetAncestor(GA_ROOT)` 为自身。前端没有传入任意 HWND 的接口，不对其他进程调用设置，不注入 DLL，不修改会议软件或其他进程。

设置和查询均使用 Win32 BOOL 返回值。失败时立即取得 `GetLastError`；只有设置成功、`GetWindowDisplayAffinity` 查询成功且实际值与请求一致，才显示“读取校验通过”。设置成功但查询失败或值不一致，显示“未通过校验”，不宣称生效。

失败或缺失原生组件会安全降级，不阻止应用打开、资料操作或模型调用。失败详情同时写入控制台和 `%APPDATA%\interview-copilot-mvp\capture-protection.log`。日志写入失败也不阻止应用使用。失败窗口不会每次轮询重复设置；用户可点击“重新检查”，改变开关或创建新句柄时重新处理。

默认开启；旧版本缺少该字段时迁移为开启，用户明确保存的关闭值保持关闭。设置在本地成功落盘后才应用；保存失败会回滚界面。完整备份恢复、状态替换也触发设置同步。

## 3. 最小界面改动与数据连续性

仅在“设置 → 实时控制”原有窗口透明度下方加入“窗口防捕捉”卡片，包含开关、实际 Windows 校验状态、重新检查及详情；沿用现有字体、玻璃材质与紫白配色。

保留 SparkCue 名称、Logo、导航、Prompt、面试状态机、音频设备及所有原有入口。应用标识继续为 `com.interviewcopilot.mvp`；业务数据目录仍为 `%APPDATA%\interview-copilot-mvp`，模型目录仍为 `%APPDATA%\InterviewCopilot\engines`。不清空资料、密钥、面试记录，不重新安装或下载语音/OCR模型。

## 4. 修改文件

| 文件 | 作用 |
|---|---|
| `src/shared/captureProtection.ts`（新增） | 两种常量、状态结构、旧配置默认值规范化。 |
| `src/main/services/windowsDisplayAffinity.ts`（新增） | 系统 DLL 的 Win32 API 调用、指针解码、所有权/顶层检查及 BOOL/错误码校验。 |
| `src/main/services/captureProtection.ts`（新增） | 进程生命周期控制器、多窗口登记、句柄/状态重新应用、安全降级。 |
| `src/main/index.ts` | 在创建窗口前登记控制器；启动加载已保存值、持久错误日志、IPC、退出释放。 |
| `src/main/services/storage.ts` | 迁移字段；持久保存及恢复完成后通知原生设置。 |
| `src/shared/defaults.ts`、`src/shared/types.ts` | 默认开关、类型和只读校验/重试接口。 |
| `src/preload/index.ts` | 安全桥接状态读取、重试及可解除的订阅。 |
| `src/renderer/src/components/CaptureProtectionSettings.tsx`（新增） | 开关、保存失败回滚、实际状态和兼容性说明。 |
| `src/renderer/src/components/SettingsView.tsx`、`src/renderer/src/styles.css` | 现有实时控制页中的小范围卡片接入及样式。 |
| `package.json`、`package-lock.json` | 版本 0.5.7；固定 Koffi 3.3.2，并解包 Windows x64 原生组件。 |
| `tests/captureProtection.test.ts`、`tests/windowsDisplayAffinity.test.ts`（新增） | 生命周期、保护边界、原生返回值与失败降级测试。 |
| `tests/stateReliability.test.ts` | 旧配置、保存失败及恢复测试；1000 次真实落盘压力测试仅放宽超时，不减少次数或断言。 |
| `scripts/e2e-capture-protection.mjs`（新增） | 源码/打包程序真实开关、键盘、独立窗口、弹窗与外部截图对照。 |
| `scripts/capture-desktop-check.ps1`、`scripts/check-capture-dialog.ps1`（新增） | 独立进程桌面截图、实际 HWND 查询及仅取消测试弹窗。 |
| `scripts/diagnose-capture-rendering.mjs`（新增）、`scripts/e2e-smoke.mjs` | 前台渲染诊断；动画回归先确保原生窗口聚焦，阈值与产品设置不变。 |
| `README.md`、本报告 | 使用说明、兼容性边界和可复核的验收记录。 |

## 5. 编译与单元测试

- `npm run typecheck`：通过。
- 全量 Vitest：84 个文件通过、1 个既有 OCR 文件跳过；686 项通过、2 项跳过，共 688 项。
- 14 项窗口保护专项单元测试覆盖：默认开启、明确关闭、指针长度、重复登记、状态切换、多窗口、句柄重建、设置重置、失败不崩溃、解除监听、无效/外部/子窗口拒绝、BOOL 与即时错误码、查询失败/值不一致、缺失原生组件降级。
- 3 项新增状态持久化测试覆盖：旧数据保留、成功落盘后同步及恢复重新应用。
- `npm run dist:win`：通过，生产构建及 Windows x64 portable 打包成功。
- `koffi.node` 已实际进入 `app.asar.unpacked`；打包程序真实 API 校验通过，不仅是源码环境可用。
- 源码构建与 ASAR 中 7 个输出文件逐字节一致，版本、名称与入口一致。
- EXE 产品/文件版本均为 0.5.7，图标提取通过；未使用商业签名。

## 6. Windows 实机专项

权威证据：`work/capture-protection/packaged-awaited-final-20261010/capture-check.json`，结果 `passed: true`。此最终专项等待真实 UI 保存完成，且严格断言极简切换、返回设置后仍保持开启，而不只是验证任一开关值有效。

| 项目 | 结果 |
|---|---|
| 默认打开、Win32 Set/Get | 主窗口实际读取为 0x11。 |
| 鼠标开关与键盘 Space | 两种值实际校验通过，设置落盘后再继续操作。 |
| Ctrl+Shift+M | 进入/退出极简面板不丢失保护。 |
| 独立 BrowserWindow | 自动保护；关闭后清理；重新创建的新窗口自动保护。 |
| 原生打开、保存、无父窗口导入弹窗 | 各测试开启与关闭：全部 Get 成功，分别为 0x11 与 0x00，共六次；均取消，不访问文件。 |
| 普通、最大化、最小化/恢复、全屏 | 实际窗口切换后校验通过。 |
| 移动和缩放 | 原生窗口 API 调整位置/尺寸后校验通过；未把此项说成真人标题栏拖拽测试。 |
| 重启 | 保存关闭后重启仍为 0；保存开启后重启仍为 0x11。 |
| 本机内容 | 应用窗口自身表面仍可渲染，鼠标/键盘可用。 |

### 外部捕获对照

不是用网页截图来证明系统截图排除：独立 PowerShell 进程从真实桌面 DC 执行 `BitBlt(SRCCOPY | CAPTUREBLT)`，截取受测试窗口覆盖的物理 100×100 屏幕区域，以相同洋红测试内容做开关对照。

- 关闭：实际 affinity 为 0，10000/10000 个像素识别到测试标记。
- 开启：实际 affinity 为 17，0/10000 个像素识别到测试标记。
- 同时，应用内部表面截图仍显示原有测试内容。

证明了这台机器上该外部桌面捕获路径的排除效果，不扩展为所有录屏软件的保证。

## 7. 回归诊断与最终检查

首轮打包回归在最后一项 Canvas 降级动画检查失败，记录约 1 FPS（原始失败记录保留）。单独前台诊断在保护开启且背景节流保持默认时测得约 59.9–60 FPS。测试现已在前台动画检查前明确恢复原生窗口焦点，并增加失败时的焦点记录；没有改动产品背景、关闭节流或降低 58 FPS 阈值。修正测试前提后，完整冒烟及全部 13 组回归通过。首轮未记录焦点，因此不把后台节流假设写成已被完整证明的唯一原因。

弹窗测试初次在调试器求值栈直接打开原生模态窗口出现退出；随后将创建排入正常事件循环，并通过独立进程查询/取消测试窗口。另一次测试绕过界面直接写 IPC，导致前端旧状态保存覆盖测试值；现改为公开界面完整保存流程。最后复核还发现浏览器等待条件使用异步谓词可能把未完成的 Promise 当成已满足，已改为复用 `waitForCondition`，真正等待 IPC 与保存完成，再严格检查状态。失败记录均保留；不将测试框架调整误写成已修复的生产业务故障。

| 最终检查 | 结果与证据 |
|---|---|
| 13 组桌面回归 | 全部通过；`work/capture-protection/regression-foreground-20261010/regression.json`。涵盖完整冒烟、资料质量、岗位分析、题库、回答评价、定向键盘/语音/超时、模拟键盘/语音/超时、数据可靠性及旧数据升级。语音分支为隔离协议/流程检查，不是真人识别质量验收。 |
| 原生极简窗口 | 普通、最大化及全屏进入/恢复通过，重复调用不覆盖原始尺寸；`work/p0/phase-10/native-compact-win-unpacked.json`。 |
| 交付便携版启动 | 直接运行交付 EXE，创建 SparkCue 原生主窗口通过；`work/capture-protection/portable-20261010/candidate-portable-startup.json`。隐藏启动仅验证 HWND/标题；可见交互由 win-unpacked 回归验证。 |
| 测试载荷一致性 | 全部回归使用同一 ASAR，测试前后哈希均为 `DF8BF4C7388318E6D84307A21B8309BC9390D38515AC771BFAE36569D323DE3D`。 |
| 源码/交付身份 | 当前构建输出与 ASAR 逐字节一致；交付 EXE 与 portable 构建、副本哈希及本报告一致。 |

交付之前执行最后的 `git diff --check` 并创建独立本地提交，提交编号由最终交付消息提供。运行时数据、测试缓存、密钥、模型及 EXE 不提交 Git。

## 8. 交付文件

- EXE：`SparkCue-Windows-x64-0.5.7-窗口防捕捉.exe`。
- 字节数：117549619。
- SHA-256：`130087A32A792E78CD38EA5067B1CA76C110F439592A9D15C921A66A10E529EC`。
- 交付时附同名 `.sha256`，并校验交付副本与本次 portable 构建完全一致。
- 仅本地 Git 提交，不推送远程仓库。

## 9. 明确边界与人工补测

1. 腾讯会议未直接测试。请用第二台设备/另一参会人分别查看整屏共享和指定窗口共享，测试开/关两种情况，再测试最大化、全屏、极简及资料弹窗。不要只看本机会议预览。
2. 可人工补测 Windows 截图工具、所用录屏工具及真人标题栏拖拽；不将任何一个程序的结果推广至其他程序。
3. 原生文件弹窗采用 500ms 后台轮询，不保证创建瞬间零间隔。保护状态未校验时不宣称已保护。
4. 本次未调用真实云端密钥、未安装 CUDA、未重测真人语音识别率或改变原有个人使用版的 ASR 门槛。
5. API 不受支持或被捕获软件忽略时，仍允许软件正常使用。相机拍照不受这一设置约束。
6. 无商业代码签名，Windows 可能显示未知发布者；正式公开分发需要另行处理签名与兼容性测试。

官方参考：[SetWindowDisplayAffinity](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity)、[GetWindowDisplayAffinity](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getwindowdisplayaffinity)。Microsoft 不将此功能视为对所有捕获路径或 DRM 的绝对保护。
