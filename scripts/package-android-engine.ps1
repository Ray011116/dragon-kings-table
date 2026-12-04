param(
    [string]$Engine,
    [string]$Weights,
    [switch]$Stockfish,
    [string]$StockfishArchive
)

$ErrorActionPreference = 'Stop'
if ([bool]$Engine -ne [bool]$Weights) { throw 'Specify both -Engine and -Weights for YaneuraOu.' }
if (!$Engine -and !$Stockfish -and !$StockfishArchive) { throw 'Select YaneuraOu, -Stockfish, or both.' }
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$android = Join-Path $repo 'src-tauri\gen\android\app'
$gradlePath = (Resolve-Path -LiteralPath (Join-Path $android 'build.gradle.kts')).Path
$main = Join-Path $android 'src\main'
$assets = Join-Path $main 'assets\dkt-cpu'
$plugin = Join-Path $main 'java\com\ray011116\dragon_kings_table\AndroidEnginePlugin.kt'
$program = Join-Path $main 'jniLibs\arm64-v8a\libdkt_yaneuraou.so'
$stockfishProgram = Join-Path $main 'jniLibs\arm64-v8a\libdkt_stockfish.so'
$stockfishNotices = Join-Path $main 'assets\dkt-stockfish'
$weightsTarget = Join-Path $assets 'nn.bin'
$metadataTarget = Join-Path $assets 'weights.txt'
$generatedApk = Join-Path $android 'build\outputs\apk\universal\debug\app-universal-debug.apk'
$outputDirectory = Join-Path $repo 'src-tauri\target\p7'
$null = New-Item -ItemType Directory -Force -Path $outputDirectory
$apkBackup = Join-Path $outputDirectory ("normal-debug-" + [guid]::NewGuid() + ".apk")
$stockfishStage = Join-Path $outputDirectory ("stockfish-" + [guid]::NewGuid())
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
$yaneuraOuFiles = @($program, $weightsTarget, $metadataTarget)
$stockfishFiles = @($stockfishProgram,
    (Join-Path $stockfishNotices 'Copying.txt'), (Join-Path $stockfishNotices 'AUTHORS'),
    (Join-Path $stockfishNotices 'NOTICE.txt'))
$stockfishArchivePath = if ($StockfishArchive) { (Resolve-Path -LiteralPath $StockfishArchive).Path }
$lock = [IO.File]::Open((Join-Path $outputDirectory 'android-engine-package.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
$staged = @()
$gradleChanged = $false
$buildStarted = $false
Push-Location -LiteralPath $repo
try {
    foreach ($item in (@($plugin) + $yaneuraOuFiles + $stockfishFiles)) {
        if (Test-Path -LiteralPath $item) { throw "An Android engine file is already staged at $item." }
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
    if ($features -contains 'android-stockfish') {
        $staged += $stockfishFiles
        & (Join-Path $PSScriptRoot 'prepare-android-stockfish.ps1') -Archive $stockfishArchivePath `
            -Cache $outputDirectory -Staging $stockfishStage -Program $stockfishProgram -Notices $stockfishNotices
    }
    $gradleChanged = $true
    [IO.File]::WriteAllText($gradlePath, $withEngine, [Text.UTF8Encoding]::new($false))

    if (Test-Path -LiteralPath $generatedApk) {
        Move-Item -LiteralPath $generatedApk -Destination $apkBackup
    }
    $buildStarted = $true
    pnpm tauri android build --debug --target aarch64 --apk --features ($features -join ',')
    if ($LASTEXITCODE -ne 0) { throw "Android engine packaging failed with exit code $LASTEXITCODE." }
    $output = Join-Path $outputDirectory ("Dragon-Kings-Table_Android_ARM64_" + ($names -join '-') + "-debug.apk")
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
        if (Test-Path -LiteralPath $stockfishStage) {
            $resolvedStage = (Resolve-Path -LiteralPath $stockfishStage).Path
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
