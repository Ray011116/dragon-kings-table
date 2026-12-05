# 围棋开发交接

## Android 引擎能力与后备

Android 前端通过 `go_katago_available` 查询 APK 是否提供本机 KataGo。提供时，人机应手、同屏和人机局面分析、棋谱分析和选边试走沿用 `go_review_search` 的原生队列。普通包和旧桥接继续使用基础电脑，保存的棋盘尺寸、执色、难度和悔棋暂停状态都能读取。若 Android 的实战原生搜索失败，本局继续用基础电脑并显示当前来源；已停在分叉上的棋谱也可以手动改用基础电脑。

4 KiB 页 ARM64 真机使用三引擎包，完成 9／13／19 路人机应手、同屏和人机的局势分析与合法推荐标记。三种尺寸均返回黑方视角和 128 visits。另有受控 IPC 测试覆盖原生缺失和失败时的基础电脑。内存和温度待平台专项。 [Android IPC 前端测试](../../../tests/variant-go-android-browser.test.ts) · [真机样例](../android.md#三引擎预览包真机验收)

从「天元之桌」进入同屏对弈、围棋入门与局部练习、本桌棋谱。桌内归档复盘返回时保留筛选，竖屏的停着与走谱控制在底部。[五棋桌导航验收](table-shell.md)

2026-12-03。阶段 1 的 KataGo 探针已在 Windows 用真实引擎跑通。玩法基线为 `158a29d`。后续阶段见[总计划](README.md)。

## 已验证的引擎与权重

- 引擎为官方 KataGo **v1.18.1**，源码 Git revision `92ee95c0a4b25fec214da00951ab69e97e207729`，Windows x64 Eigen AVX2/FMA CPU。解压后的 `katago.exe` SHA-256 为 `6e2e0416fea6392369c13dfeef05d5a5dce4b7f506b96aa609dd3cafeb3ff440`。主源码为 MIT，随包依赖按各自许可。[发布页](https://github.com/lightvector/KataGo/releases/tag/v1.18.1) · [对应源码](https://github.com/lightvector/KataGo/tree/v1.18.1) · [许可文件](https://github.com/lightvector/KataGo/blob/v1.18.1/LICENSE)
- 权重为官方 `kata1-b6c96-s175395328-d26788732.txt.gz`（g170 导入，CC0），4,967,720 字节。实测 SHA-256 为 `48d6754de3c4754f95bf6a5ca40957a49e5e915aaaeede133a17b9ccf8fa5fcb`。引擎确认模型格式版本 8、6 个残差块、96 通道、1,027,911 个参数。[官方模型目录](https://katagotraining.org/networks/) · [权重文件](https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b6c96-s175395328-d26788732.txt.gz) · [模型许可](https://katagotraining.org/network_license/)
- 探针通过本机子进程的 stdin/stdout 发送和接收 JSON Lines，显式传入本地权重。运行不需要站点、账号或 GPU。本轮未关闭宿主机网络适配器。引擎、权重和完整运行日志都存放在仓库外。

## 规则和评分

- 本桌从黑方扣 3¾ 子并给白方加 3¾ 子，影响黑白分差共 7.5 点。KataGo 的白方贴目使用 `komi: 7.5`。引擎 `scoreLead` 使用黑白分差的目数，本桌按黑方或白方超出归本数多少子报胜，两种显示差一倍。
- 显式发送 `SITUATIONAL`、`AREA`、`NONE`，禁自杀、无 button、让子补偿为 0、`friendlyPassOk: true`。KataGo 的 `chinese` 简写使用简单劫。完整着手历史随请求发送，探针用桌规验证自有样例和返回候选的首着。KataGo 的终局搜索与桌面的人工标死、争议续弈属于各自流程。此探针只分析着手前的局面，桌规恢复对弈后的历史和引擎终局边界有待单独验证。[分析协议](https://github.com/lightvector/KataGo/blob/v1.18.1/docs/Analysis_Engine.md) · [规则字段](https://github.com/lightvector/KataGo/blob/v1.18.1/docs/GTP_Extensions.md) · [计分规则](https://lightvector.github.io/KataGo/rules.html)
- 根局面及候选都用 `reportAnalysisWinratesAs = BLACK`。正目差表示黑领先，胜率为黑方 0–1 的模型估计，访问数为根或候选对应的搜索访问次数。逐手差值用首个有访问数的候选减实走。白方着手时同时反转目差和胜率差，胜率差乘 100 得百分点。首选按引擎 `order` 排定，低预算下两条搜索的差值可能为负，探针保留原值。
- 常规结果中找不到实走或其访问数为 0 时，拿同一着前历史、相同 `maxVisits` 另发请求。用 `allowMoves` 在根层只允许实走（`untilDepth: 1`），后续变化仍由双边搜索。补搜仍无有效数据时，`actualSource` 标记为 `unavailable`，评分留空。引擎协议错误、规则降级警告和缺失的最终响应会让探针报错。两种搜索的预算相同，分到各候选的访问数可能不同。[分析协议](https://github.com/lightvector/KataGo/blob/v1.18.1/docs/Analysis_Engine.md)

## 真实 CPU 运行证据

Windows x64，AMD Ryzen 7 9800X3D，1 个搜索线程、1 个分析线程，32 visits/根。自有短谱从空枰开始，顺序为 `D4 F6 C3 G7 E4 A1 pass G3 F4 B5 pass pass`。三个尺寸分别验证 12 个着手前局面，根访问数均为 32。耗时含各批次启动和权重加载，仅用于复现对照。搜索有随机性。

| 路数 | 根局面 | 常规批次 | 实走补搜批次 | 补搜补齐 | 实走仍缺 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 9 | 12 | 2.964 秒 | 1.432 秒 | 5 | 0 |
| 13 | 12 | 2.783 秒 | 2.416 秒 | 10 | 0 |
| 19 | 12 | 2.871 秒 | 2.450 秒 | 10 | 0 |

以下是九路一次真实运行的摘录。各评估列依次为黑方目差、黑方胜率、访问数。Turn 从 0 开始。

| Turn 与实走 | 根局面 | 首选及其评估 | 实走评估 | 行棋方损目 |
| --- | --- | --- | --- | ---: |
| 0 黑 D4 | −0.439，45.17%，32 | F5，−0.336，46.01%，13 | −0.845，44.88%，8（常规） | 0.509 |
| 1 白 F6 | −0.857，43.05%，32 | F6，−0.914，42.79%，30 | −0.914，42.79%，30（常规） | 0 |
| 5 白 A1 | −3.544，19.23%，32 | C6，−3.735，17.05%，8 | +6.515，90.00%，31（补搜） | 10.250 |
| 6 黑停着 | +5.579，87.78%，32 | D7，+5.768，89.90%，10 | −3.716，19.39%，31（补搜） | 9.484 |

白方 A1 的实走变化以 `A1 D7 G4 G3 H3 F3 D6` 开始，首选 C6 的变化以 `C6 G5 F5 F4 G4 G3` 开始。`probe.ts` 输出每手根局面、前三候选的变化及实走评估、补搜状态、行棋方差值、引擎指纹和完整请求，stderr 留给原生引擎日志。

## 复现

从仓库根目录执行。下载和解压路径在仓库外，下载完成后可离线运行最后两条命令。最后两个探针参数是棋盘路数和每个根的访问数。

```powershell
$stage = Join-Path $env:TEMP 'dragon-table-katago-v1.18.1'
New-Item -ItemType Directory -Force -Path $stage | Out-Null
$zip = Join-Path $stage 'katago-v1.18.1-eigenavx2-windows-x64.zip'
$model = Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz'
curl.exe -fL 'https://github.com/lightvector/KataGo/releases/download/v1.18.1/katago-v1.18.1-eigenavx2-windows-x64.zip' -o $zip
curl.exe -fL 'https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b6c96-s175395328-d26788732.txt.gz' -o $model
if ((Get-FileHash -LiteralPath $zip).Hash -ne '0d62ffa41ee04dd89dd1b80fe45e306c837231cb1e2dccb4f5780d0ca7c313db') { throw 'Unexpected ZIP hash' }
if ((Get-FileHash -LiteralPath $model).Hash -ne '48d6754de3c4754f95bf6a5ca40957a49e5e915aaaeede133a17b9ccf8fa5fcb') { throw 'Unexpected model hash' }
Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $stage 'engine') -Force
$engine = Join-Path $stage 'engine/katago.exe'
pnpm exec tsx scripts/analysis/go/probe.ts $engine $model 9 32 > (Join-Path $stage 'go-9.json')
pnpm exec tsx --test tests/variant-go.test.ts tests/variant-go-analysis.test.ts
```

[探针](../../../scripts/analysis/go/probe.ts)与[协议检查](../../../scripts/analysis/go/protocol.ts)独立于应用。每个分析批次有 45 秒进程超时。21 项测试通过，其中 17 项为现有桌规测试，4 项用手写 JSON 验证结果配对、视角、实走补搜和异常检测。从上表取得的指标来自真实引擎。

## Mac 与后续

先用 `brew install katago` 安装本机版并记录 `katago version`、`uname -m` 和实际后端。取得并核对同一权重后运行 `pnpm exec tsx scripts/analysis/go/probe.ts "$(command -v katago)" "$MODEL" 9 32`，其中 `MODEL` 为仓库外的模型路径。先核对 JSON、双方视角、补搜、启动耗时，再测 13/19 路。需要严格对照 CPU 时，从 v1.18.1 源码依官方说明构建 Eigen，Apple Silicon 保持原生 ARM64 且不启用 AVX2。当前实测设备为 Windows，Mac 实机与 Metal/Eigen 对照待测。[Homebrew](https://formulae.brew.sh/formula/katago) · [KataGo 编译说明](https://github.com/lightvector/KataGo/blob/v1.18.1/Compiling.md)

棋力与评分稳定性仍需用更强权重及多档访问预算验证，也需测长局、内存和首手延迟。当前分析探针限定自有短谱。归属图、人机、整局后台分析和逐手评分缓存留在后续阶段。

## 阶段 2 · 本机逐手复盘与 SGF 导入

从棋桌首页进入围棋，在「本桌棋谱」打开已保存记录，或粘贴 SGF 并导入复盘。复盘从空枰开始，可逐步前后、拖动进度、跳到开局或末尾。一步对应一次记录操作。落子和停着计入手数，标记和取消标记整串死子、双方确认、恢复对弈及认输各有独立位置。盘面、提子、劫历史与终局用实战的版本 1 操作日志通过同一桌规模块还原。模块在双确认数子或认输时以 `finished: true` 通知宿主归档。

复盘由 `mountReplay(root, raw)` 从镜像读取，棋盘交叉点禁用，返回后由宿主重新挂载当前对局。`describeRecord` 校验完整操作日志，返回标题、落子与停着的手数、结果和终局标志。

**SGF 首版范围**

- 接受已解码的单局 FF[4] 围棋文本。缺少 `FF`、`GM`、`SZ` 时分别按本导入子集的 4、1、19 处理。支持 9、13、19 路方盘，黑先交替，坐标从左上角计。停着接受 `[]` 和 `[tt]`。[SGF FF[4] 格式](https://www.red-bean.com/sgf/sgf4.html) · [围棋坐标及停着](https://www.red-bean.com/sgf/go.html)
- 每个分叉沿第一个子树走，旁支、注释、标记和玩家资料不收入导入记录。接受 `RU[Chinese]` 或省略规则，主线每手按本桌情境超级劫、禁自杀及提子规则校验。接受 `KM[7.5]` 或省略贴目并使用本桌贴目，其他规则或贴目报错。
- 让子、摆子、强制劫、领地声明、数值胜负、超时及其他无法按桌规重建的结果报错。认输记录只在认输者确为当前行棋方且仍在对弈时还原。两次停着还原到「待确认死子」，SGF 导入会保留这个位置供只读回看。

最小例子包括两手落子与两次停着。

```sgf
(;FF[4]GM[1]SZ[9]RU[Chinese]KM[7.5];B[aa];W[ii];B[];W[tt])
```

**已验证**　围棋相关 27 项自动化测试通过。新增 6 项覆盖逐操作状态、含提子和续弈的终局一致性、认输、SGF 坐标与停着和不兼容规则的错误。用 Windows Chromium、360 像素视口和生产前端构建通过界面用例，覆盖真实首页与棋谱库路由、终局触发归档、十九路旧谱逐步复盘、非法 SGF 提示、合法 SGF 导入以及十三路实战存档的逐字节一致性。该浏览器环境以测试替身执行 Tauri IPC，原生 SQLite、Windows WebView2 和 macOS 均待实测。

从仓库根目录运行规则测试。Windows 有当前原生构建后，可用第二条命令在隔离的 WebView2 数据目录复跑界面用例。

```powershell
pnpm exec tsx --test tests/variant-go.test.ts tests/variant-go-analysis.test.ts tests/variant-go-replay.test.ts
pnpm exec tsx tests/variant-go-replay.ui.ts <当前 Windows 可执行文件路径>
```

## 阶段 3 · 复盘 KataGo 分析与临时试走

进入「围棋 → 本桌棋谱」，打开一份存档或从 SGF 导入，在着手阶段点「KataGo 分析」。结果显示根局面和最多五个候选的黑方目差、胜率、访问数；正目差表示黑领先。配置为每次局面搜索最多 128 visits，黑方视角。走到白方时继续显示黑方分数，便于跨手比较。KataGo 收到完整着手历史，使用情境超级劫、数子、禁自杀和白贴 7.5 目。

棋盘上的编号点与候选列表都可开始双方手动的临时试走，也可在「开始试走」前选择模式。候选首着和每次试走都用原桌规则校验。试走后的局面可再分析。「返回原谱」回到原谱同一手。换手或离开复盘会取消请求并丢弃过期结果。试走仅在内存中保留，棋谱库与实战续局保留原内容。双方停着后的死子确认、认输或数子终局、争议后恢复对弈均暂停分析和试走。争议续弈保留本桌劫历史，KataGo 可能把此前两次停着视为终局。

### 安装引擎

- 应用先找用户数据目录，也就是 `games.sqlite` 所在目录下的 `engines/katago/`。Windows 放 `katago.exe`，macOS 放可执行的 `katago`，两者权重文件都命名为 `model.txt.gz`。Windows 官方 Eigen AVX2 包的 DLL 与可执行文件保留在同一目录。错误提示会显示当前应用实际查找的用户数据路径。
- 随应用安装的资源目录为 `engine/katago/`，文件名相同。测试使用官方 KataGo v1.18.1 和 g170 b6c96 权重，版本、取得位置、许可及 SHA-256 见本文「已验证的引擎与权重」。

### 复现与验收

可在棋谱库粘贴 `(;FF[4]GM[1]SZ[9]KM[7.5];B[dd];W[];B[ff];W[];B[])`。停在第一手分析并试走，再返回原谱。滑到第二手可分析含停着的历史，滑到末尾可检查死子确认边界。

原生调试构建若已在资源目录备好 KataGo 与权重，运行统筹的验收脚本。也可把官方引擎目录和权重路径交给围棋专项脚本，由脚本复制到临时用户数据目录并启动隔离的 WebView2。

```powershell
pnpm exec tsx scripts/table-analysis-windows-smoke.ts src-tauri/target/debug/dragon-kings-table.exe go
pnpm exec tsx tests/variant-go-review.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
pnpm exec tsx --test tests/variant-go-review.test.ts
```

Windows x64 调试版使用真实 KataGo CPU 进程通过。360 像素 WebView2 界面验证了分析、点选推荐、试走后的二次分析、含停着的局面、清空后回到同一手、终局边界和 SQLite 棋谱数与实战存档不变。浏览器 IPC 替身另外验证了取消时传入原请求 ID，延迟返回也不会覆盖新局面。新增 5 项规则与协议测试通过。macOS 实机、发布构建、长局性能和整局评分待测。

### 比较正谱下一手

从「围棋 → 本桌棋谱」打开棋谱，定位到要检查的着手**之前**，点击「比较正谱下一手」。两着的目差和胜率按黑方视角显示，每着同时显示自身访问数。损目和胜率下降则按当时行棋方计算，胜率差用百分点；搜索波动下的负值保留为估计差值。

先从同次搜索的合法候选里找实走，包含界面未列出的候选。实走未获得访问时，以完全相同的着前历史、规则和 128 visits 上限补搜，使用 KataGo `allowMoves` 仅在根层允许实走。两次结果都需通过手数和行棋方核对，补搜还需返回相同的 `rootInfo.thisHash` 且实走确有访问。未取得匹配数据时，实走评分和差值留空。两着虽然根预算相同，实际访问数可能不同。本功能只搜索当前一手。

停着可作为正谱下一手，含单停的着前局面也可搜索。死子确认、终局、争议续弈、没有下一着或临时试走时按相应边界禁用比较。切换手数、离开、试走或取消会使本轮请求失效，若已启动补搜则取消补搜的请求 ID。

Windows x64 调试版离线 WebView2 实测用官方 KataGo v1.18.1 Eigen AVX2 和 g170 b6c96 小权重（下载地址和 SHA-256 见本页第一节）。自有短谱 `(;FF[4]GM[1]SZ[9]KM[7.5];B[dd];W[aa];B[];W[])` 的一次运行中，黑方 D6 复用 15 次访问的候选，白方 A9 和黑方停着各补搜 127 次访问，白方停着在一次停着之后复用 1 次访问的候选。复验还覆盖取消、换手、试走和返回时清理结果、无后续着、实战槽与棋谱库保持完整。根匹配失败和补搜错误用专项测试覆盖。前端与原生调试构建通过，全仓 TypeScript 测试 202 项通过、2 项跳过，Rust 25 项通过。macOS、Android 和发行包待验证。

```powershell
pnpm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
pnpm exec tauri build --debug --no-bundle
$stage = Join-Path $env:TEMP 'dragon-table-katago-v1.18.1'
pnpm exec tsx tests/variant-go-compare.ui.ts src-tauri/target/debug/dragon-kings-table.exe (Join-Path $stage 'engine') (Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz')
```

## 阶段 4 · 围棋入门与局部练习

从「围棋 → 围棋入门与局部练习」的「选择练习」进入。找气题点最后一口气，提子题提掉整串白子，做眼题把三个相连的空点隔成两个真眼，假眼题在角上提掉一颗黑子。答错后可继续尝试，也可用「重试本题」恢复局面。

- 「打劫与回提」先让白方试 C7 回提，由桌规拒绝。白方改下 H3，使 J3 的黑棋只剩一气。黑方在 J2 应劫后，白方可在 C7 合法回提并提掉 C6 的黑子。题中说明情境超级劫检查的是全局盘面与下一手方的组合，示范这条变化如何改变该组合。
- 「停着与死子确认」让黑白各点一次「停着」。第一停交换手番，第二停实际进入死子确认，保留盘上棋子。练习到此结束，界面说明实战中如何标记、双方确认和恢复对弈。

六题共用实战棋盘、键盘方向键和桌规，起始局面由合法着手构建。两道新题是固定的引导步骤。练习可离线运行，不需要引擎，进度不跨会话保存。「返回围棋桌」可接续原对局。

从仓库根目录可运行以下命令。

```powershell
pnpm test
pnpm build
pnpm exec tsx --test tests/variant-go-lessons.test.ts tests/variant-go.test.ts
pnpm exec tauri build --debug --no-bundle
pnpm exec tsx tests/variant-go-lessons.ui.ts src-tauri/target/debug/dragon-kings-table.exe
```

Windows x64 原生调试版在 360 像素宽的 WebView2 中断网跑通六题，覆盖错误反馈、键盘选点、重试、劫材到回提、两次停着和返回。原实战槽与 SQLite 棋谱逐字节一致，返回后可继续落子。围棋专项 22 项通过，全仓 234 项通过、2 项跳过，前端和 Windows 原生构建通过。Android 真机留待统筹验收，本次未连接设备。macOS 和发行包未测。

### 连接、切断与基础死活

从「围棋 → 围棋入门与局部练习 → 选择练习」进入。四个原创短局都由合法着手搭成。答错时保留题面，反馈说明可以从哪里找解法。「重试本题」恢复题面，「返回围棋桌」可接续原局。

- 「连接斜邻的棋子」让黑方在 E6 或 D5 接通 D6 和 E5。任一连接点都通过同一棋串判定。
- 「切断斜邻的棋子」让黑方占住仅存的 E6 连接点。解题会检查白方还有没有一手接通两颗棋子的合法着。
- 「边上做活」接受 C9 或 D9，将四口气分为一个单点眼和一个两点眼。解题按桌规试算白方进入每个眼位，以及黑方能否提掉进两点眼的白棋。
- 「提掉角上的一眼棋」让白方下 A9，实提掉共用最后一口气的三颗黑子。

四题各练一手。做活题的判断限定在给定的边上局部，练习离线运行，题面和试下动作只保存在教学界面。

```powershell
pnpm exec tsx --test tests/variant-go-lessons.test.ts tests/variant-go.test.ts
pnpm test
pnpm exec tauri build --debug --no-bundle
pnpm exec tsx tests/variant-go-lessons.ui.ts src-tauri/target/debug/dragon-kings-table.exe
```

围棋教学与规则专项 30 项通过，全仓 295 项通过、4 项跳过。前端和 Windows x64 Tauri 调试构建通过。360 像素宽的原生 WebView2 在断网下跑完十题，验证连接与做活的两种等效答案、主动选错后重试、实际提子，以及返回后 13 路续局和 SQLite 棋谱逐字节一致。Android 真机、macOS 和发行包待测。

### 征子与引征

在「围棋 → 围棋入门与局部练习 → 选择练习」选「征子 · 沿斜线追到角上」，完成后点「下一题」进入「引征 · 接到远处的白子」。两题共用原创的 D5 局部。练习者亲自下打吃、最后一提或接上引征子的关键手，其余手通过「看下一手」逐步演示。每手调用桌规落子后核对气数、提子或连接结果。答错保留局面，可当场改下或重试本题。

第一题的 17 手把白棋赶到右下角，黑棋在 J1 提掉整串九颗白子。第二题只增加 H2 的白子，沿同一路线走到 G2，白方接上引征子后获得三口气。演示针对这两条局部路线。教程离线运行，练习只在当前界面进行。

```powershell
pnpm exec tsc --noEmit
$env:GO_ANDROID_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm exec tsx --test --test-concurrency=2 tests/variant-go-lessons.test.ts tests/variant-go-android-browser.test.ts tests/variant-go.test.ts
pnpm exec tsx tests/variant-go-lessons.ui.ts src-tauri/target/debug/dragon-kings-table.exe
```

静态检查和 33 项轻量专项通过。规则测试逐手比较桌规回放，另枚举第一题白方改落其他空点的合法应手，确认黑方仍可填最后一气提子。Windows 无头 Chrome 检查了错误重试、逐手演示、两种结局和零引擎请求。Windows 原生窄屏、返回实战与 SQLite 隔离待统筹复验，Android 真机和 macOS 未测。

2026-12-05 集成回归覆盖 Windows 原生窄屏、返回旧 13 路实战与 SQLite 棋谱，以及 Android 竖屏真机的错误重试、角上提子和引征接出三口气。 [Android 真机验收](../android.md#2026-12-05-四引擎真机回归)

### 终局数子

从「围棋 → 围棋入门与局部练习」选择「终局数子 · 标死子与算贴目」。原创九路样例从连续两次停着后的死子确认阶段开始。点 B9 或 C9 的任一白子标记整串，再依次代双方确认，任一方都可以先确认。误选会即时提示，可重试；一次确认后仍显示预览，两方确认后显示正式结果。

样例用实战的 `applyAction`、`score` 与计分表。若恢复对弈，黑方可在 A9 合法提掉左上两颗白子。计分时黑方有 5 活子和 3 围空，白方有 3 活子和 1 围空，69 公点双方各得 34.5 子，提过的棋子不另加分。黑方从本方扣 3¾ 子并给白方加 3¾ 子，贴后分别是 38.75 和 42.25 子。白方超过归本数 40.5，胜 1.75 子。普通 19 路对局与旧小盘续局和棋谱仍使用现有规则，练习本身只存在教学界面内存中。

2026-12-05，Windows WebView2 和 Android 模拟器均断网通过标记整串、误标重试、双方确认和白胜 1.75 子。两个平台在回归中分别用黑方、白方先确认。Windows 另核对旧 13 路续局和同桌 SQLite 棋谱保留。

```powershell
$env:GO_ANDROID_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
$goChecks = Get-ChildItem tests -Filter 'variant-go*.test.ts' | ForEach-Object FullName
pnpm exec tsx --test --test-concurrency=2 $goChecks
$checks = Get-ChildItem tests -Filter '*.test.ts' | ForEach-Object FullName
pnpm exec tsx --test --test-concurrency=2 $checks
pnpm build
pnpm exec tsx tests/variant-go-lessons.ui.ts src-tauri/target/debug/dragon-kings-table.exe
```

Windows 上围棋专项 91 项通过，全仓前端测试 401 项通过、3 项跳过，前端构建通过。320 像素宽的 Chrome 验证误标、重试、按任一顺序确认、计分表无横向溢出，以及从练习返回时旧 13 路同屏和人机续局的内容保留。最后一条是待集成的 Windows 原生复验命令，其中还会检查原 SQLite 棋谱内容。Android 模拟器由统筹复验。

### 先后手官子

从「围棋 → 围棋入门与局部练习」选择「先手官子 · 看清应手」或「后手官子 · 收住边界」。两题均为原创九路局面。先手题先演示黑 D1 收住边界并打吃白 E1，玩家找白 F1 接回。规则测试也走过白 J9 脱先、黑 F1 实际提子的变化。后手题由玩家下黑 D9 收住左上，邻近白串仍有多口气，白方可直接下 F1 收右下。

每一步用实战规则校验，局部用数子的归属、棋串和气验证。题中的空点数量只对应各自的图，实战是否值得应手还要比较全盘其他机会。误着给出提示，可继续选点或重试整题。练习离线运行，并与实战及棋谱分开。

```powershell
$env:GO_ANDROID_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
$goChecks = Get-ChildItem tests -Filter 'variant-go*.test.ts' | ForEach-Object FullName
pnpm exec tsx --test --test-concurrency=2 $goChecks
pnpm exec tsc --noEmit
pnpm exec tsx tests/variant-go-lessons.ui.ts src-tauri/target/debug/dragon-kings-table.exe
```

Windows 上 93 项围棋专项和类型检查通过。320 像素宽的 Chrome 跑完两题，覆盖脱先、过早封边、重试以及白方去另一角收束。最后一条是待集成的 Windows 原生复验命令。本轮未进行原生构建与 Android 验证。

### 十九路布局入门

从「围棋 → 围棋入门与局部练习」选择「十九路布局 · 先占空角」或「十九路布局 · 挂角与守角」。两题用原创十九路棋盘。第一题比较角、边和中腹的围地条件，接受四个星位和八个小目。第二题从黑 Q3、白 D16 开始，接受黑 F17 或 C14 低挂；看白 Q16 占角后，亲手下黑 R5 与 Q3 组成小飞守角。

2026-12-05，Windows 原生 WebView2 和 Android 竖屏模拟器断网通过先后手官子与十九路布局。模拟器复验了放大后点击远角，Windows 同时复验退出教学后旧十三路续局与 SQLite 棋谱。详见[模拟器记录](../android.md#2026-12-05-首版收尾模拟器回归)。

题目目标限定可接受的落点，所有着手仍经实战规则校验。布局取舍随全盘而变，每题均可重试，练习只在教学界面内存中运行。局部小题仍按各自九路棋盘显示。

```powershell
$env:GO_ANDROID_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
$goChecks = Get-ChildItem tests -Filter 'variant-go*.test.ts' | ForEach-Object FullName
pnpm exec tsx --test --test-concurrency=2 $goChecks
pnpm exec tsc --noEmit
pnpm exec tsx tests/variant-go-lessons.ui.ts src-tauri/target/debug/dragon-kings-table.exe
```

Windows 上 95 项围棋专项和类型检查通过。Chrome 用 320 和 360 像素宽的界面验证棋盘适宽、键盘行步进、放大后棋盘内滚动和远角交叉点的实际命中区。两种挂角都走完，返回时旧十三路同屏和人机续局仍可继续，教学未发引擎请求。最后一条是 Windows 原生集成复验命令，原生与 Android 尚未复验。

## 十九路 LAN 好友对弈棋盘

公共 LAN 界面通过 `src/variants/go/lan-board.ts` 的 `createLanBoard()` 挂载棋盘。`first` 执黑先行，`second` 执白，固定十九路。可用动作是 `play:0` 至 `play:360`、`pass`、`mark:0` 至 `mark:360`、`confirm` 和 `resume`。点号从左上开始逐行排列。落子与停着核对手番。双停后双方都可标记或取消整串死子，改动会清空双方确认，也可恢复对弈。确认动作以发起动作的座位为准。连接、座位认证、提交确认、悔棋、重连与归档由公共宿主负责。

适配器以 `reset()` 和按序 `apply()` 还原已确认动作，沿用情境超级劫、提子、禁自杀及中国数子。棋盘只通过回调提出动作，不写实战存档或直接发送网络请求。计分沿用本桌规则和黑贴 3¾ 子。`snapshot()` 输出原有版本 1 格式。普通认输继续用 `{type:"resign"}`；若由非当前行棋方认输或在死子确认时认输，终局动作附 `color`，新版棋谱列表和逐步复盘据此显示认输方，手数与盘面保持原样。升级前的程序可能忽略该字段，旧程序读取这类新档案时认输方或终局阶段可能有误。

```powershell
$env:GO_ANDROID_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
$goChecks = Get-ChildItem tests -Filter 'variant-go*.test.ts' | ForEach-Object FullName
pnpm exec tsx --test --test-concurrency=2 $goChecks
pnpm exec tsc --noEmit
```

Windows 上 99 项围棋专项和类型检查通过。320 像素 Chrome 使用本地回调验证座位禁用、暂停、重渲染、放大后末端落点、死子确认和计分终局。规则专项另外验证非法动作无效、提子、自杀、劫及重放一致性，以及不同座位认输的归档。真实 LAN 双端传输、原生应用和 Android 待公共集成验收。

## 围棋人机对弈

新局使用 19 路，继续对弈时恢复当前人机局的原尺寸。执色和难度见下文的[人机开局尺寸与难度](#人机开局尺寸与难度)。Windows 显示「本机 KataGo」，从实际返回且符合本桌规则的候选中落子。缺引擎或搜索失败时显示原因，装好资源或排除错误后可点「重试电脑落子」。Windows 的引擎、DLL 和权重放置方式见上文「安装引擎」。

Android 显示「基础电脑」，可断网选边和对弈。它只用桌规试算每个空点的一步结果，优先提子，再按气数和离边距离选点，平分时取棋盘顺序靠前的点。对方先停着且没有立即可提的棋子时，它会停着；无可选落点时也会停着。它不提供目差、胜率或赛后分析，既有复盘维持原有分析能力。Android 原生构建的平台标志或 Android 用户代理会选择这条路径。

落子、提子、劫和停着沿用实战规则。双方连续停着后，由玩家标死子并确认数子，电脑不独立判断死活；本版的人机终局流程不提供争议续弈。点「保存人机棋谱」写入原围棋棋谱库，可在现有复盘中打开。活动人机局的座位和会话留在独立本机槽，不改变同屏槽或既有备份格式。人机活动槽暂未接入跨设备备份，手动归档的棋谱沿用现有备份。

### 公共框架接入

围棋模块导出 `mountCpu(root, options?)`，挂载后返回卸载函数。宿主可传 `onBack`、读写用的 `storage` 和接收标准 v1 围棋棋谱的 `saveRecord`。可用 `hasUnfinishedCpu()` 判断独立人机槽里是否有对弈中或待确认死子的续局，也可用 `goCpuStorageKey` 和 `restoreCpuMatch` 读取详情。宿主卸载时调用返回的函数。两条路径共用会话、手数和手番检查；离桌或重开会取消待执行的本地落子或原生搜索。公共路由、SQLite 接口、同屏和棋谱库入口沿用现有契约。

```powershell
pnpm test
pnpm build
pnpm exec tsx --test tests/variant-go-cpu.test.ts
pnpm exec tauri build --debug --no-bundle
pnpm exec tsx tests/variant-go-basic-cpu.ui.ts src-tauri/target/debug/dragon-kings-table.exe
$stage = Join-Path $env:TEMP 'dragon-table-katago-v1.18.1'
pnpm exec tsx tests/variant-go-cpu.ui.ts src-tauri/target/debug/dragon-kings-table.exe (Join-Path $stage 'engine') (Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz')
```

Windows x64 调试版已在 360 像素宽的 WebView2 中断网验证两条路径。基础电脑测试仅把用户代理改为 Android，在全新本机档案中验证两种执子、落子前的电脑手番、重开后退出取消、重启续局、实际双停和确认数子，并核对同屏存档逐字节一致。桌面测试使用官方 KataGo v1.18.1 Eigen AVX2 与 g170 b6c96 权重（下载和已复核的 SHA-256 见本文第一节），每手最多 128 visits，原分析响应仍用黑方视角。通过缺引擎后安装并重试、两种执子、重启续局、手动归档和原围棋复盘等回归。另跑既有复盘脚本，验证分析、取消与试走隔离。

全仓测试 231 项通过、2 项跳过，围棋规则和人机专项共 25 项通过，前端和 Windows 原生调试构建通过。Android 真机 WebView 和安装包由统筹串行验收，本轮未连接设备；macOS 和正式发行包待验证。

使用相同引擎目录和权重可复现既有复盘回归。

```powershell
pnpm exec tsx tests/variant-go-review.ui.ts src-tauri/target/debug/dragon-kings-table.exe (Join-Path $stage 'engine') (Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz')
```

## 人机开局尺寸与难度

新同屏、人机和确认重开统一使用 19 路。人机可选执黑或执白，以及「入门」或「标准」。重开预填当前执色和难度，取消可保留原对局。黑方先行，玩家选白时由电脑先下。旧 9／13 路续局、已归档棋谱和 SGF 按原尺寸打开，局部练习仍用 9 路棋盘。桌规沿用中国数子、情境超级劫与黑贴 3¾ 子（KataGo 白贴 7.5 目）。

「标准」采用第一合法候选。「入门」在合法落点中优先取第三个，只有两个时取第二个，候选稀少时可能和标准相同。若首选是停着，两档都保留。基础电脑的候选按提子、气数和离边距离排序。难度暂未标定棋力。

独立续局槽的外层格式升为 v2，保存棋局尺寸、难度和执色。旧 v1 九路局按标准档读入，在下一步有效操作后写成 v2。归档仍使用原围棋棋谱格式，可在本桌棋谱复盘。Android 按 APK 的引擎能力选择 KataGo 或基础电脑，桌面沿用现有的本机引擎路径。

```powershell
pnpm exec tsx --test tests/variant-go-cpu.test.ts tests/variant-go.test.ts
pnpm test
pnpm build
pnpm exec tauri build --debug --no-bundle
pnpm exec tsx tests/variant-go-cpu-setup.ui.ts src-tauri/target/debug/dragon-kings-table.exe
$stage = Join-Path $env:TEMP 'dragon-table-katago-v1.18.1'
$engineDir = Join-Path $stage 'engine'
$weights = Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz'
pnpm exec tsx tests/variant-go-cpu-setup.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
pnpm exec tsx tests/variant-go-basic-cpu.ui.ts src-tauri/target/debug/dragon-kings-table.exe
pnpm exec tsx tests/variant-go-cpu.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
```

旧版曾在 Windows x64 Tauri Debug、360 像素宽 WebView2 断网实测 9／13／19 路开局、两种执色、两档难度和续局。固定十九路后的冒烟改为验证实战新局发出 19 路请求，并以已保存的 9／13 路续局覆盖旧尺寸、取消及确认重开。Windows 集成复验使用官方 KataGo v1.18.1 Eigen AVX2 与 g170 b6c96，小权重来源和 SHA-256 见本文第一节。

### 十九路新局复验

```powershell
pnpm exec tsc --noEmit
$env:GO_ANDROID_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
$goChecks = Get-ChildItem tests -Filter 'variant-go*.test.ts' | ForEach-Object FullName
pnpm exec tsx --test --test-concurrency=2 $goChecks
$stage = Join-Path $env:TEMP 'dragon-table-katago-v1.18.1'
$engineDir = Join-Path $stage 'engine'
$weights = Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz'
$exe = 'src-tauri/target/debug/dragon-kings-table.exe'
pnpm exec tsx tests/variant-go-cpu-setup.ui.ts $exe $engineDir $weights
pnpm exec tsx tests/variant-go-live-analysis.ui.ts $exe $engineDir $weights
pnpm exec tsx tests/variant-go-replay.ui.ts $exe
pnpm exec tsx tests/variant-go-lessons.ui.ts $exe
```

TypeScript 静态检查和 90 项围棋专项通过。无头 Chrome 在 320 像素棋盘容器验证自动适配、放大后棋盘内滚动、新局和两种执色的 19 路请求（IPC 替身）、旧 9／13 路续局与复盘、取消及确认重开。另用 Windows KataGo v1.18.1 Eigen AVX2 与 g170 b6c96 权重，按原生桥的同一协议直接发送两条十九路请求（单线程、白贴 7.5、黑方视角）。空盘由黑方搜索 64 次访问，最高候选 R16；黑方先下 T1 后由白方搜索 128 次访问，最高候选 Q3。此项实测覆盖引擎进程与 JSON 协议，Windows 应用端到端冒烟待用集成版执行。本轮未构建原生版，未操作 Android 实体设备。

2026-12-05 集成版在 Windows WebView2 验证 19 路两种执色、档位预算、取消、重开和旧档续局。Android ARM64 真机验证 19 路两种难度的 KataGo 应手、实战分析与推荐、同屏悔棋，以及旧 9 路棋谱复盘与报告恢复。 [Android 真机验收](../android.md#2026-12-05-四引擎真机回归)

### KataGo 人机预算

9／13／19 路人机实战、正谱选边试走和从推荐变化选边试走共用预算。KataGo「入门」每手最多 64 visits，「标准」每手最多 128 visits。实战开局和复盘试走默认标准，旧 v1 九路续局仍按标准恢复，v2 按已保存的难度。基础电脑沿用现有两档选着规则。访问数限制每手搜索量，实际 CPU 占用随设备、局面和引擎启动开销变化。

前台 IPC 接受两个固定人机档位，原生决定上限。普通局面分析和正谱单手对照仍各用 128 visits，整局扫描每局面 32 visits，评分为黑方视角。人机选着顺序、规则和模型沿用各自原有设置。

```powershell
pnpm exec tsc --noEmit
$env:GO_ANDROID_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm exec tsx --test --test-concurrency=2 tests/variant-go-cpu.test.ts tests/variant-go-replay-trial.test.ts tests/variant-go-android-browser.test.ts tests/variant-go-review.test.ts tests/variant-go-compare.test.ts tests/variant-go-whole-game.test.ts
pwsh -NoProfile -Command '$env:CARGO_BUILD_JOBS="2"; cargo test --locked --manifest-path src-tauri/Cargo.toml table_analysis::tests'
$stage = Join-Path $env:TEMP 'dragon-table-katago-v1.18.1'
$engineDir = Join-Path $stage 'engine'
$weights = Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz'
$exe = 'src-tauri/target/debug/dragon-kings-table.exe'
pnpm exec tsx tests/variant-go-cpu-setup.ui.ts $exe $engineDir $weights
pnpm exec tsx tests/variant-go-review.ui.ts $exe $engineDir $weights
```

TypeScript 静态检查及 46 项专项通过。Windows 无头 Chrome 使用 Android 前端配置和 IPC 替身验证了档位派发、复盘默认值及撤回续走。Windows 11 x64 集成调试版用官方 KataGo v1.18.1 Eigen AVX2 和 g170 b6c96 权重复验，覆盖 9／13／19 路实战的 64 和 128 根访问数、合法应手、续局与复盘选边。实战中单独打开局面分析仍走 128 visits。全仓 389 项 TypeScript 测试及 35 项 Rust 测试通过。Android 真机及 macOS 本轮待测。

围棋人机与规则专项 27 项通过，全仓 245 项通过、2 项跳过。前端与 Windows 原生调试构建通过。Android 真机、macOS、发行包及长局性能待测。

## 同屏与人机单步悔棋

在「围棋 → 同屏对弈」或「围棋 → 人机对弈」点「悔棋一手」。每次撤回最近一次落子、停着或认输。若撤回第二次停着，之后的死子标记、确认与争议续弈操作也随之撤回，回到只有一方停着的盘面。若撤回认输，回到认输前的同一手番。悔棋按原桌规重放保留的动作来恢复提子、劫历史、手番和连续停着，三种尺寸继续按黑贴 3¾ 子计数。续局更新为回退后的状态，已归档的终局棋谱仍可打开。

在人机棋桌，待处理的 KataGo 应手或基础电脑应手会取消。退回电脑回合时，对局会保持暂停，切桌或重启后仍需点「继续对弈」。原同屏 v1 棋谱和人机 v1／v2 存档可直接打开，人机 v2 中缺少暂停字段的旧档按未暂停处理。

```powershell
pnpm exec tsx --test tests/variant-go.test.ts tests/variant-go-cpu.test.ts
pnpm test
pnpm build
pnpm exec tauri build --debug --no-bundle
pnpm exec tsx tests/variant-go-undo.ui.ts src-tauri/target/debug/dragon-kings-table.exe
$stage = Join-Path $env:TEMP 'dragon-table-katago-v1.18.1'
$engineDir = Join-Path $stage 'engine'
$weights = Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz'
pnpm exec tsx tests/variant-go-undo.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
pnpm exec tsx tests/variant-go-cpu.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
pnpm exec tsx tests/variant-go-basic-cpu.ui.ts src-tauri/target/debug/dragon-kings-table.exe
```

围棋规则与人机专项 34 项通过，全仓 252 项通过、2 项跳过。前端与 Windows x64 原生调试构建通过。断网 WebView2 在 360 像素宽度下验证三种尺寸的提子、劫、数子终局撤回、SQLite 终局棋谱保留、同屏续局和人机暂停续局。实测使用 KataGo v1.18.1 Eigen AVX2 与 g170 b6c96 小权重，来源和 SHA-256 见本文第一节。原生预算为 128 visits，黑方视角。测试记录原生搜索和取消请求使用相同 ID，原生返回「引擎计算已取消」，迟到响应未写入。搜索成功后结果晚到的情况由专项测试覆盖。基础电脑使用 Windows WebView2 模拟 Android 用户代理复跑。Android 真机、macOS 和发行包待验证。

## 同屏与人机局面分析

在 9／13／19 路同屏对弈或人机的玩家回合，点「局面分析 → KataGo 分析」。显示黑方视角的目差、胜率、访问数及最多五个符合本桌规则的候选。棋盘编号与列表顺序一致，首选在列表标出，停着只显示文字。分析和候选列表是只读的，棋盘仍按原桌规则手动落子。

复用棋谱分析的原生搜索、过滤、情境超级劫、中国数子、白贴 7.5 目和 128 visits 上限。死子确认、终局及争议续弈暂停分析。落子、停着、悔棋、重开、离桌和切到后台会取消旧分析及清空标记。人机只在玩家回合分析，开始电脑应手前先等待取消命令完成，再由现有原生工作锁串行处理。缺引擎时显示资源路径和错误，Android 基础电脑仍可离线对弈并提示局面分析不可用。

```powershell
pnpm exec tsx --test tests/variant-go-review.test.ts tests/variant-go-compare.test.ts tests/variant-go-cpu.test.ts tests/variant-go.test.ts
pnpm test
pnpm exec tauri build --debug --no-bundle
pnpm exec tsx tests/variant-go-live-analysis.ui.ts src-tauri/target/debug/dragon-kings-table.exe
$stage = Join-Path $env:TEMP 'dragon-table-katago-v1.18.1'
$engineDir = Join-Path $stage 'engine'
$weights = Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz'
pnpm exec tsx tests/variant-go-live-analysis.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
pnpm exec tsx tests/variant-go-review.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
pnpm exec tsx tests/variant-go-compare.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
```

专项 44 项通过，全仓 252 项通过、2 项跳过。前端和 Windows x64 原生调试构建通过。360 像素宽断网 WebView2 使用官方 KataGo v1.18.1 Eigen AVX2 与 g170 b6c96 权重，见本文第一节的来源和 SHA-256。三种尺寸的同屏和人机均验证了真实分析、候选标记、续局字节一致、分析后正常应手。另验证缺引擎后重试、落子与悔棋时拒绝迟到结果、取消命令完成前不派发应手、重开和离桌清理。测试模拟后台事件，并替换一次返回的候选列表来覆盖首选停着文字。Android 基础电脑通过 Windows 用户代理模拟。Android 真机、macOS 和发行包待测。

## 棋谱复盘选边试走

在「围棋 → 棋谱」打开 9／13／19 路棋谱，停在着手阶段。在「临时试走」选择「双方自己下」「我执黑，电脑执白」或「我执白，电脑执黑」后点「开始试走」。电脑轮到时会先下。Windows 可选本机 KataGo 或基础电脑，KataGo 缺失或应手失败时可重试或在当前分支改用基础电脑。Android 的电脑应手使用基础电脑。

分支保留分叉点的完整着手历史、提子、停着、情境超级劫及黑贴 3¾ 子（白贴 7.5 目）。「撤回一手」可撤回分支内的一次落子或停着，最多退到分叉点。撤回后若轮到电脑，需点「继续试走」，暂停时也能请求分析。返回原谱恢复分叉前的操作位置，原谱、实战槽和人机槽不写入试走内容。双停进入死子确认后可以撤回，但原有的死子确认、终局和争议续弈边界仍适用。结束分支后可再次比较正谱下一手。

```powershell
pnpm exec tsx --test tests/variant-go-replay-trial.test.ts tests/variant-go-review.test.ts tests/variant-go-compare.test.ts tests/variant-go-cpu.test.ts tests/variant-go.test.ts
pnpm test
pnpm build
pnpm exec tauri build --debug --no-bundle
pnpm exec tsx tests/variant-go-replay-trial.ui.ts src-tauri/target/debug/dragon-kings-table.exe
$stage = Join-Path $env:TEMP 'dragon-table-katago-v1.18.1'
$engineDir = Join-Path $stage 'engine'
$weights = Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz'
pnpm exec tsx tests/variant-go-replay-trial.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
pnpm exec tsx tests/variant-go-review.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
pnpm exec tsx tests/variant-go-compare.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
```

规则与复盘专项 51 项通过，全仓 259 项通过、2 项跳过。前端和 Windows x64 原生调试版构建通过。360 像素宽断网 WebView2 实测三种尺寸、双方手动、两种执色、电脑先下、撤回暂停与续走、切回同一原谱位置、SQLite 棋谱与两份续局存档逐字一致。Windows 验证缺引擎时在当前分支改用基础电脑，并使用官方 KataGo v1.18.1 Eigen AVX2 和 g170 b6c96 权重实测，来源及 SHA-256 见本文第一节。每手上限 128 visits，分析保持黑方视角。实测向原生发送同一请求 ID 的取消，释放被测试脚本延迟交付的成功应手后，已撤回的分支仍停在分叉点。既有原生棋谱分析、试走和逐手对照回归均通过。Android 基础电脑用 Windows 用户代理模拟，Android 真机、macOS 和发行包待验。

## Android ARM64 KataGo 构建候选

Windows x64 使用官方 KataGo v1.18.1 源码 `92ee95c0a4b25fec214da00951ab69e97e207729`，以 Android NDK r30 的 Clang 21.0.0 交叉构建 `arm64-v8a`／API 24 的 Eigen CPU Release PIE。构建用 `-include endian.h` 为 SHA-2、NumPy 和模型读取的上游检查提供 Bionic 字节序宏。libc++ 与 zlib 静态链接，ELF 运行时只依赖 Android 系统的 `libc.so`、`libm.so`、`libdl.so`。依赖包和权重均以 SHA-256 固定。 [KataGo 固定源码](https://github.com/lightvector/KataGo/tree/92ee95c0a4b25fec214da00951ab69e97e207729) · [Android NDK r30](https://github.com/android/ndk/releases/tag/r30)

| 输入 | 版本和许可 |
| --- | --- |
| KataGo 源码 | v1.18.1，MIT 与各文件所附许可。此后端用到的内附组件包括 nlohmann/json 3.8.0、ghc::filesystem 1.5.8、half 2.2.0、TCLAP 1.2.5 的 MIT 许可，以及 SHA-2 的 BSD 三条款许可。编译关闭分布式训练，沿用上游缺省的无 libzip 分析构建。 [上游许可](https://github.com/lightvector/KataGo/blob/v1.18.1/LICENSE) |
| Eigen | 3.4.0，以 `EIGEN_MPL2_ONLY` 编译，附上游许可文本。 [Eigen 3.4.0](https://gitlab.com/libeigen/eigen/-/tree/3.4.0) |
| 目标系统工具链 | NDK `30.0.16248370`，Clang 21.0.0 `r574158c`，静态 libc++ 与 compiler-rt 随 NDK 提供，LLVM 项目采用 Apache-2.0 with LLVM exception，保留该 NDK 两份 NOTICE。静态 zlib 为工具链内 `1.3.2.1-motley`，zlib 许可。 [LLVM 许可](https://llvm.org/LICENSE.txt) · [NDK 下载](https://developer.android.com/ndk/downloads) |
| 主机构建工具 | Android SDK 分发包中的 CMake 3.31.6 与 Ninja 1.12.1，分别采用 BSD 三条款许可与 Apache-2.0。 [CMake 许可](https://gitlab.kitware.com/cmake/cmake/-/blob/v3.31.6/Copyright.txt) · [Ninja 许可](https://github.com/ninja-build/ninja/blob/v1.12.1/COPYING) |
| 模型 | g170 b6c96 `kata1-b6c96-s175395328-d26788732.txt.gz`，CC0，详见本文第一节。 |

用 PowerShell 7 从仓库根目录执行。脚本在仓库外缓存校验过的压缩包，每次从新解包的源码构建。输出目录包含 `katago`、`model.txt.gz`、原有 `analysis.cfg`、`manifest.json`、`elf.txt` 和许可文本。已缓存时可离线构建。 [构建脚本](../../../scripts/analysis/go/android/build-arm64.ps1)

```powershell
$stage = Join-Path $env:TEMP 'dkt-katago-android-arm64-r30'
$ndk = Join-Path $env:LOCALAPPDATA 'Android/Sdk/ndk/30.0.16248370'
$out = & ./scripts/analysis/go/android/build-arm64.ps1 -Stage $stage -Ndk $ndk -Jobs 8
Get-Content (Join-Path $out 'manifest.json')
pnpm exec tsx scripts/analysis/go/android/protocol-probe.ts requests > (Join-Path $out 'analysis-requests.ndjson')
```

`katago` 为 7,412,320 字节，SHA-256 为 `d7f961e45ef079428d365c367fbc1df1863d21df732d1a734400d50136f32d3d`。权重为 4,967,720 字节，SHA-256 为 `48d6754de3c4754f95bf6a5ca40957a49e5e915aaaeede133a17b9ccf8fa5fcb`。构建固定源码归档的 UTC 时间，编译阶段关闭调试数据，在两个不同路径独立重建得到相同 ELF 和模型 SHA-256。三条 `PT_LOAD` 的对齐均为 `0x4000`，文件偏移与虚拟地址同余，`GNU_RELRO` 末地址为 `0x718000`。PIE 解释器为 `/system/bin/linker64`，Android ELF note 为 API 24。APK 的 ZIP 内页对齐随打包另验。 [Android 16 KiB 检查方法](https://developer.android.com/guide/practices/page-sizes)

目标机启动命令为 `katago analysis -config analysis.cfg -model model.txt.gz`，stdin 输入 `analysis-requests.ndjson`，stdout 保留 JSON Lines，stderr 单独记录。可在主机用 `pnpm exec tsx scripts/analysis/go/android/protocol-probe.ts check <stdout 文件>` 核对九个响应的手番、候选合法性和访问预算。样例覆盖三个尺寸、两种手番和含一次停着的历史，沿用情境超级劫、中国数子、白贴 7.5 目、黑方评分及 128 visits。 [上游 JSON analysis 协议](https://github.com/lightvector/KataGo/blob/v1.18.1/docs/Analysis_Engine.md)

同版官方 Windows Eigen AVX2 与相同权重实跑九个请求，各根均为 128 visits，均返回有访问数的合法候选。围棋协议与规则测试 26 项通过，全仓 259 项通过、2 项跳过。Android 候选已完成交叉构建和 ELF 静态核验。Android 启动、打包后 16 KiB 设备实跑、延迟、内存、耗电与长局稳定性待统筹验证。

## 本机棋谱整局分析

在「围棋 → 棋谱」打开 9／13／19 路棋谱，点「整局分析」。从开局按正谱顺序每批扫描最多六个局面，每个局面最多 32 visits。曲线随各批更新，点曲线或移动对应滑块可浏览该局面，所选点会显示当前指标和访问数。可边扫边走谱。

获分的相邻两根局面以该手行棋方为视角计算目差变化，选出估计损失至少 3 目且幅度最大的最多三手。点关键手回到落子前，随后可在原有试走区选双方手动、执黑或执白，也可以点「比较正谱下一手」，以同一着前历史和 128 visits 预算复核推荐与实走。扫描是低预算的相邻局面变化估计，单手比较使用着前的候选或同预算限定补搜。

单次停着仍在搜索历史中。双方停着进入确认、终局、争议续弈以及超过现有 2,048 手搜索上限的局面留空。搜索失败、无效或缺失回应也留空，曲线在这些位置断开。「暂停扫描」、后台、单手分析或进入试走会取消当前批次，继续时从未完成的批次开始。切换棋谱或离开复盘会取消当前批次，并在应用内存中保留已评分的报告。SQLite 正谱及两个对弈槽不写入分析或试走内容。

```powershell
pnpm exec tsx --test tests/variant-go-whole-game.test.ts tests/variant-go-review.test.ts tests/variant-go-compare.test.ts
pnpm exec tsx --test --test-concurrency=2 tests/*.test.ts
pwsh -NoProfile -Command '$env:CARGO_BUILD_JOBS="2"; cargo test --locked --manifest-path src-tauri/Cargo.toml table_analysis::tests'
pwsh -NoProfile -Command '$env:CARGO_BUILD_JOBS="2"; pnpm exec tauri build --debug --no-bundle'
$stage = Join-Path $env:TEMP 'dragon-table-katago-v1.18.1'
$engineDir = Join-Path $stage 'engine'
$weights = Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz'
pnpm exec tsx tests/variant-go-whole-game.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
pnpm exec tsx tests/variant-go-compare.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
```

前端专项 14 项、Rust 规范与请求专项 4 项通过。此前执行的 `pnpm test` 全仓 318 项通过、4 项跳过，Windows x64 原生调试构建通过。360 像素宽断网 WebView2 使用官方 KataGo v1.18.1 Eigen AVX2 和 g170 b6c96 权重，来源及 SHA-256 见本文第一节。九路实测先在缺资源时得到提示，安装后从含停着正谱获得每根 32 次访问的结果，第一批完成即可浏览曲线，关键手能跳到着前、复核单手并进入手动或原生人机试走。十九路实测后台与手动暂停、换谱取消和成功的迟到回应隔离。两份 SQLite 棋谱及两个续局槽逐字节一致。Android 真机、macOS、正式发行包与长谱性能待验。

### 整局曲线切换目差与胜率

在整局分析曲线上方切换「目差」和「胜率」。两种曲线都读本轮缓存的 KataGo 根局面评分，固定黑方视角。目差单位为目，胜率用 0%–100% 的纵轴和 50% 的中线。未扫描或所选指标缺失时曲线在该点断开，只显示对应的说明。任一指标可单独保留有效值。

切换只重绘曲线和当前读数，正谱手数、已选关键手和当前试走都保留，关键手仍按目差筛选。暂停和继续扫描沿用当前指标及已完成批次，切换指标本身不调用引擎。

```powershell
pnpm exec tsc --noEmit
pnpm exec tsx --test --test-concurrency=2 tests/variant-go-whole-game.test.ts tests/variant-go-review.test.ts tests/variant-go-compare.test.ts tests/variant-go-replay-trial.test.ts
$stage = Join-Path $env:TEMP 'dragon-table-katago-v1.18.1'
$engineDir = Join-Path $stage 'engine'
$weights = Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz'
pnpm exec tsx tests/variant-go-whole-game.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
```

TypeScript 静态检查和 26 项专项通过。专项覆盖黑方百分比、真实零值与缺分、关键手筛选、取消后忽略迟到回应并从未完成处续扫。Windows 集成调试版在 320／360 像素断网 WebView2 实测切换指标无新增 KataGo 请求，关键手、分支和暂停后的扫描进度均保留。Android 真机、macOS 未测。

### 回到棋谱后查看或继续扫描

返回棋谱列表后重开同一份棋谱。已完成的报告可直接查看，部分报告显示「已暂停」，由「继续整局分析」接着计算未完成批次。回开保留最后选用的曲线指标，可以照常点关键手进入试走。离开立即取消当前扫描，晚到的结果不会进入缓存或别的复盘。回开只在命中缓存时核对引擎，手动继续才搜索。

棋谱库按玩法与完整快照去重。使用 `mountReplay` 已有原始快照和分析口径的 SHA-256 作标识，无需向宿主增传记录 ID。只保留最近四份报告，每份最多 2,049 根。关闭应用即清空，无 SQLite 或续局写入。桌面核对实际选中的程序、权重路径、文件大小和时间戳，以及内置分析配置。更换资源会使旧报告失效，扫描批次也拒绝混用不同配置。该检查不重读整个权重文件，同路径、同大小且时间戳保持不变的外部替换需重启应用。Android 以当前 APK 的固定内置资源作会话内标识。

```powershell
pnpm exec tsc --noEmit
$env:GO_ANDROID_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm exec tsx --test --test-concurrency=2 tests/variant-go-android-browser.test.ts tests/variant-go-whole-game.test.ts tests/variant-go-review.test.ts tests/variant-go-compare.test.ts tests/variant-go-replay-trial.test.ts
$stage = Join-Path $env:TEMP 'dragon-table-katago-v1.18.1'
$engineDir = Join-Path $stage 'engine'
$weights = Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz'
$scanTestDir = Join-Path $env:TEMP ('dkt-go-rescan-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scanTestDir | Out-Null
$scanExe = Join-Path $scanTestDir 'dragon-kings-table.exe'
Copy-Item -LiteralPath 'src-tauri/target/debug/dragon-kings-table.exe' -Destination $scanExe
pnpm exec tsx tests/variant-go-whole-game.ui.ts $scanExe $engineDir $weights
```

TypeScript 静态检查与 33 项专项通过，覆盖暂停和完成报告重新挂载、同尺寸同长度不同棋谱的隔离、离开取消和迟到回包、模型变化、指标和关键手试走。Windows 11 x64 Tauri Debug 在断网 WebView2 用本页记录的官方 KataGo v1.18.1 Eigen AVX2 和 g170 b6c96 权重通过原生验证。9 路报告回开后不重复搜索，续扫只处理原未完成批次，且与 19 路棋谱隔离。改动测试用模型文件时间戳后，回开进入待分析状态。32 visits 的扫描复用进程，前台保持 128 visits，分数沿用黑方视角。脚本先以无内置引擎的 EXE 测缺失路径，再将引擎装到独立测试配置。Android 真机和 macOS 本轮待测。

### 整局扫描启动开销

`f57fe53` 中，前端每六根调用一次 `go_review_search`。原生每次调用启动一个 KataGo 进程，等待加载模型并收齐本批结果，然后退出进程。下一批会再次加载同一权重。这是代码路径核对，启动开销需要实测。

探针对九路、十九路分别用同一份含一次停着的合法历史和同一 CPU 配置。每种方案扫描 24 根，每根 32 visits，每批六根，批间串行。一种每批重启，另一种整次扫描只启动一次。默认两轮，交替切换尺寸与方案顺序。记录首批结果耗时、总耗时、分批耗时、实际启动次数与每次启动到 KataGo 报就绪的耗时。总耗时包含回收子进程，首批耗时测到第一批结果通过校验。探针测的是本机引擎协议层，应用内资源释放和操作响应另用原生界面验证。

```powershell
$stage = Join-Path $env:TEMP 'dragon-table-katago-v1.18.1'
$engine = Join-Path $stage 'engine/katago.exe'
$weights = Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz'
pnpm exec tsx --test tests/variant-go-scan-latency.test.ts tests/variant-go-whole-game.test.ts tests/variant-go-review.test.ts tests/variant-go-compare.test.ts
pnpm exec tsc --noEmit
pwsh -NoProfile -Command '$env:CARGO_BUILD_JOBS="2"; cargo test --locked --manifest-path src-tauri/Cargo.toml table_analysis::tests'
pwsh -NoProfile -Command '$env:CARGO_BUILD_JOBS="2"; pnpm exec tauri build --debug --no-bundle'
pnpm exec tsx tests/variant-go-whole-game.ui.ts src-tauri/target/debug/dragon-kings-table.exe (Split-Path $engine) $weights
[Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'BelowNormal'
pnpm exec tsx scripts/analysis/go/scan-latency.ts $engine $weights 2 |
  Tee-Object -FilePath (Join-Path $stage 'go-scan-latency-windows.json')
```

Windows x64、官方 KataGo v1.18.1 Eigen AVX2、g170 b6c96，程序及权重的来源和 SHA-256 同上。单分析线程、单搜索线程，配置 SHA-256 为 `450ff0a8aa418df94c8b6df2da2e2f977c22e0abb2248c277f0c43de9a25b6c0`。黑方视角、情境超级劫、中国数子、白贴 7.5 目。每份测例的 24 个响应均通过 32 visits、手番及候选合法性校验。

| 棋盘与轮次 | 首批毫秒（重启／复用） | 总毫秒（重启／复用） | 启动次数（重启／复用） |
| --- | ---: | ---: | ---: |
| 9 路，第 1 轮 | 2280／2222 | 9957／7629 | 4／1 |
| 9 路，第 2 轮 | 2201／2423 | 8570／9480 | 4／1 |
| 19 路，第 1 轮 | 2292／2850 | 9209／10047 | 4／1 |
| 19 路，第 2 轮 | 1931／2391 | 7963／7513 | 4／1 |

每批重启时，四次启动合计占对应总耗时的约 18%–20%。单次报就绪用时为 358–630 毫秒。四组对照各有两组总耗时上升和下降，负载波动大于部分组间差值，暂无法得出稳定的总耗时降幅。

优化保留六根一批及逐批绘图。同一次扫描仅在棋盘尺寸、正谱前缀及扫描编号匹配时接用前一批进程。批间不占用搜索锁，空闲两秒自动回收。完成、取消、后台、换谱、离开与应用退出释放进程，批次错误也会回收本次搜索。单手分析和人机应手优先获得工作锁，沿用各自原请求和预算。出错仍可重新分析，暂停后继续使用新编号并保留已完成曲线。

已通过前端专项 17 项及 TypeScript 静态检查。Windows 11 x64 集成调试 EXE 在断网 WebView2 实测跨批 PID 复用、完成或主动取消后回收、两秒空闲回收以及关闭程序回收。单手查询仍得到 128 次访问。9／13／19 路实战形势与人机、含停着的逐手对照、关键手导航、两种试走和原存档隔离均通过。Android 真机及 macOS 未测。

## 复盘查看推荐变化

在「围棋 → 棋谱」打开 9／13／19 路棋谱。选中正谱着手阶段的局面，运行「KataGo 分析」或「比较正谱下一手」。有合法 PV 的候选会显示「查看推荐变化」。打开时先显示第一手，可逐手前后浏览，退到第 0 手即可对照正谱起点。「返回原谱」恢复原来的一手和分析结果，直接切换正谱步数会关闭旧变化。

变化读取现有 KataGo 回应中的 `moveInfos[].pv`，沿原谱完整历史按本桌规则验前八手。PV 缺失或首步与候选不同，候选仍可照常试走。占点、自杀、情境超级劫或无法识别的着法结束预览，保留此前合法步骤。第二次连续停着会显示进入死子确认的局面，预览就此停止。预览期间不派发新的引擎请求，棋谱和续局均不写入。

```powershell
pnpm exec tsc --noEmit
pnpm exec tsx --test --test-concurrency=2 tests/variant-go-review.test.ts tests/variant-go-compare.test.ts tests/variant-go-replay-trial.test.ts
$stage = Join-Path $env:TEMP 'dragon-table-katago-v1.18.1'
$engineDir = Join-Path $stage 'engine'
$weights = Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz'
pnpm exec tsx tests/variant-go-review.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
```

TypeScript 静态检查及 20 项围棋专项已通过。Windows 11 x64 集成调试版在 360 像素宽的断网 WebView2 用官方 KataGo v1.18.1 Eigen AVX2 和 g170 b6c96 权重实测，沿用单手 128 visits、黑方视角。逐手浏览和转试走均复用同一回应，验证未额外请求引擎。返回原谱、切手取消、已有棋谱及续局隔离通过。Android 真机和 macOS 未测。

### 从推荐变化选边试走

尚可着手时，在「查看推荐变化」当前步点「从这里试走」，选择「双方自己下」「我执黑，电脑执白」或「我执白，电脑执黑」。人机沿用正谱试走的本机 KataGo 和基础电脑选择。点「取消选择」留在同一变化步，恢复打开前的选项。点「开始试走」以当前变化局面开分支，保留此前的提子、停着和情境超级劫。只有轮到 KataGo 应手时才新增一次搜索。

可撤到原谱分叉点，包括撤回已经浏览的变化手数。撤回后若轮到电脑，须点「继续试走」才重新派发应手。返回原谱、切手或离开沿用现有试走取消逻辑。试走只保留在当前复盘内存中。

```powershell
pnpm exec tsc --noEmit
$env:GO_ANDROID_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm exec tsx --test --test-concurrency=2 tests/variant-go-android-browser.test.ts tests/variant-go-replay-trial.test.ts tests/variant-go-review.test.ts tests/variant-go-compare.test.ts tests/variant-go-whole-game.test.ts
$stage = Join-Path $env:TEMP 'dragon-table-katago-v1.18.1'
$engineDir = Join-Path $stage 'engine'
$weights = Join-Path $stage 'kata1-b6c96-s175395328-d26788732.txt.gz'
pnpm exec tsx tests/variant-go-review.ui.ts src-tauri/target/debug/dragon-kings-table.exe $engineDir $weights
```

TypeScript 静态检查与 30 项专项通过。Windows 无头 Chrome 用 Android 前端配置和 IPC 替身验证了取消、手动试走、两种执色、KataGo 路径单次派发、显式继续、迟到应手丢弃，以及实际运行的纯本地基础电脑。9／13／19 路规则测试覆盖原分叉点和变化历史。Windows 11 x64 Tauri Debug 在 360 像素断网 WebView2 中用官方 KataGo v1.18.1 Eigen AVX2 和 g170 b6c96 权重回归，验证退出选边、电脑只首次应手一次、撤回改线和 SQLite 原谱字节一致。局面搜索沿用 128 visits、黑方视角。全仓 TypeScript 363 项通过。Android 真机与 macOS 本轮待测。
