#!/bin/bash
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
engine="$repo/src-tauri/target/macos-engine"
output="$repo/src-tauri/target/universal-apple-darwin/release/bundle/macos"
config=$(mktemp "${TMPDIR:-/tmp}/dkt-macos.XXXXXXXX")
trap 'rm -f "$config"' EXIT

bash "$repo/scripts/build-macos-engine.sh" "$engine"
node --input-type=module - "$engine" "$repo" > "$config" <<'JS'
const [, , engine, repo] = process.argv;
console.log(JSON.stringify({ bundle: { resources: {
  [`${engine}/shogi-engine`]: "engine/shogi-engine",
  [`${engine}/YaneuraOu-GPL-3.0.txt`]: "licenses/yaneuraou/COPYING.txt",
  [`${engine}/YaneuraOu-V9.00.tar.gz`]: "licenses/yaneuraou/YaneuraOu-V9.00.tar.gz",
  [`${repo}/scripts/build-macos-engine.sh`]: "licenses/yaneuraou/build-macos-engine.sh",
} } }));
JS

cd "$repo"
# Pass the generated configuration as JSON so the temporary file needs no extension.
pnpm tauri build --target universal-apple-darwin --bundles app --config "$(cat "$config")" --ci

version=$(node -p 'require("./package.json").version')
app="$output/Dragon King’s Table.app"
zip="$output/Dragon-Kings-Table-$version-macOS-universal.zip"
codesign --verify --deep --strict "$app"
# Replace the ZIP atomically so a failed run leaves any earlier package available.
staging=$(mktemp -d "$output/.dkt-zip.XXXXXXXX")
trap 'rm -f "$config" "$staging/package.zip"; rmdir "$staging"' EXIT
ditto -c -k --sequesterRsrc --keepParent "$app" "$staging/package.zip"
mv -f "$staging/package.zip" "$zip"
printf '%s\n' "$zip"
