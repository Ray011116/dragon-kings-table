# 将棋开发交接

## v1.1.0 局域网将棋棋盘

局域网房间使用 `src/lan/shogi-board.ts` 的 `createLanBoard()`。`first` 为先手、`second` 为后手，棋盘按本机座位旋转，双方发送的着法统一使用标准 USI。落子、升变选择和打入只向房间回调提交着法，确认后通过 `apply()` 改变局面。暂停、非己方手番与终局时棋盘锁定。棋盘和持驹按钮的点击在局部处理，避免触发现有同屏或人机处理器。暂停、切换座位或重新挂载时会清除旧升变选择。

重连与悔棋可用 `reset()` 回到标准初局，逐手重放双方已确认的着法。拒绝非当前座位和非法 USI 时保持局面与着手历史。自动终局沿用现有将死、无合法着法、千日手、连续王手和 500 手裁决。连接、确认、认输事件和归档由房间负责。归档可取 `snapshot(id, resigned?)` 得到原有 `Game` JSON，`id` 为房间对局 UUID，`mode` 为 `local`，`revision` 为 `0`。已完成结果可用 `save_game` 的 `expectedRevision: -1` 归档。房间开局默认不限时。非终局快照用于读取与验证。

Windows Edge 在 300 像素宽容器验证先后手方向、棋盘锁定、升变选择和取消、持驹打入、重复渲染及事件不冒泡。规则专项验证非法动作无副作用、重放与快照、千日手、将死和认输。连接、局域网互通和原生 SQLite 落库待统筹验收。

```powershell
$env:SHOGI_LAN_BROWSER = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
pnpm exec tsx --test --test-concurrency=2 tests/lan-shogi.test.ts tests/lan-shogi-browser.test.ts tests/p0-rules.test.ts tests/shogi-continuation.test.ts
pnpm exec tsc --noEmit
git diff --check
```

## Windows 与 Android 整局分析

从本机棋谱或导入的 KIF、CSA 打开复盘，点「分析整局」。评估按正谱逐手进行，保持开始分析时的局面。曲线绘制实走的估算分数并统一为先手视角。YaneuraOu 与内置引擎使用各自的量纲，混用时分别画图，缺失分数断开，将杀单独标记。逐手列表仍按行棋方展示实走、首选和可比分差。

关键手优先显示将杀变化，再按至少 100 cp（YaneuraOu）或 150 分（内置引擎）的失分排序。点手数回到落子前。点旁边的「复练」可选择从落子前或落子后开始，支持双方手动、自己执先手对 CPU 或执后手对 CPU。已到规则终局的位置不可开练。

手动复练生成一条当前复盘的分支，点「返回正谱」恢复原来浏览的手数，着法面板可重开该分支。人机复练使用普通未完人机槽，选难度后开一局不限时对弈。已有未完人机时仍可手动复练。人机保留正谱前缀供重复局面和长将判断，点「返回棋谱」恢复进入练习前的浏览位置、分支和分析报告。普通的「从此局面续弈」继续提供计时选项。

2026-12-05，Windows 11 x64 原生 WebView2 用真实 YaneuraOu 和可重复的受控评分测试复练及暂停，覆盖从着前手动开练、从着后任选一方对 CPU、取消、保护人机槽及回原位置。Android 17 x86_64 模拟器运行标准隔离 APK，断网用 Worker 验证从着后手动、从着前把首手交给 CPU、入门档、回原位置与报告保留。真机及 macOS 的新复练入口留待验收。

Windows 每次搜索预算 850 毫秒，Android 为 280 毫秒。原生引擎优先，标准包使用离线 Worker。手机支持暂停、继续和后台自动暂停，并减少长谱分析时的重绘次数。应用运行期间记住最近三份已开始计分的报告。重新打开同一 ID、起始局面及正谱手顺的棋谱，可以从暂停点接着分析或查看已完成报告。复盘位置与报告独立。

Windows 11 WebView2 用真实 YaneuraOu 及隔离资源目录的内置引擎复验，覆盖曲线、导入、关键手、暂停、迟到取消及续弈返回。Android 17 x86_64 模拟器用 ARM64 标准 APK 的内置 Worker 断网分析六手，在第一手后切后台，再续至完成。验证第 3 手跳到第 2 手、从此处续弈、返回后保留曲线和原谱。实体 ARM64 和长谱持续搜索待统一验收。

