#!/bin/bash
set -euo pipefail

revision=a5ee2786c0030edc7d4a1cdfe94b04dffec55493
repo=$(cd "$(dirname "$0")/.." && pwd)
work=${1:-"$repo/src-tauri/target/macos-engine"}
source_archive="$work/YaneuraOu-V9.00.tar.gz"
source_dir="$work/YaneuraOu-$revision"
mkdir -p "$work"

if [[ ! -f "$source_archive" ]]; then
  curl -fsSL --retry 2 "https://codeload.github.com/yaneurao/YaneuraOu/tar.gz/$revision" \
    -o "$source_archive.download"
  mv "$source_archive.download" "$source_archive"
fi
if [[ ! -f "$source_dir/source/Makefile" ]]; then
  tar -xzf "$source_archive" -C "$work"
fi

make -C "$source_dir/source" -j "${DKT_ENGINE_JOBS:-4}" \
  TARGET_CPU=APPLEM1 YANEURAOU_EDITION=YANEURAOU_ENGINE_MATERIAL \
  OBJDIR=../objects-arm64 TARGET=../engine-arm64 ../engine-arm64
make -C "$source_dir/source" -j "${DKT_ENGINE_JOBS:-4}" \
  TARGET_CPU=APPLESSE42 YANEURAOU_EDITION=YANEURAOU_ENGINE_MATERIAL \
  EXTRA_CPPFLAGS=-msse4.2 OBJDIR=../objects-x86_64 TARGET=../engine-x86_64 ../engine-x86_64

xcrun lipo -create "$source_dir/engine-arm64" "$source_dir/engine-x86_64" -output "$work/shogi-engine"
codesign --force --sign - "$work/shogi-engine"
install -m 644 "$source_dir/Copying.txt" "$work/YaneuraOu-GPL-3.0.txt"
