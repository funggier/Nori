param(
  [Parameter(Mandatory=$true)][ValidatePattern('^v[0-9]+\.[0-9]+\.[0-9]+$')][string]$Version
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$name='Nori-'+$Version+'-Documentation-TH'
$staging=Join-Path $root ('dist\'+$name)
$archive=Join-Path $root ('dist\'+$name+'.zip')
$releaseNotes=Join-Path $root ('dist\Nori-'+$Version+'-ReleaseNotes-TH.md')
if(-not(Test-Path -LiteralPath $releaseNotes)){throw 'Release Notes file is required before building documentation: '+$releaseNotes}
if(Test-Path -LiteralPath $staging){Remove-Item -LiteralPath $staging -Recurse -Force}
New-Item -ItemType Directory -Path $staging -Force|Out-Null
try{
  foreach($file in @('README.md','LICENSE','NOTICE','THIRD_PARTY_LICENSES.md')){
    Copy-Item -LiteralPath (Join-Path $root $file) -Destination (Join-Path $staging $file)
  }
  Copy-Item -LiteralPath (Join-Path $root 'docs') -Destination $staging -Recurse
  $cfg=Join-Path $staging 'Config'
  New-Item -ItemType Directory -Path $cfg -Force|Out-Null
  foreach($file in @('README.md','Local.example.cmd')){
    Copy-Item -LiteralPath (Join-Path $root ('Config\'+$file)) -Destination (Join-Path $cfg $file)
  }
  foreach($plugin in Get-ChildItem -LiteralPath (Join-Path $root 'Plugins') -Directory){
    $target=Join-Path $staging ('Plugins\'+$plugin.Name)
    New-Item -ItemType Directory -Path $target -Force|Out-Null
    foreach($file in @('README.md','skill.md','plugin.json')){
      $from=Join-Path $plugin.FullName $file
      if(Test-Path -LiteralPath $from){Copy-Item -LiteralPath $from -Destination (Join-Path $target $file)}
    }
    foreach($folder in @('references','assets')){
      $from=Join-Path $plugin.FullName $folder
      if(Test-Path -LiteralPath $from){Copy-Item -LiteralPath $from -Destination $target -Recurse}
    }
    $license=Join-Path $plugin.FullName 'vendor\LICENSE'
    if(Test-Path -LiteralPath $license){
      $vendor=Join-Path $target 'vendor'
      New-Item -ItemType Directory -Path $vendor -Force|Out-Null
      Copy-Item -LiteralPath $license -Destination (Join-Path $vendor 'LICENSE')
    }
  }
  foreach($nameOfLibrary in @('nodejs','chromium','chrome-for-testing','pythaiasr')){
    $from=Join-Path $root ('third_party\'+$nameOfLibrary+'\LICENSE')
    if(Test-Path -LiteralPath $from){
      $target=Join-Path $staging ('third_party\'+$nameOfLibrary)
      New-Item -ItemType Directory -Path $target -Force|Out-Null
      Copy-Item -LiteralPath $from -Destination (Join-Path $target 'LICENSE')
    }
  }
  $localPythonLicenses=Join-Path $root 'third_party\localpython'
  if(Test-Path -LiteralPath $localPythonLicenses){
    Copy-Item -LiteralPath $localPythonLicenses -Destination (Join-Path $staging 'third_party\localpython') -Recurse
  }
  $searxng=Join-Path $staging 'third_party\searxng'
  New-Item -ItemType Directory -Path $searxng -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $root 'third_party\searxng\NOTICE.md') -Destination $searxng
  Copy-Item -LiteralPath $releaseNotes -Destination (Join-Path $staging 'ReleaseNotes-TH.md')
  if(Test-Path -LiteralPath $archive){Remove-Item -LiteralPath $archive -Force}
  Compress-Archive -LiteralPath $staging -DestinationPath $archive -CompressionLevel Optimal
  $zip=[IO.Compression.ZipFile]::OpenRead($archive)
  try{
    $names=@($zip.Entries|ForEach-Object{$_.FullName.Replace([char]92,'/')})
    $required=@('docs/DURABLE_TASKS_TH.md','docs/WEB_ACCESS_TH.md','docs/CONFIG_TH.md','Config/Local.example.cmd','Config/README.md','LICENSE','NOTICE','THIRD_PARTY_LICENSES.md','ReleaseNotes-TH.md')
    $missing=@(foreach($item in $required){if(-not(@($names|Where-Object{$_ -eq ('Nori-'+$Version+'-Documentation-TH/'+$item)}).Count)){$item}})
    if($missing.Count){throw 'Documentation ZIP missing: '+($missing -join ', ')}
    [pscustomobject]@{path=$archive;files=@(Get-ChildItem -LiteralPath $staging -Recurse -File).Count;bytes=(Get-Item $archive).Length;sha256=(Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash}|ConvertTo-Json -Compress
  }finally{$zip.Dispose()}
}finally{
  if(Test-Path -LiteralPath $staging){Remove-Item -LiteralPath $staging -Recurse -Force}
}