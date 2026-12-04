[CmdletBinding(DefaultParameterSetName = 'Shogi')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Shogi')][string]$Engine,
    [Parameter(Mandatory, ParameterSetName = 'Shogi')][string]$Weights,
    [Parameter(Mandatory, ParameterSetName = 'FourEngines')][string]$FullEngineDirectory,
    [Parameter(ParameterSetName = 'FourEngines')][string]$NoticesDirectory,
    [Parameter(ParameterSetName = 'FourEngines')][switch]$Qa,
    [switch]$Compact,
    [switch]$NoInstaller
)

$ErrorActionPreference = 'Stop'
$config = Join-Path ([System.IO.Path]::GetTempPath()) ('dkt-windows-bundle-' + [guid]::NewGuid() + '.json')
$resources = [ordered]@{}
if ($FullEngineDirectory) {
    $root = (Resolve-Path -LiteralPath $FullEngineDirectory).Path
    $required = @(
        'shogi-engine.exe', 'eval/nn.bin', 'stockfish.exe',
        'pikafish/pikafish.exe', 'pikafish/pikafish.nnue',
        'katago/katago.exe', 'katago/model.txt.gz'
    )
    foreach ($name in $required) {
        $file = Get-Item -LiteralPath (Join-Path $root $name)
        if ($file.PSIsContainer -or $file.Length -eq 0) { throw "Expected a nonempty engine file at $($file.FullName)." }
        $resources[$file.FullName] = "engine/$name"
    }
    # KataGo uses the DLLs next to its executable from the same Windows release.
    foreach ($file in (Get-ChildItem -LiteralPath (Join-Path $root 'katago') -File -Filter '*.dll' | Sort-Object Name)) {
        $resources[$file.FullName] = "engine/katago/$($file.Name)"
    }
    $stockfishLicense = Join-Path $root 'Stockfish-Copying.txt'
    if (Test-Path -LiteralPath $stockfishLicense -PathType Leaf) {
        $resources[$stockfishLicense] = 'engine/notices/Stockfish-Copying.txt'
    }
    if ($NoticesDirectory) {
        $notices = Get-ChildItem -LiteralPath $NoticesDirectory -File |
            Where-Object Extension -In @('.txt', '.md') | Sort-Object Name
        if (!$notices) { throw 'Expected .txt or .md notice files in -NoticesDirectory.' }
        foreach ($notice in $notices) {
            $destination = "engine/notices/$($notice.Name)"
            if ($destination -in $resources.Values) { throw "Duplicate bundled notice: $($notice.Name)" }
            $resources[$notice.FullName] = $destination
        }
    }
} else {
    $enginePath = (Resolve-Path -LiteralPath $Engine).Path
    $weightsPath = (Resolve-Path -LiteralPath $Weights).Path
    $resources[$enginePath] = 'engine/shogi-engine.exe'
    $resources[$weightsPath] = 'engine/eval/nn.bin'
}

$originalPath = $env:Path
Push-Location -LiteralPath (Join-Path $PSScriptRoot '..')
try {
    $app = Get-Content -LiteralPath 'src-tauri/tauri.conf.json' -Raw -Encoding utf8 | ConvertFrom-Json
    $variant = if ($Compact) { 'compact' } else { 'offline' }
    $webview = if ($Compact) { 'downloadBootstrapper' } else { 'offlineInstaller' }
    $packageConfig = @{
        bundle = @{
            resources = $resources
            windows = @{
                nsis = @{ compression = 'zlib' }
                webviewInstallMode = @{ type = $webview }
            }
        }
    }
    $productName = $app.productName
    if ($FullEngineDirectory) { $variant += '-four-engines' }
    if ($Qa) {
        $variant += '-qa'
        $productName += ' Engine QA'
        $packageConfig.productName = $productName
        $packageConfig.identifier = "$($app.identifier).engine-qa"
    }
    $packageConfig | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $config -Encoding utf8
    $cargoBin = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.cargo/bin'
    $env:Path = "$cargoBin;$env:Path"
    $buildArgs = @('tauri', 'build', '--config', $config)
    if ($NoInstaller) { $buildArgs += '--no-bundle' }
    & pnpm @buildArgs
    if ($LASTEXITCODE -ne 0) { throw "Tauri build failed with exit code $LASTEXITCODE" }
    if (!$NoInstaller) {
        $bundle = 'src-tauri/target/release/bundle/nsis'
        $name = "${productName}_$($app.version)_x64-setup.exe"
        $destination = New-Item -Path (Join-Path $bundle $variant) -ItemType Directory -Force
        $installer = Join-Path $destination.FullName $name
        Move-Item -LiteralPath (Join-Path $bundle $name) -Destination $installer -Force
        Write-Output $installer
    }
} finally {
    $env:Path = $originalPath
    Pop-Location
    Remove-Item -LiteralPath $config -ErrorAction SilentlyContinue
}
