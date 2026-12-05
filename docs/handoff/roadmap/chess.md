# 国际象棋开发交接

## 1.1.0 好友联机

从「对弈 → 好友联机」创建或加入以 C 开头的局域网房间。棋盘沿用标准规则、座位视角、升变选择和重复局面的规则和棋。双方确认悔棋后按新历史重放，认输和规则终局进入本机棋谱库。Windows 原生双进程及 Windows 到 Android 模拟器通过落子、悔棋、认输和归档，Windows 另通过模拟断线与重连。 [四桌联机复验](p2p-multiplayer.md#验收记录)

Android ARM64 三引擎预览在 4 KiB 页真机通过 Stockfish 19 人机应手、同屏和人机的局势评分与合法下一手高亮。标准 APK 继续使用基础电脑。 [真机样例](../android.md#三引擎预览包真机验收) · [Stockfish 打包](../android.md#arm64-stockfish-原生预览)

阶段 1 的桌面 UCI 评分原型已通过真实 Windows Stockfish 验证。玩法基线为 `158a29d`。探针是独立的命令行入口，可使用另一台电脑上的本地引擎。后续顺序见[总计划](README.md)。

## 运行方式

在仓库根目录执行 `pnpm install --frozen-lockfile` 安装项目依赖。将官方引擎解压到仓库外，传入可执行文件路径。默认使用仓库内的四手短谱，也可用 `--pgn` 指向一份标准国际象棋 PGN。输出为 JSON，可重定向到仓库外。

```powershell
node scripts/analysis/chess/probe.mjs --engine 'D:/engines/stockfish/stockfish-windows-x86-64-universal.exe' --depth 12
node scripts/analysis/chess/probe.mjs --engine 'D:/engines/stockfish/stockfish-windows-x86-64-universal.exe' --nodes 50000 --candidates 3
```

[探针](../../../scripts/analysis/chess/probe.mjs)用 `chess.js@1.4.0` 逐手校验 PGN 主线。支持标准开局和合法的 FEN 起局。每手发送完整的初始局面与已走坐标，保留引擎判断重复局面所需的行棋历史。每条候选变化都从当手局面逐步校验，输出坐标、SAN、搜索深度、节点数、耗时和评分界值。引擎返回非法 PV、未遵守 `searchmoves`、缺少完整候选或超时会报错。默认每次交互限时 15 秒，可用 `--timeout-ms` 调整。

每手先以 MultiPV 取候选，再用相同的搜索预算、MultiPV 1 和 `searchmoves` 分别给首选与实走打分。实走等于首选时复用评分。每次搜索前重置引擎，固定 1 线程和 16 MiB 哈希。比较使用同一个行棋方根局面。当双方评分均是无界值的 `cp` 时，输出首选减实走的估算差值，保留低预算波动产生的负数。有界值或含 `mate` 时保留原始类型，差值留空。黑方分数换为白方视角时，数值反号，上界和下界互换。固定深度与固定节点是两种预算，固定深度下各候选可能耗用不同节点数。

## Windows 实测

2026-12-03 使用 Windows 11 x64（26200）、AMD Ryzen 7 9800X3D、Node 24.22.3 和官方 Stockfish 19。用[四手短谱](../../../scripts/analysis/chess/fools-mate.pgn)跑完全部位置。下载解压后，评分过程仅通过本地进程的标准输入输出交互。

| 手 | 实走 | MultiPV 前三 | 首选评分 | 实走评分（行棋方／白方） | 估算损失 |
| --- | --- | --- | --- | --- | --- |
| 1 白 | f3 | e4、Nf3、d4 | e4，+27 cp | −61／−61 cp | 88 cp |
| 2 黑 | e5 | e5、Nf6、d5 | e5，+78 cp | +78／−78 cp | 0 cp |
| 3 白 | g4 | e3、e4、Nc3 | e3，−66 cp | −1／−1 mate | — |
| 4 黑 | Qh4# | Qh4#、h5、d5 | Qh4#，+1 mate | +1／−1 mate | — |

表格来自深度 12 的一次运行，四手约 0.63 秒。第一手和第三手均在前三候选之外，实走评分来自定向搜索，所有返回变化均通过完整走法校验。固定 50,000 节点的另一次运行约 0.62 秒，第一手首选 e4 为 +26 cp 下界，实走 f3 为 −69 cp 上界，探针保留界值。两次运行的第三、四手均识别到一步将杀。不同预算、引擎版本和设备的分数及排序可变化。

### 引擎来源和校验

- Stockfish 19，标签 `sf_19`，对应源码提交 `edb0d9db6731067ec50ce619ff372b463bc4dd5d`。[官方发布](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19) · [对应源码](https://github.com/official-stockfish/Stockfish/tree/edb0d9db6731067ec50ce619ff372b463bc4dd5d)
- Windows x86-64 universal ZIP 已核对官方公布的 SHA-256 `3c8bf1f9ea66a09350a40df4f632288285ac206d99f33ab5842c408fc30b48a7`。解压后 EXE 的 SHA-256 为 `45bc8e4969147db9c2eb533810637994619bff0eacc81ccfd9854394901bcbd0`。[官方归档](https://github.com/official-stockfish/Stockfish/releases/download/sf_19/stockfish-windows-x86-64-universal.zip)
- 使用该 EXE 内置的 `nn-1a298aa575a0.nnue`。通过官方 `export_net` 导出并实算 SHA-256 `1a298aa575a085434d29027978dc36867fe9c5bcea9376654b7a8eba1e52dfc2`。[官方网络仓库](https://github.com/official-stockfish/networks/blob/master/nn-1a298aa575a0.nnue)
- 引擎采用 GPLv3，归档带有 `Copying.txt` 和源码。仓库保留探针、测试、短谱与摘要。发布含引擎的安装包时，需随发布提供许可证和生成该二进制的对应源码取得方式。[Stockfish 分发条款](https://github.com/official-stockfish/Stockfish/tree/sf_19#terms-of-use) · [发布版本许可证](https://github.com/official-stockfish/Stockfish/blob/sf_19/Copying.txt)

## 测试与换到 Mac

设置 `CHESS_PROBE_STOCKFISH` 可打开真实引擎集成测试。其余新增测试覆盖严格读谱、FEN 起局、升变、候选全线验证、分数界值、UCI 完整候选和超时清理。UCI 生命周期测试使用测试替身，真实引擎测试会验证棋谱实走、前三以外的实走、正的 cp 差值及将杀。Windows 合计通过 18 项，其中 6 项为探针测试（含 1 项真实引擎集成），12 项为现有玩法规则测试。[测试文件](../../../tests/chess-uci-probe.test.ts)

```powershell
$env:CHESS_PROBE_STOCKFISH = 'D:/engines/stockfish/stockfish-windows-x86-64-universal.exe'
pnpm exec tsx --test tests/chess-uci-probe.test.ts tests/variant-chess.test.ts
```

Mac 上先用 `uname -m` 记下当前架构，再下载同标签的 macOS universal 归档到仓库外。用 `shasum -a 256` 核对归档哈希 `a1f0e3bcc5a6927a11fe6fc8e54a779754645f3c2bae2cf13420fd1957adaa77`，解压后对可执行文件运行 `file`，确认机器架构有对应切片。将本机路径传给相同探针并跑真实引擎测试。记录 Apple Silicon 或 Intel、引擎哈希、实际启动和耗时，重点复核前三以外的实走与黑方分数反号。macOS 真机、Tauri 应用内集成、WDL 输出、棋谱分支、整局后台取消与缓存待验证。[官方 macOS 归档](https://github.com/official-stockfish/Stockfish/releases/download/sf_19/stockfish-macos-universal.tar.gz)

```sh
node scripts/analysis/chess/probe.mjs --engine "$HOME/engines/stockfish/stockfish-macos-universal" --depth 12
CHESS_PROBE_STOCKFISH="$HOME/engines/stockfish/stockfish-macos-universal" pnpm exec tsx --test tests/chess-uci-probe.test.ts tests/variant-chess.test.ts
```

## 皮卡鱼可复用的协议边界

[进程层](../../../scripts/analysis/chess/uci.mjs)接收由玩法提供的 `position` 命令和坐标，处理 `uci/uciok`、`isready/readyok`、选项枚举、串行请求、同一搜索深度的候选、`bestmove` 和退出超时。它把 PV 坐标当作原始字符串，保留 `cp/mate`、正负号和界值。当前有限搜索超时会终止进程，正常关闭发 `quit`。应用并发队列、取消时的 `stop` 握手和进程复用策略留待宿主实现。

皮卡鱼可复用进程生命周期和原始分数解析。中国象棋适配器负责 FEN、ICCS 坐标、桌规下的合法性、红方视角、`cp` 的单位解释，以及版本对应的 NNUE 路径。设备装好皮卡鱼后，先通过 `uci` 检查其选项，再验证小预算 `MultiPV`、`searchmoves` 和红黑分数。此处的真实运行结果来自 Stockfish。[Stockfish UCI 文档](https://github.com/official-stockfish/Stockfish/wiki/UCI-%26-Commands) · [Pikafish 官方源](https://github.com/official-pikafish/Pikafish)

## 阶段 2 · 本桌棋谱、PGN 与试走

在国际象棋棋桌点击「本桌棋谱」，打开一份归档，或将单局 PGN 粘贴到「导入 PGN」并点击「导入并复盘」。复盘默认展示棋谱的初始局面，可以点棋谱或用「开局／上手／下手／末手」逐手查看。在目标局面点击「从此处试走」，合法走法、吃过路兵、易位及升变沿用对局规则。「返回主线」恢复试走前的位置，原棋谱及当前对局保持原样。试走仅在页面停留期间存在。

支持标准国际象棋的 SAN 主线与常用及附加 PGN 标签。自定义开局使用 `[SetUp "1"]` 和六字段 `[FEN "..."]`，保留轮到哪一方、回合编号、易位和吃过路兵信息。导入会检查起局的一致性、主线合法性及赛果与棋盘终局是否相符。起局校验覆盖王的位置、易位和吃过路兵权等基本约束。错误可定位的非法着会提示手数。注释、数字注解和 PGN 自带变化在导入时舍弃，历史合法到达证明与扩展 PGN 标签转义仍待覆盖。导出支持再次导入。归档会将旧版棋谱的复盘游标统一到末手再去重，保留原走法、赛果与 PGN 标签。[PGN 格式规范](https://www.saremba.de/chessgml/standards/pgn/pgn-complete.htm) · [模块入口](../../../src/variants/chess/index.ts)

归档复盘的「查看 PGN → 复制 PGN」通过项目现有 Tauri 剪贴板插件写入原主线，成功后在弹窗内提示。剪贴板被拒或不可用时，仍可点「全选 PGN」手动复制。复制使用弹窗中的只读文本，保留自定义 FEN 和主线标签。原棋谱、浏览位置、试走和活跃对局不受影响。

示例（也可直接粘贴至应用）：

```pgn
[Event "黑方升变练习"]
[SetUp "1"]
[FEN "7k/8/8/8/8/8/4p3/K7 b - - 0 23"]

23... e1=N 1/2-1/2
```

### 分析当前局面

归档与试走页均可按需点击「分析当前局面」。前端向桌面命令发送完整起始 FEN 及当前走法前缀，含分支已试走的着法。Stockfish 桥以单线程、最多 30,000 节点和 MultiPV 1 搜索。页面显示当前行棋方视角的 `cp` 或 `mate`、可能的分数界值、合法首选及最多六手变化。点击「试走推荐变化」会在试走分支播放该短线。切手或离开会丢弃旧结果，引擎找不到时显示桌面命令返回的放置路径。全谱评分、缓存和人机属于后续工作。

原生验收可用 `[data-chess-cmd="analyze"]` 请求分析，用 `.ch-analysis-result`、`.ch-analysis-pv` 或 `.ch-analysis-error` 检查响应。推荐变化入口是 `[data-chess-cmd="analysis-line"]`，返回原局面用 `[data-chess-cmd="mainline"]`。

### 本批验证

```powershell
pnpm exec tsx --test tests/variant-chess.test.ts tests/variant-chess-replay.test.ts
```

19 项规则与归档测试通过。Windows Chrome 对 Vite 生产构建的 320 像素宽界面检查通过，覆盖只读走谱、黑方 FEN 起局、试走升变、复制 PGN、返回主线以及当前对局隔离。分析界面的模拟桌面桥验证了请求前缀、评分显示、采用建议、缺引擎错误与过期响应丢弃。[归档与分析测试](../../../tests/variant-chess-replay.test.ts)

2026-12-03，统筹在 Windows Debug、WebView2 和官方 Stockfish 19 中完成 PGN 导入、分析、采用整条推荐变化及返回主线，确认当前对局保持原样。同日 Windows Release 原生复测通过，Stockfish 从三手后的局面返回黑方 `mate +1`，首选 `Qh4#`。复测还覆盖缺引擎路径提示、SQLite 归档重开、重复导入去重、复制主线 PGN 及应用重启后保留当前对局。macOS 待实测。

「复制 PGN」专项共 8 项通过。Edge 从实际复盘界面打开弹窗，通过受控 Tauri IPC 验证成功反馈、拒绝和缺少剪贴板能力时的手动复制、关闭弹窗后的迟到响应、FEN 主线和试走隔离。

```powershell
pnpm exec tsc --noEmit
$env:CHESS_ANDROID_BROWSER = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
pnpm exec tsx --test --test-concurrency=2 tests/variant-chess-replay.test.ts tests/variant-chess-android-browser.test.ts
```

Windows x64 生产前端和原生 Debug 构建通过。WebView2 原生冒烟拦截两条剪贴板 IPC 传输，验证应用发送的原始 PGN、成功提示、拒绝提示、手动全选以及对局与试走保留。系统剪贴板写入待在专用会话中实测。

```powershell
[Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'BelowNormal'
$env:CARGO_BUILD_JOBS = '2'
$env:TAURI_ENV_PLATFORM = 'windows'
pnpm build
cargo build --offline --locked --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
pnpm exec tsx tests/chess-pgn-copy-windows-smoke.ts
```

### 保存 PGN 文件

在归档复盘点「查看 PGN → 保存 .pgn」，通过 Tauri 保存对话框选择目标，默认文件名为 `chess.pgn`。文件用 UTF-8 写入，内容与弹窗中的归档主线一致，包含自定义起局 FEN 和棋谱头字段。弹窗会提示保存成功、取消或失败，复制和手动全选仍可使用。关闭弹窗后才返回的选址结果会被丢弃。

静态检查和 8 项专项通过。Edge 受控 IPC 覆盖了 `.pgn` 筛选、原路径写入、UTF-8 中文头字段、FEN 棋谱重新导入、取消、写入失败、关闭弹窗后的选址响应和试走隔离。

```powershell
pnpm exec tsc --noEmit
$env:CHESS_ANDROID_BROWSER = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
pnpm exec tsx --test --test-concurrency=2 tests/variant-chess-replay.test.ts tests/variant-chess-android-browser.test.ts
```

Windows 11 x64 Tauri Debug、WebView2 原生保存对话框和文件往返通过。脚本打印专属测试进程 PID 和隔离临时路径，确认该进程的「保存 PGN 主线棋谱」对话框并接受预填路径即可复验。脚本检查原生返回路径和实际写出的 UTF-8 内容，再通过棋谱库文件入口回读，核对 FEN、中文头字段、正谱短易位、长易位试走和活跃对局隔离。macOS、Android 原生保存本轮待测。

```powershell
pnpm exec tsx tests/chess-pgn-save-windows-smoke.ts
```

也可在命令末尾传入已构建的 Windows 可执行文件路径。

### 查看和复制当前局面 FEN

从「本桌棋谱」打开归档。主线和试走都可在棋盘下方点「当前局面 FEN」，查看、复制或手动全选当前局面的六字段 FEN。把文本粘贴到棋谱库的「PGN / FEN」可归档为新起点，再从该局面试走。FEN 保留行棋方、易位权、合法的吃过路兵目标、半回合计数和回合编号。原谱走法和以往局面重复次数不随 FEN 带入。电脑正在应手时，按钮会等应手完成后恢复可用。

Windows 无头 Edge 通过受控剪贴板 IPC 验证复制和拒绝时手动全选，覆盖自定义黑方起局、正谱短易位、试走长易位、合法和过期的吃过路兵、被牵制导致的禁着，以及重新导入。已有分析结果和正在运行的分析保留，同屏与人机续局槽不变。8 项专项和 TypeScript 检查通过。Windows 11 x64 Tauri Debug WebView2 实测正谱与试走分别取得对应 FEN，复制拒绝后可以手动全选，回到主线后 PGN 和对局槽一致。浏览器和原生测试均未使用真实剪贴板。macOS 与 Android 真机本轮待测。

```powershell
$env:CHESS_ANDROID_BROWSER = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
pnpm exec tsx --test --test-concurrency=2 tests/variant-chess-replay.test.ts tests/variant-chess-android-browser.test.ts
pnpm exec tsc --noEmit
pnpm exec tsx tests/chess-pgn-copy-windows-smoke.ts <app.exe>
```

### 键盘复盘

在归档主线用 Tab 聚焦「棋谱复盘控制」的按钮，按 `←` 或 `→` 逐手回退或前进，按 `Home` 或 `End` 跳到开局或末手。键盘走同一套按钮操作，会丢弃原局面的待返回分析。到达首尾使当前按钮停用时，焦点移到同一组里可用的按钮。棋盘方向键继续移动格子焦点，PGN 和导入输入框保留浏览器的光标与选区行为，临时试走沿用原有操作。

静态检查及 8 项专项通过。Edge 验证了控制组标签和快捷键、首尾焦点保留、棋盘方向键、PGN 弹窗和试走范围，以及键盘切手后丢弃迟到的分析。Windows 11 x64 集成调试版用真实 Stockfish 复验，覆盖导入输入框、正谱键盘跳转、异步分析失效和分支局面分析。

```powershell
pnpm exec tsc --noEmit
$env:CHESS_ANDROID_BROWSER = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
pnpm exec tsx --test --test-concurrency=2 tests/variant-chess-replay.test.ts tests/variant-chess-android-browser.test.ts
$env:CHESS_PROBE_STOCKFISH = 'D:/engines/stockfish.exe'
pnpm exec tsx tests/chess-compare-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
```

### 翻转归档棋盘

从「本桌棋谱」打开归档复盘，棋盘下方可点「翻转棋盘」。每次打开归档时从白方在下开始。双方自走试走继承正谱朝向，选执白或执黑对电脑时先将所执方置于下方，之后可随时翻转。翻转保留当前手数、分支着法、已选棋子和合法落点，也保留正在跑的搜索和已显示的分析。方向键按屏幕方向移动，返回主线时恢复主线朝向、浏览手数，并将焦点还给「从此处试走」。朝向只在当前复盘界面生效。

国际象棋 56 项测试及 TypeScript 检查通过。Windows 无头 Edge 验证了正常宽度与 320px 窄屏、两个朝向的方向键、两种人机执色、长易位试走，以及原谱与活跃对局隔离。Windows 11 x64 Tauri Debug 在 320 像素 WebView2 用本页已校验的 Stockfish 19 和默认 NNUE 验证真实分析结果保留、翻转不重复请求、已选棋子仍可吃过路兵、返回主线恢复朝向和焦点。局面分析沿用 30,000 节点、行棋方视角。macOS 与 Android 真机本轮待测。

```powershell
$env:CHESS_ANDROID_BROWSER = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
pnpm exec tsx --test --test-concurrency=2 tests/variant-chess*.test.ts
pnpm exec tsc --noEmit
pnpm exec tsx tests/chess-review-branch-windows-smoke.ts <stockfish.exe> <app.exe>
```

## 阶段 4 · 离线战术与基础残局练习首版

从「国际象棋 → 离线练习」进入，也可在对局或归档复盘页点击「离线练习」。选择例题后在棋盘上走棋，可查看提示、答案和讲解，也可重试。「返回棋桌」恢复进入练习前的对局、复盘或试走位置。练习使用独立局面，原棋谱与当前对局保持原样。

| 自制例题 | 判定目标 |
| --- | --- |
| 底线一手杀 | 白方任意合法一手将死，接受 `Ra8#` 和 `Rd8#` |
| 王车收网 | 白方使用王车配合立刻将死，`Rh8#` |
| 升变避免逼和 | 白兵升为后或车，且黑方仍有合法着法。升后造成逼和，升车后黑王可走 `Ka6` |
| 马叉黑王与黑后 | 白马同时攻击黑王和黑后，黑方每种合法应将都留下下一手吃后的机会。接受 `Nbd7+` 和 `Nfd7+`。尝试 `Nh7+` 会得到只将军、黑后仍安全的讲解。 |
| 车牵制黑马 | 白车沿 e 线把 e7 黑马牵制在 e8 黑王前，使马跳开会暴露自己的王。接受 `Rae1` 和 `Rhe1`。尝试 `Ra7` 会得到黑马仍可跳到 c6 的讲解。 |
| 车串击黑王与黑后 | 白方走 `Re1+`，让挡在 e8 黑后前面的 e5 黑王先让开。六个合法应将都允许 `Rxe8` 安全吃后。错着 `Ra5+` 虽然将军，但黑王走 `Kd6` 后白车吃不到后。 |
| 王兵对王（白先例胜） | 白王 e5、白兵 e4、黑王 e8。白方先走，接受进入关键格的 `Kd6`、`Ke6`、`Kf6`。`Kd5` 给了黑王以 `Kd7` 取得对王的机会。 |
| 王兵对王（黑先例和） | 局面相同，黑方先走。`Ke7` 取得对王并守和。`Kd7` 会让白王从另一侧走 `Kf6`，保住升变的胜势。 |

走法、攻击关系和应将由 `chess.js@1.4.0` 判定。棋盘复用对局的渲染、坐标标注和方向键操作。八道原创例题与讲解随应用本地提供，练习进度保留在当次窗口。叉击、牵制和串击按实际走法与局面判题，查看答案时列出所有达成目标的着法。[国际棋联规则第 3、5 条](https://handbook.fide.com/chapter/E012023) · [题目与判题](../../../src/variants/chess/practice.ts)

「车串击黑王与黑后」在牵制题之后。牵制题的王在后面，前方棋子不能离开攻击线。串击题的王在前面，受到直接攻击，只能让开。题目只判第一手，可观看并逐步回放固定示范 `Re1+ Kd6 Rxe8`。

两道王兵题只判第一手。「观看固定示范」按步回放一条选定变化，允许前后浏览，再返回原答题状态。白先示范由 `Ke6` 取得对王，最后安全升后进入王后对王残局。黑先示范由 `Ke7` 取得对王，最终黑王无合法着法且未被将军，实为逼和。开发时离线枚举 e 线王兵残局，校核起始局面的全部合法首着和两条示范的升变前局面。应用使用预设答案和 chess.js 验证过的固定走法。

```powershell
pnpm install --frozen-lockfile --offline
pnpm exec tsx --test tests/variant-chess-practice.test.ts tests/variant-chess-rule-lessons.test.ts
pnpm test
$env:TAURI_ENV_PLATFORM = "windows"
pnpm build
cargo build --offline --locked --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
pnpm exec tsx tests/chess-practice-windows-smoke.ts
pnpm exec tsx tests/chess-rule-lessons-windows-smoke.ts
```

Windows 11 x64 首批实测通过，项目测试 186 项通过、2 项按现有配置跳过，前端生产构建和原生 Debug 构建通过。WebView2 回归在练习期间模拟断网，验证提示、失败重试、等价将杀、王车将死、升变逼和和返回后对局游标相同。恢复连接后，又验证归档试走分支往返和主线保留。[规则测试](../../../tests/variant-chess-practice.test.ts) · [Windows 交互回归](../../../tests/chess-practice-windows-smoke.ts)

2026-12-04，叉击和牵制扩充通过 9 项专项测试。全量在构建结束后重跑，296 项通过，2 项未启用的围棋和中国象棋浏览器测试跳过。Windows x64 生产前端和 Tauri Debug 构建通过。原生 WebView2 在模拟断网下完成五题与三课，验证两道新题的等效解、错手讲解和 360 像素窄屏无横向溢出。对局游标和归档试走状态均保持。Android 真机与 macOS 原生待测。

王兵题扩充通过 11 项专项测试。全量 318 项通过、2 项未启用的浏览器测试跳过。Windows x64 前端生产与 Tauri Debug 构建通过。WebView2 在模拟断网及 360 像素视口下通过诱误、等价首着、固定示范前后步进、安全升后、逼和、返回原答案和对局与归档隔离检查。原五题和三节规则课也通过 Windows 原生冒烟。Android 真机与 macOS 原生待测。

串击扩充通过 13 项专项及 TypeScript 检查。规则测试枚举全部首着和六个合法应将，并验证加入可垫马的反例会被判错。Windows 无头 Edge 和 Windows 11 x64 Tauri Debug 均验证了错着、重试、过关、固定示范及返回原试走。原生断网 WebView2 在 360 像素走完八题，局内和归档状态一致。Android 真机和 macOS 本轮待测。

```powershell
$env:CHESS_ANDROID_BROWSER = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
pnpm exec tsx --test --test-concurrency=2 tests/variant-chess-practice.test.ts tests/variant-chess-rule-lessons.test.ts tests/variant-chess-android-browser.test.ts
pnpm exec tsc --noEmit
pnpm exec tsx tests/chess-practice-windows-smoke.ts <app.exe>
```

## 阶段 3 · 比较归档主线的一手

在国际象棋桌打开「本桌棋谱」，进入归档复盘，点选主线的一手，再点击「比较这一手」。棋盘仍展示该手走完的局面，评分取自该手走前的局面，按原行棋方显示。起始局面尚无实走时按钮停用，末手和造成终局的一手可比较。试走分支继续使用「分析当前局面」。

两次搜索都从同一份起始 FEN 和同一份走前历史发出，分别使用单线程、MultiPV 1、30,000 节点预算。实走等于首选时复用同一评分，否则用 UCI `searchmoves` 单独限制到实走，校验 `bestmove` 和 PV 首着，并逐步校验 PV 的合法性。仅两项都为精确 `cp` 时显示「首选减实走」的估算差。将杀距离和分数上下界保留原单位与符号。换手、进入分支或离开后，旧结果被丢弃，已经开始的计算在预算或超时内结束。本批提供手动单手比较。[Stockfish UCI 命令](https://github.com/official-stockfish/Stockfish/wiki/UCI-Protocol-and-Stockfish-Commands)

2026-12-03 在 Windows 11 x64 Debug、WebView2、官方 Stockfish 19 上通过原生回归。引擎 EXE 的 SHA-256 为 `45bc8e4969147db9c2eb533810637994619bff0eacc81ccfd9854394901bcbd0`，使用内置 `nn-1a298aa575a0.nnue`。卡罗–康防御样例 `1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Nf6 5. Nc3 *` 的第九手实测为首选 `Nxf6+` +18 cp、实走 `Nc3` 0 cp、差值 +18 cp。另一短谱验证了界值不生成差值、黑方终局一步杀复用评分。黑方 FEN 起局样例验证了 `e2e1n` 的升变后缀。回归还用真实 IPC 响应验证了切手、退出的结果隔离，以及分支原有分析。[官方引擎发布](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19) · [Windows 回归](../../../tests/chess-compare-windows-smoke.ts)

```powershell
$env:CHESS_PROBE_STOCKFISH = 'D:/engines/stockfish.exe'
$env:TAURI_ENV_PLATFORM = 'windows'
pnpm exec tsx --test tests/variant-chess-compare.test.ts tests/variant-chess-replay.test.ts
pnpm test
pnpm build
cargo build --offline --locked --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
cargo test --offline --locked --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
pnpm exec tsx tests/chess-compare-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
```

专项 12 项通过，全量 TypeScript 测试 203 项通过、1 项跳过，Rust 25 项通过，前端生产构建和 Windows 原生 Debug 构建通过。原生接缝为 `chess_review.rs` 的可选实走参数和 `usi.rs` 的共享 UCI 会话，Pikafish 调用沿用现有签名及命令。macOS 原生实跑待验证。分数及排序会随引擎版本和预算变化。

## 新手规则课程

从「国际象棋」对局页或归档复盘页点击「新手规则」。每课先介绍规则，再在棋盘上尝试。非法目标提供当场反馈，可查看提示、答案或重试。退出后恢复原对局、复盘游标或试走状态。课程使用本地局面与 `chess.js@1.4.0`，进入和判题均可断网完成，学习状态留在当前课程窗口。

| 课程 | 实际操作 |
| --- | --- |
| 王车易位 | 黑车控制 f1，白方选择长易位，观察王到 c1、车到 d1 |
| 吃过路兵 | 黑兵刚从 d7 到 d5，白兵走到 d6 吃它，并观察 d5 清空 |
| 升变与解将 | 白王被将军，白兵只能斜吃 a8 的黑车来完成本课目标，四种升变均接受 |

例题为专门构造的局面。测试另覆盖易位权丢失、王正在被将军、吃过路兵的时效，以及牵制导致的吃过路兵禁着。[国际棋联规则第 3.7–3.9 条](https://handbook.fide.com/chapter/E012023) · [课程题目](../../../src/variants/chess/rule-lessons.ts)

公共练习路由可从棋桌模块的 `index.ts` 调用 `mountRuleLessons(root, onExit)`，获得清理函数。课程调用 `onExit` 报告返回操作，路由负责下一页与卸载。当前棋桌按钮使用同一课程界面的弹窗入口。独立页和弹窗都使用同一套棋盘交互。

```powershell
pnpm exec tsx --test tests/variant-chess-rule-lessons.test.ts tests/variant-chess-practice.test.ts tests/variant-chess-compare.test.ts
pnpm test
$env:TAURI_ENV_PLATFORM = 'windows'
pnpm build
cargo build --offline --locked --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
pnpm exec tsx tests/chess-rule-lessons-windows-smoke.ts
pnpm exec tsx tests/chess-compare-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
```

Windows 11 x64 Debug 和 WebView2 原生通过。使用模拟断网完成三课、非法落点反馈和重试，核对退出后当前对局及归档试走原样保留，并验证独立挂载、返回回调和清理。原有离线战术、残局的原生回归通过。官方 Stockfish 19 的逐手比较原生回归也通过。专项 12 项通过，全量 216 项通过、1 项跳过，前端生产与原生 Debug 构建通过。macOS、Android 及公共壳接线待实测。

## 人机对弈首版

在国际象棋桌点击「人机对弈」，选择执白或执黑。执黑时棋盘翻转，电脑先走。可以暂停、查看本局任意一步，再回到最新继续；关闭应用后重新进入同一入口即可续局。通过「重新开局」和执棋方选择确认覆盖人机续局。同屏对局继续使用原续局槽，旧棋谱和 PGN 入口照常可用。

Windows 和 macOS 优先用本机 Stockfish。人机复用 `chess_review_search` 命令的 30,000 节点、单线程和 MultiPV 1 搜索，提交标准起局 FEN 与坐标走法历史。桌面引擎缺失时显示原生错误及路径，可手动选择「改用基础电脑」。Android 根据本机能力启用 Stockfish。没有本机资源时使用「基础电脑 · 本机离线」。暂停、翻谱、离桌或重开会丢弃过期应手，已启动的原生搜索在现有预算或超时内结束。[官方 Stockfish 19 发布](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19)

将死和规则和棋沿用 ChessMatch。玩家可手动保存已走棋谱，终局会尝试自动归档；入库失败时可重试。归档保存在本桌 SQLite 棋谱库，可在归档复盘或导出 PGN。「人机对弈」使用独立本地续局槽，四桌备份可带走已归档的人机棋谱，活跃人机槽当前仅在本机保留。人机从标准起始局面开局，难度选项见后文。公共路由可从国际象棋模块调用 `mountCpu(root)` 获取卸载函数，并用 `hasUnfinishedCpu()` 判断是否有可续的人机对局。

### 人机验证

```powershell
pnpm install --frozen-lockfile --offline
$env:CHESS_PROBE_STOCKFISH = 'D:/engines/stockfish.exe'
pnpm exec tsx --test tests/variant-chess-cpu.test.ts
pnpm test
$env:TAURI_ENV_PLATFORM = 'windows'
pnpm build
cargo build --offline --locked --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
pnpm exec tsx tests/chess-cpu-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
pnpm exec tsx tests/chess-rule-lessons-windows-smoke.ts
pnpm exec tsx tests/chess-compare-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
```

2026-12-03，Windows 11 x64 原生 Debug、WebView2 和官方 Stockfish 19 实测通过。使用官方通用 Windows EXE，SHA-256 为 `45bc8e4969147db9c2eb533810637994619bff0eacc81ccfd9854394901bcbd0`。原生脚本覆盖缺引擎路径、断网时使用基础电脑、Stockfish 对弈的白黑两色、暂停后丢弃真实旧应手、关闭再开后续局、复盘回到最新、同屏隔离、将死后 SQLite 自动归档和打开棋谱。专项 4 项通过，全量 232 项通过、1 项跳过，前端生产与原生 Debug 构建通过。旧新手规则与真实 Stockfish 逐手比较的 Windows 原生回归通过。Android 目标前端生产构建通过，Android 真机与 macOS 尚未验证。[人机测试](../../../tests/variant-chess-cpu.test.ts) · [Windows 原生脚本](../../../tests/chess-cpu-windows-smoke.ts)

## 对局单步悔棋

进入「国际象棋 → 同屏对弈」或「国际象棋 → 人机对弈」，在最新局面点击「悔棋一步」。每次撤销最后一手，恢复行棋方、易位权、吃过路兵状态、计数与赛果，并立刻更新续局。申请或协议和棋本身也算一步操作，撤回后可以在原局面继续。人机悔棋后进入暂停，点击「继续对局」才恢复，轮到电脑时从恢复的局面重新搜索。若 Stockfish 正在计算，已启动的搜索会在预算内结束，旧结果不会落子。终局可撤回并重走，棋谱库中的快照继续保留。查看本局旧手时须回到最新才可悔棋。

规则状态沿用 chess.js 1.4.0 的撤着及本桌的重复局面计数，使用既有续局格式。归档中的分支撤回见下节。

```powershell
$env:CHESS_PROBE_STOCKFISH = 'D:/engines/stockfish.exe'
pnpm exec tsx --test tests/variant-chess.test.ts tests/variant-chess-cpu.test.ts tests/variant-chess-replay.test.ts
pnpm test
$env:TAURI_ENV_PLATFORM = 'windows'
pnpm build
cargo build --offline --locked --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
pnpm exec tsx tests/chess-cpu-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
```

2026-12-04，专项 26 项通过，`pnpm test` 在指定真实引擎后 247 项通过、1 项可选中国象棋浏览器测试跳过。Windows x64 前端生产构建和 Tauri Debug 原生构建通过。WebView2 原生脚本覆盖同屏撤销及续局、人机撤回电脑着法后显式继续、撤回正在等电脑应手的人类着法并重启续局、将死撤回、SQLite 归档响应迟到和旧终局棋谱回放。使用上节同一官方 Stockfish 19 通用 Windows EXE 与校验值，单线程、30,000 节点。macOS 和 Android 悔棋交互待实测。

## 棋谱试走与电脑对练

从「国际象棋 → 棋谱」打开一局，停在要练习的位置并点「从此处试走」。默认双方自走，也可在「试走变化」中选择「执白对电脑」或「执黑对电脑」。执黑时棋盘翻转。切换执棋方或电脑来源可以沿当前变化继续。「撤回一步」只撤分叉后的走法，退回电脑回合时需要点击「继续试走」。撤回、换边、改变电脑来源或返回主线都会丢弃旧应手。返回主线时恢复分叉前的浏览手数。试走变化随返回或关闭复盘结束，棋谱与活跃续局仍保留。

「导入 PGN / FEN」接受单局 PGN（含合法 FEN 起局）和完整六字段的单独 FEN。单独 FEN 可作为零手棋谱保存，也可导出成带起局标签的 PGN。试走继承起始局面和到分叉点的走法，保留易位、吃过路兵、升变和重复局面计数。单独 FEN 只有局面与计数，重复局面从该局面开始记录。可用 `1. e4 a6 2. e5 d5 3. Nf3 *` 导入后在第 4 手试走 `exd6`，或粘贴 `r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 34` 试走黑方易位。

桌面和具备原生能力的 Android 默认采用 Stockfish，并可切换至「基础电脑」。桌面 Stockfish 缺失时显示原生错误和路径，Android 无原生能力时使用基础电脑。分析和电脑应手沿用现有 Stockfish 命令，使用相同的单线程、30,000 节点预算。撤回时已启动的原生搜索仍在预算内结束，前端只采纳当前分支的结果。双方自走仍可采用局面分析给出的推荐变化。

```powershell
$env:CHESS_PROBE_STOCKFISH = 'D:/engines/stockfish.exe'
pnpm exec tsx --test tests/variant-chess-review-branch.test.ts tests/variant-chess-replay.test.ts tests/variant-chess-compare.test.ts tests/variant-chess-cpu.test.ts tests/variant-chess.test.ts
pnpm test
$env:TAURI_ENV_PLATFORM = 'windows'
pnpm build
cargo build --offline --locked --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
pnpm exec tsx tests/chess-review-branch-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
pnpm exec tsx tests/chess-cpu-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
pnpm exec tsx tests/chess-compare-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
```

2026-12-04，专项 37 项通过，指定实际引擎后全量 253 项通过、1 项可选中国象棋浏览器测试跳过。Windows x64 生产前端、Tauri Debug 和 Android 目标前端构建通过。Windows WebView2 原生脚本使用本页已校验的官方通用 Stockfish 19，验证 PGN 吃过路兵、纯 FEN 起局易位、双方自走、两种执色、撤回或返回主线后丢弃真实迟到应手、电脑回合显式继续及断网下的基础电脑。原有人机与逐手比较的原生回归也通过。macOS 与 Android 真机待测。

## 人机开局难度

从「国际象棋 → 人机对弈」开局或点「重新开局」，选「入门」或「标准」，再选执棋方开始。电脑来源按平台和原生能力显示。续局会恢复原难度，旧档缺少难度时沿用原来的标准档。重开预选当前难度及可用的电脑来源，选执棋方开局后才覆盖原对局，取消则继续原局。Stockfish 缺失后手动切换基础电脑时保留选定的难度。档位只作用于人机对局。

| 来源 | 入门 | 标准 |
| --- | --- | --- |
| Stockfish | 先取得原首选，再从合法着法中用单层基础估值提名一手备选，发送 `searchmoves` 复核。仅在两着都有完整兵值评分、备选低 15 至 180 cp 时采用备选。两着各自采用同一根局面、同一行棋方视角下与该着一致的最后完整评分。遇到将杀、缺少可比评分、备选无效或复核失败时沿用首选。 | 使用现有 UCI 搜索返回的合法 `bestmove`。 |
| 基础电脑 | 看落子后的子力与中心位置，识别立即将死、逼和和常见子力不足。 | 保留首版的两层策略，按对手最不利的应手估计每个候选。 |

Stockfish 仍通过现有 `chess_review_search` 和应用数据目录 `engines/stockfish.exe`（Windows）或 `engines/stockfish`（macOS）运行。每次搜索请求 30,000 节点、单线程、16 MiB Hash、MultiPV 1。入门每回合最多发起两次独立搜索，节点预算合计 60,000。撤销后丢弃旧搜索结果。两档可在部分局面选出同一着。档位强度以当前策略为准，未作 Elo 标定。

实测引擎为官方 Stockfish 19 通用 Windows 版，沿用本页所列官方来源及 EXE SHA-256，UCI 报告默认权重 `nn-1a298aa575a0.nnue`。初始局面下，标准走 `e4`，入门复核后走 `Nc3`，两手完整评价分别为白方 `+32 cp` 与 `0 cp`。基础电脑在 `1. e4 e5 2. Nf3 Nc6` 后，入门走 `Nxe5`，标准考虑黑马可以反吃后走 `Nc3`。基础电脑使用本地 chess.js 1.4.0，无需引擎文件或下载权重。

```powershell
$env:CHESS_PROBE_STOCKFISH = 'D:/engines/stockfish.exe'
pnpm exec tsx --test tests/variant-chess-cpu.test.ts tests/variant-chess.test.ts tests/variant-chess-replay.test.ts tests/variant-chess-review-branch.test.ts tests/variant-chess-compare.test.ts
pnpm test
$env:TAURI_ENV_PLATFORM = 'windows'
pnpm build
cargo build --offline --locked --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
pnpm exec tsx tests/chess-cpu-difficulty-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
pnpm exec tsx tests/chess-cpu-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
pnpm exec tsx tests/chess-review-branch-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
```

2026-12-04，专项 41 项通过，指定真实引擎后全量 257 项通过、1 项可选中国象棋浏览器测试跳过。Windows x64 前端生产构建及 Tauri Debug 构建通过，WebView2 实测覆盖两来源的两档不同着法、重开后取消、重启续局、旧档迁移、基础电脑断网对局和撤回后丢弃迟到的真实限定搜索。同屏隔离、原有人机和棋谱试走的 Windows 原生回归通过。Android 目标前端构建通过，Android 真机与 macOS 原生待测。

## 对局局势分析与 Android 能力接线

从「国际象棋 → 同屏对弈」或「人机对弈」打开本局棋谱下的「分析局势与推荐」。可分析对局当前局面或本局翻谱所选局面。结果显示 Stockfish、行棋方视角、兵值或将杀分数及合法推荐着，起点用虚线、落点用实线高亮。推荐留在棋盘提示中，玩家自行落子。电脑正在思考时分析按钮停用，已结束的最新局面也停用分析。

分析和电脑应手共用一条 Stockfish 队列。切手、落子、悔棋、重开、离桌和进入后台时丢弃旧分析及高亮。已发出的原生搜索仍在原预算内结束，队列中已经过期的请求跳过。每次搜索发送完整起始 FEN 和所看局面前的 UCI 历史，使用单线程、30,000 节点、MultiPV 1。桌面可直接请求，资源缺失时显示引擎文件路径。

Android 由公共提交 `a2fc256cdaa44fab572065ce5d2282cde722e28e` 提供 `chess_stockfish_available` 和 `chess_review_search`。能力为 `true` 时，启用同屏与人机局势分析、归档分析和比较、人机与分支的 Stockfish 来源。为 `false` 时仍可同屏下棋、用基础电脑和浏览只读棋谱。已有 Stockfish 续局在该构建会临时用基础电脑，保留已存电脑来源偏好。此功能分支的 Android 能力验证使用受控 IPC，原生打包与真机实测由公共线完成。

```powershell
$env:CHESS_PROBE_STOCKFISH = 'D:/engines/stockfish.exe'
$env:CHESS_ANDROID_BROWSER = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
pnpm exec tsx --test tests/variant-chess-live-analysis.test.ts tests/variant-chess-android-browser.test.ts
pnpm test
$env:TAURI_ENV_PLATFORM = 'windows'
pnpm build
cargo build --offline --locked --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
pnpm exec tsx tests/chess-live-analysis-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
pnpm exec tsx tests/chess-cpu-difficulty-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
pnpm exec tsx tests/chess-review-branch-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
pnpm exec tsx tests/chess-compare-windows-smoke.ts $env:CHESS_PROBE_STOCKFISH
```

2026-12-04，专项 4 项通过，启用受控 Android IPC 浏览器测试和真实引擎的全量测试 261 项通过、1 项可选中国象棋浏览器测试跳过。Windows x64 前端与 Tauri Debug 构建通过。WebView2 通过同屏和人机分析、白黑视角、桌面缺资源路径、只高亮、队列串行，以及悔棋、重开和离桌后的迟到响应。原生人机难度、棋谱试走及逐手比较回归通过。使用本页已校验的通用 Stockfish 19 Windows EXE 与默认 NNUE。Android 目标前端构建通过，Edge 受控 IPC 覆盖能力开和关、离线后备、棋谱与试走、本机应手、队列及后台失效。Android 真机与 macOS 原生待测。
