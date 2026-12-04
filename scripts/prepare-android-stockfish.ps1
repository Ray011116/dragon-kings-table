param(
    [string]$Archive,
    [Parameter(Mandatory)][string]$Cache,
    [Parameter(Mandatory)][string]$Staging,
    [Parameter(Mandatory)][string]$Program,
    [Parameter(Mandatory)][string]$Notices
)

$ErrorActionPreference = 'Stop'
$archiveName = 'stockfish-android-arm64-universal.tar.gz'
$release = 'https://github.com/official-stockfish/Stockfish/releases/download/sf_19'
$archiveHash = 'ebb24051aa4a222b4daaf049b882ecf1163d370c128fe02316602643f4d5e426'
if (!$Archive) {
    $Archive = Join-Path $Cache $archiveName
    if (!(Test-Path -LiteralPath $Archive)) {
        $partial = "$Archive.partial"
        try {
            curl.exe --fail --location --retry 2 --output $partial "$release/$archiveName"
            if ($LASTEXITCODE -ne 0) { throw 'Could not download the official Stockfish 19 archive.' }
            if ((Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $archiveHash) {
                throw 'Downloaded Stockfish archive does not match the official SHA-256.'
            }
            Move-Item -LiteralPath $partial -Destination $Archive
        } finally {
            if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial }
        }
    }
}
$archivePath = (Resolve-Path -LiteralPath $Archive).Path
if ((Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash -ne $archiveHash) {
    throw "Stockfish archive SHA-256 mismatch: $archivePath"
}

$null = New-Item -ItemType Directory -Path $Staging
tar.exe -xf $archivePath -C $Staging 'stockfish/stockfish-android-arm64-universal' 'stockfish/Copying.txt' 'stockfish/AUTHORS'
if ($LASTEXITCODE -ne 0) { throw 'Could not extract the verified Stockfish archive.' }

$files = Join-Path $Staging 'stockfish'
Copy-Item -LiteralPath (Join-Path $files 'stockfish-android-arm64-universal') -Destination $Program
$null = New-Item -ItemType Directory -Force -Path $Notices
foreach ($name in @('Copying.txt', 'AUTHORS')) {
    Copy-Item -LiteralPath (Join-Path $files $name) -Destination (Join-Path $Notices $name)
}
$programHash = (Get-FileHash -LiteralPath $Program -Algorithm SHA256).Hash.ToLowerInvariant()
@"
Stockfish 19 (sf_19), unmodified official Android ARM64 universal executable.
Copyright the Stockfish developers (see AUTHORS).
License: GNU GPL version 3. See Copying.txt.
Corresponding source revision: edb0d9db6731067ec50ce619ff372b463bc4dd5d
Official archive with the binary, corresponding source, and build scripts:
$release/$archiveName
Archive SHA-256: $archiveHash
Executable SHA-256: $programHash
"@ | Set-Content -LiteralPath (Join-Path $Notices 'NOTICE.txt') -Encoding utf8
