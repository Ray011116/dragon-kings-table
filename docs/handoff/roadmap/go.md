# 围棋开发交接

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

产品接入前还需用更强权重及多档访问预算验证评分稳定性，测长局、内存和首手延迟，并核对让子、导入贴目、劫循环及死子争议后恢复对弈。当前探针限定自有短谱，SGF 导入、归属图、棋谱 UI、人机、队列取消与逐手评分缓存都留在后续阶段。
