# Windows 验证交接

2026-12-03。Windows 源码已提供复盘分析和试走分支。本轮在 Mac 工作区完成 macOS 验证，Windows 实机和新安装包的结果待 Windows 构建机补上。开始前请拉取最新代码，并在记录中写明实际构建提交。

## 优先检查

- 构建并安装 Windows x64 包。打开本机棋谱和导入的 KIF、CSA，在正谱及试走分支确认「翻转棋盘」旁有「分析当前局面」。挑选有足够合法着法的局面，验证 YaneuraOu 候选、选择候选后进入试走、切换手数后刷新以及停止分析。内置引擎回退应显示一手。 [复盘检查脚本](../../scripts/replay-analysis-windows-smoke.ts)
- 区分同屏或人机对弈的「提示下一手」与残局练习中的 CPU 应手。残局玩家提示当前是功能缺口，确认两种对弈提示正常，并记录残局需要补齐的交互。 [对弈提示检查脚本](../../scripts/match-advice-windows-smoke.ts)
- 在安装版检查离线对弈、暂停续局、走子动画、本机棋谱收藏筛选和删除、JSON 备份恢复，以及 KIF、CSA 导入导出。已有 Windows 检查脚本覆盖多项流程。 [棋谱管理检查脚本](../../scripts/history-management-windows-smoke.ts) · [走子动画检查脚本](../../scripts/move-motion-windows-smoke.ts)

## 打包和环境

使用 `scripts/package-windows.ps1` 打包。完整和精简 NSIS 安装包分别在 `src-tauri/target/release/bundle/nsis/offline/` 和 `src-tauri/target/release/bundle/nsis/compact/`。本轮 Mac 工作区没有 Windows 制品，GitHub Releases 截至本次检查也没有发布 Windows 包。首次在未装 WebView2 的干净 Windows 环境离线安装仍待验证。 [Windows 打包说明](../../README.md#development)
