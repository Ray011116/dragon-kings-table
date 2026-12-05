[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Apk,
    [Parameter(Mandatory)][string]$Keystore,
    [Parameter(Mandatory)][string]$KeyAlias,
    [Parameter(Mandatory)][string]$Output,
    [Parameter(Mandatory)][string]$BuildTools
)

$ErrorActionPreference = 'Stop'
$apkPath = (Resolve-Path -LiteralPath $Apk).Path
$keystorePath = (Resolve-Path -LiteralPath $Keystore).Path
$buildToolsPath = (Resolve-Path -LiteralPath $BuildTools).Path
$outputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
if (Test-Path -LiteralPath $outputPath) { throw 'Choose a new path for the signed APK.' }
if (!$env:DKT_ANDROID_KEYSTORE_PASSWORD) {
    throw 'Set DKT_ANDROID_KEYSTORE_PASSWORD for this process before signing.'
}

$aapt = Join-Path $buildToolsPath 'aapt.exe'
$zipalign = Join-Path $buildToolsPath 'zipalign.exe'
$apksigner = Join-Path $buildToolsPath 'apksigner.bat'
$app = Get-Content -LiteralPath (Join-Path $PSScriptRoot '../src-tauri/tauri.conf.json') -Raw | ConvertFrom-Json
$packageId = $app.identifier.Replace('-', '_')
$badging = & $aapt dump badging $apkPath
if ($LASTEXITCODE -ne 0 -or !($badging -match "^package: name='$([regex]::Escape($packageId))' .*versionName='$([regex]::Escape($app.version))'") -or
    ($badging -match '^application-debuggable$')) {
    throw "Expected a non-debuggable APK for $packageId $($app.version)."
}

$stage = Join-Path (Split-Path -Parent $outputPath) ('.dkt-sign-' + [guid]::NewGuid())
$aligned = "$stage-aligned.apk"
$signed = "$stage-signed.apk"
try {
    & $zipalign -P 16 -f 4 $apkPath $aligned
    if ($LASTEXITCODE -ne 0) { throw 'Could not align the APK.' }

    & $apksigner sign --ks $keystorePath --ks-key-alias $KeyAlias `
        --ks-pass env:DKT_ANDROID_KEYSTORE_PASSWORD --v4-signing-enabled false --out $signed $aligned
    if ($LASTEXITCODE -ne 0) { throw 'Could not sign the APK with the supplied key.' }

    $signature = & $apksigner verify --verbose --print-certs $signed
    if ($LASTEXITCODE -ne 0 -or ($signature -match '\bSigner\b.*certificate DN:.*\bCN=Android Debug\b') -or
        !($signature -match '^Number of signers: 1$') -or
        !($signature -match '^Verified using v2 scheme .*: true$')) {
        throw 'APK verification must find one release signer and a valid v2 signature.'
    }
    & $zipalign -c -P 16 4 $signed
    if ($LASTEXITCODE -ne 0) { throw 'Signed APK failed the 16 KiB ZIP alignment check.' }

    Move-Item -LiteralPath $signed -Destination $outputPath
    $signature | Where-Object { $_ -match '\bSigner\b.*certificate SHA-256 digest:' }
    Get-FileHash -LiteralPath $outputPath -Algorithm SHA256
} finally {
    foreach ($temporary in @($aligned, $signed)) {
        if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary }
    }
}
