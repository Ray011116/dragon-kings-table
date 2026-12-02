param(
    [string]$Ndk = $env:NDK_HOME
)

$ErrorActionPreference = 'Stop'
if (!$Ndk) { throw 'Set NDK_HOME or specify -Ndk.' }
$make = (Resolve-Path -LiteralPath (Join-Path $Ndk 'ndk-build.cmd')).Path
$target = Join-Path $PSScriptRoot '..\src-tauri\target\p7'
$null = New-Item -Path $target -ItemType Directory -Force
$source = Join-Path (Resolve-Path -LiteralPath $target).Path 'yaneuraou-v9.00'
$revision = 'a5ee2786c0030edc7d4a1cdfe94b04dffec55493'
if (!(Test-Path -LiteralPath (Join-Path $source '.git'))) {
    git -c advice.detachedHead=false clone --quiet --depth 1 --branch V9.00 https://github.com/yaneurao/YaneuraOu.git $source
    if ($LASTEXITCODE -ne 0) { throw 'Could not clone YaneuraOu V9.00.' }
}
if ((git -C $source rev-parse HEAD) -ne $revision) { throw 'The Android engine source is not the pinned V9.00 revision.' }

# AArch64 has NEON. The older -mfpu option is for the 32-bit ARM compiler.
$makefile = Join-Path $source 'jni\Android.mk'
$contents = [IO.File]::ReadAllText($makefile)
$legacy = 'CPPFLAGS += -DIS_64BIT -DUSE_NEON -mfpu=neon'
$arm64 = 'CPPFLAGS += -DIS_64BIT -DUSE_NEON'
if ($contents.Contains($legacy)) {
    [IO.File]::WriteAllText($makefile, $contents.Replace($legacy, $arm64), [Text.UTF8Encoding]::new($false))
} elseif (!$contents.Contains($arm64)) {
    throw 'The Android ARM64 flags differ from the expected source.'
}

Push-Location -LiteralPath $source
try {
    & $make 'APP_ABI=arm64-v8a' 'APP_PLATFORM=android-24' 'YANEURAOU_EDITION=YANEURAOU_ENGINE_NNUE' '-j6'
    if ($LASTEXITCODE -ne 0) { throw "YaneuraOu Android build failed with exit code $LASTEXITCODE." }
    Get-Item -LiteralPath 'libs\arm64-v8a\YaneuraOu_NNUE_arm64-v8a'
} finally {
    Pop-Location
}
