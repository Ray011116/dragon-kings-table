param(
    [string]$Archive,
    [Parameter(Mandatory)][string]$Cache,
    [Parameter(Mandatory)][string]$Staging,
    [Parameter(Mandatory)][string]$Program,
    [Parameter(Mandatory)][string]$Assets
)

$ErrorActionPreference = 'Stop'
$archiveName = 'Pikafish.2026-09-06.7z'
$archiveUrl = "https://github.com/official-pikafish/Pikafish/releases/download/Pikafish-2026-09-06/$archiveName"
$archiveHash = '41952bbfe2520faceb5902c69e6ab4845cc999841d2b49a95cc1be7867a25e5b'
$programHash = '6c06b8752e10c1ed605fa836d2c9bbf885e9c402b216023040ddf4586f4320b1'
$networkHash = '7d13d73569a9b571ba0eb20cf1596247bc2a42738967e61afef6482b231e900e'
if (!$Archive) {
    $Archive = Join-Path $Cache $archiveName
    if (!(Test-Path -LiteralPath $Archive)) {
        $partial = "$Archive.partial"
        try {
            curl.exe --fail --location --retry 2 --output $partial $archiveUrl
            if ($LASTEXITCODE -ne 0) { throw 'Could not download the official Pikafish archive.' }
            if ((Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $archiveHash) {
                throw 'Downloaded Pikafish archive does not match the pinned SHA-256.'
            }
            Move-Item -LiteralPath $partial -Destination $Archive
        } finally {
            if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial }
        }
    }
}
$archivePath = (Resolve-Path -LiteralPath $Archive).Path
if ((Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash -ne $archiveHash) {
    throw "Pikafish archive SHA-256 mismatch: $archivePath"
}

$programName = 'Pikafish-Android-arm64-universal'
$assetsToCopy = @('pikafish.nnue', 'Copying.txt', 'NNUE-License.md', 'AUTHORS')
$null = New-Item -ItemType Directory -Path $Staging
tar.exe -xf $archivePath -C $Staging $programName @assetsToCopy
if ($LASTEXITCODE -ne 0) { throw 'Could not extract the verified Pikafish archive.' }

$programPath = Join-Path $Staging $programName
$network = Get-Item -LiteralPath (Join-Path $Staging 'pikafish.nnue')
if ((Get-FileHash -LiteralPath $programPath -Algorithm SHA256).Hash -ne $programHash -or
    (Get-FileHash -LiteralPath $network.FullName -Algorithm SHA256).Hash -ne $networkHash) {
    throw 'Pikafish program or NNUE does not match the pinned SHA-256.'
}
Copy-Item -LiteralPath $programPath -Destination $Program
$null = New-Item -ItemType Directory -Force -Path $Assets
foreach ($name in $assetsToCopy) {
    Copy-Item -LiteralPath (Join-Path $Staging $name) -Destination (Join-Path $Assets $name)
}
[IO.File]::WriteAllText((Join-Path $Assets 'weights.txt'), "$networkHash $($network.Length)", [Text.UTF8Encoding]::new($false))
@"
Pikafish 2026-09-06, unmodified official Android ARM64 universal executable and matching NNUE.
Engine copyright: the Pikafish and Stockfish developers (see AUTHORS).
Engine license: GNU GPL version 3 or later. See Copying.txt.
Weights license: see NNUE-License.md.
Corresponding source: https://github.com/official-pikafish/Pikafish/tree/4c17cee11f888ae1d48a9494f2e2239f019f0a1f
Official archive: $archiveUrl
Archive SHA-256: $archiveHash
Executable SHA-256: $programHash
NNUE SHA-256: $networkHash
"@ | Set-Content -LiteralPath (Join-Path $Assets 'NOTICE.txt') -Encoding utf8
