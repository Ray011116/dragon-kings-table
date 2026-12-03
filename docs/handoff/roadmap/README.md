# 五款棋桌的引擎、棋谱与训练路线图

更新于 2026-12-03。玩法基线为 `158a29d`。本文件记录开发顺序；每线的执行证据放在同目录对应的交接文件，原生平台结果归入 [平台交接](../README.md)。当前四款扩展玩法已经过 Windows 离线操作、重启续局和终局检查。[首版验收](../multi-game-baseline.md)

## 交付顺序

| 阶段 | 用户得到什么 | 进入下一阶段的验证 |
| --- | --- | --- |
| 1 引擎试验（本轮派发） | 确定每桌能在什么设备、规则和预算下给出什么分数 | 自有小棋谱可重跑。记录引擎、权重、许可、平台、预算、实际着与候选。把真正运行、协议模拟、推测分别标明 |
| 2 保存与回放 | 首页进入自己的棋谱库，能按玩法、日期、胜负检索；逐手前后、分支试走、标记关键手，从旧存档接续 | 旧 WebView 最近一局迁移可重试；将棋现有 SQLite 可读；导入错误可定位到手数，导出再导入能复现主线。记录未知字段和丢失的注释或变化 |
| 3 人机与逐手讲评 | 配置本地引擎，选择先后手或席位、难度；从对局或棋谱点分析，跳到转折手，比较实走、推荐变化和后果 | 整局后台分析可取消、恢复、缓存；过期异步结果不覆盖新局面；无引擎仍可对局和复盘。实测冷启动、典型单手及全局耗时、内存和包体 |
| 4 每日题与教程 | 按水平选择课程；每天有题，完成后看解释；把自己失误的局面存入错题本，隔日再练 | 缓存后可断网，跨日不改历史题；记录来源、题目版本、进度及可接受的多个解。每日选题与站方当天发布分别标明 |
| 5 跨设备 | 可选引擎包、全玩法备份导入、Mac 原生运行和 Android 低功耗模式 | 双机同谱同规则回放一致；杀进程续局、导入冲突与升级回滚可复测；Intel 与 Apple Silicon 分开记录 |

同一玩法优先打通「我的一局 → 找到一手失误 → 试走推荐变化 → 收入明天的练习」，再扩充题量。实现阶段 2 时可先上线无分数的棋谱回放。国际象棋用来验证共享接口，围棋和麻将参与定稿，避免接口只适合轮流走子的棋盘。

## 五条产品线

| 玩法 | 引擎与逐手含义 | 棋谱和复盘 | 每日题、教程与扩展 |
| --- | --- | --- | --- |
| 将棋 | 延用 YaneuraOu / USI。区分先手视角评估、行棋方损失及必至将杀信号；沿用现有候选试走 | 现有 KIF/KIFU/CSA、SQLite 历史和分支复盘继续使用；先加整局曲线、关键手跳转、从失误局面续弈 | 保留每日诘将棋，补残局提示、持驹和打入主题课、把错过的杀法收藏成题 |
| 国际象棋 | Stockfish / UCI。显示兵值百分之一、将杀距离，支持时显示 WDL；多候选、白黑校正 | PGN/SAN、FEN 起局、标签、升变、变化与注释；开局名称、关键手跳转、从分支挑战电脑 | Lichess 主题题、按等级轮换；王车易位、吃过路兵、牵制、叉击到基础残局；按战术标签归集失误 |
| 中国象棋 | Pikafish / UCI。以红方为固定视角，另给行棋方损失；保留残局杀分与规则版本 | 接受 FEN 和坐标步，验证象棋 PGN/ICCS；中文记谱按局面生成；另行验证 XQF 的版本和编码 | 每日杀局、解将和攻守题；炮架、蹩马腿、开局布局、例胜例和。复盘解释同局面重复采用的桌规 |
| 围棋 | KataGo JSON analysis；黑方目差、胜率、访问数、候选变化，按需显示归属图；按行棋方计算本手损目 | SGF FF[4]，保留手顺、停着、让子、贴目、棋盘尺寸、多分支；标出形势转折和官子损目 | 每日死活、手筋和官子。启蒙课先用 9 路讲气、劫、眼；全局分析给出练习候选，死活题另用局部答案树和可接受变化验证 |
| 日本麻将 | majiang-core 负责合法操作和点数。比较 Mortal / akochan 可用性。按席位和决策点显示动作偏好、向听数、有效牌数；有经过验证的模型才显示其价值量 | 本地事件谱，优先验证本项目牌谱与 mjai；再做用户自行导出的天凤格式。按巡、摸切、手切、鸣牌、立直和结算跳转；提供当时视角与终局揭示 | 每日何切、何鸣、押引和点数题；从向听和振听进阶到牌效和防守。东风、半庄、赤牌和终局顺位规则先补足，再用匹配的模型评估顺位价值 |

