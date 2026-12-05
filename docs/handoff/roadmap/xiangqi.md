# 中国象棋开发交接

## v1.1.0 · 局域网棋盘适配

公共 LAN 对局从 `src/variants/xiangqi/lan-board.ts` 调用 `createLanBoard()`。`first` 执红先走，`second` 执黑并在棋盘下方。两端走同一套桌规。棋盘只提议四字符小写 ICCS 着法，例如 `b2b9`。收到宿主确认后，`apply` 才执行，错误座位、非法着和终局后的动作返回 `false`。暂停和非本方手番禁用棋盘。重连或悔棋恢复时用 `reset()` 从标准开局重放已确认动作，四次重复及单方长将随历史恢复。

`snapshot(id, resigned?)` 生成原有 v1 着法序列并保存 `lanId`，同一对局重复归档可按快照去重，异局即使同谱也保留各自记录。可选的 `resigned` 记录 `red` 或 `black`，认输归档保留最后局面并显示胜方；自然终局优先。旧同屏和人机存档沿用原字段。公共宿主负责连接、确认、重连、悔棋和实际写入棋谱库。跨设备备份的共享校验目前严格匹配字段，集成时需为中国象棋归档记录接受 `version,moves,lanId` 及可选的 `resigned`。这两种结构仅用于归档，不用于本机续局槽。

Windows x64 的象棋专项 33 项通过。304 像素 Chromium 棋盘验证红黑朝向、方向键、暂停、合法落点、确认后落子、重复渲染、认输复盘及双方吃子。标准开局重放同时验证四次重复和单方长将，归档测试覆盖原 v1 快照、两色认输、同局身份及自然终局。TypeScript 静态检查通过。整应用原生构建、双设备联机和实体 Android 待公共线集成验证。

```powershell
$env:XIANGQI_REPLAY_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm exec tsx --test --test-concurrency=2 tests/variant-xiangqi-lan.test.ts tests/variant-xiangqi.test.ts tests/variant-xiangqi-replay.test.ts tests/variant-xiangqi-replay-browser.test.ts
pnpm exec tsc --noEmit
```

