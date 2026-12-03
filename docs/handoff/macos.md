# macOS 验证记录

## 五桌版接手

2026-12-04，Windows 和 Android 的五桌整包已验证，受验构建提交为 `1b3ef83`。切换到 Mac 后从 GitHub `main` 拉取，记录 `git rev-parse --short HEAD` 和 `uname -m`。本轮的 macOS 原生验证待执行。

```bash
pnpm install --frozen-lockfile
pnpm test
pnpm build
cargo test --locked --manifest-path src-tauri/Cargo.toml
bash scripts/package-macos.sh
```

1. 启动 Universal `.app`，验证五桌各自的对弈、练习、棋谱，以及切桌后的菜单和窗口标题。设置里切换中、日、英和默认棋桌，重启复查。先在 Apple Silicon 原生执行，具备条件时再记录 Intel 或 Rosetta 的结果。
2. 将棋包自带 YaneuraOu MaterialLv1。首次运行后，桌面外置引擎的本机目录为 `~/Library/Application Support/com.ray011116.dragon-kings-table/engines/`。放置可执行的 `stockfish`、`katago/katago` 和 `katago/model.txt.gz`、`pikafish/pikafish` 和 `pikafish/pikafish.nnue`。外置文件应对应 Mac 架构，路径可用棋谱分析页显示的缺失提示复核。分别走一手人机、保存棋谱、启动局面分析并试走候选。围棋人机为九路。
3. 用隔离的测试数据验证旧棋谱、两种续局和备份恢复。换机时从设置的「本机档案」导出将棋与另外四桌的 JSON。围棋、国际象棋、中国象棋的独立人机续局仍在各自的 WebView 本机存储里，需要带走时先保存到棋谱，导入后可复盘。
4. 若从另一台机器接开发，优先按本页复测 Mac，再接着做将棋的围玉与居飞车对振飞车课程，以及其他桌的逐手分析和练习扩充。 [将棋教程](roadmap/shogi-curriculum.md) · [五桌开发路线图](roadmap/README.md)

## 历史验证

2026-12-03，代码提交 `666e511`，版本 `0.6.2`，当前验证范围通过。Apple 平台的后续开发目标为 macOS。

## 已验证

- Universal `.app` 和 ZIP 打包成功，包含 `arm64` 和 `x86_64`，最低部署版本为 macOS 12。ZIP 解压后的本机签名通过检查。Apple 芯片原生运行和 Intel 的 Rosetta 运行均通过命令行引擎应手、评分和 SQLite 存档回滚检查。实际测试机为 Apple 芯片，系统为 macOS 27.2。
- 早先的 Mac 包在复盘中缺少「分析当前局面」。Tauri 打包传入 `darwin`，旧平台判断仅接受 `macos`。修正版的生产前端在无窗口浏览器中通过测试桥调用真实 YaneuraOu，验证了正谱和试走分支的三条候选、点选试走和停止分析。新版 ZIP 已重新打包并通过命令行检查。
- 44 项 TypeScript 测试和 12 项 Rust 测试通过。打包和复盘回归均以后台方式执行。本轮记录覆盖命令行、生产前端和引擎，macOS 原生界面的全量手工回归待后续补充。

## 构建和制品

- 从仓库根目录运行 `bash scripts/package-macos.sh`。输出目录为 `src-tauri/target/universal-apple-darwin/release/bundle/macos/`。 [构建说明](../../README.md#macos-development)
- 随包引擎为 **YaneuraOu V9.00 MaterialLv1**，使用棋子价值评估，随包附 GPL 许可和对应源码。Windows 和 Android 的 NNUE 预览使用各自的权重打包流程。
- 可转发 ZIP 使用本机签名。收件人首次打开时可能需要在「隐私与安全性」选择「仍要打开」。macOS 本机签名没有 iOS 免费描述文件的 7 天重装限制。 [Apple 打开指南](https://support.apple.com/zh-cn/102445)
