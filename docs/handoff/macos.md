# macOS 开发与验收交接

## 五桌版接手

2026-12-05。换到 Mac 后，从 GitHub 的 `main` 接手。五桌离线首版为 1.0.0，当前 1.1.0 增加了将棋、围棋、国际象棋和中国象棋的局域网好友对弈。Windows 已安装版与 Android 真机在同一 Wi-Fi 下完成了四桌双向短码找房、对弈、断线重连和棋谱归档，记录提交为 `8397d3a`。当前版本的 Mac 打包和原生验收均待执行。 [Windows 验收](windows.md) · [Android 真机验收](android.md#110-四桌局域网真机验收)

Android 真机已安装正式签名的四引擎 1.1.0，可以作为 Mac 联机测试的对端。Windows 与 Android 联机对端所需的安装包可从 GitHub Release 下载。Mac 从 `main` 构建 Universal `.app`，使用随包的 MaterialLv1 将棋引擎及本机配置的另外三个引擎。 [GitHub Release v1.1.0](https://github.com/Ray011116/dragon-kings-table/releases/tag/v1.1.0) · [Android 换包记录](android.md)

先准备 Xcode、Node.js、pnpm 和 Rust。已克隆仓库的 Mac 在仓库根目录执行以下命令。新机器先克隆仓库，再执行同一组命令。 [项目仓库](https://github.com/Ray011116/dragon-kings-table) · [macOS 构建说明](../../README.md#macos-development)

```bash
git switch main
git pull --ff-only
git rev-parse --short HEAD
uname -m
rustup target add aarch64-apple-darwin x86_64-apple-darwin
pnpm install --frozen-lockfile
pnpm test
pnpm build
cargo test --locked --manifest-path src-tauri/Cargo.toml
bash scripts/package-macos.sh
```

打包结果位于 `src-tauri/target/universal-apple-darwin/release/bundle/macos/`，包括 `Dragon King’s Table.app` 和 `Dragon-Kings-Table-1.1.0-macOS-universal.zip`。在仓库根目录核对原生程序架构、签名及局域网声明。

```bash
app="src-tauri/target/universal-apple-darwin/release/bundle/macos/Dragon King’s Table.app"
codesign --verify --deep --strict "$app"
lipo -archs "$app/Contents/MacOS/dragon-kings-table"
/usr/libexec/PlistBuddy -c 'Print :NSLocalNetworkUsageDescription' "$app/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Print :NSBonjourServices' "$app/Contents/Info.plist"
```

## 局域网联机验收

1. 用 Finder 启动打包后的 `.app`，与 Windows 1.1.0 或 Android 1.1.0 放在同一 IPv4 局域网。macOS 15 及以后首次使用时允许局域网访问，出现权限问题可在「系统设置 → 隐私与安全性 → 本地网络」检查。包内应声明 `_dkt-lan._tcp`。 [Apple 局域网权限说明](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)
2. 四桌逐一从「对弈 → 好友联机」建房。将棋用 `S`、围棋用 `G`、国际象棋用 `C`、中国象棋用 `X`，后面四位数字。访客只输入房间码，双方核对验证码、选择先后手并落子。交换房主设备复验。
3. 双方应用保持打开，短暂断开其中一台的 Wi-Fi，确认两端进入等待。恢复到原网络和地址后，确认双方回到同一局和同一手数并能继续走棋。再测双方同意悔棋、认输和双方本机棋谱。 [四桌联机规则](roadmap/p2p-multiplayer.md)
4. 同网短码找不到房间时，记录双方网段、Mac 局域网权限、防火墙提示，以及输入房主显示的直连地址能否加入。若房主地址更换，重建房间并重新配对。 [传输与断线机制](roadmap/lan-transport.md)

## 五桌原生功能验收

1. 启动 Universal `.app`，验证五桌各自的对弈、练习、棋谱，以及切桌后的菜单和窗口标题。设置里切换中、日、英和默认棋桌，重启复查。先在 Apple Silicon 原生执行，具备条件时再记录 Intel 或 Rosetta 的结果。
2. 将棋包自带 YaneuraOu MaterialLv1。首次运行后，在 `~/Library/Application Support/com.ray011116.dragon-kings-table/engines/` 配置适合 Mac 架构的 `stockfish`、`katago/katago` 和 `katago/model.txt.gz`、`pikafish/pikafish` 和 `pikafish/pikafish.nnue`。棋谱分析页会提示缺失文件的位置。分别验证人机应手、保存棋谱、打开复盘分析和试走。围棋同屏、人机新局和重开均为 19 路，另测旧小盘续局和棋谱。 [Stockfish 项目配置](roadmap/chess.md) · [KataGo 项目配置](roadmap/go.md) · [Pikafish 项目配置](roadmap/xiangqi.md)
3. 用隔离的测试数据验证旧棋谱、两种续局和备份恢复。换机时从设置的「本机档案」导出将棋与另外四桌的 JSON。围棋、国际象棋、中国象棋的独立人机续局仍在各自的 WebView 本机存储里，需要带走时先保存到棋谱，导入后可复盘。
4. 记录实际构建提交、macOS 版本、运行架构、引擎和权重版本、通过项及待复测项。将新结果补到本页。

同屏与人机回归包含悔棋、局势分析、下一手推荐和人机难度。复盘包含试走选边、对 CPU 续弈和撤回。将棋另验整局评分曲线、关键手跳转与从落子前续弈，以及「今日一局」手动抽取、同日上限、重启保留和打开原站，最后用原站单局导出文件测试导入。日麻验收东一局、东风、半庄和自选座位。 [首版范围](roadmap/table-product-plan.md#2026-12-05-首版收尾范围) · [分桌路线图](roadmap/README.md)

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
