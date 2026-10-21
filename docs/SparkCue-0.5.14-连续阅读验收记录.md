# SparkCue 0.5.14 · 连续阅读验收记录

日期：2026-10-21。基线：0f8513110db8e77c8a75bc60a8a7c2edc1ab8343。

## 本次完成

- 设置 → 实时控制新增“提词与连续阅读”：接着读、回看上文、跳到最新、查看新追问、跟随生成五个可录制、清除的自定义快捷键。
- 默认不绑定，范围可选全局或面板内。仅在面试进行且透明面板可见时注册；冲突不覆盖旧配置，隐藏或结束后释放，不抢会议窗口焦点。
- 默认半屏、300ms 平滑减速，可调 25%～75% 和 150～600ms；至少保留两行衔接文字。快速连按不排队，滚轮、滚动条及触摸立即接管，尊重减少动态效果偏好。
- AI 继续流式生成，但默认不推动正在读的视口；新追问及重写版本需主动切换。按轮次、回答版本记住位置，返回旧题恢复上次选择；缩放窗口按文字锚点恢复。
- 三栏保持左侧提问、中间 AI、右侧实际转写；两侧独立显示最新内容。手机/电脑模式、语音环境和模型行为未改动。
- 使用独立 reading-settings.json 保存阅读配置；本场阅读锚点保存在主进程，面板重建仍能恢复，不宣称整台应用退出后恢复光标。

## 涉及文件

| 范围 | 文件 |
| --- | --- |
| 设置及状态模型 | src/shared/reading.ts、src/shared/types.ts、src/shared/transparentPanel.ts |
| 持久化、快捷键与生命周期 | src/main/services/readingStorage.ts、readingControl.ts、transparentPanel.ts、src/main/index.ts、src/preload/index.ts |
| 阅读与设置界面 | AnswerReader.tsx、ReadingSettings.tsx、TransparentInterviewPanel.tsx、TransparentPanelApp.tsx、SettingsView.tsx、LiveView.tsx |
| 平滑移动和样式 | src/renderer/src/services/readingScroll.ts、src/renderer/src/improvements.css |
| 测试 | tests/reading.test.ts、scripts/e2e-continuous-reading.mjs、scripts/e2e-0511.mjs、scripts/e2e-documents-preview.mjs |
| 版本与说明 | package.json、package-lock.json、本记录及连续阅读使用说明 |

## 验证结果

| 检查 | 实际结果 |
| --- | --- |
| TypeScript 与生产构建 | npm run build 通过，包含类型检查 |
| 全量单元测试 | 111 文件通过、1 文件跳过；865 项通过、2 项跳过；无失败 |
| 当前整包桌面回归 | e2e-0512-release.mjs，最终 win-unpacked，29 组通过 |
| 连续阅读桌面专项 | 最终 win-unpacked，12 组通过，renderer errors 为空 |
| 全局键实际派发 | Windows Ctrl+Alt+F8 在独立测试窗口持有焦点时移动阅读区域，焦点未转走 |
| 动画 | 单次移动期望 195.5 CSS px，实际 195.3333；134 次帧采样，验证中间帧单调、非瞬跳和防连按 |
| 流式并行阅读 | 追加文本不移动锁定视口，新题不替换在读答案；跟随、手动接管、版本恢复均通过 |
| 尺寸 | 1366×768、1920×1080、600×360 续读专项；完整回归另含窗口、全屏、125% 缩放 |
| 设置可靠性 | 录制、Esc、冲突回退、隐藏释放、重载恢复、重启持久化通过 |
| 便携版启动 | 独立测试资料目录，验证原生 HWND/标题与正常终止；自解压后 ASAR 与展开包一致 |
| 外部标识 | FileDescription/ProductName/OriginalFilename 均为 windows.software.exe；InternalName 为 windows.software；ProductVersion 0.5.14.0 |

实际新截图和录屏来自最终程序，不是设计稿。字幕和流式答案由合成数据驱动，未进行付费模型调用，不能把这次验证当作真实 LLM 回答质量或实体麦克风识别质量通过。

## 测试中的问题及处理

1. 首轮旧 e2e-smoke 仍要求早已按用户要求移除的页面位移动画，故未作为当前发布门槛，也没有恢复旧动画。使用维护中的 e2e-0512-release 完成整包回归。
2. 首轮表达学习测试遇到临时测试目录的 Windows EPERM 原子重命名失败，界面正确保留配置并显示重试。相同包、相同测试独立复测通过；未宣称系统文件锁问题已永久解决。
3. 资料预览测试把 DOM 小数尺寸与整数 innerWidth 严格比较，在缩放下产生 0.4 CSS px 误差；仅修正测试为小于 1px 舍入容差，未改应用布局，复测通过。
4. 旧背景动画采样有 P95 25.1ms 提示，本次不承诺背景恒定满帧。续读本身通过逐帧单调移动与接管检查，交付录屏可直观看到。

## 交付与边界

交付目录：github/outputs/0.5.14-连续阅读。

- windows.software.exe
- SHA256SUMS.txt
- 使用说明.md、验收记录.md
- 连续阅读-实际界面.webm、连续阅读-三栏实图.png
- 续读专项结果.json、整包回归结果.json、便携版启动结果.json

便携 EXE SHA-256：`b7030d0099f68685ca67e8f0567151246e0519eac9f0284731458f8e8261ccba`。

展开包及便携版内部 ASAR SHA-256：`8d67fbd4a7057b46599b8c7c09601ce294e13319e86cb6f4947865a0a53534dd`。

便携启动检查验证了原生窗口创建及载荷一致性，不独立证明可见交互；可见交互由同载荷的展开包桌面测试覆盖。未逐个验证所有会议软件的快捷键占用；被其他软件占用时应换键。程序未新增签名，Windows 仍可能提示未知发布者。

升级前请在旧版选择“保存并退出”；X 仅隐藏窗口，不会退出旧进程。已有资料、密钥及语音模型目录保留。本次不安装 CUDA、不重建 ASR、不远程发送用户面试资料。