最近报告复用已在 Windows 的 YaneuraOu 和内置 Worker 路径验收。两条路径都返回棋谱列表再重开，确认暂停时保留已分析手数、已完成时直接显示报告。导入另一个起始局面进入未分析状态。Android 标准隔离包在模拟器断网验证了后台继续、关键手续弈及回列表重开棋谱后的评分保留。 [Android 构建与回归](../android.md#将棋整局分析模拟器回归)

```powershell
pnpm exec tsx --test tests/shogi-game-analysis.test.ts
pnpm exec tsx scripts/shogi-game-analysis-windows-smoke.ts <EXE>
pnpm exec tsx scripts/shogi-game-analysis-android-smoke.ts <adb> <模拟器序列号> com.ray011116.dragon_kings_table
```

公共导航试用版从「龙王之桌 → 对弈」选同屏或人机，未完局可直接继续。旧有练习和复盘从本桌一级区进入，设置从公共导航进入。[五棋桌导航验收](table-shell.md)

阶段 1 的逐手评分探针和第 2 批的桌面整局复盘都已在 Windows 上通过真实 YaneuraOu 验证。后续顺序见[总计划](README.md)。

## 三间飞车 · 转飞车与护住角头

从「练习 → 将棋教程 → 序盘 → 三间飞车 · 转飞车与护住角头」进入。八步原创教学手顺都能从标准开局重放。主线先走 7六步和 6六步，关住双方角道，再把先手飞车移到 7八。先手三间飞车、四间飞车、中飞车可分别用 7八、6八、5八识别。后手推到 8五步时，先用 7七角照应 8六，再把玉移向右侧。[日本将棋联盟中继的关角道三间飞车实例](https://kifulog.shogi.or.jp/kisei/2025/06/post-b3e9.html) · [《逐手解说三间飞车》样章](https://book.mynavi.jp/files/user/trial/9784839975593/index.html)

分岔在角道仍开着时先转飞车并走 6八银。后手在 7七换角后，用银吃回，保留 7八飞和对 8六的保护。桂吃回同样合法，但后手若推 8六步，步交换后先手无法立即吃回到 8六的飞车。银吃回后，面对 8六步可先用步或银吃，另一枚棋子能接住飞车。课程 ID 为 `opening-third-file-rook`，沿用既有离线进度和重练。[女流王座战中继的换角后早攻实例](https://kifulog.shogi.or.jp/joryu_ouza/2019/10/vs-80e6.html)

专项重放关角道主线、早换角分岔、桂吃回反例及两种应对 8六步的结果。Windows 训练专项 23 项、TypeScript 检查和差异检查均通过。Windows 11 x64 原生断网 WebView2 走完 24 门课的 98 步，其中本课 8 步，重启核对 55 条练习完成记录。Android 真机与 macOS 待测。可在分岔先试 8九桂吃马，改用 6八银吃回，再用步吃 8六完成。重练时可改用银吃 8六。

```powershell
pnpm exec tsx --test --test-concurrency=2 tests/p3-training.test.ts
pnpm exec tsc --noEmit
git diff --check
```

## 1.1.1 每日来源迁移

2026-12-06，旧站 `shogigame.org` 对每日题和公开目录返回 HTTP 301。应用改为直连新站 `shogi.numberplace20.com`，题源和单局链接也使用新站。每日题跟随原站当天公布的手数，缺档无需补齐。当天原站实际发布了 1、3、5、7、9、11、15 手题。各题继续验证合法着和最终将死。旧缓存和进度迁移时保留，含超过 13 手题的备份使用档案版本 6。HTTP 请求启用 gzip 以缩小目录传输，单次超时调整为 20 秒。

2026-12-06 后手进攻的原站题在加载时旋转换色，连同打入、移动及升变坐标一并转换。无法按现有规则重放或仍有合法防守的题会保留「部分暂未取得」状态。12 月 5 日的后手 3 手与 11 手题已用原站题面和解答校验，原站 9 手题的末局存在合法合驹，没有写入题库。

验收覆盖 12 月 6 日的七题、15 手题、今日抽取和原站链接。荣耀 PNM-AN10 原应用 ID 使用同证书覆盖安装，抽到棋谱 72713，重启后抽取结果和每日题保留。Windows 原生实测同日七题与抽取，旧 SQLite 存档和备份迁移另行复验。Mac、iPad 和 16 KiB Android 真机本轮未测。 [1.1.1 Release](https://github.com/Ray011116/dragon-kings-table/releases/tag/v1.1.1)

## 今日一局

从「将棋 → 棋谱 → 今日一局」点「抽取一局」。本机每个自然日最多保存一次成功抽取，以成功时的本机日期为准。跨天只恢复抽取按钮，仍显示上一局和来源。抽取失败、断网、来源限流或目录无法识别时保留上一局。点「打开原站棋谱」会交给系统浏览器，原站单局页可导出 KIF 或 CSA，再回应用用既有「选择棋谱文件」导入复盘。[公开棋谱目录与单局导出说明](https://shogi.numberplace20.com/collections) · [来源使用条款](https://shogi.numberplace20.com/terms)

只在主动抽取时请求 HTTPS 公开目录。目录每页 24 个合集，单个合集每页 24 局。按各有效合集的局数抽取一个条目，然后访问命中的合集页，仅保留单局编号。应用内只缓存合集编号和计数，时长六小时。同一次抽取合并重复点击，请求前加 150–350 毫秒随机延迟。冷缓存最多读取四页目录和一页合集，热缓存只读取命中的一页。每个请求限时 8 秒与 768 KiB。请求不跟随重定向，限流后不会自动重试，本次运行内至少等待 60 秒才再次响应主动抽取。仓库测试用合成页面，应用不储存原站 HTML、棋谱正文与注释。

成功记录只有日期与棋谱编号，原子写入本机 `games.sqlite` 的 `shogi_daily_public_game` 表。同一天重复写入保留先成功的记录，旧日期也无法覆盖较新记录。此表独立于棋谱与每日诘将棋的备份格式，旧版本可继续打开原存档。回滚时撤销此功能提交即可，测试与生产存档均可保留。

Windows 实测用应用相同 User-Agent 从公开目录识别到 62 个合集、733 局，三页目录加一页命中的合集，解析出单局编号 `72686`。原站响应仅在内存用于验证。实际 SQLite 执行同日、较旧日和翌日写入验证通过。合成专项与既有每日题共 10 项通过。Android ARM64 真机验证了真实抽取、同日限制、重启、跨天保留和系统浏览器跳转。Windows 和 macOS 原生浏览器跳转与原站实际导出后导入待验。 [真机验收](../android.md#2026-12-05-四引擎真机回归)

```powershell
pnpm exec tsx --test --test-concurrency=2 tests/daily-public-game.test.ts tests/daily.test.ts
pnpm build
cargo metadata --locked --manifest-path src-tauri/Cargo.toml --format-version 1 --filter-platform x86_64-pc-windows-msvc
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib daily_game::tests
```

原生复验可用独立测试目录启动 Debug EXE（`--p1-ui-check <目录>`）。打开棋谱页确认来源无请求，手动抽取一次后重启，检查同日按钮不可再抽且原站链接仍在。用隔离副本预置较早日期，在断网时抽取，检查仍能看到上一局，恢复联网后再手动抽取才替换。最后用浏览器打开单局、导出并导入复盘。用撤销提交后的程序集打开同一份测试存档，确认本机棋谱、收藏及既有导入仍工作。

## 中飞车 · 从五筋步到完成基础部署

从「练习 → 将棋教程 → 序盘 → 中飞车 · 从五筋步到完成基础部署」进入。九步课用标准开局可重放的原创教学手顺。先手推 5六步、转 5八飞，区分先手四间飞车的 6八飞和留在原位的后手 8二飞。再走 7六步、7七角守 8六，移玉到 4八。主线示范后手未开角道时交换五筋步。继续走 3八玉也可布阵，课内换步是一种示范。[大平武洋著作中的先手中飞车与七筋应对](https://book.mynavi.jp/shogi/detail/id=71372) · [西山朋佳对先手中飞车急战的解说](https://book.mynavi.jp/shogi/detail/id=144213)

分岔从 7七角之后重放。后手改推 7四、7五步并打开角道，先手先补 6七银，后手吃进 7六时用银吃回。抢推 5五步的反馈给出两条具体应手。后手可先吃进 7六威胁 7七角，也可在五筋用步接战，再用 2二角吃掉贸然吃回的飞车。课程 ID 为 `opening-central-rook`，沿用既有离线进度和重练。

专项从标准开局重放主线和七筋分岔，同时验证 5五飞在角道关闭时不会被立即吃回、后手打开角道后可退飞，以及提前在分岔打开五筋会漏掉哪些应手。Windows 训练专项 22 项、TypeScript 检查和差异检查均通过。Windows 11 x64 原生断网 WebView2 验完 23 门课的 90 步，其中本课 9 步，重启核对 54 条练习完成记录。Android 真机与 macOS 待测。可从初局依次走完七步，再在分岔试 5五步看反馈，改走 6七银和 7六银完成。

```powershell
pnpm exec tsx --test --test-concurrency=2 tests/p3-training.test.ts
pnpm exec tsc --noEmit
git diff --check
```

## 中盘判断 · 打入之后有没有后续

从「练习 → 将棋教程 → 中盘 → 打入之后有没有后续 · 角的双攻」进入。两幅原创中盘局部图各有两步，先打入再亲手吃下目标。第一幅用 6四打角同时王手 4二玉和瞄住 8二飞。后手示范在 5三打步挡王手，先手仍可沿另一条斜线吃飞。后手也可以移玉，所有合法应手都无法保住飞车。[日本将棋联盟的王手应对说明](https://www.shogi.or.jp/knowledge/shogi/04.php)

第二幅用 4三打角，攻击 2五飞和 5四金。后手示范将飞车退到 2六，先手可吃 5四金。若后手移动金，角仍可吃飞。错着 3六打角表面上也能攻击两枚棋子，但后手直接用 3五步吃角。两幅的示范吃子都接受升变或不升变。课程 ID 为 `middlegame-bishop-double-attack`，沿用原有离线进度和重练。

专项按项目规则枚举第一幅 6 个和第二幅 19 个合法应手，逐一验证先手仍可用打入的角吃到目标，并检查角不会立刻被吃回。另重放两条示范手顺和 3六错着。Windows 训练专项 21 项、TypeScript 检查和差异检查均通过。断网 Windows 11 x64 Tauri Debug 走完本课四步，整轮验证 22 门课的 81 步、30 道诘将棋和 5 道残局，重启核对 53 条练习完成记录。macOS 和 Android 真机本轮待测。可在第二幅先试 3六打角，再改 4三打角，最后选择吃金升变完成。

```powershell
pnpm exec tsx --test --test-concurrency=2 tests/p3-training.test.ts
pnpm exec tsc --noEmit
git diff --check
```

## 相挂 · 互换飞车头步后怎么部署

从「练习 → 将棋教程 → 序盘 → 相挂 · 互换飞车头步后怎么部署」进入。六步示范从标准开局可达的互伸飞车头步开始，7八金与 3二金分别守着 8七、2三。先手通过 2四换步得到持步，然后可选择 2六浮飞车或 2八引飞车。课内用较早换步的一条示范，实战也可以根据对方布阵暂缓交换。[野月浩贵的相挂著作与两种退飞形](https://book.mynavi.jp/shogi/detail/id=151818) · [中座真的相挂著作及换步顺序示例](https://book.mynavi.jp/shogi/detail/id=88629)

2六飞在第六横行畅通时可在 8六吃回后手飞车，若先推 7六步，这条横线就被挡住。2八飞让出 2六供右银经 3八、2七上行。课程在选择退飞后切到 2八飞分岔，示范后手推 8六步换步。先手在 8七补步，用 7八金保护角头，再上 3八银。若先把左金移到 6八，后手可以在 8七升变，且先手无法立即吃回。后手应手为固定示范。课程 ID 为 `opening-double-wing`，沿用原有离线进度与重练。

专项从标准开局重放，对照两种退飞、7六步阻线、右银出动和移开左金的具体后果。Windows 训练专项 20 项、TypeScript 检查和差异检查均通过。Windows 11 x64 Tauri Debug 在断网 WebView2 走完本课六步，回归走完 21 门课的 77 步、30 道诘将棋和 5 道残局。重启后核对 52 条完成记录。macOS 和 Android 真机本轮待测。可首次选择 2六退飞，进入 2八飞的教学分岔，在补步前试 6八金触发反馈，改打 8七步并上银完成。重练时选 2八退飞。

```powershell
pnpm exec tsx --test --test-concurrency=2 tests/p3-training.test.ts
pnpm exec tsc --noEmit
git diff --check
```

## 角换 · 相居飞车入门

从「练习 → 将棋教程 → 序盘 → 角换 · 相居飞车入门」进入。双方飞车留在 2八、8二。先手走 7七角、8八银，再用银吃回后手在 7七升变的马。持角从双方均无，到后手一枚，再到双方各一枚。前两次后手应手为固定示范。[王座战中继对角换基本手顺的解说](https://kifulog.shogi.or.jp/ouza/2013/10/post-9856.html) · [职业实战的打角例](https://book.mynavi.jp/shogi/detail/?id=143552)

角换后切到同一开局发展出的二筋步交换例图。退到 2七会被后手在 4五打角瞄准，退回 2八可以利用原位的步、香、银遮住斜线。最后回到 7七角之后，后手提前推 8六步。先手可用步或角吃，另一枚棋子可在飞车回吃时吃回。若开局先走 2五步，留在 8八的角在同一交换里够不到 8六。课程 ID 为 `opening-bishop-exchange`，沿用既有离线进度和重练。

专项从标准局面重放三条路线，检查角交换前后的持驹、两种八筋接法及两处错着。规则检查遍历退到 2八后的所有后手打角，确认没有打角能立即攻击 2八飞。Windows 训练专项 19 项、TypeScript 检查和差异检查均通过。Windows 11 x64 Tauri Debug 在断网 WebView2 中实际走完这门课的五步，回归走完 20 门课的 71 步和 5 道残局。重启后复核 51 条练习完成记录。Android 真机与 macOS 本轮待测。可在第一步先试 2五步看反馈，第四步先退 2七再退 2八，最后分别用步和角吃 8六步完成两次练习。

```powershell
pnpm exec tsx --test --test-concurrency=2 tests/p3-training.test.ts
pnpm exec tsc --noEmit
git diff --check
```

## 中盘判断 · 先看眼前的威胁

从「练习 → 将棋教程 → 中盘 → 先看眼前的威胁」进入。两幅原创局部图均执先手。第一幅先手尚未被王手，但若现在让后手走，2九打金就是将死。接受 2七或 3六打金挡角，两着都给 1九玉留下 1八。先用 8八飞吃 8四银是合法错着，飞车离开第八横行后会漏掉 1八打金将死。第二幅中，后手暂无一手将死，先手可以用 4五角吃 7二无保护的飞车，升变和不升变均可，后手无法立即吃回。[日本将棋联盟的王手与将死说明](https://www.shogi.or.jp/knowledge/shogi/04.php) · [将棋学习指导要领](https://www.shogi.or.jp/news/20250925_Shogi_Learning_Guidelines.pdf#page=2)

课程 ID 为 `middlegame-immediate-threat`，沿用现有课程进度和重练。专项复演两种打金将死与玉的逃路，遍历防守后对方的一手将死，并核对两种吃飞均获得飞车、后手无法立即吃回。Windows 轻量训练专项 17 项通过，TypeScript 检查与差异检查通过。Windows 集成调试版在断网 WebView2 验证了 8四吃银的错着反馈、正确防守和进攻、完成徽标，以及课程归入「中盘」。

```powershell
pnpm exec tsx --test --test-concurrency=2 tests/p3-training.test.ts
pnpm exec tsc --noEmit
git diff --check
```

## 中盘判断 · 攻防速度

从「练习 → 将棋教程 → 中盘 → 攻防速度」进入。第一幅原创局部图里，后手一旦拿到手番，可以走 1八龙或 1八角成将死。先手没有王手，可以用 3七金或 4九金吃掉 3八龙，化解两条将死路线。第二幅图保留 1八龙的威胁，先手却能立即用 9二打金、8二打金或 8二银成将死。8二银不成也是王手，但后手还有 9二玉一着。[将棋信息局的速度计算](https://book.mynavi.jp/shogi/detail/id=131683) · [国际将棋论坛的攻防讲解](https://isf.shogi.or.jp/event/y2021/entry-368.html)

第二幅的错着 9三打金可以形成必至。测试遍历后手全部合法应手，后手若没有直接将死先手，先手下一手均可将死。实战后手会抢先用 1八龙结束对局。课程 ID 为 `middlegame-attack-defense-speed`，沿用既有离线进度与重练。

Windows 轻量训练专项 18 项通过，TypeScript 检查与差异检查通过。断网原生复验走完两步及 9三打金的错着反馈。本轮共走完 19 门课的 66 步，并验证重启后的 50 条练习完成记录。Android 真机待验。

```powershell
pnpm exec tsx --test --test-concurrency=2 tests/p3-training.test.ts
pnpm exec tsc --noEmit
git diff --check
```

## 四间飞车的振飞车方序盘

从「练习 → 将棋教程 → 序盘 → 四间飞车 · 振飞车方的序盘」进入。课程身份为 `opening-fourth-file-rook@1`。执先手从标准开局可达的原创局面走出 6八飞。如果后手以 5二金开始布阵，示范把玉移到 2八，再用 3八银和原位 4九金组成片美浓。如果后手改推 8五步，则先走 7七角守住 8六。若这时先走 4八玉，示范的八筋步交换会让后手飞车深入 8六。两条路线的后手着法均为固定示范。[宫本广志的四间飞车序盘讲解](https://book.mynavi.jp/shogi/detail/?id=143964) · [井出隼平谈对急战时的吃步选择](https://book.mynavi.jp/shogi/detail/id=89567)

急战最后一步可用步或角吃 8六步。专项验证两种吃法都能用另一枚棋子应对飞车回吃，也验证后手可选择保留飞车。`pnpm exec tsx --test --test-concurrency=2 tests/p3-training.test.ts` 的 16 项全部通过，`pnpm exec tsc --noEmit` 与 `git diff --check` 通过。Windows 断网原生复验通过，同一轮共走完 17 门课的 62 步并核对重启后的完成记录。Android 真机待验。

## 穴熊入门

从「练习 → 将棋教程 → 围玉 → 穴熊入门」进入练习，课号为 `opening-anaguma@1`。课程使用先手居飞车对后手四间飞车的原创手顺，从标准开局可达的局面走 7七角、8八玉、9八香、9九玉、8八银、7九金。角与香先后让路，银封住玉走过的 8八，金在 7九接应银。前五次后手应手为固定示范。[将棋日本系列的穴熊构形](https://www.jti.co.jp/culture/shogi/guide/08/index.html) · [上野裕和讲解居飞车穴熊入城前的风险](https://book.mynavi.jp/shogi/detail/id=72959)

九筋急攻例图中，若先提香，后手可让 9六步吃进 9七并升变王手，继续用香吃回还会遭遇有角保护的飞车升变。先用步处理 9六，再在示范应手后用留在 9九的香吃飞车。专项逐手验证两条路线、原开局和成形后的棋子位置，并检查课程归入「围玉」。`pnpm exec tsx --test --test-concurrency=2 tests/p3-training.test.ts` 的 15 项全部通过，`pnpm exec tsc --noEmit` 与 `git diff --check` 通过。Windows 断网原生复验通过，验证了急攻错着及重练。Android 真机待验。

## 矢仓入门

从「练习 → 将棋教程 → 矢仓入门」进入。先从标准开局可达的原创局面走出 6七金、7九玉、8八玉，完成 8八玉、7七银和 6七／7八双金的金矢仓。对方保持同样的两步边步时，可以先走 7九玉，再补 6七金。最后换到八筋急攻的局部例图，先补 7七银，再体验示范的步交换和用银吃飞车。如果先移玉，八筋交换后就没有棋子能在 8六吃回飞车。[将棋日本系列的矢仓构形](https://www.jti.co.jp/culture/shogi/guide/08/index.html) · [真田圭一的急战矢仓](https://book.mynavi.jp/bookstore-info_books_detail/?id=37628)

课程身份为 `opening-yagura@1`，复用现有课程进度和重练。规则专项从标准开局逐手重放，验证两种平静手顺得到同一棋形，并对照急攻局部中先走玉和先补银的结果。`pnpm exec tsx --test --test-concurrency=2 tests/p3-training.test.ts` 的 14 项测试全部通过，`pnpm exec tsc --noEmit` 和 `git diff --check` 通过。Windows 11 x64 集成调试 EXE 在断网 WebView2 中完成矢仓及重练，走完 15 门课的 47 步，核对手筋、围玉、序盘分组和重启续练。Android 真机待验。

## 终盘寄せ与必至

从「练习 → 将棋教程 → 终盘 → 终盘 · 寄せ与必至」进入。课号为 `endgame-approach-hisshi`，沿用离线课程进度和重练。两幅原创局部图共三步。第一幅先手走 3一金王手，后手玉可以逃到 2二，继续在 3二打飞王手还可逃到 1三。先在 3二打一枚飞车，就能封住 2二，也保护下一手打金的位置。后手的全部七个合法应手，包括移玉、移动银或推步，都挡不住下一手 2二打金将死。本课固定示范后手用银吃 4二金，玩家再落下打金的将死着。[棋士谈封住玉的退路](https://book.mynavi.jp/shogi/detail/id=115575) · [将棋信息局的必至与速度计算](https://book.mynavi.jp/shogi/detail/id=131683)

第二幅保留同样的对手玉形，但先手玉受到后手飞角的威胁。此时 3二打飞会漏掉后手 9八龙即刻将死。先用 6九金吃掉 7八飞，后手角即使升变王手，先手玉也能吃回。规则专项重放连续王手、全部七个必至应手、抢先将死和吃飞解围。Windows 两线程训练专项 25 项全部通过，TypeScript 和差异检查通过。Windows 原生 WebView2 和 Android 模拟器断网走完本课，Windows 重启后核对完成记录。真机与 macOS 留待后续验收。

```powershell
pnpm exec tsx --test --test-concurrency=2 tests/p3-training.test.ts
pnpm exec tsc --noEmit
git diff --check
```

原生可先走 3一金看连续王手的反馈，改打 3二飞和 2二金。最后一图试 3二打飞触发反杀说明，改用 6九金吃飞完成并重练。

## 美浓到银冠及拆围

从「练习 → 将棋教程 → 围玉 → 美浓到银冠及拆围」进入。八步课的前五步从标准开局可达的基本美浓开始，走 4六步、4七金加厚高位，再用 2六步、2七银、3八金完成银冠。2七银和 3八金彼此保护。四次后手应手均为布阵示范。[女流公开赛中继的银冠构形](https://book.mynavi.jp/shogi/mynavi-open/blog/?contents_type=2986%3D&pageID=531) · [《实战围玉拆解》的银冠示例](https://book.mynavi.jp/shogi/blog/detail/id=28516)

守备例图让先手用 4九金吃掉 5九飞，暂缓补金。若照原手顺先走 3八金，后手飞车就能沿底线吃 2九桂并升变王手，1九金保护龙。拆围例图换执后手，用 3七步吃 3八金并升变。先手以 2七银吃回时，6八飞可接着吃银，升变将死，不升变仍能拆围但会留下 2七的退路。先手也可走 1八玉，此时成步进 2八、由飞车接应即将死。两幅局部图为原创，课程 ID 为 `opening-silver-crown`，沿用原有离线进度与重练。

专项从标准开局重放构形，检查提前补金的反例、拆围的两种守法和升变差异。Windows 两线程训练专项 24 项、TypeScript 检查与差异检查通过。Windows 原生断网验完 25 门课的 106 步，重启后核对 56 条练习完成记录。Android 模拟器断网走完本课。可前五步完成围形，再在第六步试 3八金查看反馈；改用 4九金吃飞后进入后手例图，做 3八步成和 3八飞成。重练时可试最后一步不升变。

```powershell
pnpm exec tsx --test --test-concurrency=2 tests/p3-training.test.ts
pnpm exec tsc --noEmit
git diff --check
```

## 高美浓围入门

从「练习 → 将棋教程 → 高美浓围入门」进入。先从标准开局可达的美浓围开始，按 4六步、4七金、3六步、3七桂走成带桂的高美浓。2八玉、3八银和 4九金留在原位，5八金前移，补住玉斜前方。前三次后手应答为固定的教学例着。最后换到原创局部例图，后手的 5五角和持驹桂形成直接威胁。若先走 5六步，后手打 3六桂王手后，3七步不能离开角线；先走 4六步便能挡住角线。若后手先用角吃 4六步，后续还可以用 4七金照应 3六。[菅井龙也的美浓斜角防守](https://book.mynavi.jp/shogi/detail/id=143567) · [带 3七桂的高美浓形态](https://book.mynavi.jp/bookstore-info_books_detail/id=50443)

课程身份为 `opening-high-mino@1`，沿用现有离线进度、续练与重练。专项从标准开局重放原美浓与四步加固，核对形成前后的棋子位置，并验证延迟挡线、用步吃桂和用金吃桂三个变化。13 项并发受限的专项测试全部通过。

Windows 11 x64 前端和 Tauri 生产构建通过。WebView2 以断网模式验证本课五步、5六步的错着反馈、重练及关窗重启后的完成徽标。同轮完成 14 门课的 41 步、30 道诘将棋和 5 道残局，SQLite v1 样本的旧未完局和旧棋谱均可打开，两条对局记录逐项一致。课程按本地规则判定；同轮残局用既有 YaneuraOu NNUE V9.00Git 64SSE42 TOURNAMENT 和 Suisho5 验证四次 CPU 应手，搜索预算按难度为 110／350／1500 毫秒，来源与校验值见本页引擎实测表。全仓测试沿用统筹窗口，Android、iOS 和 macOS 原生课程交互待验。

```powershell
pnpm exec tsx --test --test-concurrency=2 tests/p3-training.test.ts
[Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'BelowNormal'
$env:CARGO_BUILD_JOBS = '2'
pnpm tauri build --no-bundle
node --import tsx scripts/p3-windows-smoke.ts <有引擎资源的EXE> <可选的旧版SQLite样本>
```

## 将棋教程续练

在「练习 → 将棋教程」打开课程后，列表顶部会显示「继续」按钮、课程名和下一步。答对一步即记录下一道待完成步骤，答错时保留当前步。过完最后一步后清除续练入口，课程完成徽标仍由既有 SQLite 进度管理。再次从课程卡打开可从头练。续练位置按课程 ID、版本和步号保存在本机 WebView。

Windows 11 x64 调试 EXE 的 WebView2 断网回归验证了美浓围答错后仍在第一步、答对后退出、彻底关窗与重启后继续第二步、完成后清除续练入口。回归也走完内置 12 门课的 33 步、30 道诘将棋和 5 道残局，43 条完成记录在重启后可读。全仓 322 项测试通过。Android 和 macOS 原生续练待验。

```powershell
pnpm tauri build --debug --no-bundle
pnpm exec tsx scripts/p3-windows-smoke.ts <有引擎资源的EXE>
```

## 连打步入门

从「练习 → 将棋教程 → 连打步入门」进入。原创局部例图从先手持两枚步、二筋无己方未升变步开始。先打 2二步威胁 2一飞，示范后手用飞车吃步，再打有角保护的 2三步，挡住通向 2八金的飞车线。示范后手把飞车移到 1二，玩家再从三种安全着里任选一着救 4七银。若一开始直接打 2三，会停在原步并解释后手为什么还能从 5六吃银。[连打步的攻击线与手番用途](https://www.ihpc.se.ritsumei.ac.jp/hpc/papers/m14/nakagawa.pdf#page=10) · [日本将棋联盟对局规则](https://www.shogi.or.jp/match/taikyoku_rules/)

课程身份为 `tactic-pawn-renda@1`，沿用已有进度和重练。两手飞车应对均为本课示范。若第一手飞车改走 3一，留在二筋的第一枚步会使第二次同筋打入成为二步。若飞车在第二步后选择吃步，角可以吃飞车，升变和不升变都合法。专项验证了两步之间的持驹变化、反例、替代应手，以及三种可以保住银的合法走法。

Windows 11 x64 Tauri 生产 EXE 在 WebView2 断网模式下验证了提前打 2三的错着反馈、两次实际打入、飞车示范应手、等价救银着、重练及重启完成徽标。同轮走完 13 门课的 36 步、30 道诘将棋和 5 道残局。SQLite v1 样本中的未完局和旧棋谱均可打开，两条记录逐项一致。课程按本地规则判定；同轮用既有 YaneuraOu NNUE V9.00Git 64SSE42 TOURNAMENT 和 Suisho5 验证四次残局应手，预算按难度为 110／350／1500 毫秒，来源和校验值见本页引擎实测表。全量测试 316 项通过、4 项条件跳过，训练专项 12 项通过，前端和 Tauri 生产构建通过。Android、iOS 和 macOS 原生课程交互待验。

```powershell
node --import tsx --test tests/p3-training.test.ts
pnpm test
pnpm build
pnpm tauri build --no-bundle
node --import tsx scripts/p3-windows-smoke.ts <有引擎资源的EXE> <可选的旧版SQLite样本>
```

## 叩步入门

从「练习 → 将棋教程 → 叩步入门」进入。在原创局部例图里，先用持驹的步打 5四，直接威胁守桂的 5三金。本课固定示范后手用金吃步，玩家接着用 1六角吃 4三桂，可自行选择升变。若把步打在 5五，会停在原步并解释 4三桂为何能先跳过来吃步。讲解也给出后手改走 3五桂时，先手可用步吃金的变化。[中仓彰子的叩步讲解](https://www.i-tsu-tsu.co.jp/blog/mochigoma/) · [日本将棋联盟对局规则](https://www.shogi.or.jp/match/taikyoku_rules/)

课程身份为 `tactic-tataki-pawn@1`，沿用现有离线进度与重练入口。专项用规则验证 5五打步后的桂马反击、直接吃桂会被金吃回、叩步后两种吃桂选择，以及后手先跳桂的变化。

Windows 11 x64 Tauri 生产 EXE 在 WebView2 断网模式下验证了 5五错着反馈、5四打步后的示范应手、两种吃桂选择、重练及重启后的完成徽标。同轮走完 12 门课的 33 步、30 道诘将棋和 5 道残局。SQLite v1 样本中旧未完局与旧棋谱均可重新打开，两条对局记录逐项一致。课程由本地规则判定；同轮残局回归用 YaneuraOu NNUE V9.00Git 64SSE42 TOURNAMENT 和本地 Suisho5 实际应手四次，搜索预算按难度为 110／350／1500 毫秒，来源与校验值见下方引擎实测表。全量测试 315 项通过、4 项条件跳过，将棋训练专项 11 项通过，前端和 Tauri 生产构建通过。Android、iOS 和 macOS 原生课程交互待验。

```powershell
node --import tsx --test tests/p3-training.test.ts
pnpm test
pnpm build
pnpm tauri build --no-bundle
node --import tsx scripts/p3-windows-smoke.ts <有引擎资源的EXE> <可选的旧版SQLite样本>
```

## 舟围入门

从「练习 → 将棋教程 → 舟围入门」进入。先手以居飞车对后手三间飞车，从标准开局可达的原创局面走出 6八玉、7八玉和右金 5八。左金也能走到同一个格子，课程会解释这会少一枚直接守着 7八玉的金，并让玩家留在该步重试。守备成形后换执后手，在原创局部例图走 8七飞成。龙在 8七斜将，6五角让玉无法吃回，示范舟围在玉头附近受正面集中进攻时的弱点。[山口绘美菜的舟围讲解](https://book.mynavi.jp/shogi/detail/id=72691) · [佐藤康光《实战能用的围形要点》目录](https://www.yodobashi.com/product/100000009001106625/)

课程身份为 `opening-boat@1`。前两次后手应手是固定教学例着，最后一步切换到局部教学图。专项以规则层重放标准开局、两枚金的合法选择和全部教学着法，核对舟围的子力位置，并比较 8七飞升变前后的王手、角的保护和先手的合法退路。课程沿用离线进度与重练入口。

Windows 11 x64 Tauri 生产 EXE 在 WebView2 断网模式下走完四步，验证选左金会显示专属反馈、8七不升变不会完成、改走升变可以完成、重练与重启后完成徽标仍存在。同轮共走完 11 门课的 31 步、30 道诘将棋和 5 道残局。SQLite v1 样本里的两条旧对局记录逐项一致，未完局可继续打开，已结局可进入复盘。教程按本地规则判定；同轮残局回归使用既有 YaneuraOu NNUE V9.00Git 64SSE42 TOURNAMENT 与本地 Suisho5，四次应手，预算按难度为 110／350／1500 毫秒，来源和校验值见本页引擎实测表。全量测试 293 项通过、4 项条件跳过，10 项将棋训练专项通过，前端和 Tauri 生产构建通过。Android、iOS 和 macOS 原生课程交互待验。

```powershell
node --import tsx --test tests/p3-training.test.ts
pnpm test
pnpm build
pnpm tauri build --no-bundle
node --import tsx scripts/p3-windows-smoke.ts <有引擎资源的EXE> <可选的旧版SQLite样本>
```

## 续弈保留重复局面和连续王手的历史

在正谱或试走分支点击「从此局面续弈」时，新人机局从原谱初始局面重放所选路径的合法着法。续弈起点之前的着法参与四次重复与连续王手裁决，也传给 USI 和内置 Worker。每次新局重新选择计时，旧着法只保留规则所需数据。对局页标出续弈起点、显示本次新走的手数，悔棋最远退到起点。局面已按规则结束时须选择更早的局面。终局复盘、备份和 KIF／CSA 棋谱保留全线，备份另保留续弈起点。旧版以单局面开始的续弈档继续使用其原有起点。

Windows 11 x64 生产 EXE 在 WebView2 断网模式下，从正谱续弈走出第四次重复判和，从试走分支续弈走出连续王手判负。两局都写入 SQLite，并从结果页返回原谱位置，原谱未被改动。回归覆盖计时重设、悔棋边界、两种棋谱导入、人机续局重启和终局复盘。实际测试了 YaneuraOu NNUE V9.00Git 64SSE42 TOURNAMENT 与 Suisho5，以及内置 Worker 的 CPU 落子。人机入门档搜索预算 110 毫秒，两种引擎都收到包含续弈前着法的搜索输入。程序与权重来源和 SHA-256 见本页下方表格。另用内置引擎普通档以 350 毫秒验证，有完整前缀时会选择规则获胜的重复着。全量 TypeScript 测试通过 249 项、跳过 2 项，续弈专项 2 项通过。Android、iOS 与 macOS 原生待验。

```powershell
node --import tsx --test tests/shogi-continuation.test.ts
pnpm test
pnpm build
pnpm tauri build --no-bundle
node --import tsx scripts/replay-continue-smoke.ts <有引擎资源的EXE>
node --import tsx scripts/replay-continue-smoke.ts <独立目录中的EXE> --worker
node --import tsx scripts/shogi-undo-windows-smoke.ts <有引擎资源的EXE>
node --import tsx scripts/replay-analysis-windows-smoke.ts <有引擎资源的EXE>
```

## 复盘试走撤回与 Android 局面分析

在棋谱复盘点「从此处试走」，双方都可手动下棋。在分支末尾点击「撤回试走一手」，从当前分支删掉末手，再接着走。还可以用「上一步」浏览分支的早期局面，再走不同的棋建立另一条分支。正谱和其他分支各自保留。从正谱或试走局面点「从此局面续弈」，可选先后手、难度与计时。若已有未完成的人机局，可以先查看该局。续弈页的「返回原复盘」会恢复原先的局面和分支。

Android 在本机与导入棋谱的正谱和试走分支上开放「分析当前局面」。每次搜索预算 280 毫秒，显示先手视角形势或将杀，以及一条经规则校验的推荐，可点推荐进入试走。标准 Android 版用已有离线 Worker，带可选原生 USI 的版本优先调用既有 `analysis` 命令。切手、切分支、撤回、离开页面及退后台会取消旧请求。即使两条分支停在同一棋盘，切换时也按当前分支重新分析。桌面继续使用 850 毫秒、多候选分析及整局分析。Android 整局分析待长谱性能与内存实测。

Windows 11 x64 WebView2 以 Android 前端变量运行离线生产构建，验证了真实内置 Worker 和原生能力检查，以及通过 Windows 端现有引擎接测 Android 的单候选 USI 请求。原生回合用 `YaneuraOu NNUE V9.00Git 64SSE42 TOURNAMENT` 和 Suisho5，来源与 SHA-256 见本页下方表格。用受控回包验了相同局面切分支、撤回试走、页面挂起和返回的旧任务取消。Windows 原生回归覆盖桌面的三候选分析、已有试走和续弈、KIF／CSA 导入，以及重启后人机存档与原谱。全量测试通过 247 项、条件跳过 2 项，复盘专项通过 5 项。Android ARM64 运行、旋转、挂起和原生引擎包仍待真机验收，本轮未操作设备。

```powershell
node --import tsx --test tests/p2-replay.test.ts
pnpm test
pnpm build
pnpm tauri build --no-bundle
node --import tsx scripts/replay-analysis-windows-smoke.ts <Windows EXE>
node --import tsx scripts/replay-continue-smoke.ts <Windows EXE>

# 用 Windows WebView2 验证按 Android 平台编译的生产前端。
$env:TAURI_ENV_PLATFORM = 'android'
pnpm build
Remove-Item Env:TAURI_ENV_PLATFORM
$override = Join-Path (Resolve-Path node_modules).Path 'android-ui-smoke.conf.json'
@{ build = @{ beforeBuildCommand = '' } } | ConvertTo-Json -Compress | Set-Content -Encoding ascii -LiteralPath $override
pnpm tauri build --no-bundle --config $override
node --import tsx scripts/replay-analysis-windows-smoke.ts <Android前端EXE> --android-ui --worker
node --import tsx scripts/replay-analysis-windows-smoke.ts <带Windows引擎的Android前端EXE> --android-ui
```

## 同屏与人机单步悔棋

在进行中或暂停的「同屏对弈」和「人机对弈」点击「悔棋一手」，可撤回最后一手。局面、持驹、行棋方和着法列表回到上一步，继续落子会以新着法写入同一局。计时回到被撤着方该回合开始时的主时间与读秒，对方主时间保持原值。已有 SQLite 规则版本 1 存档沿用原结构，从每手用时恢复主时间。更早的存档若缺少必要用时，只退还能从现有数据确认的时间。

悔棋会撤销旧 CPU 与形势／提示任务，并清除旧棋盘标记。若回到 CPU 手番，对局暂停，点「继续对局」才重新搜索。已入库的终局可从结果页进入复盘。终局棋谱保留悔棋后实际走完的主线。

Windows 11 x64 Tauri 生产 EXE 在 WebView2 离线模式下通过两轮原生交互，一轮使用项目本机的 YaneuraOu NNUE V9.00Git 64SSE42 TOURNAMENT 和 Suisho5，另一轮将 EXE 放在无引擎资源的目录验证内置 Worker。普通难度 CPU 应手预算 350 毫秒，形势请求预算 280 毫秒。测试独立生成规则版本 1 存档，操作打入、升变和吃子的撤回，并检查计时、重启续局、终局复盘及 CPU 回合暂停。受控晚回包分别验证了 CPU 应手和旧提示取消，继续后的 CPU 应手由实际引擎生成。本机引擎来源、权重和 SHA-256 见下方实测表。全量测试通过 246 项、跳过 2 项，8 项将棋对弈专项通过。Windows 前端与 Tauri 生产构建通过，macOS、iOS 和 Android 交互待验。

```powershell
node --import tsx --test tests/p1-game.test.ts
pnpm test
pnpm build
pnpm tauri build --no-bundle
node --import tsx scripts/shogi-undo-windows-smoke.ts <有引擎资源的EXE>
node --import tsx scripts/shogi-undo-windows-smoke.ts <独立目录中的EXE> --worker
```

## 对四间飞车的序盘入门

从「将棋教程 → 对四间飞车的序盘入门」进入。玩家执居飞车，先认出后手飞车从 8二转到 4二，再依次走 6八玉、7八玉、5八金、7七角。每步解释部署目的，前三步各有一手后手教学应对。最后从同一局面比较先腾出 8八继续围玉，以及先推 4六步准备 4五步急战的两种计划。后手可走 8二玉继续围玉，也可先推 4五步打开角线。

新增课程身份为 `opening-against-fourth-file@1`。四个局面由项目自制的标准开局序列合法到达。课程沿用 `Lesson` 单线交互，持久战方向可以在棋盘走出，急战分支及替代后手应对写在讲解中。专项以规则层实际重放两种分岔，验证着法合法性、玉和飞车的位置以及后手推 4五步后开放的角交换。教学走法作为示范，合法的其他走法仍可用于自己的对局。 [将棋日本系列的四间飞车说明](https://www.jti.co.jp/culture/shogi/guide/08/index.html) · [井出隼平四间飞车序盘著作访谈](https://book.mynavi.jp/shogi/detail/id=89567)

Windows 11 x64 生产 EXE 在 WebView2 断网模式下走完四步，验证尝试合法的 4六步会保持在当前教学步骤，随后可按示范走 7七角、重练和重启查看完成徽标。回归通过 10 门课程的 27 步，并从隔离 SQLite v1 样本重新打开未完局与旧棋谱，两条记录保持一致。生产构建通过，全量测试 233 项通过、2 项外部引擎条件测试跳过，将棋训练专项 9 项通过。课程判定由规则层执行，同轮残局回归使用真实 YaneuraOu NNUE V9.00Git 64SSE42 和本地 Suisho5，指纹见下表。macOS 与 Android 原生界面待统筹验收。

```powershell
pnpm test
pnpm build
node --import tsx --test tests/p3-training.test.ts
pnpm tauri build --no-bundle
node --import tsx scripts/p3-windows-smoke.ts .\src-tauri\target\release\dragon-kings-table.exe <可选的旧版SQLite样本>
```

## 美浓围入门

从「将棋教程 → 美浓围入门」进入，按三段提示走出 2八玉、3八银、5八金，保留 4九金。教学从可由标准初始局面合法到达的原创四间飞车局面开始，先展示玉移到飞车的另一侧，再用银和两枚金补好防守。两次后手应手为固定的教学着法。课后可点「重新开始」重练。[将棋日本系列的基本围形说明](https://www.jti.co.jp/culture/shogi/guide/08/index.html)

课程身份为 `opening-mino@1`，复用现有 `Lesson` 与离线规则判定。旧课、棋谱、复盘和公共导航沿用原接口。规则测试从标准开局重放到三步例图，核对每手应手、步骤衔接与最后五枚关键棋子的站位。

Windows 11 x64 生产 EXE 在 WebView2 断网模式下完成三步课，验证走回 4八不会推进课程、可以重练、重启后仍有完成徽标。原有练习回归共完成 9 门课的 23 个步骤，并从隔离 SQLite v1 样本打开一盘未完局和一份旧棋谱复盘，两条记录保持一致。全量测试 228 项通过、2 项外部引擎条件测试跳过，8 项将棋训练专项全部通过。教程按规则校验，附带的残局回归使用真实 YaneuraOu NNUE V9.00Git 64SSE42 和本地 Suisho5，指纹见下表。macOS 与 Android 原生界面待统筹验收。

```powershell
pnpm test
pnpm build
node --import tsx --test tests/p3-training.test.ts
pnpm tauri build --no-bundle
node --import tsx scripts/p3-windows-smoke.ts .\src-tauri\target\release\dragon-kings-table.exe <可选的旧版SQLite样本>
```

## 合驹解王手

从「将棋教程 → 合驹解王手」进入，使用现有课程棋盘操作。第一步从持驹打金，在五筋的飞车和玉之间任选一个合法格子挡住王手。第二步选持驹确认桂马王手没有可用的打入，再用 4八的金吃掉 4七的桂马。两步各有解围说明，课程可点「重新开始」重练。

两个教学局面为项目原创。课程复用现有 `Lesson` 数据、合法着法和完成进度，新增身份为 `tactic-interpose@1`。公共导航、旧课 ID 和存档格式沿用原接口，课程判定与完成流程可离线。

Windows 11 x64 生产 EXE 在 WebView2 断网模式下验证了合法移玉不会推进合驹练习、打入挡飞车、桂马王手无合法打入、吃桂、重练和重启后的完成徽标。回归共走完 8 门课的 20 个步骤，并从隔离的 SQLite v1 样本重新打开一盘未完局和一份旧棋谱复盘，两条原存档记录逐项一致。全量测试 213 项通过、2 项外部引擎条件测试跳过。诘将棋、残局和旧课也通过原有 Windows 回归。macOS 和 Android 原生界面待验。

```powershell
pnpm test
pnpm build
node --import tsx --test tests/p3-training.test.ts
pnpm tauri build --no-bundle
node --import tsx scripts/p3-windows-smoke.ts .\src-tauri\target\release\dragon-kings-table.exe <可选的旧版SQLite样本>
```

## 残局练习下一手提示

从「残局练习」选择题目，在玩家回合点击「提示下一手」。局面分析复用对弈的 280 毫秒预算和原生引擎适配。结果经过当前局面的合法着法校验，显示建议着法和引擎来源，并标记起点或持驹及落点。建议作为当前局面的走法参考，功能不推进行棋、结算或写入练习成绩。

计算中可取消，窗口失焦也会中断。落子换手、重开和离开练习会清除提示。CPU 行棋期间按钮不可用，结束后隐藏。原生引擎无法提供可用建议时回退到内置引擎，两种来源都不可用时提示可重试。CPU 自动应手和原有获胜完成记录沿用现有流程。

Windows 11 x64 生产 EXE 在 WebView2 断网模式下验收。真实 YaneuraOu 和无原生资源时的内置 Worker 都给出了合法先手、后手建议，验证了棋盘标记、提示前后手数和档案一致、落子后提示清除及 CPU 应手。另用受控回包验证取消、失焦、重开、返回和双引擎不可用后的重试。原生程序为 `YaneuraOu NNUE V9.00Git 64SSE42 TOURNAMENT`，使用已有的本地 Suisho5，程序和权重 SHA-256 与下方表格一致。

全量 TypeScript 测试 197 项通过，两项外部引擎条件测试跳过。原有练习交互回归覆盖五道残局、四次原生 CPU 应手和一次赢棋的完成记录落库。Mac 和 Android 原生界面待验。

```powershell
pnpm test
pnpm tauri build --no-bundle
node --import tsx scripts/endgame-hint-windows-smoke.ts .\src-tauri\target\release\dragon-kings-table.exe
# 内置引擎回归使用未附带 engine 目录的 EXE 副本
node --import tsx scripts/endgame-hint-windows-smoke.ts <独立目录中的EXE> --worker
node --import tsx scripts/p3-windows-smoke.ts .\src-tauri\target\release\dragon-kings-table.exe
```

## 诘将棋错题复练

从「诘将棋 → 错题复练」进入。内置题与每日题的确认错着和已经打开的解答会进入「待复练」。同一题重复触发只保留一条记录。每日题用发布日、题 ID 和版本标识，题面与既有解答随错题保存。复练从初始局面开始，判题、提示和守方应手复用现有的本地流程。

在复练里从头解出，且这次没有错着、使用提示或查看解答，题目会进入「已掌握」。带提示解出后可点「重新开始」再独立完成。再次答错或看解答会恢复为待复练。两组数量在本机保存，重启后可继续练。每日题原本的着法进度和完成状态、内置题库原有完成统计、对局与棋谱各走现有存储。错题状态保存在独立的 WebView 本机键，当前备份格式未覆盖此键。

Windows 11 x64 用无原生引擎资源的生产 EXE 和隔离存档，模拟 WebView2 断网。验证了内置题答错、每日题看答案、重启保留、提示后解出仍待复练、独立解出后掌握，以及复练每日三手题前后的原档案一致。比较的档案含部分完成的每日题、未完对局和已结束棋谱。Mac 和 Android 原生界面待验。完整测试 184 项通过，两项外部引擎条件测试跳过。

```powershell
pnpm test
pnpm tauri build --no-bundle
node --import tsx scripts/tsume-mistakes-windows-smoke.ts .\src-tauri\target\release\dragon-kings-table.exe
```

## 第 2 批 · 桌面整局复盘

打开本机棋谱或导入 KIF、CSA，在复盘侧栏点「整局分析」里的「开始分析」。分析始终走正谱，保留当前棋盘位置与试走分支。分析时显示已完成与总手数，可取消并接着已完成的手数继续。逐手结果显示实走、首选、原行棋方评分和来源。点击任一结果或「候选转折手」，棋盘回到正谱的落子前局面。分析结果随本次打开的复盘保留，离开页面时清理。

- 复用桌面单局面的 `cpu_search`、`cpu_cancel` 和离线 Worker。各次搜索使用现有 850 毫秒预算，YaneuraOu 最多三条候选，Worker 一条。分析正谱期间暂停单局面分析入口。失焦、隐藏或离开复盘时取消正在执行的搜索。
- 实走在候选中时比较同一局面的评分。否则分析走后局面，反转 cp 或将杀胜方并补一手将杀距离，再复用该结果作为下一手的走前评分。已形成将死的实走可由规则层直接判定。走后评分标记为估算，两个来源不同的分数也不会参与相减。将杀显示胜方和手数，普通分差保留符号。候选转折手最多五个，优先同引擎的将杀转折，其次为 YaneuraOu 分差至少 100 cp 的位置。
- 沿用 Windows 和 macOS 的复盘分析入口判断。标准 Android 及其引擎预览版仍使用原有的平台范围。本批没有新增原生命令或棋谱存储字段。

### Windows 验证

2026-12-03，在 Windows 11 x64 的隔离检出构建生产 EXE，以测试用数据库运行。基线为 `34ae80e`，叠加本批将棋文件。原生测试使用下表的 YaneuraOu V9.00Git 和 Suisho5，指纹已复核。另用同一 EXE 放在没有引擎目录的位置，验证真实的内置 Worker 回退。

- 两种引擎都通过六手本机棋谱分析、从试走分支开始分析正谱、取消和继续、点击任意一手回到走前局面、保持原棋谱，以及 KIF 将杀样本。YaneuraOu 将杀样本实测首选一手将死、实走三手将死。
- CSA 的转折手跳转和迟到结果回归使用受控 USI 回包，单独验证发出取消命令、继续保留已完成结果，及上一次任务的晚到评分被丢弃。
- 原单局面复盘分析的 Windows 回归也通过，覆盖原生三候选、内置一候选、试走、快速切手和 KIF／CSA 导入。本批四项逻辑测试通过。隔离后总测试 132 项通过，一项外部 Stockfish 条件测试跳过。隔离的 Windows 生产构建通过。

```powershell
pnpm tauri build --no-bundle
node --import tsx --test tests/shogi-game-analysis.test.ts
node --import tsx scripts/shogi-game-analysis-windows-smoke.ts .\src-tauri\target\release\dragon-kings-table.exe
# 内置引擎检查使用同一 EXE 的独立目录副本，目录中没有 engine 资源
node --import tsx scripts/shogi-game-analysis-windows-smoke.ts <独立目录中的EXE> --worker
```

macOS 接手时先构建原生 Universal 应用，打开同一六手谱和自有将杀样本，复查分析、取消、跳转及退出复盘。Mac 整局 UI、ARM64 Android 实机回归、长谱性能和安装包仍待验收。Android 真机检查重点见本页「复盘试走撤回与 Android 局面分析」，整局入口限桌面。

## 阶段 1 · 命令行评分探针

### 运行

在仓库根目录运行。探针读取代码内的自有八手短谱和仓库已有的一手诘局面。输出 JSON 包含初始 SFEN、实走序列、各手走前 SFEN、手番、实走与最佳着、分数、合法候选变化、分差、引擎及权重的 SHA-256，以及请求预算和实际用时。JSON 可重定向到临时目录。

```powershell
node --import tsx scripts/analysis/shogi/probe.ts .\src-tauri\target\release\engine\shogi-engine.exe --budget-ms 850
node --import tsx --test tests/shogi-per-ply.test.ts
```

Windows 使用已备好的开发引擎及同目录 `eval/nn.bin`。权重另放时可传入 `--eval-dir`。预算接受 100 至 5000 毫秒。搜索为单线程、32 MiB 哈希、MultiPV 1、关闭定跡及预测，依 YaneuraOu 的 `isready` 行为在每次搜索前清理置换表和历史。复用现有 USI 候选解析和将棋合法着法校验。 [探针](../../../scripts/analysis/shogi/probe.ts) · [评分逻辑](../../../scripts/analysis/shogi/score.ts) · [YaneuraOu USI 源码](https://github.com/yaneurao/YaneuraOu/blob/V9.00/source/usi.cpp)

### Windows 真引擎实测

2026-12-03，Windows 11 x64 版本 10.0.26200，AMD Ryzen 9 9950X3D，Node v24.22.3。引擎自报 `YaneuraOu NNUE V9.00Git 64SSE42 TOURNAMENT`，评估权重为原 Windows 开发环境的 Suisho5。在同一台机器以 350 ms 和 850 ms 各运行一次。两次均输出八手短谱和一手诘样本的全部九手结果。初始化约 465 ms，两组逐手搜索分别约 7.6 s 和 13.9 s。每手可触发多次搜索。

| 样本 | 实走 | 最佳 | 实走评分 | 最佳评分 | 行棋方分差 |
| --- | --- | --- | --- | --- | --- |
| 850 ms，第 2 手后手 | `3c3d` | `4a3b` | −116 cp | −36 cp | +80 cp |
| 850 ms，第 5 手先手 | `1i1h` | `7i8h` | −244 cp | −5 cp | +239 cp |
| 850 ms，第 6 手后手 | `8c8d` | `4a3b` | +208 cp | +197 cp | −11 cp |
| 一手诘局面，先手 | `R*5b` | `4c5b` | 先手三手将死 | 先手一手将死 | 将杀，单独呈现 |

- 同一走前局面先搜索最佳着。实走相同即复用，否则用同样预算单独限制到实走。两个精确 cp 才计算「最佳减实走」，cp 沿用引擎报告的单位。短预算会缺少精确评分，本次 350 ms 的第 6 手保留了合法最佳着，分差标为缺失。独立搜索也出现反向的 −11 cp，原值保留供后续估计波动。
- 将杀局面实测 `searchmoves R*5b` 仍返回 `4c5b`。探针改从实走后的局面搜索，并反转分数视角、补回实走这一手的将杀距离，标记 `after-actual`。原着变化 `R*5b 5a4a 5b4b+` 和最佳变化 `4c5b` 都经项目规则重放到将死。界值、缺失分数和将杀均不参与 cp 相减。
- 五项探针单测通过。单测使用写死的 USI 回包，覆盖后手视角、界值不入分差、限制失败后的重搜和将杀距离。仓库当时运行的整套测试为 115 项通过，另一玩法的一项外部引擎条件测试跳过。应用生产构建通过。

| 本地文件 | 大小 | SHA-256 |
| --- | ---: | --- |
| `shogi-engine.exe` | 1,929,216 B | `3c73762cf1dd708be8abb674b39ee1bc2c59774fe98e5daf010839a928943c3e` |
| `eval/nn.bin` | 64,217,066 B | `768068f0d534a0603a5d38bcd143de6bbca820d5f1c95a14d40863e5b7892d76` |

引擎来自 YaneuraOu V9.00 发布线，对应源码受 GPL-3.0 约束。Mac 构建脚本固定源码提交 `a5ee2786c0030edc7d4a1cdfe94b04dffec55493`。Suisho5 沿用既有本机开发权重，随应用分发的条款仍待核对。本轮交付为源码、测试与测量记录。 [官方发布](https://github.com/yaneurao/YaneuraOu/releases/tag/V9.00) · [引擎许可](https://github.com/yaneurao/YaneuraOu) · [Suisho5 发布入口](https://github.com/yaneurao/YaneuraOu/releases/tag/suisho5)

### Mac 接手与余项

先在 Mac 用现有脚本构建 Universal MaterialLv1 版，再对同一份短谱检查 JSON 结构、合法着法、先后手、将杀变化和耗时。MaterialLv1 使用棋子价值，比较结果时记录其引擎指纹和评估方式。 [Mac 验收交接](../macos.md)

```bash
bash scripts/build-macos-engine.sh
node --import tsx scripts/analysis/shogi/probe.ts src-tauri/target/macos-engine/shogi-engine --budget-ms 850 > /tmp/dkt-shogi-per-ply.json
```

本轮待测项包括 Mac 与 Android 的探针重跑、正式长谱的用时和内存、反复搜索的分数波动、以及应用中的取消、缓存和逐手讲评。已有单局面分析继续使用原接口。
