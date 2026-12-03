# 五棋桌公共导航交接

试用版从默认桌的「对弈」总览启动。桌面左栏的桌名切换器和窄屏顶栏使用同一份目录，切换随即更新桌牌、玩法名、当前菜单和原生窗口标题。对弈、练习、棋谱是各桌的一级入口。当前桌与启动偏好分开，设置可选简体中文、日本語、English，可恢复简体中文和将棋，也可进入本机档案。项目统一品牌在设置中显示。玩法内页按当前支持情况标明简体中文回退。

## 试用入口

| 桌 | 对弈 | 练习与棋谱 |
| --- | --- | --- |
| 将棋 | 同屏、人机、各模式继续对局，保留原先后手、难度和读秒 | 诘将棋及错题、每日诘题、残局、规则和战术教程，进入原本机棋谱与复盘 |
| 围棋 | 同屏，支持 9／13／19 路、继续对弈、停着、死子确认及旧存档 | 九路入门教学、原本机棋谱和 SGF 导入，复盘可试走、跳手和按现有条件分析 |
| 国际象棋 | 现有同屏 | 离线练习、原本机棋谱、PGN 导入与复盘 |
| 中国象棋 | 现有同屏 | 每日杀局、解将与残局练习、原本机棋谱和 ICCS 导入 |
| 日本麻将 | 现有三个 CPU 对手、东一局 | 离线何切、何鸣和原本机复盘 |

## 导航与接入

- `src/variants/catalog.ts` 的 `desks` 包含五桌身份、玩法名和桌牌，`tables`、`TableId` 保持四桌原存档及备份接口。`src/table-preferences.ts` 定义三种语言键与独立的 `dragon-kings-table.preferences.v1` 本机偏好。读取或解析失败回退默认值。已有存档和棋谱无需迁移格式。
- `src/table-shell.ts` 定义一级区与桌内菜单。`src/main.ts` 将当前桌、页面和详情状态投影到公共导航。切桌、进设置及竖屏返回沿用将棋保存检查，挂起的保存只接受最新一次导航意图。已打开的升变与确认弹层优先处理，写失败保留原局以重试。
- `src/variants/host.ts` 接受桌 ID、页面、语言和返回回调。现有 `GameModule.mount`、`mountReplay`、`GameSlot` 保持可用。围棋教学、中国象棋练习直接挂载到公共练习页。国际象棋练习通过原弹层，麻将练习可在不启动牌局的情况下挂载。已有玩法内的练习、导入、棋谱按钮仍可使用。棋谱库按桌查询，打开复盘时暂存同次挂载的列表、筛选、滚动和焦点，离开桌时销毁页面及其请求。
- Android 使用 Tauri 的 `onBackButtonPress`。详情、设置或弹层打开时由公共返回处理，回到对弈根页后取消订阅，交还系统。Windows 竖屏的返回按钮和 Escape 使用同一应用内逻辑。保留围棋现有棋盘缩放。将棋和围棋在窄屏详情提供底部核心控制，其余桌继续用原布局。

## 验证

Windows 11 x64 26200，Tauri Debug EXE，实际 WebView2 和隔离的 SQLite、WebView 配置。专项覆盖中文冷启动、五桌切换、原生桌牌标题、日英即时切换、启动偏好与临时换桌独立、恢复默认、将棋计时局写入失败后停留和重试、快速导航只提交最后一次选择、保存后一手续局、围棋边角落子、继续对局、归档与筛选、复盘试走和返回，以及三个扩展桌既有练习与棋谱入口。320、390 和 430 CSS px 竖屏由 Windows WebView2 模拟，实际发送触控事件。专项在输出目录保存横竖屏截图。TypeScript 全量 212 项通过、2 项条件跳过。四桌离线对弈、重启、导入、复盘、旧档迁移及 Windows 原生备份恢复专项通过。

```powershell
pnpm test
pnpm build
pnpm tauri build --debug --no-bundle
node --import tsx scripts/five-table-shell-windows-smoke.ts .\src-tauri\target\debug\dragon-kings-table.exe
node --import tsx scripts/variants-windows-smoke.ts .\src-tauri\target\debug\dragon-kings-table.exe
node --import tsx scripts/table-backup-windows-smoke.ts .\src-tauri\target\debug\dragon-kings-table.exe
```

Android ARM64 Debug APK 构建通过。真机系统手势、三键返回、旋转、切口和字体缩放留待统筹串行验收，macOS 未实测。围棋、国际象棋和中国象棋的人机模式、各桌新增课程还由玩法分支接入。复盘筛选在棋谱与详情往返时保留，进设置或换桌后会重新挂载复盘。各桌详细界面的翻译、窄屏分析抽屉及全部低频操作的收纳留待后续阶段。
