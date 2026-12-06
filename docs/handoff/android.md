# Android 验证交接

正式 APK 签名、当前候选的对应源码及公开分发所需的权重许可见 [1.1.0 发布核对](release-v1.1.0.md)。

2026-12-05，正式签名的四引擎 1.1.0 APK 已在荣耀 PNM-AN10（Android 17、ARM64、4 KiB 页）安装并冷启动。应用 ID 为 `com.ray011116.dragon_kings_table`，版本代码 `1001000`。启动确认后移除了旧 `.lanphoneqa` 安装，保留了该隔离包的本机数据。此前四桌联机专项仍以隔离测试包记录为准。

## 1.1.1 每日来源修复

荣耀 PNM-AN10（Android 17、ARM64、4 KiB 页）使用原签名和应用 ID 覆盖安装。验证每日七题含 15 手，今日一局手动抽取、同日限制、原站单局 URL 和重启后保留。设备与数据迁移记录见[将棋交接](roadmap/shogi.md#111-每日来源迁移)。

## 1.1.0 四桌局域网真机验收

2026-12-05，以荣耀 PNM-AN10（Android 17、API 37、ARM64、4 KiB 页）和 Windows 11 的 1.1.0 已安装版在同一 Wi-Fi 实测。手机通过系统弹窗允许局域网访问。将棋、围棋、国际象棋和中国象棋均分别由电脑、手机建房，另一端只输短码发现房间，双方确认连接验证码后开局。

每桌两个方向均实际落子、同意悔棋并重下该手。用 USB 控制手机关闭 Wi-Fi，确认两端显示等待，再恢复 Wi-Fi。双方回到同一局和同一手数，可以继续落子；认输后两端都能打开本机棋谱。结束后确认手机 Wi-Fi 已恢复。

真机使用 `a1fb348` 的隔离标准 Debug 包，应用 ID `com.ray011116.dragon_kings_table.lanphoneqa`，保留了正常应用和已有棋谱。APK 位于 `src-tauri/target/p7/Dragon-Kings-Table_1.1.0_Android_ARM64_lanphoneqa-a1fb348-debug.apk`，SHA-256 为 `8f3c8e5f3b0930b5b8207f1cbb2c4c779a52bcf1dc5880b77ccac5735d2ec33d`。本轮验证同一 Wi-Fi 下的短时断开与恢复。手机热点和更换网络地址的场景留待另测。

复验时准备已安装的 Windows EXE 路径 `$exe`、ADB 路径 `$adb` 和 USB 真机序列号 `$serial`。脚本会短暂断开并恢复所选手机的 Wi-Fi。

```powershell
$env:DKT_LAN_SMOKE_PHYSICAL = '1'
$env:DKT_LAN_SMOKE_ANDROID_HOST = '0'
pnpm exec tsx scripts/lan-friends-smoke.ts $exe $adb $serial com.ray011116.dragon_kings_table.lanphoneqa
$env:DKT_LAN_SMOKE_ANDROID_HOST = '1'
pnpm exec tsx scripts/lan-friends-smoke.ts $exe $adb $serial com.ray011116.dragon_kings_table.lanphoneqa
```

## 1.1.0 四引擎 Release 安装验证

正常应用 ID `com.ray011116.dragon_kings_table`，版本号 1.1.0，版本代码 1001000，启动器名称「竜王の卓」。用 `scripts/package-android-engine.ps1 -Release` 同包构建 YaneuraOu、KataGo、Stockfish 和皮卡鱼。签名和 16 KiB 包内对齐静态检查通过。

测试签名制品位于 `src-tauri/target/p7/Dragon-Kings-Table_1.1.0_Android_ARM64_four-engines-release-test-signed.apk`，SHA-256 为 `9e64812cc2b48b7615ea1c9e579b90c2a80a59d14e2502f67d05019005ba4a97`。Android 17 x86_64 模拟器以 ARM64 转译安装新版 Release，覆盖同签名的 1.1.0 Debug，保留默认围棋桌和局域网授权，并实际创建与关闭了围棋房间。Windows 与 Android 模拟器的四桌对弈回归使用标准 Debug 包。此 Release 包的真机覆盖升级和实体 16 KiB 页验收待执行。 [四桌联机测试](roadmap/p2p-multiplayer.md#验收记录)

## 2026-12-05 首版收尾模拟器回归

Android 17 x86_64 模拟器以 ARM64 转译运行 `7120c08` 的标准隔离 Debug 包，应用 ID 为 `com.ray011116.dragon_kings_table.rollingqa`。断网验证将棋关键手手动和人机复练、报告与正谱保留、银冠拆围，以及围棋终局数子。国际象棋、中国象棋和日麻的离线练习同时回归。实体手机与 macOS 本轮留待统一验收。

APK 位于 `src-tauri/target/p7/Dragon-Kings-Table_Android_ARM64_rollingqa-7120c08-debug.apk`，SHA-256 为 `47805fdb6620ce1b2052e0e986e2c4b0d2a440b01c6e96bc47b80b471a1407cb`。用 `scripts/shogi-game-analysis-android-smoke.ts` 和 `scripts/android-practice-smoke.ts` 复验。

最终功能提交 `25042ad` 的标准隔离 APK 通过五桌导航、三语言、默认桌恢复、系统返回、断网人机、围棋 19 路同屏和棋谱回放。360 像素宽竖屏断网走完将棋新课及围棋终局数子、先后手官子和十九路布局，验证放大棋盘后可点到远角。用 `scripts/five-table-android-smoke.ts` 与 `scripts/android-practice-smoke.ts` 复验。

最终测试包应用 ID 为 `com.ray011116.dragon_kings_table.rollingfinalqa`，位于 `src-tauri/target/p7/Dragon-Kings-Table_Android_ARM64_rollingfinalqa-25042ad-debug.apk`，SHA-256 为 `74b487a23e5d4c83cad91cb3b38da64f09b10b59438b07523a85d9913cef893d`。

## 2026-12-05 四引擎真机回归

荣耀 PNM-AN10，Android 17、ARM64、4 KiB 页，原生 WebView 竖屏视口为 360 × 806。使用提交 `241e3f3` 构建独立 Debug 包 `com.ray011116.dragon_kings_table.dec05qa`，应用名为「竜王の卓」。签名已核对。正常安装的应用 ID 和存档均未写入。

- **将棋。** 从真实在线目录手动抽取一局，核对同日限制、重启、跨天未抽时保留，以及系统浏览器收到对应单局链接。KIF、CSA 使用本机样本验证导入。YaneuraOu 断网完成六手整局分析，进后台后暂停，回来继续。曲线标出第 3 手，可从落子前续弈。回到原谱和重新进棋谱库后，报告与原谱均可读。
- **围棋。** 19 路人机通过标准与入门难度，KataGo 实战与复盘返回目差、胜率及合法推荐。旧 9 路 SGF 可打开、分析、选边对 CPU 试走并恢复整局报告。同屏停着、标死子与悔棋通过。
- **国际象棋和中国象棋。** Stockfish 和皮卡鱼验证人机应手、同屏与人机分析和推荐。棋谱复盘、选边试走、悔棋及既有导入通过。另测国际象棋翻转棋盘与当前 FEN，以及中国象棋编号 ICCS 和红黑方走法比较。
- **日本麻将。** 验证东一局、东风、半庄、西家开局由 CPU 先行动、取消覆盖、切桌回来恢复牌局、轮庄、终场排名与两种赛制归档读取。
- **离线练习。** 覆盖将棋诘题与全套教学（含中飞车、三间飞车）、围棋征子与引征、中国象棋和国际象棋基础练习，以及日麻原有练习入口。

隔离制品为 `src-tauri/target/p7/Dragon-Kings-Table_Android_ARM64_four-engines-dec05qa-241e3f3-debug.apk`，SHA-256 为 `5c2c27ca3375385856d741c916ede5975fec7438cd88342c71e25fb6c97295df`。用 `scripts/android-shogi-public-game-smoke.ts`、`scripts/shogi-game-analysis-android-smoke.ts --native`、`scripts/android-engine-play-smoke.ts`、`scripts/android-replay-smoke.ts`、`scripts/android-local-play-smoke.ts`、`scripts/android-practice-smoke.ts` 和 `scripts/android-mahjong-match-smoke.ts` 复验。各脚本前三个位置参数均为 ADB 路径、设备序列号和 QA 应用 ID，额外开关放最后。

发版待验为正常应用 ID 的覆盖升级、16 KiB 页设备兼容、长局资源及高字号布局。ShogiGame 原站实际导出文件后再导入，以及五桌 macOS 原生验收仍待执行。

## 将棋整局分析模拟器回归

2026-12-04，`c59aa40` 的隔离标准测试包在 Android 17 模拟器上通过新回归。断网由内置 Worker 分析六手，在第二手后切到后台，返回后完成。第 3 手仍跳到落子前并可续弈。回到原谱后再回列表、重新打开同一个棋谱，评分曲线和六条评分全部保留。

隔离包的应用 ID 为 `com.ray011116.dragon_kings_table.replayqa`，位于 `src-tauri/target/p7/Dragon-Kings-Table_Android_ARM64_standard-replayqa-c59aa40-debug.apk`，SHA-256 为 `98bac99cc762b90a5d1450a2f055ef33aa39009999d4415f93d478c1bf67f3ac`。包签名验证通过。源工作树的正常应用 ID 与普通 APK 已恢复为测试前状态。更新构建的原生引擎真机结果见上节。

2026-12-04，Android 17 x86_64 模拟器以 ARM64 转译运行 `14675de` 的标准 Debug APK，使用离线 Worker。测试整局六手，第一手后切后台暂停，回前台续完。核对先手视角曲线、关键手跳转、选第 3 手在落子前续弈、保留前两手作为规则历史，以及返回后报告和原谱仍在。五桌基础导航、三种语言及离线人机也通过。实体 ARM64 的新构建、原生整局分析和长局资源统一待验。 [整局分析回归](../../scripts/shogi-game-analysis-android-smoke.ts)

## 正常应用 ID 的四引擎本机预览

在独立工作树构建普通包和四引擎预览。YaneuraOu 使用 `scripts/build-android-engine.ps1` 生成的 V9.00 ARM64 程序和本机 Suisho5。Stockfish 与皮卡鱼传入已核对的官方归档。KataGo 使用 v1.18.1 Eigen ARM64 的构建产物目录。

```powershell
pnpm install --frozen-lockfile
pnpm tauri android init --skip-targets-install
pnpm tauri android build --debug --target aarch64 --apk
$manifest = Get-Content "$candidate/manifest.json" -Raw | ConvertFrom-Json
./scripts/package-android-engine.ps1 -Engine $yaneuraOuArm64 -Weights $suisho5 `
    -StockfishArchive $stockfishArchive -PikafishArchive $pikafishArchive `
    -KataGoEngine "$candidate/katago" -KataGoEngineSha256 $manifest.binarySha256 `
    -KataGoWeights "$candidate/model.txt.gz" -KataGoLicense "$candidate/licenses"
```

普通包在 `src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`，四引擎预览在 `src-tauri/target/p7/Dragon-Kings-Table_Android_ARM64_YaneuraOu-Stockfish-Pikafish-KataGo-debug.apk`。两个包均使用 `com.ray011116.dragon_kings_table` 和本机 Debug 签名。许可缺口见 [公开分发资源核对](windows.md#资源来源及公开分发前的核对)。

2026-12-04 在 Windows 11 x64 构建下列 APK，功能基线为 `14675de`。两者验签通过，声明 ARM64，应用名为「竜王の卓」。标准包已完成上述模拟器回归。四引擎预览适合在 ARM64、4 KiB 页真机验收，仍待在该环境验证本轮功能和覆盖升级。

| APK | 大小（字节） | SHA-256 |
| --- | ---: | --- |
| 标准 | 197,244,211 | `60c6fc67b898cba42e94ff961c1b5adf2ccaeafffb2c768bd41250c242559d16` |
| 四引擎预览 | 234,312,510 | `d0fdd7398b3b6fa5b70b73466471035e648986e7894bb7f43a3601b0996ea015` |

## 五桌桌面功能真机对照

2026-12-04，在 PNM-AN10（Android 17，ARM64，4 KiB 页）上验收 `f4a345c` 的标准和四引擎 Debug QA 包，实际竖屏为 360 × 806 CSS px。两个 QA 包分别使用独立应用 ID 后缀 `.fullstdqa` 与 `.fullqa`，原有应用和存档独立。标准包 SHA-256 为 `fe2a6cc978d1f1b4aa7eac3bd548536f1ce8a815565e3761a1c0496baceb7381`，四引擎包 SHA-256 为 `a64b49eed7aa1d330d42bdfcaf5eda2f39ff2187b25976466df828ed6ef7e88c`。

| 范围 | 真机验收结果 |
| --- | --- |
| 公共 | 五桌切换、中日英与桌牌、默认桌子在重启后保留，系统返回和竖屏边角触控。标准包五桌离线应手和规则入口通过 |
| 备份 | 通过 Android 系统文件选择器分别导出、再次选择和预览将棋档案、四桌备份。确认合并后，恢复了一条测试将棋及其收藏和一条测试围棋归档 |
| 将棋 | 同屏计时、YaneuraOu 形势分与建议、单步悔棋；Worker 和原生复盘均出建议。收藏、KIF 与 CSA 粘贴导入、分支撤回及从分支接电脑通过。原生续弈还测旋转、后台停钟、重启续局和历史保留 |
| 将棋训练与棋谱文件 | 规则课与战术课全部按内置步骤完成，五个残局提示通过。诘将棋验证提示、解答和错题复练。当天七道在线每日题取得成功，断网后仍能看答案。系统文件选择器完成 UTF-8 KIFU、Shift-JIS KIF 及两版 CSA 的导出再导入 |
| 围棋 | 实测 9／13／19 路人机、同屏停着、死子确认与撤回；SGF 导入、原谱搜索和实走比较、选边与 KataGo 试走、撤回暂停与继续。九路六门教学通过 |
| 国际象棋 | 同屏与人机撤回；Stockfish 应手、实战形势和推荐、PGN/FEN 导入、棋谱分析和比较、选边试走与撤回。规则课与三道战术残局的提示、解答、升变和重试通过 |
| 中国象棋 | 同屏与人机撤回；皮卡鱼应手、实战形势和推荐、ICCS 导入、归档分析、选边试走和撤回，移除棋谱的取消与确认。每日杀局、解将、残局和规则训练通过 |
| 日本麻将 | 三种开局、东风局跨局续局换庄、实际 CPU 应手、东风局与南风局终场排名、SQLite 归档中的决策前后回放。每日何切和既有离线何切、何鸣、规则训练通过 |

当轮真机通过将棋单局面分析和一条候选，后续版本的整局分析见本页首节。该设备未覆盖 16 KiB 页或长时间搜索的内存与发热。 [后续执行计划](roadmap/table-product-plan.md#真机验收后的执行顺序)

复测用独立 APK。以下命令的第二个参数是真机序列号，第三个参数是 QA 应用 ID；测试写入合成棋谱、开局数据和本机进度。

- 公共和 Worker 用 `pnpm exec tsx scripts/five-table-android-smoke.ts <adb> <serial> <标准QA包名> com.ray011116.dragon_kings_table.MainActivity`。
- 引擎版对弈、复盘、训练与日麻赛制用 [同屏对弈](../../scripts/android-local-play-smoke.ts)、[复盘](../../scripts/android-replay-smoke.ts)、[训练](../../scripts/android-practice-smoke.ts)和[日麻赛制](../../scripts/android-mahjong-match-smoke.ts)。每日题联网再离线在训练脚本末尾加 `--published-daily`。
- 将棋续弈用 `pnpm exec tsx scripts/replay-continue-smoke.ts --android <adb> <serial> --package <引擎QA包名>`。系统文件选择器用 [存档与棋谱导入导出](../../scripts/android-archive-smoke.ts)，加 `--records` 验证棋谱文件。

## 三引擎预览包真机验收

2026-12-04，在 PNM-AN10（Android 17，原生 ARM64，4 KiB 内存页）安装下节的三引擎调试包。通过 360 × 806 CSS px 的竖屏 WebView 串行触控，测试时 WebView 离线。手机上原有的独立 QA 包与存档保持原样。

| 游戏 | 原生应手 | 局势分析和下一手 |
| --- | --- | --- |
| 围棋 | KataGo v1.18.1 Eigen 和 g170 b6c96。执黑在 9、13、19 路分别落中心，白方应手约 0.83、0.91、2.29 秒 | 同屏和三种尺寸人机均返回黑方目差、胜率、128 visits 与合法棋盘标记。19 路人机样例为黑方 −3.8 目、43.2% |
| 国际象棋 | Stockfish 19。标准档、执白，`1.e4` 后电脑用 `1...c5` 应手，约 0.59 秒 | 同屏和人机均显示行棋方视角、分数及起落点。人机样例为白方 `≤+37 cp`，推荐 `Nf3` |
| 中国象棋 | Pikafish 2026-09-06 和同版 NNUE。标准档、执红，炮二平五后电脑合法应手，约 0.60 秒 | 同屏和人机均显示红方视角、评分候选和棋盘起落点。人机样例推荐马八进七，`+29 cp` |

以上用时从触控到着法入档，只代表该轮样例。三桌的分析前后续局完全一致。独立 IPC 检查也确认三项能力为 `true`，并通过 KataGo 的 A9 限定搜索及 Stockfish 的 `d7d5` 限定搜索。首次启动搜索后，手机上的 KataGo 和皮卡鱼缓存权重 SHA-256 与包内校验值一致。16 KiB 设备、长局发热、归档复盘界面与后台取消留待平台专项。

```powershell
pnpm exec tsx scripts/android-engine-ipc-smoke.ts <adb> <真机序列号> com.ray011116.dragon_kings_table katago available
pnpm exec tsx scripts/android-engine-ipc-smoke.ts <adb> <真机序列号> com.ray011116.dragon_kings_table stockfish available
pnpm exec tsx scripts/android-engine-ipc-smoke.ts <adb> <真机序列号> com.ray011116.dragon_kings_table pikafish available
pnpm exec tsx scripts/android-engine-play-smoke.ts <adb> <真机序列号> com.ray011116.dragon_kings_table
```

触控脚本从空的调试包存档开始，并写入三种练习用对局。 [真机界面脚本](../../scripts/android-engine-play-smoke.ts)

## 最新五桌调试包

2026-12-04，构建源 `13dd0c4`。标准包和三引擎包均通过 APK v2 签名校验，应用名为「竜王の卓」，目标 ABI 为 `arm64-v8a`。

| 调试 APK | 大小（字节） | SHA-256 |
| --- | ---: | --- |
| 标准 | 197,240,115 | `ff20137feb96132ae5f73aa80b14e696b26d8e781c59157fed3c51ee5d959cb3` |
| Stockfish、皮卡鱼与 KataGo | 204,119,828 | `1426557a80e9c33061f09bedac61f8c193f95d12b61c639a2b4bfab23cc633ab` |

两包均在 Android 17 x86_64 转译模拟器的 360 × 800 CSS px 视口通过同一套离线回归。覆盖导航与语言、四种棋的人机悔棋和继续、将棋 Worker 复盘推荐与试走、围棋续局与棋谱、日麻赛制与每日何切。三项原生引擎能力查询均返回 `false`，围棋、国际象棋和中国象棋的基础电脑均可应手。三引擎包的 KataGo ELF 与可复现候选的 SHA-256 一致。Windows 同版用真实 KataGo 验证 9／13／19 路的实战分析和原生 IPC，完整 TypeScript 299 项及 Rust 26 项通过。

4 KiB 页实体 ARM64 的对局、首次离线搜索和缓存见上节。当前打包的 Stockfish 与皮卡鱼要求 4 KiB 页，KataGo 构建设定支持 4 KiB 和 16 KiB 页。 [五桌 Android 回归](../../scripts/five-table-android-smoke.ts) · [引擎 IPC 回归](../../scripts/android-engine-ipc-smoke.ts)

## 基础对弈模拟器回归

2026-12-04，基线 `9ce7c5f`。Android 17、x86_64 模拟器通过系统 ARM64 转译运行调试 APK，WebView 411 × 914 CSS px。标准包 SHA-256 为 `78c7d5d20fe1addf6d41e563c1feb6961d8ee50a05fb8d71e51c52ac40d0f93d`，大小 234,678,658 字节。通过只读模拟器会话安装并模拟 WebView 离线。

- 围棋验证 13 路人机、悔棋后暂停、显式继续和 SQLite 棋谱。国际象棋、中国象棋、将棋也验证人机撤回一手后显式继续。
- 日麻验证三种赛制的选择入口、半庄开局和每日何切作答。手机真机、正式升级与原生棋类引擎性能仍待单独复验。
- [回归脚本](../../scripts/five-table-android-smoke.ts)使用独立测试档案，自清空的调试应用或独立 QA 包启动。命令参数依次为 adb 路径、设备序列号、包名和可选 Activity。

同一模拟器另用 `6bd81dc` 的标准 ARM64 APK 通过将棋复盘的离线 Worker 分析，核对先手视角、采用推荐、撤回试走及原谱返回手数。标准包的 Stockfish 能力查询返回 `false`。该 APK 的 SHA-256 为 `10a177fb63c165ccc1235d860af9582a052927452e8415e39b8bcb4bc6f60165`。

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

## 优先检查

- 在原生 ARM64 设备上分别安装标准 APK 和引擎预览。从本机棋谱及导入的 KIF、CSA 进入将棋复盘，验证单局面评估和推荐。检查切换手数、进入与退出分支、旋转屏幕和切到后台时的取消行为。将棋整局分析仍为桌面入口。
- 分别验证将棋人机对局、残局 CPU 应手和玩家侧「提示下一手」。标准 APK 走 TypeScript Worker，含 YaneuraOu 的预览可使用 V9.00，原生搜索失败后继续使用 Worker。 [Android 引擎检查脚本](../../scripts/p7-android-engine-smoke.ts)
- 在两种 APK 上回归安装或升级、暂停续局和旋转、棋谱收藏筛选、删除、JSON 恢复、KIF 与 CSA 导入导出。每日题检查断网缓存和恢复联网后的重试。历史真机结果可以作为参考，本轮请补上新 APK 的结果。 [既有 Android 真机记录](../../README.md#current-milestone--p6-data-portability)

## 构建和制品

标准 APK 用 `pnpm tauri android build --debug --target aarch64 --apk`。ARM64 原生引擎预览用 `scripts/build-android-engine.ps1` 和 `scripts/package-android-engine.ps1` 生成，输出在 `src-tauri/target/p7/`。交接新 APK 时注明使用的引擎、设备和系统版本。 [Android 构建说明](../../README.md#android-development)

## ARM64 Stockfish 原生预览

初始化 Tauri Android 工程后，可依次构建普通包、Stockfish 预览和双引擎预览。脚本暂存 Kotlin 桥、引擎和许可文件，构建结束或失败时恢复 Gradle 配置和原来的普通 APK。普通构建与预览构建应在同一工作树串行执行，或分别在两个工作树进行。

```powershell
pnpm tauri android build --debug --target aarch64 --apk
./scripts/package-android-engine.ps1 -Stockfish
./scripts/package-android-engine.ps1 -StockfishArchive <已下载的官方归档路径>
./scripts/package-android-engine.ps1 -Stockfish -Engine <YaneuraOu路径> -Weights <将棋权重路径>
```

两种单引擎构建方式任选一种。无本地归档参数时，脚本下载官方发布件并缓存在 `src-tauri/target/p7/`。预览为同目录的 `Dragon-Kings-Table_Android_ARM64_Stockfish-debug.apk`，双引擎预览为 `Dragon-Kings-Table_Android_ARM64_YaneuraOu-Stockfish-debug.apk`。预览沿用应用 ID `com.ray011116.dragon_kings_table`。普通 APK 由 Tauri 写入 `app-universal-debug.apk`。 [打包脚本](../../scripts/package-android-engine.ps1)

- 官方 Stockfish 19（`sf_19`），对应源码提交 `edb0d9db6731067ec50ce619ff372b463bc4dd5d`。归档 SHA-256 为 `ebb24051aa4a222b4daaf049b882ecf1163d370c128fe02316602643f4d5e426`，原生可执行文件为 `ffd8fc2004d3d19f9fdab95d84c92709aea92e8d3af405eda0b281b23cf1daf8`。内置 `nn-1a298aa575a0.nnue` 的 SHA-256 为 `1a298aa575a085434d29027978dc36867fe9c5bcea9376654b7a8eba1e52dfc2`。 [官方归档](https://github.com/official-stockfish/Stockfish/releases/download/sf_19/stockfish-android-arm64-universal.tar.gz) · [对应源码](https://github.com/official-stockfish/Stockfish/tree/edb0d9db6731067ec50ce619ff372b463bc4dd5d)
- APK 的 `assets/dkt-stockfish/` 含 GPLv3、作者名单、版本、哈希及官方对应源码地址。公开分发含引擎的制品时，同时提供上述官方归档中的对应源码与构建脚本，并按 GPLv3 保留许可和署名。双引擎分发还需满足所用 YaneuraOu 及其权重的分发条款。 [Stockfish 分发条款](https://github.com/official-stockfish/Stockfish/tree/sf_19#terms-of-use)
- Gradle 为预览包启用原生库提取。安装后 Kotlin 桥只从 `ApplicationInfo.nativeLibraryDir` 定位固定名 `libdkt_stockfish.so`，Rust 以该路径启动可执行文件。Android 10 起限制从应用可写主目录执行程序。Stockfish 从 ELF 内部加载 NNUE。官方 ELF 含 4 KiB 对齐的 `PT_LOAD` 段，能力查询会在非 4 KiB 页系统返回 `false`。 [Android 执行限制](https://developer.android.com/about/versions/10/behavior-changes-10) · [16 KiB 页要求](https://developer.android.com/guide/practices/page-sizes)

### IPC 与复用

- `invoke<boolean>("chess_stockfish_available")` 查询当前是否能定位引擎。普通 Android 构建返回 `false`。ARM64 预览检查设备首选 ABI、安装路径、执行权限及页大小。Windows/macOS 查询既有的用户引擎目录和应用资源路径。查询本身不启动进程，调用方仍需处理实际搜索失败。
- `invoke<string[]>("chess_review_search", { initialFen, moves, searchMove })` 支持现有分析、人机和逐手对照调用。可省略 `searchMove`。输入是起始 FEN 和 UCI 坐标着法历史。现有预算为单线程、16 MiB 哈希、MultiPV 1、30,000 节点，评分按当前行棋方解释。并发 Stockfish 请求沿用单进程限制。Android 业务入口由棋桌接线后开放。
- Kotlin 的 `installedProgram` 可供其他固定名的 APK 原生程序复用。现有 Rust UCI 进程管理可供 Pikafish 使用，象棋适配器继续负责 ICCS 和权重。KataGo 可共享安装路径与子进程退出清理，仍用带请求 ID 的 JSON 分析协议。需要独立权重或配置的引擎可按版本和哈希把数据放在应用缓存内，沿用将棋权重准备的做法。 [Kotlin 桥](../../src-tauri/android/AndroidEnginePlugin.kt) · [Rust 定位](../../src-tauri/src/android_engine.rs) · [UCI 进程](../../src-tauri/src/usi.rs)

### 验证

2026-12-04 在 Windows 11 x64、Android Studio JBR、SDK 37 和 NDK 30.0.16248370 构建了 ARM64 Debug 普通包、Stockfish 包、Stockfish 与 YaneuraOu 双引擎包，并在预览构建后重建普通包。三种 APK 的签名和架构通过检查。两种预览的清单启用了原生库提取，包内 Stockfish 文件与官方 ELF 逐字节一致，内嵌 NNUE 与 Windows 官方引擎导出的网络逐字节一致。错误归档被拒绝，暂存插件被清理，Gradle 与前次普通 APK 哈希保持一致。普通包 SHA-256 为 `6a48290664620e463713327083b77b3995e293946cfccdc976374707ad2bc54f`，Stockfish 包为 `18020ad0abefd5efc7f95e2910443b2e7a5c36b7c703d6ab0a3382f353660624`，双引擎包为 `a7888b286ed98d7f07f38f850a2bed185b87f1c79ba6503815f87846cbb5ca57`。

Windows WebView2 以官方 Stockfish 19 通过原生 IPC 回归，覆盖缺文件时报错、复制引擎后能力变更、黑方一步杀、限定着法和删除引擎后降级。前端编译通过，TypeScript 测试 244 项通过、1 项条件跳过，Rust 测试 26 项通过。

Android 17 x86_64 模拟器通过 ARM64 转译成功安装预览包，原生目录里有可执行文件，但该 ELF 在转译下直接运行返回 139。预览只在首选 ABI 为 `arm64-v8a` 且页大小为 4 KiB 的设备启用。在这类实体设备补测冷启动 UCI、断网推荐、限定搜索、杀进程后重新启动，以及应用内对弈和复盘。普通包已验证能力查询返回 `false`，四桌基础 CPU 可用。

含 ABI 检查的 Stockfish 预览在同一模拟器安装通过，能力查询返回 `false`。Windows 与 Android 的验证脚本分别为 `pnpm exec tsx scripts/chess-stockfish-windows-smoke.ts <官方 stockfish.exe 路径>` 与 `pnpm exec tsx scripts/android-engine-ipc-smoke.ts <adb> <序列号> <包名> stockfish <available 或 absent>`。

## ARM64 皮卡鱼原生预览

用同一个 Android 打包脚本选择皮卡鱼。普通 APK 继续用 `pnpm tauri android build --debug --target aarch64 --apk`。预览脚本在结束后会恢复普通 APK 和 Gradle 配置。同一工作树中请串行执行构建。

```powershell
./scripts/package-android-engine.ps1 -Pikafish
./scripts/package-android-engine.ps1 -PikafishArchive <官方Pikafish.2026-09-06.7z路径>
./scripts/package-android-engine.ps1 -Stockfish -Pikafish
```

前两行为单引擎构建的两种方式。预览输出为 `src-tauri/target/p7/Dragon-Kings-Table_Android_ARM64_Pikafish-debug.apk`，也可组合 Stockfish 或 YaneuraOu。预览沿用普通包的应用 ID `com.ray011116.dragon_kings_table`。 [打包脚本](../../scripts/package-android-engine.ps1)

- 固定官方 `Pikafish-2026-09-06` 及源码提交 `4c17cee11f888ae1d48a9494f2e2239f019f0a1f`。归档、`Pikafish-Android-arm64-universal` 和 `pikafish.nnue` 分别核对 SHA-256。APK 含 GPLv3 引擎许可、作者名单、对应源码地址及独立的 NNUE 许可。商业使用权重须获许可。 [官方归档](https://github.com/official-pikafish/Pikafish/releases/download/Pikafish-2026-09-06/Pikafish.2026-09-06.7z) · [固定版本源码](https://github.com/official-pikafish/Pikafish/tree/4c17cee11f888ae1d48a9494f2e2239f019f0a1f) · [权重许可](https://github.com/official-pikafish/Networks#nnue-license) · [固定哈希](roadmap/xiangqi.md#官方引擎与权重)
- 可执行文件安装为 `nativeLibraryDir/libdkt_pikafish.so`。首次搜索从签名 APK 读取约 50.7 MB 权重，流式核对 SHA-256 与长度后替换应用缓存 `dkt-pikafish/pikafish.nnue`，再将绝对路径传给 UCI `EvalFile`。后续按缓存大小及校验记录复用文件。将棋和象棋共用 Kotlin 权重准备函数，各用自己的缓存目录，进程入口都来自 APK 原生安装目录。官方 ELF 有 4 KiB 对齐的 `PT_LOAD` 段，非 4 KiB 页系统返回不可用。 [Android 页大小要求](https://developer.android.com/guide/practices/page-sizes)
- 新增 `invoke<boolean>("xiangqi_pikafish_available")`。Android 检查设备首选 ABI、安装后的程序、执行权限、页大小及 APK 中的权重资源，查询过程不解包权重、不启动进程。普通 APK 返回 `false`。Windows/macOS 检查既有引擎目录中的程序与权重。业务 UI 由统筹接线，查询或搜索失败可使用现有基础电脑。
- `invoke<string[]>("xiangqi_review_search", { moves, requestId })` 保持原接口。使用标准起局、完整 ICCS 历史、单线程、16 MiB 哈希、30,000 节点和 MultiPV 3。输出保留引擎行棋方视角的分值，业务层可换算为红方视角。取消仍用 `cancel_table_analysis`，在准备权重期间收到取消则会在启动引擎前退出。围棋的引擎定位和协议未改动。

### 验收

2026-12-04 在 Windows 11 x64、Android Studio JBR、SDK 37 和 NDK 30.0.16248370 构建并复核 ARM64 Debug APK。三个 APK 均验签通过。普通包无皮卡鱼资源，预览含 ABI 检查和原生库提取配置，包内引擎和权重的哈希与官方资源一致，权重元数据也与文件一致。损坏归档被拒绝，Gradle 和普通 APK 保留，暂存资源已清理。

| 调试 APK | SHA-256 |
| --- | --- |
| 普通 | `ade2c9dea635faf7afc56ae55b1dd622eb6429da3ca968580afc634cad900386` |
| Pikafish | `07a7c711ffcf47a5b19861be72814874982c22ee1b11695608620430a1975514` |
| Stockfish 与 Pikafish | `4d479897772c09b480eeff2be235122a8b4b8721e4a485b1f9ade74dbdb4e2f6` |

Windows WebView2 调试构建用官方 Windows 皮卡鱼和相同权重通过 IPC 回归。样例返回三条有分候选和 `bestmove b0c2 ponder b7d7`，验证了缺程序、缺权重、取消以及权重移除后的能力查询。Stockfish 现有 IPC 回归也通过。TypeScript 测试 244 项通过、1 项条件跳过，Rust 测试 26 项通过，前端生产构建通过。

Stockfish 与 Pikafish 双引擎包在 Android 17 x86_64 模拟器安装通过，两项能力检查均返回 `false`。4 KiB 页 ARM64 真机待验证能力查询为 `true` 后的候选、权重缓存复用和取消。记录真机 ABI、页大小和冷启动耗时。

Windows IPC 可用 `pnpm exec tsx scripts/xiangqi-pikafish-windows-smoke.ts <官方Windows程序路径> <权重路径>` 复验。Android IPC 脚本为 `pnpm exec tsx scripts/android-engine-ipc-smoke.ts <adb> <序列号> <包名> pikafish <available 或 absent>`。

## ARM64 KataGo 原生预览

围棋使用 KataGo v1.18.1（源码 `92ee95c0a4b25fec214da00951ab69e97e207729`）、Eigen 3.4.0、NDK r30 ARM64 API 24 构建的 Android PIE，以及官方 g170 的 b6c96 小权重。模型为 4,967,720 字节，SHA-256 为 `48d6754de3c4754f95bf6a5ca40957a49e5e915aaaeede133a17b9ccf8fa5fcb`。KataGo 主源码为 MIT，预览包附引擎及依赖许可、版本与哈希，模型为 CC0。 [官方源码和发布](https://github.com/lightvector/KataGo/releases/tag/v1.18.1) · [模型](https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b6c96-s175395328-d26788732.txt.gz) · [模型许可](https://katagotraining.org/network_license/)

提供围棋构建产物的 `katago`、已核验的 ELF 哈希、`model.txt.gz` 和许可证目录。预览为 `src-tauri/target/p7/Dragon-Kings-Table_Android_ARM64_KataGo-debug.apk`，也可与同脚本的 Stockfish、皮卡鱼和 YaneuraOu 参数组合。应用 ID 为 `com.ray011116.dragon_kings_table`。普通包和各预览包应串行构建，普通包命令仍为 `pnpm tauri android build --debug --target aarch64 --apk`。

```powershell
$candidate = '<围棋构建输出路径>'
$manifest = Get-Content "$candidate/manifest.json" -Raw | ConvertFrom-Json
./scripts/package-android-engine.ps1 -KataGoEngine "$candidate/katago" `
    -KataGoEngineSha256 $manifest.binarySha256 -KataGoWeights "$candidate/model.txt.gz" `
    -KataGoLicense "$candidate/licenses"
```

- 在 Windows 上打包时，NDK 的 `llvm-readelf` 检查 ARM64 Android PIE、系统解释器、动态依赖及 16 KiB LOAD 对齐。APK 安装解出固定名 `libdkt_katago.so` 到 `nativeLibraryDir`。设备的首选 ABI 必须为 `arm64-v8a`。能力查询允许 4 KiB 和 16 KiB 页，后者仍待真机实测。Rust 直接执行该安装文件。Gradle 会展开以 `.gz` 结尾的资源，包内改用 `model.gz.bin` 保留官方压缩字节，打包后再核对哈希。运行时流式校验 SHA-256 和长度后，写成缓存目录的 `model.txt.gz`。配置文件写入应用数据目录，由 Rust 传绝对路径。 [固定资源脚本](../../scripts/prepare-android-katago.ps1) · [Android 页大小要求](https://developer.android.com/guide/practices/page-sizes)
- `invoke<boolean>("go_katago_available")` 检查设备兼容性、APK 安装目录中的程序和权重资源，查询不会启动进程或写缓存。普通 Android 包返回 `false`。桌面查询继续检查已有用户引擎目录及应用资源目录。Android 围棋的对弈、分析和棋谱试走按能力查询选择引擎。
- `invoke("go_review_search", { size, moves, requestId, onlyMove? })` 沿用 JSON 回应、9/13/19 路、黑方视角、白贴 7.5 目和 128 visits。仍用 `cancel_table_analysis` 传同一 `requestId`。缓存准备时收到取消会在启动引擎前退出，已经开始的搜索由共享进程管理终止。 [KataGo 分析协议](https://github.com/lightvector/KataGo/blob/v1.18.1/docs/Analysis_Engine.md)

2026-12-04 在 Windows 11 x64、Android Studio JBR、SDK 37 和 NDK 30.0.16248370 构建并验签三个 ARM64 Debug APK。KataGo ELF 的 SHA-256 为 `e2931d9cef3be567e2feda804d5dfddb033bbb0e2fa4a52400da5bf43b5ebd91`。预览中该 ELF、以别名保留的 gzip 模型及权重元数据都与输入一致。Windows 可执行文件和错误权重输入均被拒绝，打包后可重建普通 APK。

| 调试 APK | SHA-256 |
| --- | --- |
| 普通 | `1e50ac688bb2275e47e004d2c0231ebf58965e2f4b11ae4827314dd9c6a532f5` |
| KataGo | `94d6086d9382468882b5ae7da9a76fa150b48d4fb859ade0440b8d179e37ade5` |
| Stockfish、皮卡鱼与 KataGo | `39cee3697d8a0a138f85747f1cefdbc9b378cf310603181b718b6f7d6f4df10f` |

Windows WebView2 使用真实 KataGo v1.18.1 及同一模型通过资源缺失检测、9/13/19 路搜索、A9 限定搜索和取消重试。Stockfish、皮卡鱼的 Windows 原生 IPC 回归也通过。TypeScript 测试 244 项通过、1 项条件跳过，Rust 测试 26 项通过，前端生产构建通过。Android 原生进程运行与缓存重建待统筹验收。

Windows 专项可用 `pnpm exec tsx scripts/go-katago-windows-smoke.ts <官方 katago.exe 所在目录> <权重路径>`。Android IPC 检查用 `pnpm exec tsx scripts/android-engine-ipc-smoke.ts <adb> <序列号> <包名> katago <available 或 absent>`，预览包在兼容设备上用 `available` 验证离线 9／13／19 路及限定候选。另测真机冷启动、缓存重建和取消。 [Windows IPC 回归](../../scripts/go-katago-windows-smoke.ts)
