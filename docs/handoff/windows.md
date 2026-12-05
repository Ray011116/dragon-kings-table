# Windows 验证交接

## 1.1.0 Windows 安装器

用 `scripts/package-windows.ps1 -FullEngineDirectory <引擎目录>` 打包正常应用 ID 的 x64 离线 NSIS 版。制品位于 `src-tauri/target/release/bundle/nsis/offline-four-engines/Dragon King’s Table_1.1.0_x64-setup.exe`。SHA-256 为 `7bdb4e778d4328918c13106890dcecd86e06030f77e04650cb3c25874b1ab91e`，包内嵌 WebView2 安装程序，Authenticode 状态为未签名。

在已有 WebView2 的 Windows 11 x64 上重装旧四引擎测试包，再用 1.1.0 安装器覆盖同一个隔离安装目录。核对 EXE 文件版本和 20 个引擎二进制、权重及 DLL 哈希。旧将棋棋谱、国际象棋棋谱及默认桌选择均可读。安装后回归四引擎离线应手和五桌导航。复跑用 `scripts/windows-installer-upgrade-smoke.ts`、`scripts/four-engines-windows-smoke.ts` 与 `scripts/lan-friends-smoke.ts`。缺少 WebView2 的干净 Windows 系统仍待验。

## 2026-12-05 首版功能回归

Windows 11 x64 原生 WebView2 在隔离 Debug 档案中复验了五桌导航、语言、断网应手和四个真实引擎。源提交 `25042ad` 通过围棋 19 路布局、低挂、守角和旧 13 路续局与棋谱隔离。将棋原生走完 26 门课的 109 步，复验重启后的 57 条练习记录。关键手复练、棋谱导入、选边试走与人机存档保护也已回归。

复跑用 `scripts/five-table-shell-windows-smoke.ts`、`scripts/four-engines-windows-smoke.ts`、`scripts/p3-windows-smoke.ts`、`scripts/shogi-game-analysis-windows-smoke.ts` 和 `tests/variant-go-lessons.ui.ts`。各脚本接收 Debug EXE 路径。公开安装包的干净系统安装、覆盖升级和验收仍待执行。

## 本机 CPU 负载

