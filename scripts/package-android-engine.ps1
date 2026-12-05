param(
    [string]$Engine,
    [string]$Weights,
    [switch]$Stockfish,
    [string]$StockfishArchive,
    [switch]$Pikafish,
    [string]$PikafishArchive,
    [string]$KataGoEngine,
    [string]$KataGoEngineSha256,
    [string]$KataGoWeights,
    [string]$KataGoLicense,
    [string]$NoticesDirectory,
    [switch]$Release
)

$ErrorActionPreference = 'Stop'
if ([bool]$Engine -ne [bool]$Weights) { throw 'Specify both -Engine and -Weights for YaneuraOu.' }
$withKataGo = $KataGoEngine -or $KataGoEngineSha256 -or $KataGoWeights -or $KataGoLicense
if ($withKataGo -and !($KataGoEngine -and $KataGoEngineSha256 -and $KataGoWeights -and $KataGoLicense)) {
    throw 'Specify -KataGoEngine, -KataGoEngineSha256, -KataGoWeights, and -KataGoLicense together.'
}
if (!$Engine -and !$Stockfish -and !$StockfishArchive -and !$Pikafish -and !$PikafishArchive -and !$withKataGo) {
    throw 'Select at least one of YaneuraOu, Stockfish, Pikafish, or KataGo.'
}
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$android = Join-Path $repo 'src-tauri\gen\android\app'
$gradlePath = (Resolve-Path -LiteralPath (Join-Path $android 'build.gradle.kts')).Path
$main = Join-Path $android 'src\main'
$assets = Join-Path $main 'assets\dkt-cpu'
$plugin = Join-Path $main 'java\com\ray011116\dragon_kings_table\AndroidEnginePlugin.kt'
$program = Join-Path $main 'jniLibs\arm64-v8a\libdkt_yaneuraou.so'
$stockfishProgram = Join-Path $main 'jniLibs\arm64-v8a\libdkt_stockfish.so'
$stockfishNotices = Join-Path $main 'assets\dkt-stockfish'
$pikafishProgram = Join-Path $main 'jniLibs\arm64-v8a\libdkt_pikafish.so'
$pikafishAssets = Join-Path $main 'assets\dkt-pikafish'
$kataGoProgram = Join-Path $main 'jniLibs\arm64-v8a\libdkt_katago.so'
$kataGoAssets = Join-Path $main 'assets\dkt-katago'
$noticesTarget = Join-Path $main 'assets\dkt-engine-notices'
$weightsTarget = Join-Path $assets 'nn.bin'
$metadataTarget = Join-Path $assets 'weights.txt'
$profile = if ($Release) { 'release' } else { 'debug' }
$apkName = if ($Release) { 'app-universal-release-unsigned.apk' } else { 'app-universal-debug.apk' }
$generatedApk = Join-Path $android "build\outputs\apk\universal\$profile\$apkName"
$outputDirectory = Join-Path $repo 'src-tauri\target\p7'
$null = New-Item -ItemType Directory -Force -Path $outputDirectory
$apkBackup = Join-Path $outputDirectory ("normal-$profile-" + [guid]::NewGuid() + ".apk")
$archiveStage = Join-Path $outputDirectory ("engines-" + [guid]::NewGuid())
$features = @()
$names = @()
if ($Engine) {
    $enginePath = (Resolve-Path -LiteralPath $Engine).Path
    $weightsFile = Get-Item -LiteralPath $Weights
    $features += 'android-usi'
    $names += 'YaneuraOu'
}
if ($Stockfish -or $StockfishArchive) {
    $features += 'android-stockfish'
    $names += 'Stockfish'
}
if ($Pikafish -or $PikafishArchive) {
    $features += 'android-pikafish'
    $names += 'Pikafish'
}
if ($withKataGo) {
    $features += 'android-katago'
    $names += 'KataGo'
    $kataGoEnginePath = (Resolve-Path -LiteralPath $KataGoEngine).Path
    $kataGoWeightsPath = (Resolve-Path -LiteralPath $KataGoWeights).Path
    $kataGoLicensePath = (Resolve-Path -LiteralPath $KataGoLicense).Path
}
$yaneuraOuFiles = @($program, $weightsTarget, $metadataTarget)
$stockfishFiles = @($stockfishProgram,
    (Join-Path $stockfishNotices 'Copying.txt'), (Join-Path $stockfishNotices 'AUTHORS'),
    (Join-Path $stockfishNotices 'NOTICE.txt'))
