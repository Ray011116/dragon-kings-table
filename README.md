# Dragon King’s Table · 竜王の卓

An offline board game app, starting with Japanese shogi. Windows is the first target.

## Current milestone · P1

The Windows app supports same-screen standard shogi and offline play against YaneuraOu. Choose either side, one of three CPU presets, and untimed play or 10 minutes per side followed by 30-second byoyomi. Each mode has a separate SQLite resume slot. Closing or switching away pauses the current game, and ongoing games need an explicit resume. Completed games are retained for the upcoming history and replay interface.

The first-time offline installation check on a clean Windows image is pending.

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
pnpm exec tsx scripts/p1-windows-smoke.ts
```

The smoke script uses a temporary match database and verifies normal close and resume, complete local and CPU games, and CPU cancellation. The engine executable, evaluation weights, and generated installer are local build inputs and outputs. Review their distribution terms before publishing a packaged build.