四个原生引擎在 Windows 以 `BelowNormal` 优先级启动。前台对弈、WebView2 和其他应用沿用自身的进程优先级。USI、UCI 引擎使用单搜索线程，KataGo 配置一条分析线程和一条搜索线程。优先级用于 CPU 争用时调度，局面搜索量由时间和访问数预算限制。 [Windows 进程调度](https://learn.microsoft.com/en-us/windows/win32/procthread/scheduling-priorities)

Windows 原生冒烟启动真实将棋引擎后读取了子进程的优先级，并在 WebView2 断网时核对四个引擎应手和五桌入口。将棋、国际象棋、中国象棋和围棋走同一套引擎启动代码。

需要边开发边使用本机时，让各桌分别完成编辑和专项测试，原生打包与全仓回归逐个排队。以下设置仅作用于运行命令的 PowerShell 及其子进程。

```powershell
[Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'BelowNormal'
$env:CARGO_BUILD_JOBS = '2'
pnpm tauri build --debug --no-bundle
pnpm exec tsx --test --test-concurrency=2 tests/*.test.ts
```

## 当前五桌安装器

2026-12-04 的四引擎离线安装器采用功能基线 `14675de`，位于 `src-tauri/target/release/bundle/nsis/offline-four-engines/`。使用正常应用 ID，内置 WebView2。只需复制目录里的 `*-setup.exe`。该包为未签名的本机测试制品，大小为 476,009,838 字节，SHA-256 为 `bb09aaadc47797e4fc412609e7b06d0d345c8c677ba8154c7c7a70903b5cca42`。

同源 QA 安装器在独立目录安装成功。20 个引擎、权重和 DLL 的安装后哈希与输入一致。离线打开五桌并运行四个原生引擎，现有 Windows 安装项未变。无 WebView2 的干净系统仍待验收。

同一功能基线已在 Windows 原生验证将棋整局曲线、关键手续弈和新课程，以及围棋连接与死活、国际象棋战术、中国象棋三步杀和日麻每日何切。便携调试版位于 `src-tauri/target/navigation-preview/debug/`，应一并保留应用 EXE 和同级 `engine/`。

## Windows x64 四引擎本机测试安装包

用 `-FullEngineDirectory` 显式打包四个引擎。默认离线安装器内置 WebView2，`-Compact` 在缺少运行时时联网下载。四引擎安装器分别位于 `src-tauri/target/release/bundle/nsis/offline-four-engines/` 和 `compact-four-engines/`。复制时使用对应目录的 `*-setup.exe`，安装后的应用从同目录的 `engine/` 读取资源。 [打包脚本](../../scripts/package-windows.ps1) · [WebView2 安装方式](https://v2.tauri.app/distribute/windows-installer/#webview2-installation-options)

```powershell
# $engineRoot 为本机引擎目录，$notices 为所需许可 .txt/.md 文件目录
./scripts/package-windows.ps1 -FullEngineDirectory $engineRoot -NoticesDirectory $notices
./scripts/package-windows.ps1 -FullEngineDirectory $engineRoot -NoticesDirectory $notices -Qa
./scripts/package-windows.ps1 -Engine "$engineRoot/shogi-engine.exe" -Weights "$engineRoot/eval/nn.bin"
```

- 根目录含 `shogi-engine.exe`、`eval/nn.bin`、`stockfish.exe`、`pikafish/pikafish.exe`、`pikafish/pikafish.nnue`、`katago/katago.exe` 和 `katago/model.txt.gz`。脚本也打包 `katago/` 同层的 DLL。本机可复用 `navigation-preview/debug/engine`。目录中的 `Stockfish-Copying.txt` 和显式传入的文本许可进入 `engine/notices/`。
- `-Qa` 使用独立 Windows 应用标识 `com.ray011116.dragon-kings-table.engine-qa` 和名称后缀 `Engine QA`，输出目录另加 `-qa`。用隔离安装目录以及 WebView2／SQLite 档案运行 `pnpm exec tsx scripts/four-engines-windows-smoke.ts <已安装的应用EXE>`。常规包保留应用标识，旧的 `-Engine`／`-Weights` 单将棋引擎构建继续写到原目录。 [本机冒烟脚本](../../scripts/four-engines-windows-smoke.ts)
- 本机 Windows 资源中的 YaneuraOu 构建使用 SSE4.2，KataGo Eigen 版使用 AVX2/FMA。引擎是否能运行取决于目标 CPU 和所用二进制。 [将棋引擎](roadmap/shogi.md) · [围棋引擎](roadmap/go.md)

### 资源来源及公开分发前的核对

本批制品供本机个人测试。表中分别列出已核实的许可及仍需的材料。脚本只收录调用时提供的许可文本。

| 本批资源 | 许可和待确认事项 |
| --- | --- |
| YaneuraOu Windows `shogi-engine.exe`、Android ARM64 ELF | 引擎源码按 GPLv3。确认 Windows 程序与官方 V9.00 NNUE halfKP 256x2_32_32 SSE4.2 字节一致。Android 与固定 V9.00 源码及本地 NDK 构建匹配，已保存构建补丁。 [YaneuraOu 官方发布](https://github.com/yaneurao/YaneuraOu/releases/tag/V9.00) · [1.1.0 发布核对](release-v1.1.0.md) |
| Suisho5 `eval/nn.bin`／Android `nn.bin` | 两平台使用相同本机文件，SHA-256 为 `768068f0d534a0603a5d38bcd143de6bbca820d5f1c95a14d40863e5b7892d76`。尚缺适用于这个文件的明确再分发授权。 [Suisho5 上游发布入口](https://github.com/yaneurao/YaneuraOu/releases/tag/suisho5) |
| Stockfish 19 Windows／Android（内置 NNUE） | 已对照固定的官方文件。按 GPLv3 随分发提供许可、完整对应源码和构建资料。 [Stockfish 19](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19) |
| 皮卡鱼 2026-09-06 Windows／Android、`pikafish.nnue` | 引擎按 GPLv3 或更新版本，分发需提供对应源码。独立权重许可限合法用途，商业使用需授权。公开分享前需核对确切权重的再分发范围及目标用途。 [官方版本](https://github.com/official-pikafish/Pikafish/releases/tag/Pikafish-2026-09-06) · [权重许可](https://github.com/official-pikafish/Networks#nnue-license) |
| KataGo v1.18.1 Windows／Android、`model.txt.gz`、Windows DLL | KataGo 主程序按 MIT，g170 b6c96 权重按 CC0。Android 候选提供 Eigen、NDK 和其它编译依赖通知。Windows 本机 DLL 字节与官方 ZIP 一致，公开包仍需随包提供 bz2、OpenSSL、zlib、libzip 的相应通知，并核对所带 MSVC 运行时的再分发条件。 [KataGo 发布](https://github.com/lightvector/KataGo/releases/tag/v1.18.1) · [模型许可](https://katagotraining.org/network_license/) · [MSVC 再分发条款](https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files) |

二进制、权重与安装器保存在本机。Git 交付脚本、复跑说明和校验值。 [Android 正常应用 ID 的预览](android.md#正常应用-id-的四引擎本机预览)

### 本机安装验收

2026-12-04，Windows 11 x64，应用源码基线 `2e1d4b2`。四引擎 QA NSIS 静默安装到临时目录，独立安装项存在，原 Windows 安装项保持一致。安装后的 20 个引擎、权重和 DLL 与输入文件逐项核对 SHA-256，五份许可文件也已在包内检查。WebView2 开启离线模拟，以新档案打开五桌，使用安装目录中的真实引擎取得将棋 USI 评分和应手、Stockfish 黑方一步杀、皮卡鱼评分与应手、KataGo 九路 A9 限定搜索。生产前端构建通过，TypeScript 测试 293 项通过、3 项条件跳过，Rust 测试 26 项通过。普通 Windows 标识的四引擎包与单引擎包只做构建检查，以避免覆盖本机现有安装。未装 WebView2 的干净 Windows 环境仍待离线安装验证。

| 本轮 Windows NSIS 包 | SHA-256 |
| --- | --- |
| 四引擎离线包 | `c073731fef05f5171ea750349a103523807dd3477403b2f79fe9d9f8efa31048` |
| 四引擎 QA 离线包 | `98e0cd113ade8a665d50ef8b9d72a50ca72b39c4257f6c0cf1766ccf0a5843bf` |

## 基础对弈与棋谱回归

2026-12-04，Windows 11 x64，`26348f5` 的 Tauri Debug 构建。指定本机 Stockfish 后，TypeScript 290 项通过、1 项条件跳过，Rust 26 项通过。用隔离的 WebView2 档案断网实测将棋的续弈规则历史、围棋三种尺寸的 KataGo 应手和形势、国际象棋的 Stockfish 选档和棋谱试走、中国象棋的皮卡鱼选档、试走及实战推荐。日麻的三个赛制、比赛续局、排名与每日何切均有原生回归。引擎版本、资源和复跑命令见[各桌验收](roadmap/README.md)。

## 五棋桌集成验证

2026-12-04，Windows 11 x64，提交 `1b3ef83` 的 Tauri Debug 版。TypeScript 247 项和 Rust 26 项通过。使用原生 WebView2 验证五桌入口、桌牌和三种语言，覆盖 320／390／430 CSS px 竖屏。Stockfish 和皮卡鱼验证两种执棋方、暂停恢复与棋谱；围棋六课在 360 px 断网下验证；将棋 30 道诘题、10 门课和残局专项通过。新版 Windows 安装包待验收。 [五桌脚本](../../scripts/five-table-shell-windows-smoke.ts) · [将棋脚本](../../scripts/p3-windows-smoke.ts)

## 0.9.1 验证结果

2026-12-03，Windows 11 x64，构建提交 `8c5ac96`。精简 NSIS 包安装到临时目录，应用测试使用独立存档。

- 从本机棋谱的试走分支和外部 KIF、CSA 的正谱位置另开人机局。双方持驹可用，手番正确，CPU 可应手，原棋谱保留。已有未完人机局时可进入现有存档，重启仍可续下。 [续弈回归脚本](../../scripts/replay-continue-smoke.ts)
- YaneuraOu 复盘返回三条候选，候选可进入试走，切换手数和关闭分析会丢弃旧结果。同屏和人机对弈的形势分与下一手提示通过回归。
- 覆盖旧库收藏、组合筛选、单局删除与档案恢复。落子动画、残局 CPU 应手、诘将棋和离线首页入口通过回归。残局玩家的「提示下一手」仍待补齐。
- 本轮使用已有 WebView2 的 Windows 主机。完整离线包的首次干净系统安装仍待验收。

## 原交接检查

2026-12-03。Windows 源码已提供复盘分析和试走分支。本轮在 Mac 工作区完成 macOS 验证，Windows 实机和新安装包的结果待 Windows 构建机补上。开始前请拉取最新代码，并在记录中写明实际构建提交。

## 优先检查

- 构建并安装 Windows x64 包。打开本机棋谱和导入的 KIF、CSA，在正谱及试走分支确认「翻转棋盘」旁有「分析当前局面」。挑选有足够合法着法的局面，验证 YaneuraOu 候选、选择候选后进入试走、切换手数后刷新以及停止分析。内置引擎回退应显示一手。 [复盘检查脚本](../../scripts/replay-analysis-windows-smoke.ts)
- 区分同屏或人机对弈的「提示下一手」与残局练习中的 CPU 应手。残局玩家提示当前是功能缺口，确认两种对弈提示正常，并记录残局需要补齐的交互。 [对弈提示检查脚本](../../scripts/match-advice-windows-smoke.ts)
- 在安装版检查离线对弈、暂停续局、走子动画、本机棋谱收藏筛选和删除、JSON 备份恢复，以及 KIF、CSA 导入导出。已有 Windows 检查脚本覆盖多项流程。 [棋谱管理检查脚本](../../scripts/history-management-windows-smoke.ts) · [走子动画检查脚本](../../scripts/move-motion-windows-smoke.ts)

## 打包和环境

使用 `scripts/package-windows.ps1` 打包。完整和精简 NSIS 安装包分别在 `src-tauri/target/release/bundle/nsis/offline/` 和 `src-tauri/target/release/bundle/nsis/compact/`。本轮 Mac 工作区没有 Windows 制品，GitHub Releases 截至本次检查也没有发布 Windows 包。首次在未装 WebView2 的干净 Windows 环境离线安装仍待验证。 [Windows 打包说明](../../README.md#development)
