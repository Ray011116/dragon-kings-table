# Windows 验证交接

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
