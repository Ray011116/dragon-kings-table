param(
    [Parameter(Mandatory)][string]$Engine,
    [Parameter(Mandatory)][string]$Weights
)

$ErrorActionPreference = 'Stop'
$enginePath = (Resolve-Path -LiteralPath $Engine).Path
$weightsFile = Get-Item -LiteralPath $Weights
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$android = Join-Path $repo 'src-tauri\gen\android\app'
$gradlePath = (Resolve-Path -LiteralPath (Join-Path $android 'build.gradle.kts')).Path
$main = Join-Path $android 'src\main'
$assets = Join-Path $main 'assets\dkt-cpu'
$plugin = Join-Path $main 'java\com\ray011116\dragon_kings_table\AndroidEnginePlugin.kt'
$program = Join-Path $main 'jniLibs\arm64-v8a\libdkt_yaneuraou.so'
$weightsTarget = Join-Path $assets 'nn.bin'
$metadataTarget = Join-Path $assets 'weights.txt'
$generatedApk = Join-Path $android 'build\outputs\apk\universal\debug\app-universal-debug.apk'
$outputDirectory = Join-Path $repo 'src-tauri\target\p7'
$null = New-Item -ItemType Directory -Force -Path $outputDirectory
$apkBackup = Join-Path $outputDirectory ("normal-debug-" + [guid]::NewGuid() + ".apk")
$staged = @($plugin, $program, $weightsTarget, $metadataTarget)
foreach ($item in $staged) {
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

Push-Location -LiteralPath $repo
try {
    $null = New-Item -ItemType Directory -Force -Path $assets, (Split-Path -Parent $plugin), (Split-Path -Parent $program)
    Copy-Item -LiteralPath (Join-Path $repo 'src-tauri\android\AndroidEnginePlugin.kt') -Destination $plugin
    Copy-Item -LiteralPath $enginePath -Destination $program
    Copy-Item -LiteralPath $weightsFile.FullName -Destination $weightsTarget
    $hash = (Get-FileHash -LiteralPath $weightsFile.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText($metadataTarget, "$hash $($weightsFile.Length)", [Text.UTF8Encoding]::new($false))
    [IO.File]::WriteAllText($gradlePath, $withEngine, [Text.UTF8Encoding]::new($false))

    if (Test-Path -LiteralPath $generatedApk) {
        Move-Item -LiteralPath $generatedApk -Destination $apkBackup
    }
    # Local preview only. The supplied weights are not part of the source distribution.
    pnpm tauri android build --debug --target aarch64 --apk --features android-usi
    if ($LASTEXITCODE -ne 0) { throw "Android engine packaging failed with exit code $LASTEXITCODE." }
    $output = Join-Path $outputDirectory 'Dragon-Kings-Table_Android_ARM64_YaneuraOu-debug.apk'
    Move-Item -LiteralPath $generatedApk -Destination $output -Force
    Get-Item -LiteralPath $output
} finally {
    [IO.File]::WriteAllBytes($gradlePath, $gradleBytes)
    if (Test-Path -LiteralPath $apkBackup) {
        Move-Item -LiteralPath $apkBackup -Destination $generatedApk -Force
    }
    foreach ($item in $staged) {
        if (Test-Path -LiteralPath $item) { Remove-Item -LiteralPath $item }
    }
    Pop-Location
}
