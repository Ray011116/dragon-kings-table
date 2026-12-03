# 将棋开发交接

阶段 1 的逐手评分探针已在 Windows 上通过真实 YaneuraOu 验证。产品 UI、已有 Tauri 命令、存档和公共配置保持现状。后续顺序见[总计划](README.md)。

## 运行

在仓库根目录运行。探针读取代码内的自有八手短谱和仓库已有的一手诘局面。输出 JSON 包含初始 SFEN、实走序列、各手走前 SFEN、手番、实走与最佳着、分数、合法候选变化、分差、引擎及权重的 SHA-256，以及请求预算和实际用时。JSON 可重定向到临时目录。

```powershell
node --import tsx scripts/analysis/shogi/probe.ts .\src-tauri\target\release\engine\shogi-engine.exe --budget-ms 850
node --import tsx --test tests/shogi-per-ply.test.ts
```

Windows 使用已备好的开发引擎及同目录 `eval/nn.bin`。权重另放时可传入 `--eval-dir`。预算接受 100 至 5000 毫秒。搜索为单线程、32 MiB 哈希、MultiPV 1、关闭定跡及预测，依 YaneuraOu 的 `isready` 行为在每次搜索前清理置换表和历史。复用现有 USI 候选解析和将棋合法着法校验。 [探针](../../../scripts/analysis/shogi/probe.ts) · [评分逻辑](../../../scripts/analysis/shogi/score.ts) · [YaneuraOu USI 源码](https://github.com/yaneurao/YaneuraOu/blob/V9.00/source/usi.cpp)

## Windows 真引擎实测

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

## Mac 接手与余项

先在 Mac 用现有脚本构建 Universal MaterialLv1 版，再对同一份短谱检查 JSON 结构、合法着法、先后手、将杀变化和耗时。MaterialLv1 使用棋子价值，比较结果时记录其引擎指纹和评估方式。 [Mac 验收交接](../macos.md)

```bash
bash scripts/build-macos-engine.sh
node --import tsx scripts/analysis/shogi/probe.ts src-tauri/target/macos-engine/shogi-engine --budget-ms 850 > /tmp/dkt-shogi-per-ply.json
```

本轮待测项包括 Mac 与 Android 的探针重跑、正式长谱的用时和内存、反复搜索的分数波动、以及应用中的取消、缓存和逐手讲评。已有单局面分析继续使用原接口。
