# macOS 验证记录

2026-12-03，代码提交 `666e511`，版本 `0.6.2`，当前验证范围通过。Apple 平台的后续开发目标为 macOS。

## 已验证

- Universal `.app` 和 ZIP 打包成功，包含 `arm64` 和 `x86_64`，最低部署版本为 macOS 12。ZIP 解压后的本机签名通过检查。Apple 芯片原生运行和 Intel 的 Rosetta 运行均通过命令行引擎应手、评分和 SQLite 存档回滚检查。实际测试机为 Apple 芯片，系统为 macOS 27.2。
- 早先的 Mac 包在复盘中缺少「分析当前局面」。Tauri 打包传入 `darwin`，旧平台判断仅接受 `macos`。修正版的生产前端在无窗口浏览器中通过测试桥调用真实 YaneuraOu，验证了正谱和试走分支的三条候选、点选试走和停止分析。新版 ZIP 已重新打包并通过命令行检查。
- 44 项 TypeScript 测试和 12 项 Rust 测试通过。打包和复盘回归均以后台方式执行。本轮记录覆盖命令行、生产前端和引擎，macOS 原生界面的全量手工回归待后续补充。

## 构建和制品

- 从仓库根目录运行 `bash scripts/package-macos.sh`。输出目录为 `src-tauri/target/universal-apple-darwin/release/bundle/macos/`。 [构建说明](../../README.md#macos-development)
- 随包引擎为 **YaneuraOu V9.00 MaterialLv1**，使用棋子价值评估，随包附 GPL 许可和对应源码。Windows 和 Android 的 NNUE 预览使用各自的权重打包流程。
- 可转发 ZIP 使用本机签名。收件人首次打开时可能需要在「隐私与安全性」选择「仍要打开」。macOS 本机签名没有 iOS 免费描述文件的 7 天重装限制。 [Apple 打开指南](https://support.apple.com/zh-cn/102445)