## 引擎分析契约

宿主维护任务队列、平台能力、取消、限时和错误处理。各玩法维护规则、动作编码、引擎适配和分数显示。将棋继续使用 USI；Stockfish 和皮卡鱼可共用 UCI 进程生命周期，围棋使用带请求 ID 的 JSON，麻将用按席裁剪的事件观察。具体协议能力以首轮验证为准。

分析记录含玩法与规则版本、初始局面和可重建的行动历史、轮次或席位、实走、候选变化、单位、视角、搜索预算及资源版本。缓存还包括权重哈希、贴目/让子/桌规、可见信息与行动权。新一局和试走分支使用各自身份；强引擎缺失时如实标明后备来源。

评估一手棋时，在相同局面与可比预算下比较最佳着和实走。实走落在前几名以外时对它单独搜索，或在走后局面重新分析并统一视角。将杀、普通分数和界值分别建模；近似并列和低预算留出误差，避免给微小波动贴上“失误”。围棋同时展示掉目和胜率变化，优势局仍能看出官子损失。麻将只比较决策前合法且可见的动作；副露、立直、过和都算决策，摸来的下一张牌不计入玩家水平。动作偏好、局收支和整场预期顺位分别标注。

## 内容来源与可采集范围

| 玩法 | 已核实的入口 | 首轮产品决定 |
| --- | --- | --- |
| 将棋 | shogigame.org 有每日题和棋谱集；条款第 4 条限制自动化大量访问和收集，第 5 条保留投稿者等权利。Credits 仅对列明题集给出许可。[每日题](https://shogigame.org/puzzles/daily) · [棋谱集](https://shogigame.org/collections) · [条款](https://shogigame.org/terms) · [素材许可](https://shogigame.org/credits) | 已有每日题按日读取并缓存；逐项核对来源。优先从原作者取得署名许可明确的 Generated Tsume-Shogi 题集；公开棋谱先给原页链接和用户自有文件导入，批量镜像待权利人许可 |
| 国际象棋 | Lichess 官方提供 CC0 的 PGN、谜题和局面评估下载。[开放数据库](https://database.lichess.org/) · [专题学习](https://lichess.org/study) | 先做小型离线题包，记录导出日期、题 ID、原谱链接、等级、主题与解；按数据格式先执行题目 FEN 后的对手引着，再由玩家作答。Study 的作者注释另核权利 |
| 围棋 | JGDB 作者将清理过的无注释 SGF 声明为公有领域。Go Game Guru 提供 SGF 练习题，采用 CC BY-NC-SA 4.0；KataGo 按具体模型列许可。[JGDB](https://pjreddie.com/projects/jgdb/) · [Go Game Guru](https://github.com/gogameguru/go-problems) · [题库许可](https://github.com/gogameguru/go-problems/blob/master/LICENSE) · [网络许可](https://katagotraining.org/network_license/) | 棋谱优先 JGDB 小样与用户导入。Go Game Guru 可作符合署名、非商业和相同方式共享条件的内容包；默认分发先采用原创且验证过答案树的题目 |
| 中国象棋 | Chinese Chess Practical Dataset 作者列出 53,953 盘完整棋局与中局、开局、杀局等素材，并在 LICENSE 标记 CC BY 4.0。ChessDB 提供按 FEN 查候选与残局指标的接口。[CCPD 数据与分类](https://github.com/Yvonne761/Chinese-Chess-Practical-Dataset) · [许可](https://github.com/Yvonne761/Chinese-Chess-Practical-Dataset/blob/main/LICENSE) · [云库接口](https://www.chessdb.cn/cloudbook_api.html) | 先固定 CCPD 版本，从实战和杀局各抽样，验证编码、重复、着法合法性、答案与署名；对来自第三方的评注单独核对。云库作按需查证候选，批量缓存范围待确认。每日杀局同时保留原创来源 |
| 日本麻将 | 天凤有牌谱保存与解析服务，其解析页面明确限制程序访问；mjai-reviewer 可作为本地牌谱复盘参考。在线 Mortal 服务注明限半庄。[天凤](https://tenhou.net/) · [天凤解析说明](https://cdn.tenhou.net/7/) · [复盘工具](https://github.com/Equim-chan/mjai-reviewer) · [Mortal 服务范围](https://mjai.ekyu.moe/) | 先导入玩家自行导出的牌谱或自家自对局，每日何切用原创/授权局面。外部牌谱、站方 AI 解说与模型权重分别核权；保留来源，分享时可匿名 |

题目和棋谱统一记录来源 URL、外部 ID、获取时间、版本、署名、许可、允许的缓存和分发范围。获取任务按来源限速、去重、退避并校验答案，可离线重放。第三方资源暂不可用时从已授权离线题池出题。认证资料、私有牌谱和未获再分发许可的模型留在用户指定位置。

可先做三个输入样例：将棋从上游数据集选择带署名的一题；象棋用玩家从 PyChess 导出的本人对局验证 PGN 方言；围棋按 SGF FF[4] 处理设置子、贴目和停着。JGDB 保留段位、让子、贴目与结果等有限信息，发布者还说明有些终局停着经过补齐，因此分析终局手数时保留这项来源标记。[将棋原始题集](https://huggingface.co/datasets/tokoroten-jp/generated-tsume-shogi) · [PyChess 导出能力](https://www.pychess.org/features) · [SGF FF[4]](https://www.red-bean.com/sgf/) · [JGDB 数据说明](https://pjreddie.com/projects/jgdb/)

## 可借鉴的成熟产品

- Lichess 的专题学习、战术标签和局面评估库可以串起课程、训练与复盘。优先做按主题找题及从谱面开始试走。[Study](https://lichess.org/study) · [数据库](https://database.lichess.org/)
- AI Sensei 从掉目处直接出练习。围棋上线“回到这一手”，其他棋桌复用收藏和复习进度。[AI Sensei](https://ai-sensei.com/)
- Xiangqi.com 的创题入口适合扩展成本机局面编辑器；麻将参考 mjai-reviewer 的动作候选对照，允许先隐藏建议再作答。[Xiangqi.com](https://www.xiangqi.com/) · [mjai-reviewer](https://github.com/Equim-chan/mjai-reviewer)
- 将棋沿用现有复盘续弈与多候选，新增首个明显失误、未走的强手、相似主题错题回练；精力优先投入离线学习闭环。

引擎原始资料：[YaneuraOu](https://github.com/yaneurao/YaneuraOu) · [Stockfish](https://github.com/official-stockfish/Stockfish) · [Pikafish](https://github.com/official-pikafish/Pikafish) · [KataGo 分析协议](https://github.com/lightvector/KataGo/blob/master/docs/Analysis_Engine.md) · [Mortal](https://github.com/Equim-chan/Mortal)

麻将还有一条可独立验证的离线路径。现有规则库作者维护的 majiang-ai 使用 MIT 许可，可先验证能否在当前东一局提供合法操作和候选比较，再决定是否引入需要独立权重的模型。[majiang-ai](https://github.com/kobalab/majiang-ai)

## 开发、验收与换机

每完成一个功能，负责人在对应玩法文件上更新已实现入口、规则决策、涉及文件、运行命令、测试结果、引擎/模型版本和哈希、未通过项及下一步。统筹在进入下一个功能前核对上次交接与 Git 状态，统一维护公共路由、存储迁移和平台包。每个功能可以用源码、文档和合法取得的资源在新电脑重建。

Mac 先还原交接提交，按仓库 README 准备 Node、pnpm、Rust、Xcode，运行 `pnpm install --frozen-lockfile`、`pnpm test`、`pnpm build` 和 `cargo test --locked --manifest-path src-tauri/Cargo.toml`。将棋原生打包命令与历史结果见 [macOS 交接](../macos.md)。逐项记录 Apple Silicon 原生、Intel 真机或 Rosetta、Metal/CPU 后端、权重路径、签名及离线启动结果；设备不可用的项目保留为待测。Windows 可执行文件不作为 Mac 输入。

每次换机可在已提交且通过验收的版本运行 `git bundle create dragon-kings-table.bundle HEAD refs/heads/main`。把生成的文件复制到 Mac，在新目录执行 `git clone --branch main /path/to/dragon-kings-table.bundle dragon-kings-table`，进入目录后用 `git rev-parse HEAD` 与交接提交比对。这样可以携带尚在本地的提交和完整历史。如需在新电脑继续使用项目原有的 GitHub 远端，再运行 `git remote set-url origin git@github.com:Ray011116/dragon-kings-table.git`。引擎权重按各玩法文档另取并校验哈希。

**当前派工**（阶段 1；以各线实测交接为准）

- [将棋交接](shogi.md)　利用已有 YaneuraOu，先做可重复运行的一局逐手评分试验：从仓库自有短棋谱输出每手实际着、最佳着、行棋方视角差值、将杀分支和所用引擎/预算；固定已有接口，不改主 UI。把真实运行与未验证项留档。
- [国际象棋交接](chess.md)　用官方 Stockfish 与合法短 PGN 做桌面 UCI 离线评分原型，产出可在另一台电脑指定本地引擎路径运行的探针与实测摘要，覆盖实际着不在首选、cp/mate、合法候选。优先真实 Windows 引擎；明确后续供皮卡鱼复用的协议边界。
- [围棋交接](go.md)　验证官方 KataGo 离线 JSON analysis，带小型可用权重和 CPU 路径，至少对自有短局取到根局面和候选的目差、胜率、访问数，记录贴目、规则、黑白视角、实走点未返回的处理，留下可重复运行的探针及证据。
- [中国象棋交接](xiangqi.md)　用官方 Pikafish 与自有短棋谱做独立的离线 UCI 评分验证，实测红黑视角、FEN/ICCS 坐标、实走与候选、NNUE 及桌规差异。记录准确的引擎和权重取得及 Mac 重跑步骤。与国际象棋线并行，不改公共协议层。
- [日本麻将交接](mahjong.md)　为东一局构建可测试的玩家视角决策记录与成熟引擎可行性试验：核实 Mortal / mjai-reviewer、akochan 的权重、模式、输出语义和真实可运行条件；制作本局打一手/鸣牌的可见信息样例和防偷看回归用例。优先验证可运行的成熟适配；缺匹配模型时如实标记并提供可用的向听/有效牌数基线。

## 首轮验证后确定的产品行为

2026-12-03，五条线均有 Windows 本地引擎或 AI 实测。当前入口为命令行实验与测试。后续在应用内接入时沿用下列结论。

| 棋桌 | 可复测的观察 | 对后续产品的影响 |
| --- | --- | --- |
| 将棋 | 八手短谱和一手诘样本中，搜索可能只给最佳着，也可能忽略限定着法 | 分数缺失允许留白，限定失败改为分析走后局面；将杀以手数展示 |
| 国际象棋 | Stockfish 跑通四手短谱。未进入前三的实走可以单独搜索；最后一步在黑方为正将杀、换成白方为负 | 先实现实走与首选的可比评估和视角，再做失误标记 |
| 围棋 | KataGo CPU 版在 9、13、19 路各跑 12 手。36 个局面中需补搜的 25 个实走点均取得结果。黑贴 3¾ 子在该接口传白贴 7.5 目 | 逐手显示损目、胜率差和访问数，停着也有记录；耗时较高时允许后台分析 |
| 中国象棋 | 皮卡鱼完成四手短谱。马往返测试中第三次重复得到 0 cp，本桌第四次重复判和 | 引擎评分供复盘参考；正式赛果、可走着法和长将处罚由本桌规则决定 |
| 日本麻将 | 同一东家固定样例仅给引擎可见信息。两套 AI 推荐相同的首张弃牌；对上家打出的三万，majiang-ai 建议跳过，akochan 建议吃 | 展示所用引擎、合法候选、牌效与条件。桌规或效用口径不同时分别呈现推荐，Mortal 半庄另验 |

下一批先接棋谱持久化和逐手回看。将棋直接使用已有棋谱库，在正式复盘中接入整局评分；国际象棋先打通从本局或 PGN 打开、分析、试走和回到主线。象棋、围棋、麻将各自验证原生谱和规则需要的历史字段。Windows 真实引擎、Mac 原生实机与应用界面的验收按列独立记录。

统筹复核使用功能提交 `5406790`、`2b0692d`、`d0cde95`。Windows 上指定真实 Stockfish 后，129 项 TypeScript 测试全部通过，12 项 Rust 测试全部通过。统筹另行复跑了将棋、九路围棋、中国象棋的原生评分探针以及两套麻将 AI 的同局样例。Tauri Debug 构建通过；四款新增棋桌断网操作、切换、重启续局并走到结算的原生回归通过。新分析工具的 Mac 原生调试、Android 性能及应用内分析入口归入后续工作。
