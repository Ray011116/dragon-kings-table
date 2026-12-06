# Dragon King’s Table · 竜王の卓

A board game app for shogi, Go, chess, xiangqi and riichi mahjong, with offline play. The app targets Windows, Android and macOS.

See the [platform handoff](docs/handoff/README.md) for the latest verification results and follow-up checks.
When switching to a Mac, start with the [macOS handoff](docs/handoff/macos.md).

## Versions

- **1.0.0** marks the first feature-complete five-table edition, corresponding to the source milestone `f54d1f0`.
- **1.1.1** restores Shogi daily puzzles and the public game draw after the source site moved.
- **1.1.0** adds local-network matches between friends in shogi, Go, chess and xiangqi.

The Windows x64 installer, signed Android ARM64 APK, corresponding engine source and checksums are available in [GitHub Release v1.1.1](https://github.com/Ray011116/dragon-kings-table/releases/tag/v1.1.1).

Open **好友联机** from the selected table. One player creates a room and shares its code. The other enters the code from any of the four tables, and both compare the verification code before starting. Room codes begin with S for shogi, G for Go, C for chess or X for xiangqi. Use the same local network. If room discovery is blocked, enter the host address shown in the lobby alongside the code.

Friendly matches are untimed, reconnect after brief network interruptions, and require both players to agree to an undo. Completed matches go to the local record library for replay and analysis. [LAN design and verification](docs/handoff/roadmap/p2p-multiplayer.md)

## Five tables

Use the table name in the desktop sidebar or the phone’s top bar to switch games. Each table has its own **Play**, **Practice**, and **Records** sections. Choose Simplified Chinese, Japanese or English and an independent startup table in **Settings**. A fresh install starts at the shogi table in Simplified Chinese. Some game screens still use Simplified Chinese.

| Table | Play | Practice |
| --- | --- | --- |
| Shogi | Local two-player and CPU | Tsume, daily puzzles, endgames, rules, tactics, castles, openings and middlegame decisions |
| Go | Local and CPU play on 19×19, with support for existing smaller-board games and records | Rules, life and death, ladders, scoring, sente and gote endgame, and 19×19 openings |
| Chess | Local two-player and CPU | Checkmate and endgame exercises, castling, en passant and promotion |
| Xiangqi | Local two-player and CPU | Daily mates, checks and endgames, and interactive beginner rules |
| Riichi mahjong | East 1, an East match, or an East–South half game against three local CPUs, with a choice of starting seat | Offline discard and call exercises, and beginner rules |

Shogi, Go, chess and xiangqi offer single-move undo in local and CPU play. If undo returns to the computer's turn, resume explicitly. Each of the four tables offers CPU difficulty settings.

Shogi's **今日一局** draws from ShogiGame's public directory when you click, with one successful draw per device per local day. The previous selection stays visible until the next successful draw. Open the game on ShogiGame to export its KIF or CSA file for local replay. [Public game directory](https://shogi.numberplace20.com/collections)

Use **保存本局棋谱** for an in-progress snapshot and **本桌棋谱** to replay local records. Completed games are archived automatically. The library accepts PGN or FEN for chess, a documented SGF mainline subset for Go, and ICCS moves with optional turn numbers and line comments for xiangqi. Saved chess and xiangqi games can be exported as PGN and ICCS files. Riichi replays show the human player's information at each decision. Shogi, Go, chess and xiangqi let you choose either side against a computer from a replay position. In Go, you can also choose a side after previewing a KataGo variation. [Library and review handoff](docs/handoff/roadmap/library-and-review.md)

Desktop chess, Go and xiangqi offer position analysis and legal recommendations in replay, local games and CPU games. These tables use Stockfish, KataGo and Pikafish with local engine resources. [KataGo setup](docs/handoff/roadmap/go.md) · [Pikafish setup](docs/handoff/roadmap/xiangqi.md)

The standard Android build uses built-in offline opponents for chess, Go and xiangqi. Optional ARM64 engine previews must pass the app’s capability check. The app identifies the active opponent. Local and CPU games have separate resume slots for shogi, chess, Go and xiangqi. [Android engine builds](docs/handoff/android.md)

To move records for Go, chess, xiangqi and mahjong, open **Settings → Local data and backups → Four-table backup**. The JSON includes the record libraries and original table resume slots. For unfinished Go, chess and xiangqi CPU games, first save a copy to the table’s record library for replay on the destination. Preview and confirm the import. Occupied resume slots keep the local game, and incoming games remain available for replay. The shogi archive has its own controls on the same page.

## Current milestone · P6 data portability

The Windows app supports same-screen standard shogi and offline play against YaneuraOu. Choose either side, one of three CPU presets, and untimed play or 10 minutes per side followed by 30-second byoyomi. Each mode has a separate SQLite resume slot. Closing or switching away pauses the current game, and ongoing games need an explicit resume.

Same-screen and CPU matches animate each move, including captures, promotions, and drops. A fast CPU reply begins at least 250 ms after the player's move lands, and display time does not count against the CPU clock. The Android preview was tested on a physical ARM64 phone after an in-place upgrade. The previous match remained available, and the timed CPU match kept its moves and remaining time through rotation and a background pause.

Completed games appear in local history and can be opened from the result screen. The replay board supports stepping, jumping to a move, and exploring multiple variations. Variations last for the current replay session and the original record stays intact. Databases created by 0.2.0 are readable in place.

In local history, use the star beside a record to favorite it and combine the favorites filter with either match mode. The replay screen can also change the favorite marker. Use the row's **⋯** menu to delete a single finished game after confirmation. A local JSON archive includes favorites and can restore a deleted record when it contains a copy of that game.

An in-place upgrade on an ARM64 Android phone preserved existing history, cached daily puzzles, and practice progress. The phone test also covered changing favorites from history and replay, rotating with a filter applied, restarting with favorites saved, and restoring a deleted test record and its favorite marker.

**分析当前局面** in Shogi replay shows the position score from the first player's perspective or a forced-mate result. Desktop YaneuraOu offers up to three candidate lines. Android offers one recommendation from the offline Worker or the optional native engine. Select a line to try it, or undo the last move of a variation. **整局分析** plots main-line scores and marks key moves. Choose **复练** to start before or after a key move, then play both sides manually or choose one side against the CPU. CPU continuation carries the preceding move history into repetition and perpetual-check rulings. [Shogi handoff](docs/handoff/roadmap/shogi.md)

Shogi practice includes 30 original tsume puzzles, five CPU endgame positions, four interactive rules lessons, and fifteen lessons on tactics, castles, openings, and middlegame decisions. The lesson list groups topics and resumes the last unfinished lesson on the device. Tsume practice verifies forced mates, offers hints and a move-by-move answer, and accepts valid alternative solutions. The app saves completion locally and upgrades existing match archives in place. [Shogi curriculum](docs/handoff/roadmap/shogi-curriculum.md)

**每日诘将棋** loads the mate lengths in the day's published set from shogi.numberplace20.com. The date follows Japan Time. Downloaded puzzles are grouped newest first and remain playable offline. Missing puzzles can be retried when the network returns. Puzzle data and progress travel with the local backup. [Source](https://shogi.numberplace20.com/puzzles/daily) · [License notice for previously saved Tanuki puzzles](src/licenses/tanuki-tsume-shogi.txt)

Export an individual game from replay as a UTF-8 `.kifu` file. The export contains the original moves and recorded times. Use **本机档案** on the table screen to export a JSON backup of completed games, unfinished games with their clocks, and practice progress. When opening a backup, review the proposed changes before merging. Existing local records take precedence when the backup has a conflicting game ID or the matching resume slot is already in use. The import skips records already on the device. [KIF format](https://kakinoki.o.oo7.jp/kif_format.html)

In 0.6.1, **棋谱复盘** opens `.kif` and `.kifu` files in UTF-8 or Shift-JIS and accepts pasted KIF. Imported games open in a temporary replay and show the main line, players, move times, and result when recorded. **复制 KIF** copies the current game's source record as text. Copying or exporting an imported record keeps its original comments and variations.

In 0.6.2, the same replay screen also opens and pastes single-game CSA records. Choose the export format beside **导出正谱**. UTF-8 `.kifu` preserves KIF text, Shift-JIS `.kif` works with older KIF readers, and CSA exports the main line. CSA V3.0 uses UTF-8 and keeps milliseconds. CSA V2.2 uses Shift-JIS and saves time to whole seconds. [CSA V3.0 specification](https://www.computer-shogi.org/protocol/record_v3.html)

Version 0.6.0 was tested with native file pickers on Windows 11 and an Android 17 emulator. A test archive restored on both platforms without network access. An independent KIF reader opened the same 134-move export from each platform.

Version 0.6.2 was tested on a physical ARM64 Android 17 phone upgraded in place from 0.5.0. Checks covered the existing saved match, rotation, the seven daily puzzles, cached answers and retry under simulated network loss, CSA paste import, and native Shift-JIS encoding. The optional local YaneuraOu build returned legal moves at all three settings and displayed a live evaluation.

Version 0.5.0 was tested on Windows 11 x64 with WebView2 installed. Checks covered fresh app installation, upgrade from 0.4.0, and offline play on the installed build. First-time offline installation on a clean Windows image without WebView2 is pending.

## Development

Windows builds use Node.js, pnpm, the Rust MSVC toolchain, and Visual Studio C++ Build Tools with a Windows SDK. [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)

```powershell
pnpm install --frozen-lockfile
pnpm test
pnpm build
cargo test --manifest-path src-tauri/Cargo.toml
```

The Windows packaging script requires a locally available YaneuraOu V9.00Git 64-bit SSE4.2 halfkp_256x2_32_32 executable and a compatible NNUE weight file. The development build uses Suisho5. [YaneuraOu release](https://github.com/yaneurao/YaneuraOu/releases/tag/V9.00) · [Suisho5 weights](https://github.com/yaneurao/YaneuraOu/releases/tag/suisho5)

```powershell
./scripts/package-windows.ps1 -Engine $enginePath -Weights $weightsPath
./scripts/package-windows.ps1 -Engine $enginePath -Weights $weightsPath -Compact
pnpm exec tsx scripts/p1-windows-smoke.ts
pnpm exec tsx scripts/p2-windows-smoke.ts $exePath $p1DatabasePath
pnpm exec tsx scripts/p3-windows-smoke.ts $exePath $p2DatabasePath
pnpm exec tsx scripts/p4-windows-smoke.ts $exePath $isolatedTestDataDirectory
```

The x64 NSIS installers are saved under `src-tauri/target/release/bundle/nsis/offline` and `src-tauri/target/release/bundle/nsis/compact`. Both variants include the same engine and evaluation weights. The full installer contains Microsoft's WebView2 runtime installer. The compact installer downloads the runtime if Windows needs it. Both variants run locally after setup. [Tauri WebView2 installation modes](https://v2.tauri.app/distribute/windows-installer/#webview2-installation-options)

The smoke scripts use isolated databases and report where their results are stored. P1 verifies local and CPU play and resuming. P2 verifies history and replay using a database from a closed 0.2.0 app. P3 copies a database from a closed 0.3.0 app to verify practice, progress, and the migration. P4 checks the table screen and its routes with a fresh test directory or a copy of an existing 0.4.0 database. Use an isolated directory for P4 as well.

For a fast test build, set `VITE_DKT_INSTANT_MOVES=1` before building. It skips the live piece animation and CPU presentation gap. Run `pnpm exec tsx scripts/move-motion-windows-smoke.ts <exe>` on the regular build, or add `--instant` for the fast build.

The engine executable, evaluation weights, and generated installers are local build inputs and outputs. A public package requires the corresponding source and notices for the GPL-3.0 engine, plus confirmed redistribution terms for the exact Suisho5 weight file. [YaneuraOu license](https://github.com/yaneurao/YaneuraOu/blob/V9.00/Copying.txt) · [Suisho5 weight release](https://github.com/yaneurao/YaneuraOu/releases/tag/suisho5)

## macOS development

With Xcode, pnpm, and the Rust `aarch64-apple-darwin` and `x86_64-apple-darwin` targets installed, run `bash scripts/package-macos.sh`. It builds an ad hoc signed universal `.app` for macOS 12 and later and a ZIP next to it under `src-tauri/target/universal-apple-darwin/release/bundle/macos`. The bundle includes the YaneuraOu V9.00 material evaluation engine and its corresponding source. macOS may ask recipients to allow the app in Privacy & Security. [Apple opening guide](https://support.apple.com/102445)

## Android development

Install the Android toolchain from the Tauri prerequisites. The pinned Tauri CLI 2.13.0 Android project compiles against Android SDK Platform 37, and Tauri's Android library also uses Platform 36. On an ARM64 phone, build a local debug APK with the ARM64 Rust target. The standard Android build plays against the bundled TypeScript Worker. [Android prerequisites](https://v2.tauri.app/start/prerequisites/#android) · [Tauri Android build flags](https://v2.tauri.app/reference/cli/#android-build)

```powershell
rustup target add aarch64-linux-android
pnpm tauri android init --skip-targets-install
$env:CARGO_PROFILE_DEV_DEBUG = '0'
$env:CARGO_PROFILE_DEV_STRIP = 'debuginfo'
pnpm tauri android build --debug --target aarch64 --apk
```

Initialize the native project once, then build again as needed. The APK build sets the Android launcher name to **竜王の卓** and generates the launcher assets from the original dragon icon at `src-tauri/icons/icon.png`. Run `pnpm android:resources` after initialization to prepare the same resources for Android Studio. Leave screen orientation unlocked. The generated activity handles orientation and window-size changes while the WebView lays out the game for the new dimensions. Rotation keeps the active match and its running clock. Moving the app to the background pauses the match and saves the remaining time.

For a local ARM64 YaneuraOu preview, build the pinned engine with `scripts/build-android-engine.ps1` and pass the resulting executable and a local NNUE file to `scripts/package-android-engine.ps1 -Engine <path> -Weights <path>`. The preview APK is written under `src-tauri/target/p7`. CPU matches and endgames use the bundled engine when available and continue with the Worker after an engine failure.
