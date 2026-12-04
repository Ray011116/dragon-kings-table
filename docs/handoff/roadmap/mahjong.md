# 日本麻将开发交接

## 每日何切已撤下

- 「国士之桌 → 练习」和人机桌内已撤下每日何切入口，移除了对应生产路由。保留本机旧答题键与历史题库专项。「新手规则」「离线何切」「离线何鸣」仍可进入，三家 CPU、牌局存档与棋谱继续可用。
- 2026-12-05 用户确认取消每日何切。竹书房条款禁止对キンマweb内容用爬取、抓取等方式自动收集，其他已检查候选也没有找到可核实的授权与稳定接口。后续开发限于三家 CPU 对弈。 [キンマweb 官方利用规约](https://kinmaweb.jp/member-terms)
- Windows 无头 Chrome 覆盖 320／360 像素和 100%／125%／150% 共六组，验证入口移除、现有规则答题与返回、原牌局和旧答案保留。TypeScript 静态检查与按名称筛选的专项 35 项通过。Windows 11 x64 Tauri Debug 在 WebView2 复验两个入口均撤下，旧答案值保留，三种赛制、v1／v2 续局、后台暂停、南一局、终场排名和 SQLite 棋谱通过。用 `pnpm exec tsx scripts/analysis/mahjong/windows-match-smoke.ts $exe` 复跑。Android 冒烟在现有 QA 安装上运行 `pnpm exec tsx scripts/android-practice-smoke.ts $adb $serial $pkg` 和 `pnpm exec tsx scripts/five-table-android-smoke.ts $adb $serial $pkg`。Android 真机和 macOS 待测。

## 320／360 像素竖屏与大字

- 基线 `c59aa40`。Windows 无头 Chrome 在 320 × 640、360 × 640 两种视口下跑了常规字号、125% 和 150% 六组。浏览器夹具挂载真实麻将模块与应用外壳，放大计算后的界面文字字号，牌面尺寸保持原样。
- 修复前，荣和结算的四列比分在 320 像素、125% 和 360 像素、150% 时发生列间溢出。320 像素、150% 时还撑开了桌面横向宽度。桌面容器不超过 360 像素时，结算比分改为两列，采用同桌续局摘要的排列。
- 修复后六组均通过。固定牌山验证了同一弃牌同时可吃、碰、明杠的操作区及吃后弃牌、荣和和自摸提示与结算、半庄续局及取消覆盖、每日何切答题与展开／收起、重做、返回。检查了按钮与手牌／提示的重叠、控制项滚到可视区后的命中，以及结算分数是否超出格子。TypeScript 静态检查和筛选专项 22 项通过。
- 合入后的历史 Windows 11 x64 Tauri Debug 通过当时的两项原生冒烟，覆盖常规字号的三种赛制续局、南一局、终场排名、SQLite 归档和 360 像素断网何切。全仓 TypeScript 359 项通过。Android 真机待核对系统大字如何映射到 WebView 字号。分别在 320、360 像素等效宽度检查导航或安全区、鸣牌与和牌的点按、手牌可回看，以及从后台恢复半庄。

```powershell
pnpm exec tsc --noEmit
pnpm exec tsx --test --test-concurrency=2 --test-name-pattern='daily|resume summary|head bump|chi forces' tests/variant-mahjong.test.ts tests/variant-mahjong-daily.test.ts
pnpm exec tsx scripts/analysis/mahjong/browser-portrait-smoke.ts 'C:/Program Files/Google/Chrome/Application/chrome.exe'
```

## CPU 短样本与竖屏回归

- 基线 `680a908`。沿用 128 局回归的固定牌山生成方式，取种子 1、7、19、37，每局最多执行 48 个规则步骤，合计 176 步。东家用同一策略生成可复现输入，单独计时的是另外三家的选择。四个片段均验证分数与供托守恒，保存后还原的字节一致。本轮抽样独立于 128 局压力测试。
- Windows x64、Ryzen 7 9800X3D、Node 24.22.3 单进程数据如下。三家选择与规则推进分开。恢复使用旧 v2 格式的未完半庄样例，东场四局后停在南一局，共 560 条步骤、22,321 字节。何切取 12-11 并列、12-12 向听差和 12-20 有效张数差。HTML 项含牌效计算，两个何切指标各自计时。

| 计时范围 | 样本数 | 中位数（毫秒） | 最大值（毫秒） |
| --- | ---: | ---: | ---: |
| 三家 CPU，至少一家有多个合法动作 | 88 | 0.049 | 0.444 |
| 三家 CPU，均只有一个合法动作 | 88 | 0.001 | 0.016 |
| 规则推进与刷新合法动作 | 176 | 0.050 | 2.231 |
| 半庄存档解析与重放 | 5 | 8.054 | 12.169 |
| 何切牌效与首选比较 | 12 | 0.565 | 1.730 |
| 何切完整答题 HTML | 12 | 0.753 | 2.338 |

- CPU 弃牌菜单共 711 个候选，其中 16 个是同牌面的摸切／手切重复；同类重复也见于一题何切。此桌面样本的绝对耗时很小，保留原选择、排序、绘制和存档逻辑。Node 表中的时间不含桌内 270／460 毫秒节奏、存档写入、浏览器解析 DOM 或绘制。
- Windows 无头 Chrome 的 360 × 780 固定视口检查了东一局鸣牌后的牌河、南一局续局摘要和三种何切反馈。两种牌桌画面均在视口内，何切摘要在首屏，逐项表展开／收起均无需横滚。TypeScript 静态检查与按名称筛选的恢复、每日题测试 20 项通过。
- Windows 11 x64 集成调试版通过东一局、东风局和半庄的恢复、后台暂停、南一局继续、终场排名和 SQLite 牌谱检查。360 像素原生断网视口也通过四解并列的每日何切。Android 实机仍需分别记录玩家弃牌或过牌至下一可交互画面的总耗时、三家 CPU 同步计算与界面绘制、冷启加载同一个南一局存档，以及点牌到何切反馈可见的耗时。探针可复现固定局面，桌面 Node 数字仅作桌面参考。

```powershell
pnpm exec tsc --noEmit
pnpm exec tsx --test --test-concurrency=2 --test-name-pattern='daily|resume summary' tests/variant-mahjong.test.ts tests/variant-mahjong-daily.test.ts
pnpm exec tsx scripts/analysis/mahjong/cpu-timing-probe.ts
pnpm exec tsx scripts/analysis/mahjong/browser-daily-feedback-smoke.ts 'C:/Program Files/Google/Chrome/Application/chrome.exe' --short
```

Windows 原生复验使用包含此提交的 Tauri Debug 可执行文件、本机 WebView2 及已锁定的前端依赖。脚本在独立配置中模拟 360 像素和断网。

```powershell
$exe = 'src-tauri/target/debug/dragon-kings-table.exe'
pnpm exec tsx scripts/analysis/mahjong/windows-match-smoke.ts $exe
```

## 每日何切历史验证

下文记录 `21e3cbe` 及以前版本。原生每日题脚本和练习入口已退役，复现历史原生结果时使用该版本的源码和构建产物。

- 历史版本从「国士之桌 → 练习 → 每日何切」或人机桌内打开。本机日期 2026-12-21（含）以前保留原映射。12-22 起按十八题循环，12-22 至 12-27 先出六道新题，12-28 至 2027-01-08 出原十二题，2027-01-09 回到本轮首题。进入后保留题面直至退出，断网可答。
- 两个入口共享独立的本机版本化记录，只保存最后一次合法弃牌、题目日期和版本。当天重新进入或重开应用时按原题重新显示反馈。「重做本题」清除当天答案，跨日显示新题。损坏、未知版本或非法弃牌视为未答。写入失败时当前 WebView 内仍可答题、重做和换入口；关闭应用后能否恢复取决于本机记录是否已写入。牌局、棋谱和其他练习继续使用各自的存储。
- 续答版本通过 TypeScript 静态检查及筛选专项 24 项。Windows 无头 Chrome 的 320／360 像素、100%／125%／150% 六组通过，验证实际麻将模块在两个入口间恢复同一弃牌与反馈、重做后重新进入仍为空、跨日旧答案留空和原牌局未被写入。Windows 11 x64 Tauri Debug 在 360 像素断网 WebView2 从人机桌答题、从练习菜单续看，并关闭应用后在同一配置重启续看。重做后重进未显示旧答案，原牌局仍可续局、归档仍可打开。Android 真机、macOS 及正式安装包待测。
- 点一张手牌弃出后，按向听数、可见有效张数排序。并列首选均被接受。展示进张牌和各牌未见张数，未见张数是按公开信息计算的上限。牌局中打开练习会暂停电脑，返回续弈。
- 每日题答完先显示「我的弃牌」与首选，向听不同时先说明差几个向听。同向听时说明有效张数的净差及增加、减少的牌种。有并列时列出全部首选，差异说明指明用于比较的具体弃牌。「查看所有弃牌对照」展开原逐项表，题面仍可向下查看。
- 此次反馈界面通过 TypeScript 静态检查和日麻专项 59 项。Windows 上用无头 Chrome 的 360 × 780 视口检查了 12 道题的全部 142 个合法弃牌选项，确认摘要在首屏、完整表可展开与收起，两种状态均无需横滚。Windows 11 x64 集成调试 EXE 在 360 像素断网 WebView2 复跑并列、向听差和有效张数差，原有续局和 SQLite 牌谱仍可打开。
- 每题验证了门前十四张、合法弃牌全集和可见牌每种最多四张。对每种弃牌用 majiang-core 1.4.1 逐种尝试未见牌，核对向听、有效牌种和未见张数，并断言下表的全部首选。另验日期切换、跨年、夏令时及四张已见的牌不记入有效张。与麻将和备份相关的专项共 65 项通过；全仓 305 项通过、4 项按条件跳过，前端构建通过。
- Windows x64 Tauri Debug 原生构建通过。360 像素断网 WebView2 用模拟本地日期复跑了旧日期 12-04 及 12-10 至 12-21 的整轮题目，验证两个入口、逐一接受全部并列首选、重做、同日重开题面一致、退出续弈与读取原有 SQLite 棋谱。日期模拟只作用于测试应用。此轮 Android 真机、macOS 和 Windows 安装包待测。

| 首轮日期 | 局面重点 | 牌效首选 | 向听 | 有效张 |
| --- | --- | --- | ---: | ---: |
| 12-10 | 两面与边张，边张所缺牌四张已见 | 东 | 1 | 20 |
| 12-11 | 五连形与两组边张 | 一筒、二筒、八筒、九筒 | 1 | 11 |
| 12-12 | 暗刻保留两面听 | 发 | 0 | 6 |
| 12-13 | 五连形转听，两种进张的剩余张数不同 | 南 | 0 | 3 |
| 12-14 | 五对子，比较单张成为对子的机会 | 白 | 1 | 8 |
| 12-15 | 国士无双单骑 | 四索 | 0 | 3 |
| 12-16 | 两面听，牌河各扣一张 | 一筒 | 0 | 6 |
| 12-17 | 两组搭子保留进张 | 中 | 1 | 27 |
| 12-18 | 七对子两种单骑并列 | 东、南 | 0 | 3 |
| 12-19 | 复合搭子与可见进张 | 南 | 2 | 47 |
| 12-20 | 牌河打破弃牌并列 | 九筒 | 2 | 49 |
| 12-21 | 对子和顺子争用同一张牌，三种弃牌并列 | 三筒、六筒、七索 | 1 | 5 |

### 12-22 起的六道原创题

| 首轮日期 | 牌效首选 | 向听／有效张 | 用可见牌解释的取舍 |
| --- | --- | --- | --- |
| 12-22 | 七索 | 1／14 | 留二四六万，三万、五万都能改善牌形。改打二万同为 1 向听，但少了三万四张。 |
| 12-23 | 二索、三索、六索 | 0／4 | 打二索保留一索成三色同顺的形，四索四张已见，实际计一索三张、七索一张。打三索或六索都改为二索和东双碰，各剩两张，三手按牌效并列。 |
| 12-24 | 三万 | 0／6 | 二二二三四万能兼作刻子和顺子，听二万、五万及白。改打四万转为三万与白双碰，共四张。 |
| 12-25 | 八索 | 0／5 | 五组对子也能走普通形听牌。打四筒只听八索，而两张在手、一张在牌河、一张是指示牌，有效零张；打八索则听四筒和七筒共五张。 |
| 12-26 | 五筒 | 0／4 | 打掉第四张五筒，保留暗刻与七八筒，听六筒三张、九筒一张。改打八筒只听六筒三张。 |
| 12-27 | 三万、六万 | 0／3 | 打东留下三四五六万，三万和六万各只剩一张。打三万或六万都改听东单骑，均剩三张。 |

上表只按向听及可见有效牌排序。三色等手役只说明牌形所能组成的分解，役、点数与押引另行判断。

静态检查和每日题专项 33 项通过。用固定牌山从正式 `Round` 重放出六道题面，逐一核对宝牌指示、四家牌河、合法弃牌全集及每种最多四张。专项也复核了每种进张、全部首选与并列、12-21 原答案续答、12-22 换题，以及同一道题下轮出现时按新日期处理。Windows 无头 Chrome 在 360 × 780 验证整轮十八题的 214 个合法弃牌结果，摘要及展开表均无需横滚。Windows 11 x64 集成调试版断网跑了 12-22 到 12-24，验证单解、三解并列、同向听少张提示、退出重开续答，以及牌局和档案隔离。Android 真机和 macOS 本轮待测。

```powershell
pnpm exec tsc --noEmit
pnpm exec tsx --test --test-concurrency=2 tests/variant-mahjong-daily.test.ts
pnpm exec tsx scripts/analysis/mahjong/browser-daily-feedback-smoke.ts 'C:/Program Files/Google/Chrome/Application/chrome.exe'
```

```powershell
pnpm exec tsx --test --test-concurrency=2 --test-name-pattern='daily|resume summary' tests/variant-mahjong.test.ts tests/variant-mahjong-daily.test.ts
pnpm exec tsx scripts/analysis/mahjong/browser-portrait-smoke.ts 'C:/Program Files/Google/Chrome/Application/chrome.exe'
```

历史原生冒烟覆盖了桌内答题、练习页恢复、清除以及同一配置重启后的续答。

```powershell
pnpm exec tsc --noEmit
pnpm exec tsx --test --test-concurrency=2 tests/variant-mahjong-daily.test.ts tests/variant-mahjong.test.ts
pnpm exec tsx scripts/analysis/mahjong/browser-daily-feedback-smoke.ts 'C:/Program Files/Google/Chrome/Application/chrome.exe'
```

以下为撤下前的历史原生验证命令，可在 `21e3cbe` 对应的工作树复跑。脚本通过 `--p1-ui-check` 创建独立配置，使用本机 WebView2，并在各轮模拟指定日期及断网。12-11 覆盖四解并列，12-12 覆盖向听差优先，12-20 覆盖同向听的有效张数差。

```powershell
$exe = 'src-tauri/target/debug/dragon-kings-table.exe'
foreach ($date in '2026-12-11', '2026-12-12', '2026-12-20') {
  pnpm exec tsx scripts/analysis/mahjong/windows-daily-practice-smoke.ts $exe $date
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
```

```powershell
pnpm exec tsx --test tests/variant-mahjong-daily.test.ts tests/variant-mahjong.test.ts tests/variant-backup-format.test.ts
pnpm test
pnpm tauri build --debug --no-bundle
$smoke = 'scripts/analysis/mahjong/windows-daily-practice-smoke.ts'
$exe = 'src-tauri/target/debug/dragon-kings-table.exe'
pnpm exec tsx $smoke $exe 2026-12-04
foreach ($day in 10..21) { pnpm exec tsx $smoke $exe "2026-12-$day" }
```

## 东一局、东风局与半庄

### 起始座位专项

2026-12-05 集成版通过 Windows WebView2 和 Android ARM64 真机。西家起局后 CPU 先行，切桌继续后座位仍为西家。真机同时验了取消覆盖、旧东家档、轮庄、东风与半庄的终场排名与复盘。 [真机验收](../android.md#2026-12-05-四引擎真机回归)

Windows TypeScript 静态检查、座位／备份／旧档专项与 Chrome 六组竖屏检查通过。覆盖三个赛制四种座位、CPU 东家先行、东家旧档、v3 续局／归档复盘／备份校验、西家半庄的连庄换庄与跨南场、返回赛制后保留座位及取消不写原档。原生 Windows 冒烟已增加西家开局和重启，使用集成后的 Windows Tauri Debug 可执行文件和 WebView2 运行本节的 `windows-match-smoke.ts`。Windows 原生与 Android 真机待统筹。

```powershell
pnpm exec tsc --noEmit
pnpm exec tsx --test --test-concurrency=2 --test-name-pattern='starting seat|mahjong match snapshot|rotate the human seat|legacy scores|daily answer' tests/variant-mahjong.test.ts tests/variant-backup-format.test.ts tests/variant-mahjong-daily.test.ts
pnpm exec tsx scripts/analysis/mahjong/browser-portrait-smoke.ts 'C:/Program Files/Google/Chrome/Application/chrome.exe'
```

### 赛制、续局与历史验证

- 在「国士之桌 → 人机对弈」打开未完局时，先显示赛制、局次、本场、四家分数和当前座风。有立直供托时显示金额。若本局已经结算，点击「继续本局」后可以回到结算画面，再继续比赛。续局摘要与桌内练习期间暂停电脑。
- 首次开局或选择「另开一局」「重新开局」后，可选东一局、东风局或南风局（半庄）。已有存档时还需点击「确认覆盖并开局」，返回选赛制、保留本局或退出棋桌都保留原档。新局保存成功后才切换到新牌桌。窗口失去焦点或隐藏时暂停等待中的电脑动作，回到前台后恢复。
- 三个赛制开局区都可选起始座位东／南／西／北，默认东家。替换存档前会同时显示新赛制与起始座位，返回赛制选择时保留本次选择。南、西、北家开局由 CPU 东家先摸。majiang-core 1.4.1 的 `kaiju` 参数 `qijia` 是首任庄家的固定玩家编号，按 `(4 - initialSeat) % 4` 换算。后续依规则库的轮庄、连庄与场风更新当前座风，玩家的牌河保持在自己一侧。
- 东一局维持单局结算。东风局打东场，半庄打东、南两场。每局显示结算后点击「继续比赛」，进入下一局或终场排名。沿用 majiang-core 1.4.1 的点数、连庄、飞负提前结束和末局止连规则。禁加场，终场供托归首位。各家从 25,000 点开始。[规则库](https://github.com/kobalab/majiang-core/tree/v1.4.1)
- 无座位字段的历史东一局 v1、东风／半庄 v2 一律按起始东家重放，默认东家新局也使用对应原格式。从南、西、北起手的三种赛制写入带 `initialSeat` 的 v3。续局、玩家视角复盘和备份共用规则重放，按原牌山和动作恢复轮庄、座风、本场及供托。SQLite 沿用原棋谱结构保存整份载荷。旧程序不认识 v3，应先更新程序再读取。
- Windows x64 Tauri Debug 与前端构建通过。麻将与备份专项通过 67 项，全仓通过 316 项、按条件跳过 4 项。固定牌山规则用例覆盖东风四局、半庄八局、连庄、供托、点数守恒与 128 局电脑压力回归。
- 360 像素断网 WebView2 验证了 v1/v2 续局摘要、正常重启、返回或取消不改旧档、确认保存失败后重试、东四局跨入南一局且重启后仍可出牌、东风局终场排名与真实 SQLite 牌谱。后台测试用 Windows 原生最小化，恢复窗口后用 WebView2 调试协议归还焦点，核对 CPU 复动及中断测试进程后仍能读取原进度。每日何切以 12-11 的四解并列题验证桌内与练习入口、作答、重做和恢复原局。此轮 Android 真机、macOS 与 Windows 安装包待测。

```powershell
pnpm exec tsc --noEmit
pnpm exec tsx --test --test-concurrency=2 tests/variant-mahjong.test.ts tests/variant-mahjong-daily.test.ts tests/variant-backup-format.test.ts
pnpm exec tsx --test --test-concurrency=2 tests/*.test.ts
$env:CARGO_BUILD_JOBS = '2'
pnpm tauri build --debug --no-bundle
$exe = 'src-tauri/target/debug/dragon-kings-table.exe'
pnpm exec tsx scripts/analysis/mahjong/windows-match-smoke.ts $exe
```

## 新手规则首版

- 从「日本麻将」桌内选择「新手规则」。三课依次练习摸切与手切、立直的听牌门槛、自舍牌振听。作答后显示原因，可重做或翻课；练习期间暂停电脑。返回本局后继续原有一人对三家 CPU 的东一局。何切、何鸣和本桌棋谱入口照常可用。[课程实现](../../../src/variants/mahjong/beginner.ts) · [桌内入口](../../../src/variants/mahjong/index.ts)
- 局面使用 majiang-core 1.4.1 和本桌 `Round`。首课展示两种合法弃牌后手牌和牌河的区别；立直课演示打一万会破坏听牌，打红中后仍听二索、五索，并在宣告成立后显示 1,000 点供托；振听课仅凭东家手牌、自己打过的一索和南家公开的四索判断。练习只读取东家可见信息，不访问外部引擎。
- Windows x64 实测。麻将专项 34 项通过，全仓 215 项通过、2 项外部引擎用例按条件跳过，前端和 Tauri Debug 原生构建均通过。断网的 360 像素 WebView2 验证了三课答题与重做、练习暂停 CPU、旧存档和旧入口保留、返回后 CPU 续局以及从真实 SQLite 打开旧棋谱。[专项测试](../../../tests/variant-mahjong.test.ts) · [Windows 原生脚本](../../../scripts/analysis/mahjong/windows-beginner-smoke.ts)
- 本轮仍是本机东一局课程，不记录跨会话学习进度；单课聚焦自舍振听，临时振听和立直后错过荣和留待后续。macOS、Android 和 Windows 安装版待测。

```powershell
pnpm exec tsx --test tests/variant-mahjong.test.ts
pnpm test
pnpm build
pnpm tauri build --debug --no-bundle
pnpm exec tsx scripts/analysis/mahjong/windows-beginner-smoke.ts src-tauri/target/debug/dragon-kings-table.exe
```

## 离线何鸣首版

- 在「日本麻将」桌内选择「离线何鸣」，入口与「离线何切」并列。看到上家或他家弃牌后可选过、吃或碰，作答后才显示各选项的向听、有效张数，以及吃碰后允许打出的牌和按牌效优先的弃牌。支持上一题、下一题和重做。练习期间暂停电脑，返回原局恢复，牌谱仍可打开。[题面与规则重放](../../../src/variants/mahjong/call-practice.ts) · [桌内入口](../../../src/variants/mahjong/index.ts)
- 三道原创小局面由 majiang-core 1.4.1 用 `Round` 重放到弃牌响应点，从东家 `DecisionView` 取得合法动作和已见牌。第一题过可保留听牌与 8 张有效牌，吃后为 1 向听。第二题过与吃一二三万同为听牌、8 张，吃后以六万为牌效优先弃牌。第三题已有一组副露，过与碰白板同为听牌、6 张。食替随桌规处理。评价只用可见牌和向听、有效张数，局收入、役、押引及杠牌练习留待后续。无需外部引擎或权重。[共享牌效](../../../src/variants/mahjong/efficiency.ts)
- Windows x64 构建与测试命令见下。麻将专项 31 项通过，全仓 199 项通过、2 项外部引擎用例按条件跳过。自动测试将题目显示的每组合法后续弃牌与实际鸣牌后的规则列表比较，并检查并列、食替和答题前的遮蔽。macOS、Android 与 Windows 安装版尚待实测。[麻将专项](../../../tests/variant-mahjong.test.ts) · [原生回归脚本](../../../scripts/analysis/mahjong/windows-call-practice-smoke.ts)
- Windows x64 Tauri Debug 构建通过，Rust 1.100.1 下 24 项测试通过。原生回归在断网、360 像素 WebView2 验证了揭晓、重做、切题、吃碰并列、练习暂停 CPU、退出时存档一致、返回后 CPU 续局，以及真实 SQLite 中的旧谱仍能打开。

```powershell
pnpm exec tsx --test tests/variant-mahjong.test.ts
pnpm test
pnpm tauri build --debug --no-bundle
cargo test --locked --manifest-path src-tauri/Cargo.toml
pnpm exec tsx scripts/analysis/mahjong/windows-call-practice-smoke.ts src-tauri/target/debug/dragon-kings-table.exe
```

## 离线何切首版

- 从「日本麻将」桌内进入「离线何切」。四道原创门前题均显示 14 张手牌、四家可见牌河和宝牌指示。点击任一合法弃牌揭晓，可换题或重做。练习期间暂停电脑出牌。返回本局继续原对局，练习进度在退出时清除。[题目与答案](../../../src/variants/mahjong/practice.ts) · [桌内入口](../../../src/variants/mahjong/index.ts)
- 牌效先比较向听，再比较减少向听的有效牌未见总张数。两项相同的候选并列，摸切与手切同种牌共用一条牌效。未见张数只扣除手牌、牌河和指示牌。首题摸切九筒后听二索与五索，指示牌占一张二索，分别剩 3 张与 4 张。第二题七万、四筒、七筒均为 1 向听、13 张，并列首选。首版练习聚焦牌效，押引、役与局收支留待后续。
- Windows x64 执行 `pnpm install --frozen-lockfile`、`pnpm exec tsx --test tests/variant-mahjong.test.ts`、`pnpm test` 和 `pnpm build`。麻将专项 29 项通过。全仓 185 项通过、2 项外部引擎用例按条件跳过，生产构建通过。[专项测试](../../../tests/variant-mahjong.test.ts)
- Windows Chrome 320 像素交互回归在页面加载后模拟断网，验证先选后揭晓、次优与并列反馈、重做、换题、待行电脑暂停、返回时存档逐字一致，以及旧棋谱仍能打开。浏览器使用牌谱测试替身。统筹另外用 `pnpm tauri build --debug --no-bundle` 生成的原生程序，在 WebView2 的 360 像素断网窗口验证进入、揭晓、重做、换题、返回原局和真实 SQLite 归档。macOS 和 Android 待测。可在桌内以同样顺序手动重跑。

## 阶段 2 东一局只读复盘

- 麻将模块导出 `describeRecord(raw)` 和 `mountReplay(root, raw)`。复用本机 v1 存档校验，元数据中的步数为已提交的东家决策数，包含可选择时的跳过、鸣牌响应和强制摸切。进行中快照可以查看存档停点。新到达终局时通过 `slot.write(raw, true)` 通知宿主归档。牌谱库、旧存档迁移、离线重试与返回对局由宿主提供。[模块入口](../../../src/variants/mahjong/index.ts) · [回放](../../../src/variants/mahjong/replay.ts)
- 默认打开第一个已记录决策的决策前视角，页面展示东家手牌、四家当时可见牌河、副露、宝牌指示和可选动作的向听、有效牌。可跳转到任一决策或结算。显示实走只推进该步，标明鸣牌因优先级未生效的情况。若这一步触发东家下次摸牌，显示牌背，进入下一决策或相应存档停点才亮牌。结算页才展示和家公开手牌、得点和适用的里宝。回放仅使用传入的快照。[回放数据](../../../src/variants/mahjong/round.ts)
- 最小样例使用阶段 1 的固定牌山。东家摸切红中，随后响应北家的三万，实走吃一二三万，吃后实走打一筒。第二个决策显示跳过 1 向听、27 张，吃后可达到听牌、6 张。另有立直自摸样例验证分数和里宝出现的时间点。在仓库根目录运行 `pnpm exec tsx --test tests/variant-mahjong.test.ts`。[样例牌山](../../../scripts/analysis/mahjong/fixture.ts) · [专项测试](../../../tests/variant-mahjong.test.ts)
- **真实验证。** Windows Chrome 320 像素宽实测了项目宿主与麻将模块的本地存档迁移、牌谱列表打开、实走揭示、上下跳转和菜单跳转、终局归档请求以及返回对局后的原存档一致性。此测试以本地测试替身接收 Tauri 命令，浏览器中的共享宿主和归档队列使用实际代码。麻将专项 26 项通过，`pnpm build` 通过，全仓测试 150 项通过、2 项按条件跳过。
- **待测与范围。** 本线未独立重跑原生 WebView2 和 SQLite 端到端归档，也未在 macOS 或 Android 上运行阶段 2。本轮支持本机东一局的只读回放。平台牌谱导入、其他席位视角和分支试走留待后续。

## 阶段 1 玩家视角与引擎试验

2026-12-03，基线 `158a29d`。本轮交付东一局的按席决策记录、离线牌效基线，以及两个真实引擎的 Windows CPU 探针。对局界面、存档 v1 和公共配置沿用首版。产品推进顺序见[总计划](README.md)。

## 决策记录与牌效

- `Round.decisionView(seat)` 读取当前合法选择，`Round.decisionsFromSave(save, seat)` 校验后重放 v1 存档。每条记录把当前动作之前的 `before` 和该席提交的 `actual` 分开。鸣牌响应记录提交动作，即使随后被更高优先级抢先。只允许自动跳过的等待帧省略，强制摸切仍可记录。[实现](../../../src/variants/mahjong/round.ts)
- `before` 含规则 ID `dk-east1-v1`、席位、决策索引、手牌、公开牌河和副露、剩余牌数、指示牌、供托、分数、该席合法动作与截至当前的事件。对手发牌和通常／岭上摸牌藏起牌面，公开打牌时才携带牌面。牌山、对手选择、里宝牌、随后的事件和结算都留在引擎边界之外。`--mjai` 输出同一视角的 NDJSON 前缀，供引擎接收当前决策，完整牌谱导出留待后续。[契约](../../../src/variants/mahjong/decision-view.ts) · [探针](../../../scripts/analysis/mahjong/probe.ts)
- `evaluateEfficiency(before)` 对普通和立直打牌、过与吃碰给出向听、减少向听的牌种及各牌未见张数。吃碰先遍历符合食替限制的后续打牌，保留按向听、有效张数排序的并列首选。未见张数按自己手牌、牌河、副露与指示牌扣除，已鸣牌仅计一次。它是可见牌余量上界，对手手牌和死牌仍可能占用。杠标为等待未知岭上牌，和牌与中途流局单列。此基线衡量牌效，未估役、振听、防守或顺位价值。[基线实现](../../../src/variants/mahjong/efficiency.ts)

## 固定样例实测

Windows x64、Node 24.22.3。两个引擎均从同一张东家观察生成输入，未提供实走。全部外部资源留在临时目录。本表的耗时是一次探针记录，majiang-ai 统计事件重放及动作选择，akochan 包含进程启动和该前缀的所有响应，单进程 15 秒上限、`OMP_NUM_THREADS=1`。两者均未测峰值内存或整局时延。

| 决策 | 样例实走与离线牌效 | majiang-ai 1.3.0 | akochan 发行包默认策略 |
| --- | --- | --- | --- |
| 东家首打 | 摸切红中，1 向听，28 张 | 摸切红中，约 17 ms，内部评估 1683.178 | 摸切红中，约 1.52 s，`pt_exp_total` 12.759 |
| 北家打三万 | 吃一二三万，可打出 0 向听、6 张。跳过为 1 向听、27 张 | 跳过，约 13 ms。跳过 1294.172，吃 1258.475 | 吃后打五筒，约 4.72 s。吃后打五筒 10.623，跳过 9.679，样例实走吃后打一筒 5.497 |
| 吃后打牌 | 打一筒，0 向听，6 张 | 打五筒，0 向听，6 张。打一筒 880.932、打五筒 1258.475 | 该探针从鸣牌候选返回连带打牌，`pipe_detailed` 没有单独发送吃后决策 |

**majiang-ai。** 使用 npm 官方 MIT 包 `@kobalab/majiang-ai@1.3.0` 与 `majiang-core@1.4.1`，无需模型文件。用与游戏相同的东一局规则生成 Player 消息，选招后与牌桌合法动作核对。近听时内部 `ev` 从手牌打点、假设进张及权重递归估算，远手用带权有效进张。候选详情会剪枝，打牌行按牌面合并，实际动作另保留摸切及立直。这个分值适合查阅该版本为什么挑出某一候选，牌桌暂无对用户展示的统一分尺。[majiang-ai 源码与许可](https://github.com/kobalab/majiang-ai) · [作者算法说明](https://blog.kobalab.net/entry/2025/02/20/010020)

**akochan。** 实跑作者组发布的 `akochan-reviewer-v0.7.1-windows-x86_64.zip` 内 `system.exe pipe_detailed`。套件自带 `ai.dll`、OpenMP 运行库和 709 个 `params/` 文件（合计 86,405 字节），另有 `tactics.json`。归档中的复盘器自报 v0.6.0、提交 `d62c6d6`，本次只验证其版本识别，实际候选由原生后端返回。另核对 akochan 源码 `53188a0b926fbab38177f88c3cd87d554cf412af`，发行包未标注其内部 akochan 的精确提交。akochan 自定义许可允许非公开研究，对再分发、输出出版和商用有限制，复盘器另为 Apache-2.0。[官方发行归档](https://github.com/Equim-chan/mjai-reviewer/releases) · [akochan 源码](https://github.com/critter-mj/akochan/tree/53188a0b926fbab38177f88c3cd87d554cf412af) · [akochan 许可](https://github.com/critter-mj/akochan/blob/53188a0b926fbab38177f88c3cd87d554cf412af/LICENSE)

**akochan 评分口径。** 探针发送 `aka_flag=false`，`kyoku_first=0` 在关联复盘器源码中表示半庄（东风为 4）。默认 `jun_pt=[90,45,0,-135]`，`pt_exp_total` 是计入当前放铳风险后的配置顺位效用期望，`pt_exp_after` 是不在当前打牌放铳条件下的分支效用。`pipe_detailed` 能把同一次鸣牌配合不同的后续打牌分别评分。另以临时副本把 `tactics.jun_est` 改成 `instant`，相同两个样例仍返回合法首选，数值变为 22.047、52.447。该模式按各结算情形的即时名次估值，桌规、名次权重和其他统计模型仍来自这套策略。项目东一局只有点数结算，尚无与这两套效用对应的产品评分。[顺位计算](https://github.com/critter-mj/akochan/blob/53188a0b926fbab38177f88c3cd87d554cf412af/ai_src/jun_calc.cpp) · [候选效用与放铳风险](https://github.com/critter-mj/akochan/blob/53188a0b926fbab38177f88c3cd87d554cf412af/ai_src/selector.cpp)

**Mortal / mjai-reviewer。** 核对 Mortal 源码 `0cff2b52982be5b1163aa9a62fb01f03ce91e0d2`，引擎代码 AGPL-3.0-or-later。普通本地模式用 Rust `libriichi`、Python/PyTorch、主 checkpoint 的 `mortal` 与 `current_dqn`。进程以 CPU 加载，按席接收 mjai，动作可含 `meta` 中的模型输出和合法掩码。复盘模式设 `MORTAL_REVIEW_MODE=1`，另加载匹配的 GRP checkpoint 并在输入末尾计算整场顺位矩阵。`MORTAL_CFG` 可指向用户提供的配置文件。官方 Docker 无参数文件，作者公布的资料未提供可下载的匹配权重，线上 Mortal 限四人半庄。本轮只验证离线准备条件和输出语义，无 Mortal 推理数值，无线上上传。新版 mjai-reviewer 是 Apache-2.0 的复盘前端，支持外置引擎，本轮未跑其完整报告。Mortal Q 的训练目标是相邻两局之间的预期整场顺位效用变化，softmax 是模型偏好。和牌概率、东一局收入与完整半庄排名是不同指标。[Mortal 源码](https://github.com/Equim-chan/Mortal/tree/0cff2b52982be5b1163aa9a62fb01f03ce91e0d2) · [CPU 构建](https://mortal.ekyu.moe/user/build.html) · [本地 mjai](https://mortal.ekyu.moe/user/docker.html) · [作者权重说明](https://gist.github.com/Equim-chan/cf3f01735d5d98f1e7be02e94b288c56) · [在线范围](https://mjai.ekyu.moe/) · [复盘工具与评分 FAQ](https://github.com/Equim-chan/mjai-reviewer/blob/master/faq.md)

## 复跑命令与校验

在仓库根目录执行。直接运行探针会生成开局打牌、响应鸣牌、吃后打牌三条 JSON 结果，`--mjai` 则输出到第二条决策为止的脱敏 NDJSON。

```sh
pnpm exec tsx --test tests/variant-mahjong.test.ts
pnpm exec tsx scripts/analysis/mahjong/probe.ts
pnpm exec tsx scripts/analysis/mahjong/probe.ts --mjai
pnpm test
pnpm build
```

majiang-ai 依赖安装到仓库外，再给探针传入绝对路径。实测官方 tarball SHA-256 分别为 `de331e43270649fb4c781589a86a5bd61f683444c0b5fecba861f01e39810baa` 和 `f9dfbbb151a1351a8e2b54889a6f31d3c47cf5578e08c126f3a029a4a684934e`。[majiang-ai 1.3.0](https://registry.npmjs.org/@kobalab/majiang-ai/-/majiang-ai-1.3.0.tgz) · [majiang-core 1.4.1](https://registry.npmjs.org/@kobalab/majiang-core/-/majiang-core-1.4.1.tgz)

```sh
work="$(mktemp -d)"
npm install --prefix "$work" --ignore-scripts --save-exact @kobalab/majiang-ai@1.3.0 @kobalab/majiang-core@1.4.1
pnpm exec tsx scripts/analysis/mahjong/probe.ts --ai "$work/node_modules/@kobalab/majiang-ai/lib/index.js"
```

Windows 使用官方归档，核对 SHA-256 `5a5b93d5c48851cde107dbb115691d86f82599cab55f7c37743a17cd1bbfd4e9`。实测 `system.exe` 为 `ea5ebb6904026430835666ef8cf51e11876922bee1769cb717d54c0d5ce32700`，`ai.dll` 为 `fae30b1415bec0901a43b2902921e71ad5557c88d9b1dee92ba72eba19a87adf`，`tactics.json` 为 `fbb4262a6234e74a0a580575fe6fbdb93a7b8a78d7d7b8d8c63e57ded8a539da`。直链超时可读取 GitHub REST 的 `releases/tags/v0.7.1`，再按该条目的资产 API 用 `Accept: application/octet-stream` 下载。[发行包](https://github.com/Equim-chan/mjai-reviewer/releases/download/v0.7.1/akochan-reviewer-v0.7.1-windows-x86_64.zip) · [发行信息 API](https://api.github.com/repos/Equim-chan/mjai-reviewer/releases/tags/v0.7.1)

```powershell
$ako = 'C:\path\to\unpacked-akochan-reviewer'
pnpm exec tsx scripts/analysis/mahjong/probe.ts --akochan "$ako\akochan\system.exe" --tactics "$ako\tactics.json"
```

## 验收与换到 Mac

- 麻将专项 21 项通过。改变对手三席暗手、未来活牌、里宝指示牌和岭上牌后，东家的观测和牌效结果完全相同。另验证改变实走时决策前观测保持不变、对手摸牌遮蔽、已鸣牌不重计及固定 128 局全完成守恒。`pnpm build` 通过，`pnpm test` 128 项通过，依赖外部 Stockfish 的用例按条件跳过 1 项。[专项测试](../../../tests/variant-mahjong.test.ts)
- Mac 第一项先按上述 npm 路径跑相同的专项测试及 majiang-ai 样例，核对决策索引、合法动作、有效张数和真实建议，再制作产品适配。后续如要继续 akochan，按当前 mjai-reviewer 的 macOS 构建说明准备 LLVM、OpenMP、Boost 和对应的策略文件，用同一探针传入原生程序路径。Apple Silicon 和 Intel 均待实测。Mortal 只有取得授权和桌规匹配的 checkpoint 后才进入运行验证。[mjai-reviewer 构建说明](https://github.com/Equim-chan/mjai-reviewer#build)
- 现阶段没有引擎接入 UI、落盘的全局分析库、完整 mjai 导入或生产级跨桌规评分。后续优先用本地决策记录驱动复盘，majiang-ai 可作为与当前东一局规则一致的对照，保留离线牌效为可解释基线。