Android ARM64 提供可选皮卡鱼原生预览和能力查询。普通 APK 仍可使用基础电脑，业务入口待统筹接线。 [构建与 IPC](../android.md#arm64-皮卡鱼原生预览)

基线提交 `158a29d`。阶段 1 已于 2026-12-03 在 Windows x64 实测，待统筹验收。后续顺序和跨玩法接口见[总计划](README.md)。

## 阶段 2 · 棋谱导入与回看

从「中国象棋 → 本桌棋谱」打开已保存对局，或粘贴 ICCS 坐标步并导入。回看从初始局面开始，可用首局面、上一手、下一手、末局面或点击着法跳转。操作区支持左右方向键、Home 和 End。棋盘显示轮到的一方、上一着和将军提示，着法用本桌生成的中文记谱。未结束的快照回到最后一手仍显示待行棋方。第四次重复在对应一手显示「和棋 · 四次重复」。

导入从标准开局、红方先行。坐标以红方底线为第 0 横线，从左到右为 `a` 至 `i`。着法以空白分隔，可写成 `b2b9` 或 `b2-b9`，大小写均可。首个格式错误、非法走子或终局后的多余着法均报告准确手数。单局主线可加回合编号、空行和分号行注释，详见下方「导入带编号的 ICCS 主线」。

最小样例先红炮吃马，再黑车回吃，回看显示「炮八进七」「车1平2」。

```text
b2b9 a9b9
```

重复终局样例在第 9 手后是第三次同局面，第 13 手后判和。

```text
a3a4 b9c7 b0c2 c7b9 c2b0 b9c7 b0c2 c7b9 c2b0 b9c7 b0c2 c7b9 c2b0
```

本玩法继续使用版本 1 的着法序列作为存档与棋谱。宿主通过 `describeRecord` 校验快照并取得标题、手数与终局信息，通过 `mountReplay` 挂载只读棋盘。实战终局用 `slot.write(value, true)` 通知宿主归档。回看凭快照重建局面及重复裁定，进入或离开回看均无需写回对局槽。

**实际验证（Windows x64）**。25 项象棋测试全通过，包括 Chrome 用 Vite 生产构建载入模块的界面测试。验证了红黑各一手、两次吃子、首末及前后步、重复终局、只读棋盘、宿主槽终局标记，以及 304 像素内容宽度无横向溢出。该界面测试用测试槽验证模块接口。共享 SQLite 入库、旧存档迁移及归档重试由统筹验收。未运行原生 Tauri WebView、Mac 或 Android。

```powershell
$env:XIANGQI_REPLAY_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm exec tsx --test tests/variant-xiangqi*.test.ts
pnpm exec tsc --noEmit
```

在 Mac 或其他主机重跑可将 `XIANGQI_REPLAY_BROWSER` 指向本机 Chromium 或 Chrome 可执行文件。未设置时仅跳过浏览器测试。

### 查看与保存 ICCS 正谱

在「中国象棋 → 本桌棋谱 → 复盘」打开「查看与保存 ICCS」。只读文本显示完整原谱，可用「保存 .iccs」或「保存 .txt」打开系统保存对话框。两个文件格式都使用 UTF-8、连续 ICCS 坐标和单个空格分隔，可以从棋谱库的「从本地文件读取（UTF-8）」重新导入。无着法的棋谱显示说明并禁用保存。

文本从已校验的标准开局主线生成。当前复盘手数、局部试走和引擎候选都不会进入输出，也不写回棋谱库或续局。两个保存按钮共用现有 Tauri 文件选择及文本写入权限，无需新增原生命令。

ICCS 规则和 Chromium 交互专项共 9 项通过，覆盖红黑两次吃子、重复终局往返、分支中的主线预览、两种扩展名、取消和写入失败。TypeScript 静态检查通过。Windows 11 x64 集成调试版在 320 像素断网 WebView2 中通过真实保存对话框写入两种文件，再导入 ICCS 验证正谱逐手一致、局部试走和续局独立。macOS 与 Android 设备未测。

```powershell
$env:XIANGQI_REPLAY_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm exec tsx --test --test-concurrency=2 tests/variant-xiangqi-replay.test.ts tests/variant-xiangqi-replay-browser.test.ts
pnpm exec tsc --noEmit
pnpm exec tsx tests/xiangqi-iccs-export-windows-smoke.ts src-tauri/target/debug/dragon-kings-table.exe
```

原生脚本需要已构建的 Windows Tauri 调试程序、WebView2 Runtime 和项目依赖。脚本给两个真实保存对话框预设隔离目录里的路径，确认保存后会读回文件，经棋谱库逐手验证。脚本用棋谱规则校验文件往返，可在离线环境运行。

### 导入带编号的 ICCS 主线

在「中国象棋 → 本桌棋谱」粘贴主线，或用「从本地文件读取（UTF-8）」打开 `.iccs` 或 `.txt`，再点「导入并复盘」。空行和分号至行末的注释可跳过。回合号可省略，也可在红方着前写 `1.`，在黑方着前写 `1...` 或 `1. ...`。回合号必须与实际红黑轮次一致，可以紧贴坐标。局面、终局和存档都由本桌逐手校验。解析顺序扫描文本并只走一次每手，编号和注释不计手数。支持范围为标准开局单局坐标主线，PGN 标签、FEN、括号变着、花括号评注、结果标记和中文着法均会报错。

编号和坐标用法参照 ElephantChess 的实际 ICCS 示例，点号与分号行注释参考 PGN 的记谱约定。 [ElephantChess ICCS 示例](https://elephantchess.io/about/faq#iccs) [象棋电脑应用规范](https://www.xqbase.com/protocol/cchess_pgn.htm) [PGN 第 5 节和第 8.2.2 节](https://www.saremba.de/chessgml/standards/pgn/pgn-complete.htm)

```text
1. B2-B9 ; 红炮吃马

1... A9-B9
```

导入后前两手为「炮八进七」「车1平2」，导出的正谱为 `b2b9 a9b9`。若末尾另起一行加 `2. j0i0`，应提示第 3 手坐标格式无效。重复终局样例可在每两手前加相应编号，第 13 手仍判和，第 14 手无论有没有回合号都禁止导入。

Windows x64 的 TypeScript 检查及上方两份象棋回放专项通过，共 13 项，含 Chrome 在 304 像素宿主中的编号谱回看、4 MiB 文本扫描和本桌规则校验。Windows 11 x64 Tauri Debug 在 320 像素离线 WebView2 通过了编号文件导入、错误手数反馈、原生保存 `.iccs` 和 `.txt`、再导入及原对局隔离。脚本将输入夹具和导出目录分开，确认预填文件名后保存。macOS 和 Android 真机本轮待测。

## 阶段 3 · 归档局面分析与试走

从「中国象棋 → 本桌棋谱 → 复盘」跳到想看的手数，再点「分析当前局面」。候选显示中文着法、变化、搜索深度和固定红方视角的 `cp` 或将杀分数。黑方行棋时反转原始分数和上下界。点击候选「试走」先走第一手，可用「续走候选」逐手继续，也可用「开始试走」直接进入。返回正谱时恢复原局面。临时分支不写入棋谱库或实战续局。

每次搜索发送从标准开局到当前手的完整 ICCS 行棋历史，包含已经走过的临时分支。原生桥以 `position startpos moves ...` 设置局面，固定单线程、16 MiB Hash、30,000 节点和 MultiPV 3。换局面、退出复盘或点击取消都会向原生桥取消请求，迟到的结果会丢弃。候选的每手在提供试走前按桌规验证，超出桌规终局的后续着法不显示。引擎的重复局面分数只作为局面评估，本桌仍按第四次重复及单方长将规则裁定。原生分析支持最多 4,096 手历史。

### 正谱实走对比

在「中国象棋 → 本桌棋谱 → 复盘」停在要看的那一手之前，点击「对比正谱下一手」。以 `b2b9 a9b9` 为例，首局面比较红方炮八进七，下一局面比较黑方车1平2。两手都按着前行棋方的视角显示，正数利于该方。试走分支、空谱和谱末没有对比按钮。切手、试走、离开或退后台会丢弃未完成的请求。引擎缺失时仍可回看，基础电脑不提供分数。

原生 `xiangqi_compare_move` 用一个请求锁住皮卡鱼，针对完整 ICCS 前缀先做不限着法的单候选搜索。与 Stockfish 的棋谱对比一样，最终 `bestmove` 恰好等于合法正谱实走时直接复用第一次的结果，界面显示「实走即首选」，省掉一次引擎启动和一份 30,000 节点预算。IPC 的第二项此时为 `null`，前端再次核对最终着法并按桌规验证。实走与首选不同时，对同一着前局面用 `searchmoves` 搜索实走，并校验受限搜索的最终着法。两次各用单线程、16 MiB Hash 和 30,000 节点，保持相同的引擎及权重。

前端取与最终着法相符的最深评分。异着两路都有精确 cp 才显示「首选 − 实走」，同着复用已有的精确 cp 才显示 0。两路达到的深度可以不同。将杀、界值、缺分，以及触及本桌终局的变化均单独说明并省略分差。本桌仍负责重复和长将裁定。 [Pikafish UCI 命令](https://github.com/official-pikafish/Pikafish/wiki/UCI-%26-Commands)

Windows x64 的 TS 与 Chrome 模拟 IPC 专项共 16 项通过，覆盖红黑评分、正负分差、将杀、界值、非法或不匹配变化、重复终局、取消、切手和迟到回包。独立 `rustc --test` 通过 3 项，覆盖受限着法、顺序、坐标和取消。另用下节列出的官方 Pikafish 2026-09-06 Windows x86-64 universal 及同包 NNUE，实跑原有 UCI 探针的 30,000 节点预算。红黑四次受限搜索均返回指定实走，根局面、匹配的权重和桌规差异得到独立验证。Windows 11 x64 Tauri Debug 在 360 像素断网 WebView2 用同版程序和权重完成红黑对比、谱末控件、同屏推荐、人机应手和续局槽隔离。全仓 372 项 TypeScript 测试和 31 项 Rust 测试通过，真实 Stockfish 的原生逐手对比回归也通过。macOS 和 Android 真机本轮待测。

同着复用版本在 Windows x64 通过 TypeScript 静态检查、19 项 TS 与 Chrome 模拟 IPC 专项和 6 项独立 Rust 源码测试。覆盖同着只搜一次、取消优先、拒绝以变化或旧回复冒充最终首选、精确 cp 显示零差，以及将杀、界值、缺分和四次重复仍省略分差。用同一官方程序和权重重跑独立 UCI 探针，确认 `b2b9 a9b9` 的红方首选为 `h2e2`，黑方首选为 `a9b9`，后者得到精确 +125 cp。Windows 11 x64 集成调试版断网验证了同一谱例的首手双结果、第二手「实走即首选」、活跃对局隔离及真实皮卡鱼应手。34 项整应用 Rust 测试通过，Android 真机与 macOS 本轮待测。

```powershell
$env:XIANGQI_REPLAY_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm exec tsx --test --test-concurrency=2 tests/variant-xiangqi-review.test.ts tests/variant-xiangqi-analysis.test.ts tests/variant-xiangqi-replay-browser.test.ts
pnpm exec tsc --noEmit
$xiangqiCompareTest = Join-Path ([System.IO.Path]::GetTempPath()) ('dkt-xiangqi-compare-' + [guid]::NewGuid() + '.exe')
rustc --test --edition 2021 src-tauri/src/xiangqi_compare.rs -o $xiangqiCompareTest
& $xiangqiCompareTest
$xiangqiEngineDir = 'src-tauri/target/debug/engine/pikafish'
pnpm exec tsx scripts/analysis/xiangqi/probe.ts "$xiangqiEngineDir/pikafish.exe" "$xiangqiEngineDir/pikafish.nnue" 30000
pnpm exec tsx tests/xiangqi-live-analysis-windows-smoke.ts src-tauri/target/debug/dragon-kings-table.exe
```

原生冒烟需要 Windows Tauri 调试程序、WebView2 Runtime 与项目依赖。将同包引擎和权重放在调试程序所在路径的 `engine/pikafish/` 后运行。

### 安装皮卡鱼

下载下节固定的官方发行包并核对哈希，把本机可执行文件和同包 `pikafish.nnue` 放在应用用户数据目录下的 `engines/pikafish/`。Windows 将可执行文件命名为 `pikafish.exe`，macOS 命名为 `pikafish` 并赋予执行权限。应用也会在资源目录的 `engine/pikafish/` 查找这两个文件。引擎或权重缺失时，分析面板会显示本机用户数据路径。[官方发行页](https://github.com/official-pikafish/Pikafish/releases/tag/Pikafish-2026-09-06)

Windows 在正常应用中使用以下命令，`$pikafish` 指向下节解压目录。

```powershell
$dest = Join-Path $env:APPDATA 'com.ray011116.dragon-kings-table/engines/pikafish'
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item (Join-Path $pikafish 'Pikafish-Windows-x86-64-universal.exe') (Join-Path $dest 'pikafish.exe')
Copy-Item (Join-Path $pikafish 'pikafish.nnue') (Join-Path $dest 'pikafish.nnue')
```

macOS 使用下节解压目录中的双架构可执行文件。

```sh
dest="$HOME/Library/Application Support/com.ray011116.dragon-kings-table/engines/pikafish"
mkdir -p "$dest"
install -m 755 "$pikafish/Pikafish-MacOS-universal" "$dest/pikafish"
cp "$pikafish/pikafish.nnue" "$dest/pikafish.nnue"
```

### 实测与重跑

Windows x64 原生 Tauri WebView 通过离线验收。以官方 Pikafish 2026-09-06 和配套 NNUE 实测，同下节记录的文件哈希一致。原生验收覆盖直接搜索、取消、归档复盘、候选续走、返回正谱和实战槽未更改。脚本使用独立临时用户数据目录，重跑时可用以下资源目录放置引擎。命令从仓库根目录执行，需已构建 Windows 调试应用。

```powershell
$dest = 'src-tauri/target/debug/engine/pikafish'
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item (Join-Path $pikafish 'Pikafish-Windows-x86-64-universal.exe') (Join-Path $dest 'pikafish.exe')
Copy-Item (Join-Path $pikafish 'pikafish.nnue') (Join-Path $dest 'pikafish.nnue')
pnpm exec tsx scripts/table-analysis-windows-smoke.ts src-tauri/target/debug/dragon-kings-table.exe xiangqi
```

29 项象棋测试通过。Chromium 模拟 IPC 另验证红方视角及将杀标签、非法候选过滤、请求取消、过期响应和试走历史。本轮未在 macOS 或 Android 真机运行。原生分析桥支持 Windows 和 macOS。

## 阶段 4 · 本机每日杀局

入口为「中国象棋 → 每日杀局」。首版收录三道原创小局面「双车封锁」「车马两路」「马车接力」，均为红方先行的一步杀。棋桌规则枚举得到的五种正确着法都可以作答，成功后显示答案和封锁退路的原因。合法但未将死的着法会显示结果，点「重试」回到初始局面，也可随时查看答案。

标记为「本机每日题」。从 2026-12-03 起按设备本地日历轮换三题，同日本机进入始终选同一题。已进入的练习在跨日时保留当前局面，再次进入才按新日期选题。题库内置，使用象棋桌的合法着与将死规则。练习尝试只保留在当前画面，返回对局会恢复当时的棋面与选中棋子，练习期间无续局或归档写入。

Windows x64 生产前端构建通过。启用 Chromium 交互测试后，全仓 186 项通过，跳过 1 项外置 Stockfish 测试。界面回归验证错着、重试、两种等价答案、同日重进与返回对局，另从首页在 320 像素宽的 Chromium 断网会话中实测解题及返回后续局一致。统筹另用 `pnpm tauri build --debug --no-bundle` 生成的原生程序，在 360 像素宽的 WebView2 断网窗口验证每日题、重试、返回原局和真实 SQLite 归档。首版仅含三道一步杀，未保存完成历史。macOS 和 Android 待验。

```powershell
$env:XIANGQI_REPLAY_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm test
pnpm build
pnpm exec tsx --test tests/variant-xiangqi-daily.test.ts tests/variant-xiangqi-replay-browser.test.ts
```

## 阶段 4 · 解将与残局练习

入口为「中国象棋 → 解将与残局练习」，与每日杀局分开。题目为原创固定局面，使用本桌走法与终局规则，断网可练。每步显示结果，可以查看原因和重试。返回对局保留原局面、选中棋子及棋谱。练习进度只保存在当前画面。

- 「解炮将并吃炮」要求解将的同时吃掉黑炮。车九平五和马三退五都能完成。帅五平四也能解将，但未达到吃炮目标。界面把合法但未达成目标的着法与非法着分开提示。
- 「车先将，兵马收官」要求首着将军，黑方只有一着可应，红方再一步将死。车九进二迫使黑将走 e8，车九平五迫使黑将走 f9，两条路线各有两种合法杀法，规则枚举均接受。练习验证这两条短路线，未使用残局表库裁定例胜或例和。

Windows x64 的 Vite 生产构建及 Tauri 调试构建通过。全仓测试 201 项通过，跳过 1 项外置 Stockfish 测试。360 像素宽的 WebView2 断网回归通过，实操了非法着、合法但未达目标、重试、解将、两条残局应手、一局每日杀局以及返回原局。前后对比了续局和 SQLite 棋谱的原始内容。macOS 和 Android 尚未实测。

```powershell
pnpm exec tsx --test tests/variant-xiangqi-practice.test.ts tests/variant-xiangqi-daily.test.ts
$env:XIANGQI_REPLAY_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm test
pnpm build
pnpm exec tauri build --debug --no-bundle
pnpm exec tsx tests/xiangqi-practice-windows-smoke.ts src-tauri/target/debug/dragon-kings-table.exe
```

### 三步连将 · 兵马逼将

从「中国象棋 → 同屏对弈 → 解将与残局练习」的「选择练习」打开「三步连将 · 兵马逼将」。这是原创固定局面，红方每步都须将军，三步内要让黑方无合法应手。判题用本桌合法着和将死规则穷举黑方全部应手。黑方自动走后续需要红方步数最多的应手，同样难度按本桌着法顺序选第一着。界面列出黑方可选应手和实际走的着法。走错时会指出未将军，或给出足以打破时限的黑方具体应手，随后可重试或查看当前步的全部解答。

- 「兵四进一」路线为 `f7f8 f9e9 g5e5 d9e8 e5e8`。黑士垫将后，红车吃士将死。
- 「马三进五」后，黑士垫将 `d9e8` 可用 `g5g9` 提前将死。黑将移到中路 `f9e9` 是自动选择的较长应手，红马再走 `e7c8`。若黑将走 `e9f9`，红车 `g5g9` 将死。若走 `e9e8`，红车 `g5g8` 和 `g5e5` 均可将死。
- 「马三进二」也是合法将军，但黑将可横走 `f9e9`，红方无法在余下两步内连续将死。

独立规则测试覆盖上述全部应手和等效解，并确认允许红方走静着时仍无两步强制将死。题库首版只含这一道三步题，既有每日一步杀和原解将、两步残局仍可使用。练习无需引擎与联网，作答进度保存在当前练习画面。

Windows x64 调试版的 320 像素 WebView2 断网实测通过，涵盖错着解释、查看等效开局、较长应手的自动选择、两条通关路线和返回原对局。回归验证了每日一步杀、旧解将和两步题，并核对续局原文、已选棋子与 SQLite 棋谱。象棋专项 52 项通过，全仓 300 项通过、1 项外置 Stockfish 测试跳过。Vite 生产构建和 Tauri 调试构建通过。本轮未在 Android 真机、macOS 或正式安装包运行。

```powershell
$testChrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
$env:XIANGQI_REPLAY_BROWSER = $testChrome
$env:GO_ANDROID_BROWSER = $testChrome
$env:CHESS_ANDROID_BROWSER = $testChrome
pnpm exec tsx --test tests/variant-xiangqi*.test.ts
pnpm test
pnpm build
pnpm tauri build --debug --no-bundle
pnpm exec tsx tests/xiangqi-practice-windows-smoke.ts src-tauri/target/debug/dragon-kings-table.exe
```

### 中炮对屏风马入门

从「中国象棋 → 同屏对弈 → 解将与残局练习」的「选择练习」打开「中炮对屏风马」。学员从标准开局交替走红、黑两方，棋盘显示当前手番、合法落点和上一着。六手走法为 `h2e2 h9g7 h0g2 i9h9 i0h0 b9c7`。走法可见于陈孝坤对傅光明的全国象棋团体锦标赛棋谱。 [对局棋谱](https://www.xqipu.com/qipu/6cfd2249-7993-47bc-93b5-8b8b917c319a)

红炮平中借己方中兵压住黑方中卒。黑方两匹正马从两翼护中卒，跳马也给角车腾出底线格。红车利用炮马让出的二路瞄住黑炮，黑车先平到八路准备接应，等炮调整后再争取向前活动。课程只演示这一条起手顺序。左炮平中、黑方另一匹正马先跳等走法同样合法，试走时会说明它们为何进入另一条出子顺序，并保留当前练习局面供继续尝试。教学用语参考世界象棋联合会刊载的开局教学例子，所有着法及控制点由本桌规则验证。 [开局教学参考](https://www.wxf-xiangqi.org/images/hangzhou-chess/2022_47_guo_baocheng_.pdf#page=11)

无需联网或引擎。结束后可重试或返回原对局，课程进度留在当前画面。每日一步杀、三步杀和旧解将继续从原入口打开。

Windows x64 Tauri 调试版在 320 像素 WebView2 断网窗口走完六手，验证了合法变着反馈、查看答案、重试及返回后的选中棋子、续局和 SQLite 原谱。象棋专项 54 项通过，全仓 322 项通过、1 项外置 Stockfish 测试跳过，Vite 生产构建通过。Android 真机、macOS 和正式安装包未测。

```powershell
$testChrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
$env:XIANGQI_REPLAY_BROWSER = $testChrome
$env:GO_ANDROID_BROWSER = $testChrome
$env:CHESS_ANDROID_BROWSER = $testChrome
pnpm exec tsx --test tests/variant-xiangqi*.test.ts
pnpm test
pnpm build
pnpm tauri build --debug --no-bundle
pnpm exec tsx tests/xiangqi-practice-windows-smoke.ts src-tauri/target/debug/dragon-kings-table.exe
```

### 低兵对单将 · 例胜与例和

从「中国象棋 → 同屏对弈 → 解将与残局练习」的「选择练习」打开「低兵对单将 · 红先例胜」或「低兵对单将 · 黑先例和」。两题使用同一个原创摆法，红帅在 `e0`，红兵在 `d8`，黑将在 `d7`。只改变当前手番。

- **红先例胜**。低兵左右横移到 `c8` 或 `e8` 都控制 `d8`，红帅同时封住 `e7`。黑将没被将军，但已无合法着法，按困毙判黑负。把兵推进 `d9` 则会放出 `d8`，练习会指出黑将的反例应手。
- **黑先例和**。`d7d8` 吃兵是黑方唯一的合法着。吃兵后穷举出 27 个可达的棋面及手番，每个局面均有合法着，双方都无法将军。点「固定示范 · 走一轮」会重放 `e0f0 d8d7 f0e0 d7d8`，每轮四手，到相同棋面与手番第四次出现才由本桌判和。示范没有长将，本桌若在重复区间中仅一方步步将军则判该方负。

这组题用具体摆法对照手番对结果的影响。困毙负和无法分胜负时判和可见世界象棋联合会竞赛规则第 3 条。应用练习中，吃兵后实际走到四次重复才显示终局。 [世界象棋规则，第 3 条](https://www.wxf-xiangqi.org/images/wxf-rules/2018_World_XiangQi_Rules_English2018.pdf#page=15)

题目按本桌走法与终局判定，可离线完成，练习进度留在当次画面。此为当前经典内容的最后一组，后续以对弈和棋谱体验回归为主。象棋专项 57 项通过，含 304 像素 Chromium 交互，TypeScript 静态检查通过。Windows 11 x64 集成调试 EXE 在 320 像素断网 WebView2 完成两题，且原有续局和 SQLite 棋谱一致。Android 真机、macOS 和正式安装包未测。

```powershell
$env:XIANGQI_REPLAY_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm exec tsx --test --test-concurrency=2 tests/variant-xiangqi*.test.ts
pnpm exec tsc --noEmit
# 仅在统筹分配原生时段后执行
cmd /d /c 'set CARGO_BUILD_JOBS=2&& pnpm tauri build --debug --no-bundle'
pnpm exec tsx tests/xiangqi-practice-windows-smoke.ts src-tauri/target/debug/dragon-kings-table.exe
```

## 阶段 4 · 新手规则

入口为「中国象棋 → 新手规则」。用选择器在三道原创小局面间切换。先选指定红子，再点落点。错着保留原题，可看原因后继续尝试，或点「重试」回到题首。正确着法在棋盘上实际走出，并用同一套桌规验证。课程与每日杀局、解将与残局练习共用桌内练习挂载和返回流程，课程状态留在当前画面。

- 「隔炮架吃子」用三条路线比较没有炮架、恰好一个炮架和隔着两个棋子。红炮正确吃掉黑车后，作炮架的红兵仍在原位。
- 「蹩马腿」比较同一红马朝两个方向吃卒。右侧红兵挡住直行第一格，两个对应落点均不可走；左侧红马可以吃卒。
- 「将帅照面」用红炮作两将之间唯一的间隔。横移会照面，七个合法的中路纵移都可完成。

练习不读写续局或棋谱。模块内的 `mountRuleLessons(root, onReturn)` 与已有练习同样返回清理函数，现由中国象棋桌的练习入口调用。未来公共导航可在棋桌路由中使用同一入口，宿主接口和存档格式无需迁移。

Windows 全仓测试启用 Chromium 回归后 217 项通过，跳过 1 项外置 Stockfish 测试。象棋三组练习专项共 10 项通过，Vite 生产构建和 Tauri 调试构建通过。原生 WebView2 断网回归在 320 像素下走完三课并验证反馈与重试，在 360 像素下复跑解将、残局和每日杀局，最后确认续局、所选棋子及 SQLite 原始棋谱未变，且旧谱可打开。课程仅含三项规则且不记录完成进度，塞象眼、九宫、macOS 与 Android 实测留待后续。

```powershell
pnpm exec tsx --test tests/variant-xiangqi-rule-lessons.test.ts tests/variant-xiangqi-daily.test.ts tests/variant-xiangqi-practice.test.ts
$env:XIANGQI_REPLAY_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm test
pnpm build
pnpm exec tauri build --debug --no-bundle
pnpm exec tsx tests/xiangqi-practice-windows-smoke.ts src-tauri/target/debug/dragon-kings-table.exe
```

## 中国象棋人机首版

从「中国象棋 → 人机对弈」进入。可执红先行或执黑后行，棋盘仍以红方在下显示。人机采用独立续局键 `dragon-kings-table.cpu.xiangqi`，每手合法着法提交后保存，重新开局需确认覆盖。切桌或进入后台暂停电脑，恢复时只为当前未完成的电脑回合发出请求。可以手动保存当前棋谱，终局自动归档，失败可重试。棋谱仍使用本桌版本 1 的走法序列，经同一 SQLite 接口进入「本桌棋谱」。同屏、每日题和练习继续使用各自原入口。

Windows 和 macOS 有匹配的本机皮卡鱼时优先使用它。安装路径和权重见上面的归档分析与下方发行包说明。复用现有 `xiangqi_review_search` 与 `cancel_table_analysis`，按标准开局及完整 ICCS 历史搜索，单线程、16 MiB Hash、30,000 节点，取合法的 `bestmove`。皮卡鱼缺失、失败或给出不合法的应手时，会明确显示「基础电脑」。Android 直接使用「基础电脑」，只用桌规合法着和两手（己方一着加对方一着）浅层估值，无需引擎、网络或模型文件。

行棋、将死、困毙、第四次重复与单方长将都由 `XiangqiGame` 裁定。皮卡鱼的重复评价及 `bestmove (none)` 仅影响候选，桌规仍允许行棋时由基础电脑接手。发请求时的对局与当前对局不一致，或请求已取消，回复不能落子。集成入口为 `mountCpu(root)` 和 `hasUnfinishedCpu()`，当前公共宿主可继续通过桌内入口验证。人机活跃槽尚未加入跨桌备份，已归档的人机棋谱可随本桌棋谱备份。

从仓库根目录运行下列命令。将下文官方发行包解出的 Windows 通用可执行文件放在 `src-tauri/target/debug/engine/pikafish/pikafish.exe`，同目录放匹配的 `pikafish.nnue`，再运行最后一行。

```powershell
$env:XIANGQI_REPLAY_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm exec tsx --test tests/variant-xiangqi-cpu.test.ts tests/variant-xiangqi-replay-browser.test.ts
pnpm test
pnpm build
pnpm exec tauri build --debug --no-bundle
pnpm exec tsx tests/xiangqi-cpu-windows-smoke.ts src-tauri/target/debug/dragon-kings-table.exe
```

Windows 原生调试版的 WebView2 离线交互用真实皮卡鱼 2026-09-06 和同批 NNUE，验证了执红、执黑、360px 布局、从桌内返回、独立续局、手动保存及第四次重复后自动写入 SQLite。用页面生命周期事件和切桌触发取消后，恢复恰好完成一个电脑回合。Chromium 专项 7 项通过，另用可控 IPC 回复验证了暂停及卸载后的迟到结果、桌面引擎失败，以及 Android 平台分支全程使用基础电脑。全量测试 234 项通过，1 项外部 Stockfish 测试跳过。Web 构建和 Windows 无安装包调试构建均通过。

Android 真机的后台恢复与入库、macOS 真实引擎和正式安装包尚待验证。后续加入的两个难度档位见下文。

## 同屏与人机单步悔棋

从「中国象棋 → 同屏对弈」或「中国象棋 → 人机对弈」点「悔棋」，每次撤回最后一着，开局无着时按钮不可用。终局可以退回上一手继续下，已经入库的棋谱仍可回看。保存成功后更新当前棋盘、手番和着法标记。旧续局直接可读，使用保留着法重建四次重复计数和单方长将历史。

人机悔棋会取消旧请求，过期应手会被丢弃。若撤回的是电脑着法，点「继续电脑落子」才开始新搜索。等待状态会随人机续局保存，切桌或离开后仍然有效。撤回玩家着法时可立即另走一着。

Windows x64 调试版在 360 像素 WebView2 离线窗口实测同屏悔棋、人机双方座位、等待状态重开棋桌后恢复、真实皮卡鱼继续落子、取消旧应手、第四次重复终局撤回后重现，以及已归档记录仍可查询。使用下节的官方 Pikafish 2026-09-06 Windows x86-64 universal 和同包权重，哈希与下节一致，复用单线程、16 MiB Hash 和 30,000 节点预算。悔棋界面不展示评分。专项覆盖吃子与手番恢复、长将终局复现和迟到回包。macOS、Android 真机及正式安装包尚未实测。

```powershell
$env:XIANGQI_REPLAY_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm exec tsx --test tests/variant-xiangqi*.test.ts
pnpm test
pnpm build
pnpm tauri build --debug --no-bundle
# 将官方 pikafish.exe 和 pikafish.nnue 放入 src-tauri/target/debug/engine/pikafish/
pnpm exec tsx tests/xiangqi-cpu-windows-smoke.ts src-tauri/target/debug/dragon-kings-table.exe
```

专项 47 项通过，全仓 248 项通过、1 项外置 Stockfish 测试跳过。Vite 生产构建和 Tauri 调试构建通过。

## 棋谱试走与电脑应手

从「中国象棋 → 本桌棋谱 → 复盘」定位任意仍可行棋的局面，在「试走方式」选双方自己走、我执红或我执黑，然后点「开始试走」。试走内可以逐次「撤回一手」，最早退到该次试走的起点。撤回电脑着法后，点「继续电脑落子」才开始新请求。点「返回正谱」回到原手数及只读棋面。切到另一正谱位置或退出复盘也会结束该分支。分支保留在本次复盘内存中。

本桌从正谱前缀重建重复、长将与着法历史。分支的胜负按本桌规则裁定。电脑复用实战人机的皮卡鱼与基础电脑，搜索携带正谱及试走的完整 ICCS 前缀。撤回、返回正谱、跳到其他手数、退后台或卸载会取消不适用的请求，迟到回复不再落子。桌面皮卡鱼失败时使用基础电脑，Android 直接使用基础电脑。原 SQLite 棋谱和两个实战续局槽可以继续独立使用。

Windows x64 调试版的 360 像素 WebView2 离线回归，实测红黑两方真实皮卡鱼应手、显式继续、手动吃子及撤回，并对比 SQLite 原谱及两个续局槽。使用下节官方 Pikafish 2026-09-06 Windows x86-64 universal 与同包权重，复用单线程、16 MiB Hash 和 30,000 节点。试走应手没有评分展示，复盘分析仍为红方视角。Chromium 验证 Android 基础电脑、Windows 模拟 IPC 迟到回包、重复终局重现与 304 像素布局。macOS、Android 真机及正式安装包尚未实测。

```powershell
$env:XIANGQI_REPLAY_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm exec tsx --test tests/variant-xiangqi*.test.ts
pnpm test
pnpm build
pnpm tauri build --debug --no-bundle
# 将官方 pikafish.exe 和 pikafish.nnue 放入 src-tauri/target/debug/engine/pikafish/
pnpm exec tsx tests/xiangqi-trial-windows-smoke.ts src-tauri/target/debug/dragon-kings-table.exe
```

象棋专项 47 项通过，全仓 248 项通过、1 项外置 Stockfish 测试跳过。Vite 生产构建、Tauri 调试构建及原有 Windows 人机悔棋回归通过。

## 人机难度

在「中国象棋 → 人机对弈」开始新局或点「重新开局」时，可选择「入门」或「标准」。对局状态显示当前难度，续局与悔棋继续使用所选档位。版本 1 旧续局缺少难度字段时按原策略恢复为「标准」。棋谱试走的电脑使用标准档。

| 对手 | 入门 | 标准 |
| --- | --- | --- |
| 皮卡鱼 | 从现有候选中取第一个合格的替代着。替代着须与 `bestmove` 对应的首选同深度，双方评分为精确 cp 且相差不超过 100，整条候选须通过桌规校验。保留首选的一步桌规胜局，无合格替代时走 `bestmove`。 | 直接使用合法的 `bestmove`。 |
| 基础电脑 | 走一手后立即估值。 | 计入对手的一手应对，以最不利应对后的估值选着。 |

现有原生 IPC 没有难度参数。两档均使用原有单线程、16 MiB Hash、30,000 节点、MultiPV 3，界面根据结果选着，因此某些局面两档会走同一着。档位没有等级分标定。皮卡鱼仍用本桌规则提交走法和裁定结果，无法提供合法应手时由同档基础电脑接手。

Windows x64 调试版的 360 像素 WebView2 断网回归中，用下文固定的官方 Pikafish 2026-09-06 与配套 NNUE 实测。红方 `b2e2` 后，标准档黑方走 `b9c7`，入门档走 `b7e7`。重开选择、取消改档、悔棋暂停、返回后续局与原有复盘试走均通过。Chromium 的 Android 平台分支实测基础电脑在 `b2b9 a9b9` 后分别走 `h2h9`（入门）与 `h2e2`（标准），也验证了无难度字段的旧存档。macOS、Android 真机及正式安装包未测。

```powershell
$env:XIANGQI_REPLAY_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm exec tsx --test tests/variant-xiangqi*.test.ts
pnpm test
pnpm build
pnpm tauri build --debug --no-bundle
# 将官方 pikafish.exe 和 pikafish.nnue 放入 src-tauri/target/debug/engine/pikafish/
pnpm exec tsx tests/xiangqi-cpu-windows-smoke.ts src-tauri/target/debug/dragon-kings-table.exe
pnpm exec tsx tests/xiangqi-trial-windows-smoke.ts src-tauri/target/debug/dragon-kings-table.exe
```

象棋专项 49 项通过，全仓 250 项通过、1 项外置 Stockfish 测试跳过。Vite 生产构建和 Tauri 调试构建通过。

## 同屏与人机局势分析

在「中国象棋 → 同屏对弈」或「人机对弈」的「局势分析」点「分析并推荐下一手」。同屏可分析任一方的行棋回合，人机仅在玩家手番开放。最多显示三条经桌规验证的候选，分数固定为红方视角，分别显示 cp、将杀或未返回评分。棋盘轮廓标出推荐的起点与落点，玩家可照常选择任意合法着。分析不会落子，也不会写入续局或棋谱。

复用复盘的 `xiangqi_review_search`、`cancel_table_analysis` 和候选校验，传入当前局面的完整 ICCS 历史。落子、撤回、打开重开确认、离桌或转入后台都会清除旧标记并取消请求，过期结果被丢弃。人机玩家落子时先取消分析，再调度电脑应手，原生象棋搜索也按互斥锁顺序执行。缺少可用皮卡鱼时，界面会报告分析不可用。此时同屏继续按桌规走子，人机继续使用基础电脑。移动端取用方式见下节。

Windows x64 调试版、360 像素 WebView2 断网实测通过。用下节的官方 Pikafish 2026-09-06 Windows x86-64 universal 与匹配 NNUE，复用单线程、16 MiB Hash、30,000 节点和 MultiPV 3，验证两桌推荐、原续局字节一致、电脑应手和旧棋谱候选试走。用没有引擎的原生程序另测了错误提示、同屏走子与基础电脑回退。Chromium 模拟 IPC 验证了黑方评分翻转、将杀、非法候选过滤、撤回及后台取消、过期回包和电脑回合禁用分析。macOS、Android 真机和正式安装包未实测。

```powershell
$env:XIANGQI_REPLAY_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm exec tsx --test tests/variant-xiangqi*.test.ts
pnpm test
pnpm build
pnpm tauri build --debug --no-bundle
$exe = 'src-tauri/target/debug/dragon-kings-table.exe'
# 在调试程序资源目录还未安装皮卡鱼时运行这一行
pnpm exec tsx tests/xiangqi-live-analysis-windows-smoke.ts $exe --without-engine
# 将官方 pikafish.exe 和 pikafish.nnue 放入 src-tauri/target/debug/engine/pikafish/ 后运行
pnpm exec tsx tests/xiangqi-live-analysis-windows-smoke.ts $exe
```

象棋专项 49 项通过，全仓 250 项通过、1 项外置 Stockfish 测试跳过。Vite 生产构建、Tauri 调试构建及原有 Windows 人机悔棋和复盘试走回归通过。

## Android 皮卡鱼能力接入

三引擎预览在 4 KiB 页 ARM64 真机通过皮卡鱼人机应手、同屏和人机的红方视角评分与合法下一手标记。首次搜索后校验了手机上的 NNUE 缓存。 [真机样例](../android.md#三引擎预览包真机验收)

Android 打开同屏、人机或棋谱复盘时调用 `xiangqi_pikafish_available`。只有返回布尔值 `true` 才启用原生皮卡鱼分析及电脑应手。查询期间仍可打开棋谱、旧续局和手动试走，电脑回合待本次查询完成后调度。返回 `false` 或接口缺失时显示本机暂无可用引擎，实战人机和复盘的人机试走使用原档位的基础电脑。查询为真、搜索失败时，人机仍回退到基础电脑，分析显示失败原因。

同屏与人机分析、棋谱分析和试走共用原生 `xiangqi_review_search` 和 `cancel_table_analysis`。启用时继续发送完整 ICCS 历史，经过桌规校验才提交一手。探测回复到达时重新检查回合、页面和撤回暂停状态。已有续局和棋谱格式保持兼容，装带引擎的预览包后可重新打开旧档并使用新能力。Windows 与 macOS 使用原有桌面路径。

Chromium 模拟了 Android 能力为真、为假及旧桥接缺少探测命令。覆盖旧续局与棋谱、延迟探测时的后台和卸载、一次一手、悔棋暂停、实战分析和棋谱试走。Windows 模拟验证桌面不调用 Android 专用探测。象棋专项 50 项通过，全仓 251 项通过、1 项外置 Stockfish 测试跳过，Vite 生产构建通过。Android 引擎实际版本、权重、预算、预览包安装和设备性能由公共原生接入线验证，本次未连接设备。

Windows x64 的 Tauri 调试构建通过。使用下节的 Pikafish 2026-09-06 与同包 NNUE，复跑了 360 像素 WebView2 离线实战分析和棋谱试走，并在安装引擎前验证无引擎回退。沿用 Windows 单线程、16 MiB Hash、30,000 节点和 MultiPV 3，评估仍为红方视角。

```powershell
$env:XIANGQI_REPLAY_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm exec tsx --test tests/variant-xiangqi-replay-browser.test.ts
pnpm exec tsx --test tests/variant-xiangqi*.test.ts
pnpm test
pnpm build
pnpm tauri build --debug --no-bundle
$exe = 'src-tauri/target/debug/dragon-kings-table.exe'
pnpm exec tsx tests/xiangqi-live-analysis-windows-smoke.ts $exe --without-engine
# 将官方 pikafish.exe 和 pikafish.nnue 放入 src-tauri/target/debug/engine/pikafish/ 后再运行
pnpm exec tsx tests/xiangqi-live-analysis-windows-smoke.ts $exe
pnpm exec tsx tests/xiangqi-trial-windows-smoke.ts $exe
```

## 官方引擎与权重

使用官方 `Pikafish-2026-09-06` 发行版，UCI 握手返回 `Pikafish 2026-09-06`。源码固定至 `4c17cee11f888ae1d48a9494f2e2239f019f0a1f`。同一压缩包内含 Windows x86-64 和 macOS 双架构可执行文件、配套 `pikafish.nnue`、许可和使用说明。取发行包内的匹配权重，滚动更新的 `master-net` 适用于随 master 更新的构建。[官方发行页](https://github.com/official-pikafish/Pikafish/releases/tag/Pikafish-2026-09-06) · [官方源码](https://github.com/official-pikafish/Pikafish/tree/4c17cee11f888ae1d48a9494f2e2239f019f0a1f) · [权重版本说明](https://github.com/official-pikafish/Pikafish/issues/130)

| 文件 | SHA-256 |
| --- | --- |
| `Pikafish.2026-09-06.7z` | `41952bbfe2520faceb5902c69e6ab4845cc999841d2b49a95cc1be7867a25e5b` |
| `Pikafish-Android-arm64-universal` | `6c06b8752e10c1ed605fa836d2c9bbf885e9c402b216023040ddf4586f4320b1` |
| `pikafish.nnue`（50,706,378 字节） | `7d13d73569a9b571ba0eb20cf1596247bc2a42738967e61afef6482b231e900e` |
| `Pikafish-Windows-x86-64-universal.exe` | `0d57d64c212e78f96cba9e5e4f140d8872f8faa42ea631a27ab6c5db08509da3` |
| `Pikafish-MacOS-universal` | `3a11f9034ef723bb4068e4cf88a79a12d99507474ba118fa916ec2cecd4f4abe` |

代码采用 GPL-3.0-or-later。发行包的 NNUE 权重采用独立许可，商用须获许可，并限制为合法用途。探针由执行者提供本地文件，仓库不内置二进制或权重。[固定版本源码许可](https://github.com/official-pikafish/Pikafish/blob/4c17cee11f888ae1d48a9494f2e2239f019f0a1f/src/uci.cpp) · [官方 NNUE 许可](https://github.com/official-pikafish/Networks#nnue-license)

## Windows 离线实测

使用 [象棋探针](../../../scripts/analysis/xiangqi/probe.ts) 从标准开局重放自编四手棋谱 `b2b9 a9b9 h2e2 h9g7`，不依赖任何外部棋谱。CPU 为 Ryzen 7 9800X3D，Node 24.22.3。用仓库已有 [AppContainer 启动器](../../../scripts/windows-no-network.cs) 限制真实 Pikafish 进程的网络权限。每次搜索配置单线程、16 MiB 哈希、15,000 节点，发 `ucinewgame` 后重新载入初始 FEN 加行棋历史。每条 UCI 请求限时 12 秒。这次 12 次四手评分搜索各耗时约 9–13 毫秒，计时从发搜索命令到 `bestmove`，不含冷启动和文件校验，也不是基准测试。

- **坐标与局面**。ICCS 为 `a0` 到 `i9`，红方底线为 0，桌面数组第 0 行是黑方底线。FEN 由黑方向红方列出横排，红子大写，`w` 为红走、`b` 为黑走，马和象用 `n`、`b`。用 Pikafish 的 `d` 对照每手前和谱末 FEN 的棋子布局与行棋方。所有输出的候选变化逐着按桌面基础走法复核。首手炮隔子吃马后，引擎返回 `rCbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/7C1/9/RNBAKABNR b - - 0 1`。[固定版本坐标及 UCI 源码](https://github.com/official-pikafish/Pikafish/blob/4c17cee11f888ae1d48a9494f2e2239f019f0a1f/src/uci.cpp)
- **实走与候选**。同一根局面分别跑单候选、以 `searchmoves` 限制实走的单候选、双候选。保留各自的深度、节点、分数类型、界值与走法序列。红方首手 `b2b9` 缺席双候选，但受限搜索返回了该着的评分与变化。双候选和单候选预算各自独立，排序可以不同。[官方 UCI 命令](https://github.com/official-pikafish/Pikafish/wiki/UCI-%26-Commands)
- **评分视角**。原始分数以行棋方为正向，固定红方视角时，黑方分数取反，上界、下界互换。表中的差值取两次单候选的最深共同深度且均为精确分数。实走和同深度最佳着相同时，差值记 0。若没有同深度精确分，或任一分数为将杀，差值留空。Pikafish 的 `cp` 按引擎模型归一化。此轮小预算的微小差值保留原值供排查，暂未设置失误阈值。[固定版本分数转换源码](https://github.com/official-pikafish/Pikafish/blob/4c17cee11f888ae1d48a9494f2e2239f019f0a1f/src/uci.cpp)
- **NNUE 与杀分**。搜索确认加载了显式指定的发行版权重，UCI 报告 `64MiB, (62083, 1024, 32, 32, 1)`。换成损坏文件后引擎报参数不兼容并退出。原创双车杀局中，红方走 `a7a9`、黑方走 `a2a0` 各得到行棋方视角 `mate +1`，固定红方后依次为 `+1`、`-1`。

| 手数 | 实走 | 双候选 | 比较深度 | 同深度最佳着 | 最佳／实走（行棋方 cp） | 最佳／实走（红方 cp） | 行棋方差值（cp） |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: |
| 1 红 | `b2b9` | `h2e2`、`b2e2` | 10 | `b2e2` | +40 / −122 | +40 / −122 | 162 |
| 2 黑 | `a9b9` | `a9b9`、`b7e7` | 10 | `a9b9` | +134 / +154 | −134 / −154 | 0 |
| 3 红 | `h2e2` | `b0c2`、`g3g4` | 8 | `b0c2` | −128 / −133 | −128 / −133 | 5 |
| 4 黑 | `h9g7` | `h9g7`、`b7e7` | 10 | `h7e7` | +178 / +176 | −178 / −176 | 2 |

### 重复局面

实测兵九进一后双马往返，在第 8 手后的同一根局面指定第 9 手 `c2b0`。提交完整历史时，Pikafish 对该着返回精确 `cp 0`，PV 只含 `c2b0`，共搜索 246 节点。改用引擎自己生成的同一根 FEN 并移除历史，返回 `cp -9 upperbound`，PV 继续到 `h7e7`。两者均保留 FEN 的计数。桌规第 9 手到达第三次重复时仍可下，第 13 手到达第四次才判和。Pikafish 的固定版本源码另含长捉、60 回合限着、子力不足及搜索内部重复判定。UCI 握手中没有重复规则切换项。后续分析应保存完整历史和桌规版本，局终由桌面规则裁定，界面将规则差异标为引擎判断。[固定版本规则源码](https://github.com/official-pikafish/Pikafish/blob/4c17cee11f888ae1d48a9494f2e2239f019f0a1f/src/position.cpp)

## 重跑

在仓库根目录安装锁定依赖后运行以下命令。两份测试共 20 项全部通过，覆盖 ICCS、FEN、分数处理、规则和存档。项目 `tsc --noEmit` 通过，全量 `pnpm test` 通过 127 项，另有 1 项外置 Stockfish 测试跳过。末行执行的是真实引擎探针。

```powershell
pnpm install --frozen-lockfile
pnpm exec tsx --test tests/variant-xiangqi-analysis.test.ts tests/variant-xiangqi.test.ts
$pikafish = Join-Path $env:TEMP 'dkt-pikafish-2026-09-06'
New-Item -ItemType Directory -Force -Path $pikafish | Out-Null
$archive = Join-Path $pikafish 'Pikafish.2026-09-06.7z'
$url = 'https://github.com/official-pikafish/Pikafish/releases/download/Pikafish-2026-09-06/Pikafish.2026-09-06.7z'
Invoke-WebRequest -Uri $url -UseBasicParsing -OutFile $archive
if ((Get-FileHash $archive).Hash -ne '41952bbfe2520faceb5902c69e6ab4845cc999841d2b49a95cc1be7867a25e5b') { throw 'SHA-256 mismatch' }
tar.exe -xf $archive -C $pikafish
pnpm exec tsx scripts/analysis/xiangqi/probe.ts (Join-Path $pikafish 'Pikafish-Windows-x86-64-universal.exe') (Join-Path $pikafish 'pikafish.nnue')
```

复现 Windows 无网络权限的运行时，在执行上述命令的 PowerShell 会话中执行下列命令，再重复最后一条探针命令。`$pikafish` 指向上述专用临时目录。JSON 中 `host.useOfflineLauncher` 为 `true`。

```powershell
$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$launcher = Join-Path $pikafish 'windows-no-network.exe'
& $csc /nologo "/out:$launcher" (Resolve-Path 'scripts/windows-no-network.cs').Path
icacls.exe $pikafish /grant '*S-1-15-2-1:(OI)(CI)(RX)'
$env:PIKAFISH_OFFLINE_LAUNCHER = $launcher
```

### 换到 Mac 的第一步

先用同一份官方压缩包，把 Mac 可执行文件和 NNUE 放到仓库外。已检查归档内 Mac 文件头包含 x86-64、arm64，Mac 上的实际启动和评分待测。以下命令在已安装 Node、pnpm 和 `7zz` 的 Mac 上，从项目根目录执行。首次下载后可断网运行探针。

```sh
pnpm install --frozen-lockfile
pnpm exec tsx --test tests/variant-xiangqi-analysis.test.ts tests/variant-xiangqi.test.ts
pikafish=$(mktemp -d)
archive="$pikafish/Pikafish.2026-09-06.7z"
curl -fL 'https://github.com/official-pikafish/Pikafish/releases/download/Pikafish-2026-09-06/Pikafish.2026-09-06.7z' -o "$archive"
printf '%s  %s\n' '41952bbfe2520faceb5902c69e6ab4845cc999841d2b49a95cc1be7867a25e5b' "$archive" | shasum -a 256 -c
7zz x "$archive" "-o$pikafish" 'Pikafish-MacOS-universal' 'pikafish.nnue'
chmod +x "$pikafish/Pikafish-MacOS-universal"
uname -m
file "$pikafish/Pikafish-MacOS-universal"
shasum -a 256 "$pikafish/Pikafish-MacOS-universal" "$pikafish/pikafish.nnue"
pnpm exec tsx scripts/analysis/xiangqi/probe.ts "$pikafish/Pikafish-MacOS-universal" "$pikafish/pikafish.nnue"
```

Apple Silicon 先原生跑，记录主机架构、哈希、NNUE 日志、双方评分符号、将杀和第三次重复。Intel 真机和 Rosetta 结果分开记。本轮未验证 Mac 签名与系统放行、Android、正式棋谱导入、整局性能或完整竞赛裁定。探针独立于应用协议层，未接入人机、复盘或讲评 UI。
