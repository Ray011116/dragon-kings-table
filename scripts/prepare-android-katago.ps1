param(
    [Parameter(Mandatory)][string]$Engine,
    [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$EngineSha256,
    [Parameter(Mandatory)][string]$Weights,
    [Parameter(Mandatory)][string]$License,
    [Parameter(Mandatory)][string]$Program,
    [Parameter(Mandatory)][string]$Assets
)

$ErrorActionPreference = 'Stop'
$weightHash = '48d6754de3c4754f95bf6a5ca40957a49e5e915aaaeede133a17b9ccf8fa5fcb'
if ((Get-FileHash -LiteralPath $Engine -Algorithm SHA256).Hash -ne $EngineSha256) {
    throw 'KataGo executable does not match the supplied SHA-256.'
}
$model = Get-Item -LiteralPath $Weights
if ((Get-FileHash -LiteralPath $model.FullName -Algorithm SHA256).Hash -ne $weightHash) {
    throw 'KataGo weights do not match the pinned g170 b6c96 SHA-256.'
}
$licenseItem = Get-Item -LiteralPath $License
$licenseFiles = if ($licenseItem.PSIsContainer) {
    Get-ChildItem -LiteralPath $licenseItem.FullName -File | Sort-Object Name
} else {
    $licenseItem
}
if (!$licenseFiles -or ($licenseFiles | Where-Object Length -le 0)) {
    throw 'Supply nonempty KataGo and dependency notices.'
}

$ndk = $env:NDK_HOME
if (!$ndk) {
    $sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else {
        Join-Path $env:LOCALAPPDATA 'Android\Sdk'
    }
    $ndk = (Get-ChildItem -LiteralPath (Join-Path $sdk 'ndk') -Directory |
        Sort-Object { [version]($_.Name -split '-')[0] } -Descending | Select-Object -First 1).FullName
}
if (!$ndk) { throw 'Set NDK_HOME to the Android NDK used for this build.' }
$readelf = Join-Path $ndk 'toolchains\llvm\prebuilt\windows-x86_64\bin\llvm-readelf.exe'
$elf = & $readelf -hlWd $Engine
if ($LASTEXITCODE -ne 0 -or !($elf -match '^\s*Machine:\s+AArch64\s*$') -or
    !($elf -match '\(FLAGS_1\).*\bPIE\b') -or !($elf -match 'Requesting program interpreter: /system/bin/linker64\]')) {
    throw 'Supply an AArch64 Android PIE executable using /system/bin/linker64.'
}
$page = 16384
$loadSegments = @($elf -match '^\s+LOAD\s+')
if (!$loadSegments) { throw 'KataGo executable has no LOAD segments.' }
foreach ($segment in $loadSegments) {
    $columns = $segment.Trim() -split '\s+'
    $offset = [Convert]::ToUInt64($columns[1], 16)
    $address = [Convert]::ToUInt64($columns[2], 16)
    $alignment = [Convert]::ToUInt64($columns[-1], 16)
    if ($alignment -lt $page -or ($offset % $page) -ne ($address % $page)) {
        throw "KataGo executable LOAD segment does not support Android 16 KiB pages: $segment"
    }
}
foreach ($dependency in ($elf -match '\(NEEDED\)')) {
    if ($dependency -notmatch 'Shared library: \[(libc|libdl|libm|liblog|libandroid|libz)\.so\]') {
        throw "KataGo has an unbundled native dependency: $dependency"
    }
}

Copy-Item -LiteralPath $Engine -Destination $Program
$null = New-Item -ItemType Directory -Force -Path $Assets
# Gradle expands assets with a .gz suffix. Preserve the original signed bytes.
Copy-Item -LiteralPath $model.FullName -Destination (Join-Path $Assets 'model.gz.bin')
$licenseFiles | ForEach-Object {
    $_.Name
    Get-Content -LiteralPath $_.FullName -Raw
    ''
} | Set-Content -LiteralPath (Join-Path $Assets 'LICENSE.txt') -Encoding utf8
[IO.File]::WriteAllText((Join-Path $Assets 'weights.txt'), "$weightHash $($model.Length)", [Text.UTF8Encoding]::new($false))
@"
KataGo v1.18.1 Eigen CPU build for Android ARM64.
Source: https://github.com/lightvector/KataGo/tree/92ee95c0a4b25fec214da00951ab69e97e207729
KataGo source license: MIT with separately licensed dependencies. See LICENSE.txt.
Executable SHA-256: $($EngineSha256.ToLowerInvariant())
Model: kata1-b6c96-s175395328-d26788732.txt.gz (g170; CC0).
Model source: https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b6c96-s175395328-d26788732.txt.gz
Model license: https://katagotraining.org/network_license/
Model SHA-256: $weightHash
"@ | Set-Content -LiteralPath (Join-Path $Assets 'NOTICE.txt') -Encoding utf8
