# 国际象棋开发交接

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
