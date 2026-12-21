[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference='Stop'
$Root=Split-Path -Parent $PSScriptRoot
$Metadata=Join-Path $Root 'third_party\tunnel-client'
$Version=(Get-Content -LiteralPath (Join-Path $Metadata 'VERSION') -Raw).Trim()
if($Version -ne '0.0.23'){throw "Unsupported pinned tunnel-client version: $Version"}
if($env:PROCESSOR_ARCHITECTURE -ne 'AMD64' -and $env:PROCESSOR_ARCHITEW6432 -ne 'AMD64'){
  throw 'Nori Portable Windows-x64 requires an AMD64 build host for the pinned tunnel-client asset.'
}
$AssetName="tunnel-client-v$Version-windows-amd64.zip"
$AssetUrl="https://github.com/openai/tunnel-client/releases/download/v$Version/$AssetName"
$ExpectedArchive='9a6916c05318ec1eca4caeb2b1706e6f888560476633784aa93b887519bc5e36'
$ExpectedBinary=(Get-Content -LiteralPath (Join-Path $Metadata 'BINARY-SHA256.txt') -Raw).Trim().Split(' ')[0].ToLowerInvariant()
$PublishedLine=Get-Content -LiteralPath (Join-Path $Metadata "SHA256SUMS-v$Version.txt") |
  Where-Object {$_ -match [regex]::Escape($AssetName)} | Select-Object -First 1
if(-not $PublishedLine -or $PublishedLine -notmatch [regex]::Escape($ExpectedArchive)){
  throw 'Official tunnel-client archive checksum metadata does not match the pinned build manifest.'
}
$CacheRoot=Join-Path $env:LOCALAPPDATA 'Nori\BuildCache\tunnel-client'
New-Item -ItemType Directory -Force -Path $CacheRoot | Out-Null
$Archive=Join-Path $CacheRoot $AssetName
if(Test-Path -LiteralPath $Archive){
  $CachedHash=(Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
  if($CachedHash -ne $ExpectedArchive){Remove-Item -LiteralPath $Archive -Force}
}
if(-not(Test-Path -LiteralPath $Archive)){
  Write-Host "[Nori] Downloading official OpenAI tunnel-client $Version..."
  Invoke-WebRequest -UseBasicParsing -Uri $AssetUrl -OutFile $Archive
}
$ArchiveHash=(Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
if($ArchiveHash -ne $ExpectedArchive){
  Remove-Item -LiteralPath $Archive -Force -ErrorAction SilentlyContinue
  throw "TUNNEL_CLIENT_ARCHIVE_HASH_MISMATCH: expected $ExpectedArchive, found $ArchiveHash."
}
$Temp=Join-Path ([IO.Path]::GetTempPath()) ('Nori-TunnelClient-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $Temp | Out-Null
try{
  Expand-Archive -LiteralPath $Archive -DestinationPath $Temp -Force
  $Binary=Get-ChildItem -LiteralPath $Temp -Filter 'tunnel-client.exe' -File -Recurse | Select-Object -First 1
  if(-not $Binary){throw 'Official tunnel-client archive does not contain tunnel-client.exe.'}
  $ActualBinaryHash=(Get-FileHash -LiteralPath $Binary.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  if($ActualBinaryHash -ne $ExpectedBinary){throw "TUNNEL_CLIENT_BINARY_HASH_MISMATCH: expected $ExpectedBinary, found $ActualBinaryHash."}
  $VersionText=(& $Binary.FullName --version 2>&1 | Out-String).Trim()
  if($LASTEXITCODE -ne 0 -or $VersionText -notmatch ('^'+[regex]::Escape($Version)+'(?:\+|$)')){
    throw "TUNNEL_CLIENT_VERSION_MISMATCH: expected $Version, found $VersionText."
  }
  New-Item -ItemType Directory -Force -Path $Destination | Out-Null
  Copy-Item -LiteralPath $Binary.FullName -Destination (Join-Path $Destination 'tunnel-client.exe') -Force
  [IO.File]::WriteAllText((Join-Path $Destination 'VERSION'),($Version+[Environment]::NewLine),(New-Object Text.UTF8Encoding($false)))
  [IO.File]::WriteAllText((Join-Path $Destination 'BINARY-SHA256.txt'),($ExpectedBinary+'  tunnel-client.exe'+[Environment]::NewLine),(New-Object Text.UTF8Encoding($false)))
  $InstalledHash=(Get-FileHash -LiteralPath (Join-Path $Destination 'tunnel-client.exe') -Algorithm SHA256).Hash.ToLowerInvariant()
  if($InstalledHash -ne $ExpectedBinary){throw 'Copied tunnel-client binary failed its post-copy SHA-256 check.'}
  Write-Host "[Nori] Bundled tunnel-client $Version (SHA-256 verified)."
  return [pscustomobject]@{version=$Version;sha256=$InstalledHash;archive_sha256=$ArchiveHash;path=(Join-Path $Destination 'tunnel-client.exe')}
}
finally{Remove-Item -LiteralPath $Temp -Recurse -Force -ErrorAction SilentlyContinue}
