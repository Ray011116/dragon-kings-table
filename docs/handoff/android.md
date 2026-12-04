# Android 验证交接

## 基础对弈模拟器回归

2026-12-04，基线 `9ce7c5f`。Android 17、x86_64 模拟器通过系统 ARM64 转译运行调试 APK，WebView 411 × 914 CSS px。标准包 SHA-256 为 `78c7d5d20fe1addf6d41e563c1feb6961d8ee50a05fb8d71e51c52ac40d0f93d`，大小 234,678,658 字节。通过只读模拟器会话安装并模拟 WebView 离线。

- 围棋验证 13 路人机、悔棋后暂停、显式继续和 SQLite 棋谱。国际象棋、中国象棋、将棋也验证人机撤回一手后显式继续。
- 日麻验证三种赛制的选择入口、半庄开局和每日何切作答。手机真机、正式升级与原生棋类引擎性能仍待单独复验。
- [回归脚本](../../scripts/five-table-android-smoke.ts)使用独立测试档案，自清空的调试应用或独立 QA 包启动。命令参数依次为 adb 路径、设备序列号、包名和可选 Activity。

## 五棋桌真机验收

2026-12-04，PNM-AN10、ARM64，竖屏 WebView 为 360 × 806 CSS px，应用提交 `1b3ef83`，独立 Debug QA 包 `com.ray011116.dragon_kings_table.qa`。使用 USB 串行验收，WebView 模拟离线。

- 验证中日英切换、日语桌牌的「の」、默认棋桌在退到后台并重启后保留、系统返回和棋桌切换。
- 围棋验证九路教程、边角触控、同屏续局、基础 CPU 应手、SQLite 归档和逐手复盘。国际象棋及中国象棋均验证新手规则、同屏落子和基础 CPU 应手。日本麻将验证新手规则与三家 CPU 对局。将棋验证离线 CPU 应手、战术教程及对四间飞车的入口。
- 调试时紧贴语言变更强制结束进程，Chromium 的 WebView 存储曾保留上一次语言。正常退到后台再重启通过。五桌最新版覆盖升级、旋转、系统字号与手势返回待后续专项。
- 构建使用 Android Studio JBR、SDK Platform 37、NDK 30.0.16248370。可用独立包名重跑。 [真机脚本](../../scripts/five-table-android-smoke.ts) · [公共导航](roadmap/table-shell.md)
- 启动器资源在 `117e64f` 复验。常规 APK 与 QA APK 的应用及启动活动名称均为「竜王の卓」，常规图标和自适应前景沿用仓库原龙图标。常规 ARM64 Debug APK 的 SHA-256 为 `2f7c7dce3558c7213fd4341fb77a365285f3b769f77e2eeb2cbf50a04c1e4e3c`。真机升级的是独立 QA 包。

## 0.9.1 真机验证结果

2026-12-03，PNM-AN10、Android 17、ARM64，构建提交 `8c5ac96`。从 0.6.2 覆盖安装标准调试 APK，随后覆盖安装 YaneuraOu 引擎预览 APK，验收后恢复标准 APK。

- 两种 APK 都从本机棋谱试走和导入的 KIF、CSA 续弈。验证双方持驹、手番、CPU 应手、现有存档保护、转横屏、切后台暂停计时和重新打开续局。测试棋谱已删除，最后导出的本机档案与升级前一致。 [续弈回归脚本](../../scripts/replay-continue-smoke.ts)
- 标准 APK 使用 TypeScript Worker。预览 APK 已确认 YaneuraOu V9.00 进程能完成残局 CPU 应手。两种 APK 均可在 WebView 模拟断网时打开已缓存的每日题。
- 两种 APK 都有「从此局面续弈」，「分析当前局面」仍为桌面端入口，残局玩家侧仍待增加「提示下一手」。

## 原交接检查

2026-12-03。用户在 Android 真机上看不到复盘页的「分析当前局面」。当前前端只为 Windows 和 macOS 启用此入口。Android 的原生引擎预览可用于人机对局、对弈中的形势分和提示，以及残局的 CPU 应手。请先核对手机上 APK 的构建提交，再用最新版确认功能差异。 [平台判断](../../src/platform.ts)

## 优先检查

- 分别安装标准 APK 和 ARM64 引擎预览 APK，从本机棋谱及导入的 KIF、CSA 进入复盘，记录分析入口状态。若将桌面复盘分析补到 Android，复用现有试走流程，分别验证内置引擎的一手推荐和 YaneuraOu 的最多三条候选。检查切换手数更新、进入与退出分支、旋转屏幕和切到后台时的取消行为。
- 分别验证人机对局和残局中的 CPU 应手。标准 APK 走 TypeScript Worker，ARM64 原生预览可使用 YaneuraOu V9.00，原生搜索失败后继续使用 Worker。当前残局页面缺少给玩家的「提示下一手」，请把这一项和复盘入口一起标记为待补齐。 [Android 引擎检查脚本](../../scripts/p7-android-engine-smoke.ts)
- 在两种 APK 上回归安装或升级、暂停续局和旋转、棋谱收藏筛选、删除、JSON 恢复、KIF 与 CSA 导入导出。每日题检查断网缓存和恢复联网后的重试。历史真机结果可以作为参考，本轮请补上新 APK 的结果。 [既有 Android 真机记录](../../README.md#current-milestone--p6-data-portability)

## 构建和制品

标准 APK 用 `pnpm tauri android build --debug --target aarch64 --apk`。ARM64 原生引擎预览用 `scripts/build-android-engine.ps1` 和 `scripts/package-android-engine.ps1` 生成，输出在 `src-tauri/target/p7/`。交接新 APK 时注明使用的引擎、设备和系统版本。 [Android 构建说明](../../README.md#android-development)
