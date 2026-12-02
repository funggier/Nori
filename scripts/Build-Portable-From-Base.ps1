param(
  [Parameter(Mandatory=$true)][string]$BasePortableDirectory
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$version=(Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
if($version -notmatch '^\d+\.\d+\.\d+$'){throw 'Invalid package version'}
$base=(Resolve-Path -LiteralPath $BasePortableDirectory).Path
if(-not(Test-Path (Join-Path $base 'Runtime\node.exe'))){throw 'Verified base portable Runtime/node.exe missing'}
if(-not(Test-Path (Join-Path $base 'Runtime\LICENSE-Node.js.txt'))){throw 'Node.js License missing'}
foreach($required in @('Plugins\WebAccess\vendor','Plugins\LocalComputer\vendor','Plugins\CreativeApps\vendor','third_party')){
  if(-not(Test-Path (Join-Path $base $required))){throw "Verified base runtime missing: $required"}
}
$dataDir=Join-Path $base 'Data'
if(Test-Path $dataDir){
  $unexpected=@(Get-ChildItem -LiteralPath $dataDir -Recurse -Force -File -ErrorAction Stop |
    Where-Object {$_.Name -ne '.gitkeep'})
  if($unexpected.Count){throw 'Base package contains user Data; refuse to package it'}
}
$dist=Join-Path $root 'dist'
$stage=Join-Path $dist 'Nori-Portable-Windows-x64'
$zip=Join-Path $dist 'Nori-Portable-Windows-x64.zip'
New-Item -ItemType Directory -Force -Path $dist | Out-Null
if(Test-Path -LiteralPath $stage){Remove-Item -LiteralPath $stage -Recurse -Force}
New-Item -ItemType Directory -Force -Path $stage | Out-Null
& robocopy.exe $base $stage /E /R:1 /W:1 /NFL /NDL /NP /NJH /NJS | Out-Null
if($LASTEXITCODE -ge 8){throw "Base runtime copy failed with robocopy exit $LASTEXITCODE"}
foreach($folder in @('src','web','docs')){
  Copy-Item -LiteralPath (Join-Path $root $folder) -Destination $stage -Recurse -Force
}
$pluginDir=Join-Path $stage 'Plugins\EpiWeave'
if(Test-Path $pluginDir){Remove-Item -LiteralPath $pluginDir -Recurse -Force}
Copy-Item -LiteralPath (Join-Path $root 'Plugins\EpiWeave') -Destination $pluginDir -Recurse -Force
foreach($file in @('README.md','LICENSE','NOTICE','THIRD_PARTY_LICENSES.md','package.json')){
  Copy-Item -LiteralPath (Join-Path $root $file) -Destination (Join-Path $stage $file) -Force
}
New-Item -ItemType Directory -Path (Join-Path $stage 'Data') -Force | Out-Null
$builtVersion=(Get-Content -LiteralPath (Join-Path $stage 'package.json') -Raw | ConvertFrom-Json).version
if($builtVersion -ne $version){throw 'Staged package version mismatch'}
$nodeVersion=& (Join-Path $stage 'Runtime\node.exe') --version
if($LASTEXITCODE -ne 0){throw 'Bundled Node runtime cannot execute'}
if(-not($nodeVersion -match '^v24\.')){throw 'EpiWeave requires Node.js 24+; verified bundled runtime must be upgraded first'}
foreach($file in @('Plugins\EpiWeave\Reset-Data.cmd','Plugins\EpiWeave\vendor\mcp.mjs','src\core\epiweave-tools.js','docs\EPIWEAVE_TH.md','Runtime\LICENSE-Node.js.txt')){
  if(-not(Test-Path (Join-Path $stage $file))){throw "Missing release file: $file"}
}
if(Test-Path $zip){Remove-Item -LiteralPath $zip -Force}
Compress-Archive -LiteralPath $stage -DestinationPath $zip -CompressionLevel Optimal
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive=[IO.Compression.ZipFile]::OpenRead($zip)
try{
  $entries=@($archive.Entries | ForEach-Object {$_.FullName.Replace([char]92,'/')})
  foreach($file in @('Plugins/EpiWeave/Reset-Data.cmd','src/core/epiweave-tools.js','Runtime/node.exe')){
    if(-not(@($entries | Where-Object {$_ -eq ('Nori-Portable-Windows-x64/'+$file)}).Count)){throw "Archive missing $file"}
  }
  if(@($entries | Where-Object {$_ -match '^Nori-Portable-Windows-x64/Data/.+[^/]
}
finally{$archive.Dispose()}
[pscustomobject]@{
  release=$version;archive=$zip;sha256=(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash;
  bytes=(Get-Item $zip).Length;bundledNode=$nodeVersion;source=$root
} | ConvertTo-Json -Compress -and $_ -notmatch '/\.gitkeep
}
finally{$archive.Dispose()}
[pscustomobject]@{
  release=$version;archive=$zip;sha256=(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash;
  bytes=(Get-Item $zip).Length;bundledNode=$nodeVersion;source=$root
} | ConvertTo-Json -Compress}).Count){throw 'Archive contains nonempty persistent user Data'}
  if(@($entries | Where-Object {$_ -match '^Nori-Portable-Windows-x64/(Config/Local\.cmd|\.env)
}
finally{$archive.Dispose()}
[pscustomobject]@{
  release=$version;archive=$zip;sha256=(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash;
  bytes=(Get-Item $zip).Length;bundledNode=$nodeVersion;source=$root
} | ConvertTo-Json -Compress}).Count){throw 'Archive contains local credentials/configuration'}
}
finally{$archive.Dispose()}
[pscustomobject]@{
  release=$version;archive=$zip;sha256=(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash;
  bytes=(Get-Item $zip).Length;bundledNode=$nodeVersion;source=$root
} | ConvertTo-Json -Compress