$pikafishFiles = @($pikafishProgram)
foreach ($name in @('pikafish.nnue', 'weights.txt', 'Copying.txt', 'NNUE-License.md', 'AUTHORS', 'NOTICE.txt')) {
    $pikafishFiles += Join-Path $pikafishAssets $name
}
$kataGoFiles = @($kataGoProgram)
foreach ($name in @('model.gz.bin', 'weights.txt', 'LICENSE.txt', 'NOTICE.txt')) {
    $kataGoFiles += Join-Path $kataGoAssets $name
}
$stockfishArchivePath = if ($StockfishArchive) { (Resolve-Path -LiteralPath $StockfishArchive).Path }
$pikafishArchivePath = if ($PikafishArchive) { (Resolve-Path -LiteralPath $PikafishArchive).Path }
$notices = if ($NoticesDirectory) {
    Get-ChildItem -LiteralPath $NoticesDirectory -File |
        Where-Object Extension -In @('.txt', '.md') | Sort-Object Name
}
if ($NoticesDirectory -and (!$notices -or ($notices | Where-Object Length -LE 0))) {
    throw 'Expected nonempty .txt or .md files in -NoticesDirectory.'
}
$lock = [IO.File]::Open((Join-Path $outputDirectory 'android-engine-package.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
$staged = @()
$noticesCreated = $false
$gradleChanged = $false
$buildStarted = $false
Push-Location -LiteralPath $repo
try {
    foreach ($item in (@($plugin) + $yaneuraOuFiles + $stockfishFiles + $pikafishFiles + $kataGoFiles)) {
        if (Test-Path -LiteralPath $item) { throw "An Android engine file is already staged at $item." }
    }
    if ($notices) {
        $null = New-Item -ItemType Directory -Path $noticesTarget
        $noticesCreated = $true
        foreach ($notice in $notices) {
            $destination = Join-Path $noticesTarget $notice.Name
            $staged += $destination
            Copy-Item -LiteralPath $notice.FullName -Destination $destination
        }
    }

    $gradleBytes = [IO.File]::ReadAllBytes($gradlePath)
    $gradle = [Text.Encoding]::UTF8.GetString($gradleBytes)
    $androidBlock = $gradle.IndexOf('android {', [StringComparison]::Ordinal)
    if ($androidBlock -lt 0 -or $gradle.Contains('useLegacyPackaging')) {
        throw 'Android packaging block differs from the expected Tauri project.'
    }
    $newline = if ($gradle.Contains("`r`n")) { "`r`n" } else { "`n" }
    $extractLibraries = $newline + '    packaging { jniLibs.useLegacyPackaging = true }'
    $withEngine = $gradle.Insert($androidBlock + 'android {'.Length, $extractLibraries)

    $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $plugin), (Split-Path -Parent $program)
    $staged += $plugin
    Copy-Item -LiteralPath (Join-Path $repo 'src-tauri\android\AndroidEnginePlugin.kt') -Destination $plugin
    if ($Engine) {
        $staged += $yaneuraOuFiles
        $null = New-Item -ItemType Directory -Force -Path $assets
        Copy-Item -LiteralPath $enginePath -Destination $program
        Copy-Item -LiteralPath $weightsFile.FullName -Destination $weightsTarget
        $hash = (Get-FileHash -LiteralPath $weightsFile.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        [IO.File]::WriteAllText($metadataTarget, "$hash $($weightsFile.Length)", [Text.UTF8Encoding]::new($false))
    }
    if ($names -contains 'Stockfish' -or $names -contains 'Pikafish') {
        $null = New-Item -ItemType Directory -Path $archiveStage
    }
    if ($names -contains 'Stockfish') {
        $staged += $stockfishFiles
        & (Join-Path $PSScriptRoot 'prepare-android-stockfish.ps1') -Archive $stockfishArchivePath `
            -Cache $outputDirectory -Staging (Join-Path $archiveStage 'stockfish') -Program $stockfishProgram -Notices $stockfishNotices
    }
    if ($names -contains 'Pikafish') {
        $staged += $pikafishFiles
        & (Join-Path $PSScriptRoot 'prepare-android-pikafish.ps1') -Archive $pikafishArchivePath `
            -Cache $outputDirectory -Staging (Join-Path $archiveStage 'pikafish') -Program $pikafishProgram -Assets $pikafishAssets
    }
    if ($withKataGo) {
        $staged += $kataGoFiles
        & (Join-Path $PSScriptRoot 'prepare-android-katago.ps1') -Engine $kataGoEnginePath `
            -EngineSha256 $KataGoEngineSha256 -Weights $kataGoWeightsPath -License $kataGoLicensePath `
            -Program $kataGoProgram -Assets $kataGoAssets
    }
    $gradleChanged = $true
    [IO.File]::WriteAllText($gradlePath, $withEngine, [Text.UTF8Encoding]::new($false))

    if (Test-Path -LiteralPath $generatedApk) {
        Move-Item -LiteralPath $generatedApk -Destination $apkBackup
    }
    $buildStarted = $true
    $buildArguments = @('tauri', 'android', 'build', '--target', 'aarch64', '--apk', '--features', ($features -join ','))
    if (!$Release) { $buildArguments += '--debug' }
    & pnpm @buildArguments
    if ($LASTEXITCODE -ne 0) { throw "Android engine packaging failed with exit code $LASTEXITCODE." }
    if ($withKataGo) {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $zip = [IO.Compression.ZipFile]::OpenRead($generatedApk)
        try {
            $entry = $zip.GetEntry('assets/dkt-katago/model.gz.bin')
            if (!$entry) { throw 'KataGo weights are missing from the APK.' }
            $stream = $entry.Open()
            try {
                $expectedHash = ([IO.File]::ReadAllText((Join-Path $kataGoAssets 'weights.txt')) -split ' ')[0]
                if ((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne $expectedHash) {
                    throw 'KataGo weight bytes changed during APK packaging.'
                }
            } finally {
                $stream.Dispose()
            }
        } finally {
            $zip.Dispose()
        }
    }
    $outputSuffix = if ($Release) { 'release-unsigned' } else { 'debug' }
    $output = Join-Path $outputDirectory ("Dragon-Kings-Table_Android_ARM64_" + ($names -join '-') + "-$outputSuffix.apk")
    Move-Item -LiteralPath $generatedApk -Destination $output -Force
    Get-Item -LiteralPath $output
} finally {
    try {
        if ($gradleChanged) { [IO.File]::WriteAllBytes($gradlePath, $gradleBytes) }
        if (Test-Path -LiteralPath $apkBackup) {
            Move-Item -LiteralPath $apkBackup -Destination $generatedApk -Force
        } elseif ($buildStarted -and (Test-Path -LiteralPath $generatedApk)) {
            Remove-Item -LiteralPath $generatedApk
        }
        foreach ($item in $staged) {
            if (Test-Path -LiteralPath $item) { Remove-Item -LiteralPath $item }
        }
        if ($noticesCreated -and !(Get-ChildItem -LiteralPath $noticesTarget -Force)) {
            Remove-Item -LiteralPath $noticesTarget
        }
        if (Test-Path -LiteralPath $archiveStage) {
            $resolvedStage = (Resolve-Path -LiteralPath $archiveStage).Path
            $resolvedOutput = (Resolve-Path -LiteralPath $outputDirectory).Path
            if ((Split-Path -Parent $resolvedStage) -eq $resolvedOutput) {
                Remove-Item -LiteralPath $resolvedStage -Recurse
            }
        }
    } finally {
        Pop-Location
        $lock.Dispose()
    }
}
