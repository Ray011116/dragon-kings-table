param(
    [Parameter(Mandatory)][string]$Engine,
    [Parameter(Mandatory)][string]$Weights,
    [switch]$NoInstaller
)

$ErrorActionPreference = 'Stop'
$enginePath = (Resolve-Path -LiteralPath $Engine).Path
$weightsPath = (Resolve-Path -LiteralPath $Weights).Path
$config = Join-Path ([System.IO.Path]::GetTempPath()) ('dkt-p0-bundle-' + [guid]::NewGuid() + '.json')
$resources = [ordered]@{}
$resources[$enginePath] = 'engine/shogi-engine.exe'
$resources[$weightsPath] = 'engine/eval/nn.bin'

Push-Location (Join-Path $PSScriptRoot '..')
try {
    @{
        identifier = 'com.ray011116.dragon-kings-table.p0'
        bundle = @{ resources = $resources; windows = @{ nsis = @{ compression = 'zlib' } } }
    } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $config -Encoding utf8
    $cargoBin = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.cargo/bin'
    $env:Path = "$cargoBin;$env:Path"
    $buildArgs = @('tauri', 'build', '--config', $config)
    if ($NoInstaller) { $buildArgs += '--no-bundle' }
    & pnpm @buildArgs
    if ($LASTEXITCODE -ne 0) { throw "Tauri build failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
    Remove-Item -LiteralPath $config -ErrorAction SilentlyContinue
}
