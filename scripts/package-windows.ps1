param(
    [Parameter(Mandatory)][string]$Engine,
    [Parameter(Mandatory)][string]$Weights,
    [switch]$Compact,
    [switch]$NoInstaller
)

$ErrorActionPreference = 'Stop'
$enginePath = (Resolve-Path -LiteralPath $Engine).Path
$weightsPath = (Resolve-Path -LiteralPath $Weights).Path
$config = Join-Path ([System.IO.Path]::GetTempPath()) ('dkt-windows-bundle-' + [guid]::NewGuid() + '.json')
$resources = [ordered]@{}
$resources[$enginePath] = 'engine/shogi-engine.exe'
$resources[$weightsPath] = 'engine/eval/nn.bin'

Push-Location (Join-Path $PSScriptRoot '..')
try {
    $app = Get-Content -LiteralPath 'src-tauri/tauri.conf.json' -Raw -Encoding utf8 | ConvertFrom-Json
    $variant = if ($Compact) { 'compact' } else { 'offline' }
    $webview = if ($Compact) { 'downloadBootstrapper' } else { 'offlineInstaller' }
    @{
        bundle = @{
            resources = $resources
            windows = @{
                nsis = @{ compression = 'zlib' }
                webviewInstallMode = @{ type = $webview }
            }
        }
    } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $config -Encoding utf8
    $cargoBin = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.cargo/bin'
    $env:Path = "$cargoBin;$env:Path"
    $buildArgs = @('tauri', 'build', '--config', $config)
    if ($NoInstaller) { $buildArgs += '--no-bundle' }
    & pnpm @buildArgs
    if ($LASTEXITCODE -ne 0) { throw "Tauri build failed with exit code $LASTEXITCODE" }
    if (!$NoInstaller) {
        $bundle = 'src-tauri/target/release/bundle/nsis'
        $name = "$($app.productName)_$($app.version)_x64-setup.exe"
        $destination = New-Item -Path (Join-Path $bundle $variant) -ItemType Directory -Force
        $installer = Join-Path $destination.FullName $name
        Move-Item -LiteralPath (Join-Path $bundle $name) -Destination $installer -Force
        Write-Output $installer
    }
} finally {
    Pop-Location
    Remove-Item -LiteralPath $config -ErrorAction SilentlyContinue
}
