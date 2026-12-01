# Dragon King’s Table · 竜王の卓

An offline board game app, starting with Japanese shogi. Windows is the first target.

## Current milestone · P0

The Windows prototype starts a local YaneuraOu process and reads its USI move, evaluation, and suggested continuation. It also checks a TypeScript Worker and SQLite checkpoint writes. The board shows the opening position and can be flipped. Interactive moves and full player-versus-CPU games start in P1.

The P0 engine test completed a 118-move self-play game in a Windows AppContainer with zero network capabilities. The Windows installer was built with the offline WebView2 runtime and smoke-tested on the development machine. First-time offline installation on a clean Windows image is still pending.

## Development

Windows builds use Node.js, pnpm, the Rust MSVC toolchain, and Visual Studio C++ Build Tools with a Windows SDK. [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)

```powershell
pnpm install --frozen-lockfile
pnpm test
pnpm build
```

The P0 packaging script requires a locally available YaneuraOu V9.00Git 64-bit SSE4.2 halfkp_256x2_32_32 executable and a compatible NNUE weight file. P0 used Suisho5. [YaneuraOu release](https://github.com/yaneurao/YaneuraOu/releases/tag/V9.00) · [Suisho5 weights](https://github.com/yaneurao/YaneuraOu/releases/tag/suisho5)

```powershell
./scripts/package-p0.ps1 -Engine $enginePath -Weights $weightsPath
```

The engine executable, evaluation weights, and generated installer are local build inputs and outputs. Review their distribution terms before publishing a packaged build.
