[CmdletBinding()]
param(
    [Parameter(Mandatory)][string] $Stage,
    [string] $Ndk = (Join-Path $env:LOCALAPPDATA 'Android/Sdk/ndk/30.0.16248370'),
    [ValidateRange(1, 32)][int] $Jobs = 6
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7 -or -not $IsWindows) {
    throw 'Run this build probe in PowerShell 7 on Windows (pwsh).'
}
$revision = '92ee95c0a4b25fec214da00951ab69e97e207729'
$sourceEpoch = '1787537808'
$ndkVersion = '30.0.16248370'
$api = 24
$page = 16384
$modelHash = '48d6754de3c4754f95bf6a5ca40957a49e5e915aaaeede133a17b9ccf8fa5fcb'
$hostHash = 'dd54cc866afbd2cfc46189dd4864cdfb5bf8e2a34ec56e80188da0a138567b5e'
$sourceHash = '8be2d4053c02dcb2e3e98eff02ba3df8d007718fb140b487fb34eda6a174bc21'
$eigenHash = '8586084f71f9bde545ee7fa6d00288b264a2b7ac3607b974e54d13e7162c1c72'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../../..')).Path
$Stage = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Stage)
if ($Stage.TrimEnd('\', '/') -eq $repo -or $Stage.StartsWith("$repo\", [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Choose a build stage outside this working tree.'
}
$Stage = (New-Item -ItemType Directory -Force -Path $Stage).FullName
$Ndk = (Resolve-Path -LiteralPath $Ndk).Path
if (-not (Select-String -LiteralPath (Join-Path $Ndk 'source.properties') -Pattern "^Pkg\.Revision = $([regex]::Escape($ndkVersion))$")) {
    throw "Expected Android NDK $ndkVersion at $Ndk."
}

function Read-Hash([string] $Path) {
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-Archive([string] $Name, [string] $Sha256, [string[]] $Urls) {
    $file = Join-Path $Stage $Name
    if (Test-Path -LiteralPath $file) {
        if ((Read-Hash $file) -ne $Sha256) { throw "Wrong SHA-256 for cached $file." }
        return $file
    }
    $temp = "$file.$([guid]::NewGuid().ToString('N')).download"
    try {
        foreach ($url in $Urls) {
            & curl.exe -fLsS --connect-timeout 20 --max-time 180 --output $temp $url
            if ($LASTEXITCODE -eq 0 -and (Read-Hash $temp) -eq $Sha256) {
                Move-Item -LiteralPath $temp -Destination $file
                return $file
            }
        }
        throw "Could not fetch a checksum-matching $Name."
    } finally {
        if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp }
    }
}

function Run-Checked([string] $Program, [string[]] $Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with code $LASTEXITCODE." }
}

function Run-Logged([string] $Program, [string[]] $Arguments, [string] $Log) {
    Write-Host "Writing $Log"
    & $Program @Arguments *> $Log
    if ($LASTEXITCODE -ne 0) {
        Get-Content -LiteralPath $Log -Tail 55 | Write-Host
        throw "$Program failed. See $Log."
    }
}

$hostZip = Get-Archive 'cmake-3.31.6-windows.zip' $hostHash @(
    'https://dl.google.com/android/repository/cmake-3.31.6-windows.zip')
$sourceTar = Get-Archive 'katago.tar.gz' $sourceHash @(
    "https://codeload.github.com/lightvector/KataGo/tar.gz/$revision")
$eigenTar = Get-Archive 'eigen.tar.gz' $eigenHash @(
    'https://gitlab.com/libeigen/eigen/-/archive/3.4.0/eigen-3.4.0.tar.gz',
    'https://codeload.github.com/eigen-mirror/eigen/tar.gz/refs/tags/3.4.0')
$model = Get-Archive 'model.txt.gz' $modelHash @(
    'https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b6c96-s175395328-d26788732.txt.gz')

$run = Join-Path $Stage ("build-" + [guid]::NewGuid().ToString('N'))
$hostTools = (New-Item -ItemType Directory -Force -Path (Join-Path $run 'host')).FullName
Run-Checked tar.exe @('-xf', $hostZip, '-C', $hostTools)
Run-Checked tar.exe @('-xzf', $sourceTar, '-C', $run)
Run-Checked tar.exe @('-xzf', $eigenTar, '-C', $run)

$cmake = Join-Path $hostTools 'bin/cmake.exe'
$ninja = Join-Path $hostTools 'bin/ninja.exe'
$source = (Join-Path $run "KataGo-$revision").Replace('\', '/')
$eigen = (Join-Path $run 'eigen-3.4.0').Replace('\', '/')
$objectDir = Join-Path $run 'objects'
$llvm = Join-Path $Ndk 'toolchains/llvm/prebuilt/windows-x86_64'
$sysroot = Join-Path $llvm 'sysroot'
$zlib = Join-Path $sysroot 'usr/lib/aarch64-linux-android/libz.a'
$readelf = Join-Path $llvm 'bin/llvm-readelf.exe'

# Bionic's sys/types.h omits BYTE_ORDER. Preserve KataGo's byte-order checks
# and let the target header define them for SHA-2, model and NumPy I/O.
# Remove debug data at compilation so it does not influence the ELF build ID.
$compileFlags = '-g0 -include endian.h -DEIGEN_MPL2_ONLY ' +
    "-ffile-prefix-map=`"$source`"=/src/KataGo -ffile-prefix-map=`"$eigen`"=/src/Eigen"
Run-Logged $cmake @(
    '-S', "$source/cpp", '-B', $objectDir, '-G', 'Ninja',
    "-DCMAKE_MAKE_PROGRAM=$ninja", "-DCMAKE_TOOLCHAIN_FILE=$Ndk/build/cmake/android.toolchain.cmake",
    '-DCMAKE_BUILD_TYPE=Release', '-DANDROID_ABI=arm64-v8a', "-DANDROID_PLATFORM=android-$api",
    '-DANDROID_STL=c++_static', "-DCMAKE_CXX_FLAGS=$compileFlags",
    "-DCMAKE_EXE_LINKER_FLAGS=-Wl,-z,max-page-size=$page -Wl,-z,common-page-size=$page",
    '-DUSE_BACKEND=EIGEN', '-DUSE_AVX2=OFF', '-DNO_GIT_REVISION=ON',
    '-DBUILD_DISTRIBUTED=OFF', '-DUSE_TCMALLOC=OFF',
    "-DEIGEN3_INCLUDE_DIRS=$eigen", "-DZLIB_INCLUDE_DIR=$sysroot/usr/include", "-DZLIB_LIBRARY=$zlib"
) (Join-Path $run 'configure.log')
# KataGo embeds __DATE__ and __TIME__ in the CLI version output.
$originalEpoch = $env:SOURCE_DATE_EPOCH
try {
    $env:SOURCE_DATE_EPOCH = $sourceEpoch
    Run-Logged $cmake @('--build', $objectDir, '--target', 'katago', '--parallel', "$Jobs") (Join-Path $run 'build.log')
} finally {
    $env:SOURCE_DATE_EPOCH = $originalEpoch
}

$binary = Join-Path $objectDir 'katago.stripped'
Run-Checked (Join-Path $llvm 'bin/llvm-strip.exe') @(
    '--strip-unneeded', '-o', $binary, (Join-Path $objectDir 'katago'))
$headers = Run-Checked $readelf @('-W', '-h', '-l', '-d', '-n', $binary)
$elfText = $headers -join "`n"
if ($elfText -notmatch 'Machine:\s+AArch64' -or $elfText -notmatch 'Class:\s+ELF64' -or
    $elfText -notmatch 'little endian' -or $elfText -notmatch '\(FLAGS_1\)[^\r\n]+\bPIE\b' -or
    $elfText -notmatch '\[Requesting program interpreter: /system/bin/linker64\]') {
    throw 'Output is not an Android AArch64 little-endian PIE.'
}
$androidNote = [regex]::Match($elfText, 'NT_ANDROID_TYPE_IDENT\s+description data:\s+([0-9a-fA-F]{2}) 00 00 00')
if (!$androidNote.Success -or [Convert]::ToInt32($androidNote.Groups[1].Value, 16) -ne $api) {
    throw "ELF Android note does not match expected API $api."
}
$needed = @([regex]::Matches($elfText, 'Shared library: \[([^\]]+)\]') | ForEach-Object { $_.Groups[1].Value })
if ('libc.so' -notin $needed -or ($needed | Where-Object { $_ -notin @('libc.so', 'libdl.so', 'libm.so') })) {
    throw "Unexpected DT_NEEDED entries: $($needed -join ', ')."
}
$loads = @($headers | Where-Object { $_ -match '^\s*LOAD\s' })
if (!$loads.Count) { throw 'ELF contains no LOAD program headers.' }
$alignments = foreach ($line in $loads) {
    $columns = $line.Trim() -split '\s+'
    $alignment = [Convert]::ToInt64($columns[-1], 16)
    $offset = [Convert]::ToInt64($columns[1], 16)
    $address = [Convert]::ToInt64($columns[2], 16)
    if ($alignment -lt $page -or ($offset % $page) -ne ($address % $page)) {
        throw "Misaligned load segment: $line"
    }
    $alignment
}
$relro = @($headers | Where-Object { $_ -match '^\s*GNU_RELRO\s' })
if ($relro.Count -ne 1) { throw 'Expected a single GNU_RELRO segment.' }
$columns = $relro[0].Trim() -split '\s+'
$relroEnd = [Convert]::ToInt64($columns[2], 16) + [Convert]::ToInt64($columns[5], 16)
if (($relroEnd % $page) -ne 0) { throw "GNU_RELRO must end at a 16 KiB boundary: $($relro[0])" }

$out = (New-Item -ItemType Directory -Path (Join-Path $run 'candidate')).FullName
$licenses = (New-Item -ItemType Directory -Path (Join-Path $out 'licenses')).FullName
Copy-Item -LiteralPath $binary -Destination (Join-Path $out 'katago')
Copy-Item -LiteralPath $model -Destination (Join-Path $out 'model.txt.gz')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../analysis.cfg') -Destination $out
Copy-Item -LiteralPath "$source/LICENSE" -Destination (Join-Path $licenses 'KataGo-MIT.txt')
Copy-Item -LiteralPath "$source/cpp/external/half-2.2.0/LICENSE.txt" -Destination (Join-Path $licenses 'half-MIT.txt')
Copy-Item -LiteralPath "$source/cpp/external/filesystem-1.5.8/LICENSE" -Destination (Join-Path $licenses 'filesystem-MIT.txt')
Copy-Item -LiteralPath "$source/cpp/external/tclap-1.2.5/COPYING" -Destination (Join-Path $licenses 'TCLAP-MIT.txt')
Get-ChildItem -LiteralPath $eigen -Filter 'COPYING.*' | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $licenses "Eigen-$($_.Name)")
}
$headerNotices = @{
    'nlohmann-json-MIT.txt' = "$source/cpp/external/nlohmann_json/json.hpp"
    'SHA2-BSD-3-Clause.txt' = "$source/cpp/core/sha2.cpp"
    'zlib.txt' = "$sysroot/usr/include/zlib.h"
}
foreach ($entry in $headerNotices.GetEnumerator()) {
    $notice = [regex]::Match((Get-Content -LiteralPath $entry.Value -Raw), '(?s)/\*.*?\*/').Value
    if (!$notice) { throw "Missing license notice in $($entry.Value)." }
    $notice | Set-Content -LiteralPath (Join-Path $licenses $entry.Key) -Encoding utf8
}
@(
    'KataGo g170 b6c96 model, CC0 1.0.',
    'https://katagotraining.org/network_license/',
    'https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b6c96-s175395328-d26788732.txt.gz'
) | Set-Content -LiteralPath (Join-Path $licenses 'model-CC0.txt') -Encoding utf8
Copy-Item -LiteralPath (Join-Path $Ndk 'NOTICE'), (Join-Path $Ndk 'NOTICE.toolchain') -Destination $licenses
$headers | Set-Content -LiteralPath (Join-Path $out 'elf.txt') -Encoding utf8
[ordered]@{
    katago = 'v1.18.1'
    revision = $revision
    sourceDateEpoch = [long] $sourceEpoch
    backend = 'EIGEN'
    eigen = '3.4.0'
    ndk = $ndkVersion
    clang = (Run-Checked (Join-Path $llvm 'bin/clang.exe') @('--version') | Select-Object -First 1)
    cmake = (Run-Checked $cmake @('--version') | Select-Object -First 1)
    ninja = (Run-Checked $ninja @('--version'))
    abi = 'arm64-v8a'
    minApi = $api
    stl = 'c++_static'
    zlib = 'NDK libz.a (1.3.2.1-motley)'
    zlibSha256 = (Read-Hash $zlib)
    sourceSha256 = $sourceHash
    eigenSha256 = $eigenHash
    hostToolsSha256 = $hostHash
    binarySha256 = (Read-Hash $binary)
    binaryBytes = (Get-Item -LiteralPath $binary).Length
    modelSha256 = $modelHash
    modelBytes = (Get-Item -LiteralPath $model).Length
    loadAlignments = @($alignments)
    relroEnd = ('0x{0:x}' -f $relroEnd)
    needed = $needed
} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $out 'manifest.json') -Encoding utf8
Write-Output $out
